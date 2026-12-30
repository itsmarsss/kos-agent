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

/** A run that met the account's usage limit before it did anything is owed one when the limit is over, however late. */
describe("a run owed for a usage limit", () => {
  const MINUTE_MS = 60_000;
  /** A Tuesday, a minute before the brief. */
  const START = Date.parse("2026-12-01T08:59:00Z");
  const at = (text: string): number => Date.parse(text);

  let root: string;
  let ws: Workspace;
  let store: CronStore;
  let ran: { name: string; at: string }[];
  let limited: boolean;
  let failing: string | null;
  let during: (id: number) => Promise<void>;
  let until: number | undefined;
  let gone: number[];
  let sched: CronScheduler;

  const open = (options: SchedulerOptions = {}): CronScheduler => {
    sched = new CronScheduler(
      store,
      async (j) => {
        ran.push({ name: j.name, at: new Date().toISOString().slice(5, 16) });
        await during(j.id);
        return failing ?? (limited ? "limit" : "ran");
      },
      { timezone: () => "UTC", catchUpGapMs: 5_000, ready: async () => null, deferredBy: (r) => (r === "ran" ? null : String(r)), limitOf: (r) => (r === "limit" ? { ...(until === undefined ? {} : { until }) } : null), onLetGo: (id) => gone.push(id), ...options },
    );
    sched.start();
    sched.catchUp();
    return sched;
  };
  const make = (name: string, schedule: string): number => store.create({ name, schedule, type: "self_prompt", prompt: "hi", enabled: true }).id;
  const goTo = (text: string): Promise<unknown> => vi.advanceTimersByTimeAsync(at(text) - Date.now());
  const runsOf = (name: string): string[] => ran.filter((r) => r.name === name).map((r) => r.at);

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-owed-"));
    ws = Workspace.open(root);
    store = new CronStore(ws.db);
    ran = [];
    gone = [];
    limited = true;
    failing = null;
    during = async () => undefined;
    until = at("2026-12-01T18:00:00Z");
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: START });
  });

  afterEach(() => {
    sched.stop();
    vi.useRealTimers();
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("runs once at the reset, hours late, one after another", async () => {
    const ids = [make("brief", "0 9 * * *"), make("notes", "0 9 * * *")];
    open();
    await goTo("2026-12-01T12:00:00Z");
    expect(ran).toHaveLength(2);
    expect(sched.owedRuns()).toEqual(ids);
    limited = false;
    await goTo("2026-12-01T18:00:30Z");
    expect(ran).toHaveLength(2);
    await goTo("2026-12-01T20:00:00Z");
    expect(runsOf("brief")).toHaveLength(2);
    expect(runsOf("notes")).toHaveLength(2);
    expect(sched.owedRuns()).toEqual([]);
    expect(gone).toEqual(ids);
    expect(ids.map((id) => store.owed(id))).toEqual([undefined, undefined]);
  });

  it("with no reset named, runs after the first call that goes through; met again, it is not tried over and over", async () => {
    until = undefined;
    make("brief", "0 9 * * *");
    open();
    await goTo("2026-12-01T11:00:00Z");
    expect(ran).toHaveLength(1);
    for (let i = 0; i < 30; i++) {
      sched.limitLifted();
      await vi.advanceTimersByTimeAsync(MINUTE_MS);
    }
    // The one try after a call, and none more within its hour.
    expect(ran).toHaveLength(2);
    expect(sched.owedRuns()).toHaveLength(1);
    limited = false;
    await goTo("2026-12-01T12:30:00Z");
    expect(ran).toHaveLength(2);
    sched.limitLifted();
    await vi.advanceTimersByTimeAsync(3 * MINUTE_MS);
    expect(ran).toHaveLength(3);
  });

  it("met again at the reset, waits for the new one", async () => {
    make("brief", "0 9 * * *");
    open();
    await goTo("2026-12-01T17:00:00Z");
    until = at("2026-12-01T23:00:00Z");
    await goTo("2026-12-01T22:59:00Z");
    expect(ran).toHaveLength(2);
    limited = false;
    await goTo("2026-12-01T23:59:00Z");
    expect(ran).toHaveLength(3);
  });

  it("gives its place to the schedule's own next time, and owes one run however many were missed", async () => {
    until = at("2026-12-03T14:00:00Z");
    make("brief", "0 9 * * *");
    open();
    await goTo("2026-12-03T13:00:00Z");
    expect(runsOf("brief")).toEqual(["12-01T09:00", "12-02T09:00", "12-03T09:00"]);
    expect(sched.owedRuns()).toHaveLength(1);
    limited = false;
    await goTo("2026-12-03T20:00:00Z");
    expect(runsOf("brief")).toHaveLength(4);
    // Over early, its next time ran it: nothing is owed at the reset.
    limited = true;
    until = at("2026-12-05T14:00:00Z");
    await goTo("2026-12-04T10:00:00Z");
    limited = false;
    await goTo("2026-12-05T20:00:00Z");
    expect(runsOf("brief").slice(4)).toEqual(["12-04T09:00", "12-05T09:00"]);
  });

  it("stays owed when the connection drops as it runs, tried again in an hour", async () => {
    make("brief", "0 9 * * *");
    open();
    await goTo("2026-12-01T17:59:00Z");
    limited = false;
    failing = "connection error";
    await goTo("2026-12-01T18:55:00Z");
    expect(ran).toHaveLength(2);
    failing = null;
    await goTo("2026-12-01T20:00:00Z");
    expect(ran).toHaveLength(3);
    expect(sched.owedRuns()).toEqual([]);
  });

  it("gives up after a day of failing for another reason, says so once, and counts on over a restart", async () => {
    const id = make("monthly", "0 9 1 * *");
    const skipped: string[] = [];
    const onSkip = (_j: unknown, _slot: number, why: string): unknown => skipped.push(why);
    open({ onSkip });
    await goTo("2026-12-01T17:59:00Z");
    limited = false;
    failing = "API Error: 429 too many input tokens";
    await goTo("2026-12-02T06:00:00Z");
    expect(sched.owedRuns()).toEqual([id]);
    sched.stop();
    open({ onSkip });
    await goTo("2026-12-02T17:55:00Z");
    expect(sched.owedRuns()).toEqual([id]);
    expect(skipped).toEqual([]);
    await goTo("2026-12-02T20:00:00Z");
    expect(skipped).toEqual(["couldn't reach the model for a day; not tried again"]);
    expect(sched.owedRuns()).toEqual([]);
    expect(store.owed(id)).toBeUndefined();
    const tries = ran.length;
    await goTo("2026-12-05T09:00:00Z");
    expect(ran).toHaveLength(tries);
  });

  it.each(["Can't reach the API server (ENOTFOUND)", "You've hit your Opus limit · resets Dec 8, 2pm"])("stays owed past a day of %s", async (reason) => {
    const id = make("monthly", "0 9 1 * *");
    const skipped: string[] = [];
    open({ onSkip: (_j, _slot, why) => skipped.push(why) });
    await goTo("2026-12-01T17:59:00Z");
    limited = false;
    failing = reason;
    await goTo("2026-12-04T09:00:00Z");
    expect(sched.owedRuns()).toEqual([id]);
    expect(skipped).toEqual([]);
    failing = null;
    await goTo("2026-12-04T11:00:00Z");
    expect(sched.owedRuns()).toEqual([]);
  });

  it("ends early when a call goes through before the reset", async () => {
    make("brief", "0 9 * * *");
    open();
    await goTo("2026-12-01T11:00:00Z");
    limited = false;
    sched.limitLifted();
    await vi.advanceTimersByTimeAsync(3 * MINUTE_MS);
    expect(ran).toHaveLength(2);
    await goTo("2026-12-01T20:00:00Z");
    expect(ran).toHaveLength(2);
  });

  it("goes by how soon its next time is after the reset: a job at 9 and 10 is owed one", async () => {
    make("twice", "0 9,10 * * *");
    make("soon", "0 9,20 * * *");
    open();
    await goTo("2026-12-01T12:00:00Z");
    expect(runsOf("twice")).toHaveLength(2);
    expect(sched.owedRuns()).toHaveLength(1);
    limited = false;
    await goTo("2026-12-01T19:00:00Z");
    expect(runsOf("twice")).toHaveLength(3);
    expect(runsOf("soon")).toHaveLength(1);
  });

  it.each([[false, 1], [true, 0]] as const)("cut by a restart, having made a call %s, runs %i more", async (calls, more) => {
    const id = make("brief", "0 9 * * *");
    open();
    await goTo("2026-12-01T17:59:00Z");
    limited = false;
    during = async (job) => {
      if (calls) sched.acted(job);
      await new Promise(() => undefined);
    };
    await goTo("2026-12-01T18:05:00Z");
    expect(ran).toHaveLength(2);
    sched.stop();
    during = async () => undefined;
    open({ catchUpLimitHours: () => 3 });
    await goTo("2026-12-01T20:00:00Z");
    expect(ran).toHaveLength(2 + more);
    expect(store.owed(id)).toBeUndefined();
  });

  it("owes nothing to a schedule every few hours, or where nothing is caught up", async () => {
    make("often", "0 */3 * * *");
    make("brief", "0 9 * * *");
    open({ catchUpLimitHours: () => 0 });
    await goTo("2026-12-01T10:00:00Z");
    expect(sched.owedRuns()).toEqual([]);
    sched.stop();
    ran = [];
    open();
    await goTo("2026-12-01T12:30:00Z");
    expect(runsOf("often")).toHaveLength(1);
    expect(sched.owedRuns()).toEqual([]);
  });

  it("owes nothing to a job paused, edited, deleted or run by hand since, and keeps it for one renamed", async () => {
    const [paused, edited, deleted, byHand, renamed] = ["paused", "edited", "deleted", "byHand", "renamed"].map((name) => make(name, "0 9 * * *")) as [number, number, number, number, number];
    open();
    await goTo("2026-12-01T10:00:00Z");
    expect(sched.owedRuns()).toHaveLength(5);
    limited = false;
    store.setEnabled(paused, false);
    sched.reload();
    store.setEnabled(paused, true);
    store.rename(renamed, "another");
    store.update(edited, { name: "edited", schedule: "0 9 * * *", type: "self_prompt", prompt: "something else" });
    store.delete(deleted);
    sched.reload();
    await sched.fire(store.get(byHand)!);
    expect(sched.owedRuns()).toEqual([renamed]);
    ran = [];
    await goTo("2026-12-01T20:00:00Z");
    expect(ran.map((r) => r.name)).toEqual(["another"]);
    expect([...gone].sort()).toEqual([paused, edited, deleted, byHand, renamed].sort());
  });

  it("keeps a one-off, never run before, and what is owed over a restart", async () => {
    const id = make("one-off", "0 9 1 12 *");
    open();
    await goTo("2026-12-01T10:00:00Z");
    sched.stop();
    limited = false;
    open();
    await goTo("2026-12-01T17:00:00Z");
    expect(ran).toHaveLength(1);
    expect(sched.owedRuns()).toEqual([id]);
    await goTo("2026-12-01T20:00:00Z");
    expect(ran).toHaveLength(2);
  });

  it("stays owed while KOS is halted, the hour's runs are used up, or the model is out of reach", async () => {
    const killSwitch = { halted: false };
    let reachable = true;
    let perHour = 10;
    make("brief", "0 9 * * *");
    open({ killSwitch, maxSelfPromptsPerHour: () => perHour, ready: async () => (reachable ? null : "couldn't reach the model") });
    await goTo("2026-12-01T17:59:00Z");
    limited = false;
    killSwitch.halted = true;
    await goTo("2026-12-01T18:10:00Z");
    killSwitch.halted = false;
    reachable = false;
    await goTo("2026-12-01T18:20:00Z");
    reachable = true;
    perHour = 0;
    await goTo("2026-12-01T18:30:00Z");
    expect(ran).toHaveLength(1);
    expect(sched.owedRuns()).toHaveLength(1);
    perHour = 10;
    await vi.advanceTimersByTimeAsync(2 * MINUTE_MS);
    expect(ran).toHaveLength(2);
  });
});
