import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CronExecResult, SelfPromptResult } from "../cron/executor.js";
import { CronStore } from "../cron/store.js";
import type { CronJob } from "../cron/types.js";
import { RunsLog } from "../ops/runs.js";
import { Workspace } from "../store/workspace.js";
import { ranIn } from "./caller.js";
import { CronService, type CronServiceDeps } from "./cronservice.js";

describe("CronService", () => {
  it("says in Runs what a schedule waits for, and counts it, only for the whole account's limit met by its own time", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-01T03:00:00Z") });
    try {
      const runs = new RunsLog(ws.db);
      const waiting: number[] = [];
      runResult = async () => ({ ran: true, type: "self_prompt", finalText: "", steps: { total: 0, failed: 0 }, unreachable: "limit" }) as unknown as CronExecResult;
      const svc = service({ runs, limit: (said) => (said === "limit" ? { until: Date.parse("2026-12-01T14:00:00Z") } : null), unreachable: (_j, _d, n) => waiting.push(n) });
      const j = job("brief", { type: "self_prompt", prompt: "hi", schedule: "1 3 * * *" });
      svc.start();
      const rows = (): (string | null)[] => runs.finishedFor("cron", String(j.id), 5).map((r) => r.error);
      await vi.advanceTimersByTimeAsync(61_000);
      expect(rows()).toEqual(["Waiting for the usage limit, 2:00 PM"]);
      expect(waiting).toEqual([1]);
      // Run now that meets it too is the owner's to see, and owes nothing more.
      await svc.fire(j.id);
      expect(rows()).toEqual(["Usage limit reached", "Waiting for the usage limit, 2:00 PM"]);
      // Paused: it waits for nothing now.
      crons.setEnabled(j.id, false);
      svc.reload();
      expect(rows()).toEqual(["Usage limit reached", "Usage limit reached"]);
      svc.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  let root: string;
  let ws: Workspace;
  let crons: CronStore;
  let log: string[];
  let failing: { key: string }[];
  let skipped: string[];
  let runResult: (job: CronJob) => Promise<CronExecResult>;

  function service(over: Partial<CronServiceDeps> = {}): CronService {
    const deps: CronServiceDeps = {
      crons,
      killSwitch: { halted: false },
      selfPromptsPerHour: () => 10,
      catchUpHours: () => 3,
      timezone: () => "UTC",
      enqueue: (work) => work(),
      runs: {
        start: (kind, ref) => { log.push(`start:${kind}:${ref}`); return 7; },
        finish: (id, status, error) => { log.push(`finish:${id}:${status}:${error ?? ""}`); },
        finishedFor: () => [],
        reword: (id, error) => { log.push(`reword:${id}:${error}`); },
      },
      health: { failing: () => failing, forget: (key) => { log.push(`forget:${key}`); } },
      report: (key, label, ok, error) => { log.push(`report:${key}:${label}:${ok ? "ok" : "fail"}:${error ?? ""}`); },
      backup: {
        ensureRepo: async () => { log.push("backup:ensure"); },
        take: async (m) => { log.push(`backup:snapshot:${m}`); return { skipped: [...skipped] }; },
      },
      run: (job) => { log.push(`run:${job.name}`); return runResult(job); },
      ...over,
    };
    return new CronService(deps);
  }

  function job(name: string, over: Partial<Parameters<CronStore["create"]>[0]> = {}): CronJob {
    return crons.create({ name, schedule: "0 3 * * *", type: "actions", actions: [], enabled: true, ...over });
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-cronsvc-"));
    ws = Workspace.open(root);
    crons = new CronStore(ws.db);
    log = [];
    failing = [];
    skipped = [];
    runResult = async () => ({ ran: true, type: "actions", results: [] });
  });
  afterEach(() => {
    vi.useRealTimers();
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("queues a job in the conversation it runs in, so a blob's job waits behind the turn in the blob's thread", async () => {
    const lanes: string[] = [];
    const enqueue: CronServiceDeps["enqueue"] = (work, lane) => {
      lanes.push(lane);
      return work();
    };
    const blob = job("blob.recap", { agent: "recap" });
    const own = job("tidy");
    await service({ enqueue, place: (j) => (j.agent ? `agent:${j.agent}` : `cron:${j.id}`) }).fire(blob.id);
    await service({ enqueue }).fire(own.id);
    expect(lanes).toEqual(["agent:recap", `cron:${own.id}`]);
  });

  it("keeps a run open while its turn waits on the owner, and judges it on how the turn ended", async () => {
    const j = job("digest", { type: "self_prompt", prompt: "Post it with notify." });
    let end!: (r: SelfPromptResult) => void;
    const later = new Promise<SelfPromptResult>((r) => { end = r; });
    const steps = { total: 1, failed: 0, firstError: null };
    runResult = async () => ({ ran: true, type: "self_prompt", finalText: "Waiting on you", steps, later });
    const res = await service().fire(j.id);
    expect(res.ok).toBe(true);
    // Asked, not done: nothing on the record yet.
    expect(log).toEqual(["start:cron:1", "run:digest"]);
    end({ ran: true, type: "self_prompt", finalText: "Not posted.", steps, undelivered: "It was written to post with notify, and posted nothing." });
    await new Promise((r) => setTimeout(r, 0));
    expect(log.slice(2)).toEqual([
      "finish:7:error:It was written to post with notify, and posted nothing.",
      "report:cron:1:digest:fail:It was written to post with notify, and posted nothing.",
    ]);
  });

  describe("with a check", () => {
    const steps = { total: 1, failed: 0, firstError: null };
    const well: SelfPromptResult = { ran: true, type: "self_prompt", finalText: "Noted.", steps };
    let news: string | null;
    let handed: string[][];
    const checked = (over: Partial<CronServiceDeps> = {}): { svc: CronService; tick: () => Promise<unknown>; id: number } => {
      const j = job("watch", { type: "self_prompt", prompt: "Look." });
      crons.setCheck(j.id, "s");
      const svc = service({
        check: { condition: () => true, run: async (_s, seen) => ({ news, seen: Number(seen ?? 0) + 1 }) },
        run: (of, _look, of_check) => {
          handed.push((of_check?.found ?? []).map((f) => f.text));
          return runResult(of);
        },
        ...over,
      });
      svc.start();
      const { scheduler } = svc as unknown as { scheduler: { fire: (job: CronJob, scheduled: boolean) => Promise<unknown> } };
      return { svc, id: j.id, tick: () => scheduler.fire(crons.get(j.id)!, true) };
    };
    beforeEach(() => {
      news = "a";
      handed = [];
      runResult = async () => well;
    });

    it("hands what it found again after a turn that failed, was cut short or never reached the model, and once after one that ended well", async () => {
      const { svc, tick } = checked();
      for (const end of [{ stopped: "gone" }, { cut: "steps" as const }, { unreachable: "ENOTFOUND" }]) {
        runResult = async () => ({ ...well, ...end });
        await tick();
        news = null;
      }
      runResult = async () => well;
      await tick();
      await tick();
      expect(handed).toEqual([["a"], ["a"], ["a"], ["a"]]);
      svc.stop();
    });

    it("does not hand a second turn what one waiting on the owner holds, until that one fails", async () => {
      const { svc, tick } = checked();
      let end!: (r: SelfPromptResult) => void;
      runResult = async () => ({ ...well, later: new Promise<SelfPromptResult>((r) => (end = r)) });
      await tick();
      news = "b";
      runResult = async () => well;
      await tick();
      end({ ...well, stopped: "gone" });
      await new Promise((r) => setTimeout(r, 0));
      news = null;
      await tick();
      expect(handed).toEqual([["a"], ["b"], ["a"]]);
      svc.stop();
    });

    it("tells what waits although the check fails, and still calls the run failed", async () => {
      let broken = false;
      const { svc, tick, id } = checked({
        check: {
          condition: () => true,
          run: async () => {
            if (broken) throw new Error("no page");
            return { news, seen: 1 };
          },
        },
      });
      runResult = async () => ({ ...well, stopped: "gone" });
      await tick();
      broken = true;
      runResult = async () => well;
      await tick();
      expect(handed).toEqual([["a"], ["a"]]);
      expect(log).toContain("finish:7:error:Its check failed: no page");
      expect(log.filter((l) => l.startsWith("report:")).at(-1)).toMatch(/:fail:Its check failed: no page$/);
      expect(crons.checkState(id).waiting).toEqual([]);
      svc.stop();
    });

    it("runs nothing when KOS is halted while it looks, and keeps what it found", async () => {
      const killSwitch = { halted: false };
      const { svc, tick, id } = checked({
        killSwitch,
        check: {
          condition: () => true,
          run: async () => {
            killSwitch.halted = true;
            return { news, seen: 1 };
          },
        },
      });
      expect(await tick()).toEqual({ fired: false, reason: "halted" });
      expect(handed).toEqual([]);
      expect(crons.checkState(id).waiting).toMatchObject([{ text: "a" }]);
      svc.stop();
    });
  });

  it("fails a run whose waiting turn was stopped short of its end", async () => {
    const j = job("digest", { type: "self_prompt", prompt: "Sum up." });
    const steps = { total: 0, failed: 0, firstError: null };
    runResult = async () => ({ ran: true, type: "self_prompt", finalText: "", steps, later: Promise.resolve({ ran: true, type: "self_prompt", finalText: "", steps, stopped: "the SDK process exited" }) });
    await service().fire(j.id);
    await new Promise((r) => setTimeout(r, 0));
    expect(log).toContain("finish:7:error:Stopped before it finished: the SDK process exited");
  });

  it("runs the job inside its run, so the turn and the steps it starts nest under it", async () => {
    const j = job("tidy");
    let within: number | undefined;
    runResult = async () => {
      within = ranIn.getStore();
      return { ran: true, type: "actions", results: [] };
    };
    await service().fire(j.id);
    expect(within).toBe(7);
    expect(ranIn.getStore()).toBeUndefined();
  });

  it("puts a run on the record and tells the caretaker it went well", async () => {
    const j = job("tidy");
    const s = service();
    const res = await s.fire(j.id);
    expect(res.ok).toBe(true);
    expect(log).toEqual(["start:cron:1", "run:tidy", "finish:7:ok:", "report:cron:1:tidy:ok:"]);
    // Fired through the scheduler's own path, so the job knows it ran.
    expect(crons.get(j.id)?.lastRunAt).not.toBeNull();
    s.stop();
  });

  it("calls a run whose actions errored a failure, not a success", async () => {
    const j = job("broken");
    runResult = async () => ({ ran: true, type: "actions", results: [{ tool: "files.read", content: "no such file", isError: true }] });
    const s = service();
    const res = await s.fire(j.id);
    expect(res).toMatchObject({ ok: false, error: "files.read: no such file" });
    expect(log).toContain("finish:7:error:files.read: no such file");
    expect(log).toContain("report:cron:1:broken:fail:files.read: no such file");
    s.stop();
  });

  it("counts a condition that said not now as skipped, and healthy", async () => {
    const j = job("maybe");
    runResult = async () => ({ ran: false, reason: "condition" });
    const s = service();
    expect((await s.fire(j.id)).ok).toBe(true);
    expect(log).toContain("finish:7:skipped:");
    expect(log).toContain("report:cron:1:maybe:ok:");
    s.stop();
  });

  it("records a run that threw, and the fire says so", async () => {
    const j = job("thrower");
    runResult = async () => { throw new Error("boom"); };
    const s = service();
    const res = await s.fire(j.id);
    expect(res).toMatchObject({ ok: false, error: "boom", outcome: { fired: false, reason: "error" } });
    expect(log).toContain("finish:7:error:boom");
    expect(log).toContain("report:cron:1:thrower:fail:boom");
    s.stop();
  });

  it("runs the workspace backup outside the tool path", async () => {
    const j = job("kos.backup");
    const s = service();
    expect((await s.fire(j.id)).ok).toBe(true);
    expect(log).toEqual(["start:cron:1", "backup:ensure", "backup:snapshot:scheduled backup", "finish:7:ok:", "report:cron:1:kos.backup:ok:"]);
    s.stop();
  });

  it("reports a backup that left unreadable files out, as a failure is reported", async () => {
    const j = job("kos.backup");
    skipped = ["locked.md"];
    const s = service();
    await s.fire(j.id);
    expect(log).toContain("finish:7:partial:backed up all but 1 unreadable: `locked.md`");
    expect(log).toContain("report:cron:1:kos.backup:fail:backed up all but 1 unreadable: `locked.md`");
    s.stop();
  });

  it("will not fire a job that is already firing", async () => {
    const j = job("slow");
    let release: () => void = () => undefined;
    runResult = () => new Promise((r) => { release = () => r({ ran: true, type: "actions", results: [] }); });
    const s = service();
    const first = s.fire(j.id);
    await new Promise((r) => setTimeout(r, 10));
    const second = await s.fire(j.id);
    expect(second).toMatchObject({ ok: false, error: "slow is already running" });
    release();
    expect((await first).ok).toBe(true);
    // And once it is done, it can go again.
    runResult = async () => ({ ran: true, type: "actions", results: [] });
    expect((await s.fire(j.id)).ok).toBe(true);
    s.stop();
  });

  it("does not fire while halted, and says so", async () => {
    const j = job("halted");
    const s = service({ killSwitch: { halted: true } });
    const res = await s.fire(j.id);
    expect(res).toMatchObject({ ok: false, error: "halted", outcome: { fired: false, reason: "halted" } });
    expect(log).toEqual([]);
    s.stop();
  });

  it("forgets the failures of jobs that no longer exist, at start and on reload", async () => {
    const kept = job("kept");
    failing = [{ key: `cron:${kept.id}` }, { key: "cron:999" }, { key: "daemon:x" }];
    const s = service();
    s.start();
    expect(log).toEqual(["forget:cron:999"]);
    crons.delete(kept.id);
    s.reload();
    expect(log).toEqual(["forget:cron:999", `forget:cron:${kept.id}`, "forget:cron:999"]);
    s.stop();
  });

  it("refuses a job that does not exist", async () => {
    await expect(service().fire(42)).rejects.toThrow(/no such cron/);
  });

  it("fires each job in its own thread's lane, so two can run at once", async () => {
    const lanes: string[] = [];
    const svc = service({
      enqueue: (work, lane) => {
        lanes.push(lane);
        return work();
      },
    });
    const a = job("a");
    const b = job("b");
    await Promise.all([svc.fire(a.id), svc.fire(b.id)]);
    expect(lanes.sort()).toEqual([`cron:${a.id}`, `cron:${b.id}`].sort());
  });

  it("notes a run missed past the limit in Runs once, and tells nobody", async () => {
    // Its time came round four hours and thirty seconds ago; it last ran the day before.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-11-25T13:00:30Z"));
    const j = job("kickoff", { schedule: "0 9 * * *" });
    crons.markRun(j.id, Date.parse("2026-11-24T10:00:00Z"));
    const runs = new RunsLog(ws.db);
    const boot = (): void => {
      const s = service({ runs });
      s.start();
      expect(s.catchUp()).toBe(0);
      s.stop();
    };
    boot();
    // Run now, which failed, so the job is still not marked run; then restarted before the next run.
    runResult = async () => { throw new Error("offline"); };
    await service({ runs }).fire(j.id);
    boot();
    // The same miss is noted once, the failed Run now between them notwithstanding.
    const noted = runs.finishedFor("cron", String(j.id), 10).filter((r) => r.status === "skipped");
    expect(noted).toHaveLength(1);
    expect(noted[0]!.error).toBe("missed by over 4h; next run at Thu, Nov 26, 9:00 AM");
    // The skips start no run and report nothing, so Discord hears nothing: only the Run now did either.
    expect(log.filter((l) => l.startsWith("run:") || l.startsWith("report:"))).toEqual(["run:kickoff", "report:cron:1:kickoff:fail:offline"]);
  });

  it("records a run that never reached the model as skipped, tells health nothing, and Run now says why", async () => {
    const j = job("kickoff", { type: "self_prompt", prompt: "Post it with notify." });
    const told: string[] = [];
    runResult = async () => ({ ran: true, type: "self_prompt", finalText: "", steps: { total: 0, failed: 0, firstError: null }, unreachable: "ENOTFOUND" });
    const res = await service({ unreachable: (_j, d) => told.push(d) }).fire(j.id);
    expect(res).toMatchObject({ ok: false, error: "couldn't reach the model: ENOTFOUND" });
    expect(log).toContain("finish:7:skipped:couldn't reach the model: ENOTFOUND");
    expect(log.some((l) => l.startsWith("report:"))).toBe(false);
    expect(told).toEqual(["ENOTFOUND"]);
    // Not marked as run: it is still missed, for the retry and the next boot.
    expect(crons.get(j.id)!.lastRunAt).toBeNull();
  });

  it("tells reach of a run that got through, which ends its route's outage", async () => {
    const j = job("kickoff", { type: "self_prompt", prompt: "Post it with notify." });
    const reached: string[] = [];
    runResult = async () => ({ ran: true, type: "self_prompt", finalText: "Posted.", steps: { total: 1, failed: 0, firstError: null } });
    await service({ reached: (r) => reached.push(r.name) }).fire(j.id);
    expect(reached).toEqual(["kickoff"]);
  });
});
