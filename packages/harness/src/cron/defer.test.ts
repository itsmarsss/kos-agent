import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Workspace } from "../store/workspace.js";
import { CronScheduler, type SchedulerOptions } from "./scheduler.js";
import { CronStore } from "./store.js";

/**
 * A scheduled run that cannot reach its model is left for later, never
 * judged: tried once more when the model is back, if still worth it.
 */
describe("runs left for later when the model is out of reach", () => {
  const MINUTE_MS = 60_000;
  const HOUR_MS = 3_600_000;
  const NOW = Date.parse("2026-11-25T14:20:00Z");

  let root: string;
  let ws: Workspace;
  let store: CronStore;
  let fired: number[];
  let now: number;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-defer-"));
    ws = Workspace.open(root);
    store = new CronStore(ws.db);
    fired = [];
    now = NOW;
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  /** A daily job due `lateMs` before now, last run the day before. */
  function daily(lateMs: number): number {
    const due = new Date(NOW - lateMs);
    const created = store.create({
      name: "daily",
      schedule: `${due.getUTCMinutes()} ${due.getUTCHours()} * * *`,
      type: "self_prompt",
      prompt: "post with notify",
      enabled: true,
    });
    store.markRun(created.id, due.getTime() - 23 * HOUR_MS);
    return created.id;
  }

  function scheduler(options: SchedulerOptions, result: () => unknown = () => "ran"): CronScheduler {
    return new CronScheduler(
      store,
      async (j) => {
        fired.push(j.id);
        return result();
      },
      { timezone: () => "UTC", catchUpGapMs: 0, clock: () => now, retryEveryMs: MINUTE_MS, deferredBy: (r) => (r === "unreachable" ? "ENOTFOUND" : null), ...options },
    );
  }

  it("does not start a run while the model cannot be reached, and notes why", async () => {
    const id = daily(30 * MINUTE_MS);
    const deferred: string[] = [];
    const sched = scheduler({ ready: async () => "couldn't reach the model", onDefer: (_j, _slot, why) => deferred.push(why) });
    sched.start();
    sched.catchUp();
    await vi.advanceTimersByTimeAsync(10);
    expect(fired).toEqual([]);
    expect(deferred).toEqual(["couldn't reach the model"]);
    expect(sched.deferredRuns()).toEqual([id]);
    sched.stop();
  });

  it("runs a deferred run once when the model is back, within the catch-up limit", async () => {
    const id = daily(30 * MINUTE_MS);
    let reachable = false;
    const sched = scheduler({ ready: async () => (reachable ? null : "couldn't reach the model") });
    sched.start();
    sched.catchUp();
    await vi.advanceTimersByTimeAsync(10);
    // Still out of reach at the next look: nothing runs, nothing piles up.
    now += MINUTE_MS;
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    expect(fired).toEqual([]);
    reachable = true;
    now += MINUTE_MS;
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    expect(fired).toEqual([id]);
    // Run, and marked so: later looks find nothing left.
    now += MINUTE_MS;
    await vi.advanceTimersByTimeAsync(3 * MINUTE_MS);
    expect(fired).toEqual([id]);
    expect(sched.deferredRuns()).toEqual([]);
    expect(store.get(id)!.lastRunAt).not.toBeNull();
    sched.stop();
  });

  it("does not mark a run that fired and never reached the model, and tries it once more", async () => {
    const id = daily(30 * MINUTE_MS);
    const skipped: string[] = [];
    const before = store.get(id)!.lastRunAt;
    const sched = scheduler({ ready: async () => null, onSkip: (_j, _at, why) => skipped.push(why) }, () => "unreachable");
    sched.start();
    sched.catchUp();
    await vi.advanceTimersByTimeAsync(10);
    expect(fired).toEqual([id]);
    expect(store.get(id)!.lastRunAt).toBe(before);
    now += MINUTE_MS;
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    expect(fired).toEqual([id, id]);
    // The one more try did not reach it either: skipped, said so, and not tried a third time.
    expect(skipped).toEqual(["couldn't reach the model, again when tried once more"]);
    now += MINUTE_MS;
    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS);
    expect(fired).toEqual([id, id]);
    sched.stop();
  });

  it("skips with the reason when the model comes back past the catch-up limit", async () => {
    const id = daily(30 * MINUTE_MS);
    let reachable = false;
    const skipped: string[] = [];
    const sched = scheduler({ ready: async () => (reachable ? null : "couldn't reach the model"), catchUpLimitHours: () => 1, onSkip: (_j, _at, why) => skipped.push(why) });
    sched.start();
    sched.catchUp();
    await vi.advanceTimersByTimeAsync(10);
    now += 2 * HOUR_MS;
    reachable = true;
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    expect(fired).toEqual([]);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatch(/^couldn't reach the model; missed by over 2h; next run at /);
    expect(sched.deferredRuns()).toEqual([]);
    void id;
    sched.stop();
  });

  it("skips, not runs, a deferred run whose next run is within the hour", async () => {
    daily(30 * MINUTE_MS);
    let reachable = false;
    const skipped: string[] = [];
    const sched = scheduler({ ready: async () => (reachable ? null : "couldn't reach the model"), catchUpLimitHours: () => 48, onSkip: (_j, _at, why) => skipped.push(why) });
    sched.start();
    sched.catchUp();
    await vi.advanceTimersByTimeAsync(10);
    // Back 23 hours on: within the limit, but the next run is 30 minutes away and does instead.
    now += 23 * HOUR_MS;
    reachable = true;
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    expect(fired).toEqual([]);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatch(/^couldn't reach the model; missed by over 23h; next run at /);
    sched.stop();
  });

  it("gives a held run its one more try only once, when a wake finds it before the retry does", async () => {
    const id = daily(30 * MINUTE_MS);
    const skipped: string[] = [];
    let reachable = false;
    const sched = scheduler({ ready: async () => (reachable ? null : "couldn't reach the model"), onSkip: (_j, _at, why) => skipped.push(why) }, () => "unreachable");
    sched.start();
    sched.catchUp();
    await vi.advanceTimersByTimeAsync(10);
    expect(fired).toEqual([]);
    // A wake's catch-up finds the held run first: it runs, still cannot reach the model, and is done.
    reachable = true;
    sched.catchUp();
    await vi.advanceTimersByTimeAsync(10);
    expect(fired).toEqual([id]);
    expect(skipped).toEqual(["couldn't reach the model, again when tried once more"]);
    now += MINUTE_MS;
    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS);
    sched.catchUp();
    await vi.advanceTimersByTimeAsync(10);
    // Not a third time, by any path.
    expect(fired).toEqual([id]);
    sched.stop();
  });

  it("never holds a job of stored actions, which calls no model", async () => {
    const due = new Date(NOW - 30 * MINUTE_MS);
    const backup = store.create({ name: "kos.backup", schedule: `${due.getUTCMinutes()} ${due.getUTCHours()} * * *`, type: "actions", actions: [], enabled: true });
    store.markRun(backup.id, due.getTime() - 23 * HOUR_MS);
    const sched = scheduler({ ready: async () => "couldn't reach the model" });
    sched.start();
    sched.catchUp();
    await vi.advanceTimersByTimeAsync(10);
    expect(fired).toEqual([backup.id]);
    sched.stop();
  });

  it("never gates Run now: the owner is there to see it", async () => {
    const id = daily(30 * MINUTE_MS);
    const sched = scheduler({ ready: async () => "couldn't reach the model" });
    const out = await sched.fire(store.get(id)!);
    expect(out.fired).toBe(true);
    expect(fired).toEqual([id]);
  });
});
