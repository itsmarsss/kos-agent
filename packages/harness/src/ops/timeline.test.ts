import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ranIn } from "../kernel/caller.js";
import { DB_FILENAME, Workspace } from "../store/workspace.js";
import { AuditLog, ensureAuditSchema } from "./audit.js";
import { ensureRunsSchema, RunsLog } from "./runs.js";
import { looseSteps, runSteps, STEP_ERROR_MAX, timeline, timelineRuns } from "./timeline.js";

/** The two tables as a build from before run ids made them. */
const OLD_AUDIT = `CREATE TABLE audit_log (id INTEGER PRIMARY KEY, tool TEXT NOT NULL, args TEXT NOT NULL, result TEXT NOT NULL, is_error INTEGER NOT NULL, risk_tier TEXT, user_id TEXT, created_at INTEGER NOT NULL, conversation_id TEXT, approved_by TEXT, decided_via TEXT, approval_id INTEGER, turn_id TEXT)`;
const OLD_RUNS = `CREATE TABLE runs_log (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, ref TEXT, status TEXT NOT NULL, error TEXT, started_at INTEGER NOT NULL, finished_at INTEGER, duration_ms INTEGER)`;

const columnsOf = (ws: Workspace, table: string): string[] => (ws.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

describe("run ids on the audit and parents on runs", () => {
  let root: string;
  let ws: Workspace;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-timeline-"));
    ws = Workspace.open(root);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("makes a fresh workspace's tables with both columns", () => {
    new AuditLog(ws.db);
    new RunsLog(ws.db);
    expect(columnsOf(ws, "audit_log")).toContain("run_id");
    expect(columnsOf(ws, "runs_log")).toContain("parent_id");
  });

  it("gives an existing workspace the columns, names old calls by their turn, and nests old schedule turns by their window", () => {
    ws.db.exec(OLD_AUDIT);
    ws.db.exec(OLD_RUNS);
    const run = ws.db.prepare(`INSERT INTO runs_log (kind, ref, status, started_at, finished_at) VALUES (?, ?, ?, ?, ?)`);
    run.run("cron", "7", "ok", 1000, 1900); // 1
    run.run("chat", "cron:7", "ok", 1010, 1800); // 2: its schedule's turn
    run.run("chat", "cron:7", "ok", 1850, 1890); // 3: the owner answering in the thread while the run waited: their own run, as live
    run.run("chat", "cron:7", "ok", 2500, 2600); // 4: the owner in the thread later, outside any run
    run.run("chat", "c1", "ok", 3000, 3100); // 5: a chat of its own
    run.run("heartbeat", "heartbeat:owner", "ok", 4000, 4500); // 6
    run.run("chat", "heartbeat:owner", "ok", 4001, 4400); // 7
    const call = ws.db.prepare(`INSERT INTO audit_log (tool, args, result, is_error, created_at, conversation_id, turn_id) VALUES ('files.read', '{}', 'ok', 0, ?, ?, ?)`);
    call.run(1020, "cron:7", "2");
    call.run(3050, "c1", null);
    call.run(3060, "c1", "not-a-run");

    new AuditLog(ws.db);
    new RunsLog(ws.db);

    expect(ws.db.prepare(`SELECT run_id FROM audit_log ORDER BY id`).pluck().all()).toEqual([2, null, null]);
    expect(ws.db.prepare(`SELECT parent_id FROM runs_log ORDER BY id`).pluck().all()).toEqual([null, 1, null, null, null, null, 6]);
  });

  it("adds each column once when two processes open the same older workspace", () => {
    ws.db.exec(OLD_AUDIT);
    ws.db.exec(OLD_RUNS);
    const other = new Database(join(root, DB_FILENAME));
    other.pragma("busy_timeout = 5000");
    try {
      // The second sees the first's columns inside its own transaction, rather than adding them again.
      for (const db of [ws.db, other, ws.db]) {
        ensureAuditSchema(db);
        ensureRunsSchema(db);
      }
      expect(columnsOf(ws, "audit_log").filter((c) => c === "run_id")).toHaveLength(1);
      expect(columnsOf(ws, "runs_log").filter((c) => c === "parent_id")).toHaveLength(1);
    } finally {
      other.close();
    }
  });

  it("opens a workspace that needs nothing without waiting on another process's write", () => {
    new AuditLog(ws.db);
    new RunsLog(ws.db);
    const other = new Database(join(root, DB_FILENAME));
    try {
      other.exec("BEGIN IMMEDIATE");
      ws.db.pragma("busy_timeout = 0");
      // Taking the write lock here would fail at once, with another process holding it.
      expect(() => {
        ensureAuditSchema(ws.db);
        ensureRunsSchema(ws.db);
      }).not.toThrow();
    } finally {
      other.exec("ROLLBACK");
      other.close();
    }
  });

  it("runs again without change, and an older build's rows go in and read back with no run", () => {
    new AuditLog(ws.db);
    const runs = new RunsLog(ws.db);
    const parent = runs.start("cron", "1");
    runs.start("chat", "cron:1", parent);
    // A second boot: no column added twice, nothing renested.
    const again = new AuditLog(ws.db);
    new RunsLog(ws.db);
    expect(columnsOf(ws, "audit_log").filter((c) => c === "run_id")).toHaveLength(1);
    expect(ws.db.prepare(`SELECT parent_id FROM runs_log ORDER BY id`).pluck().all()).toEqual([null, parent]);
    // An older build names its columns and leaves the new ones alone.
    ws.db.exec(`INSERT INTO audit_log (tool, args, result, is_error, created_at) VALUES ('sql', '{}', 'ok', 0, 5)`);
    ws.db.exec(`INSERT INTO runs_log (kind, ref, status, started_at) VALUES ('chat', 'c9', 'ok', 5)`);
    expect(again.recent(1)[0]).toMatchObject({ tool: "sql", runId: null });
    expect(runs.recent(1)[0]).toMatchObject({ ref: "c9", parentId: null });
  });

  it("keeps the run on a call: as said, else the calling work's while that run is going", () => {
    const audit = new AuditLog(ws.db);
    const runs = new RunsLog(ws.db);
    const going = runs.start("chat", "c1");
    const over = runs.start("chat", "c1");
    runs.finish(over, "ok");
    const said = audit.record({ tool: "a", args: {}, result: "", isError: false, runId: 3 });
    const within = ranIn.run(going, () => audit.record({ tool: "b", args: {}, result: "", isError: false }));
    // A context a finished run left behind is no run's.
    const stale = ranIn.run(over, () => audit.record({ tool: "c", args: {}, result: "", isError: false }));
    const none = audit.record({ tool: "d", args: {}, result: "", isError: false });
    expect([said, within, stale, none].map((id) => audit.get(id)?.runId)).toEqual([3, going, null, null]);
  });
});

describe("timeline", () => {
  let root: string;
  let ws: Workspace;
  let clock: number;
  let audit: AuditLog;
  let runs: RunsLog;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-timeline-"));
    ws = Workspace.open(root);
    clock = 1000;
    audit = new AuditLog(ws.db, undefined, () => clock);
    runs = new RunsLog(ws.db, () => clock);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  const step = (runId: number | undefined, tool: string, isError = false, conversationId = "c1", result = "done"): number => {
    clock += 1;
    return audit.record({ tool, args: { path: `notes/${tool}.md` }, result, isError, conversationId, ...(runId !== undefined ? { runId } : {}) });
  };

  it("lists runs on their own with the runs they held inside them, steps counted across both", () => {
    const job = runs.start("cron", "7");
    step(job, "files.read");
    const turn = runs.start("chat", "cron:7", job);
    step(turn, "files.write");
    step(turn, "web.fetch", true);
    runs.finish(turn, "ok");
    runs.finish(job, "error", "the portal asked for a sign-in");
    const chat = runs.start("chat", "c2");
    runs.finish(chat, "ok");

    const page = timeline(ws.db);
    expect(page.runs.map((r) => r.id)).toEqual([chat, job]);
    const sched = page.runs[1]!;
    expect(sched.inner.map((r) => r.id)).toEqual([turn]);
    expect([sched.steps, sched.failedSteps]).toEqual([3, 1]);
    expect(page.runs[0]).toMatchObject({ steps: 0, inner: [] });
    expect(page.before).toBeNull();
  });

  it("reads a run's steps and its inner runs' in order, in words, a failure's text cut", () => {
    const job = runs.start("cron", "7");
    step(job, "files.read");
    const turn = runs.start("chat", "cron:7", job);
    step(turn, "web.fetch", true, "cron:7", `refused\n${"x".repeat(STEP_ERROR_MAX * 3)}`);
    step(runs.start("chat", "other"), "files.write");

    const found = runSteps(ws.db, job)!;
    expect(found.total).toBe(2);
    expect(found.steps.map((s) => [s.runId, s.isError])).toEqual([
      [job, false],
      [turn, true],
    ]);
    expect(found.steps[0]).toMatchObject({ detail: "notes/files.read.md" });
    expect(found.steps[0]).not.toHaveProperty("error");
    expect(found.steps[1]!.error!.length).toBe(STEP_ERROR_MAX);
    expect(found.steps[1]!.error!.startsWith("refused x")).toBe(true);
    expect(runSteps(ws.db, 9999)).toBeUndefined();
  });

  it("says how many steps of a call would have asked, each step once, and none of what nobody could judge", () => {
    const run = runs.start("chat", "c1");
    const skipped = [{ step: 1, hold: "presses Send" }, { step: 1, hold: "starts an app" }, { step: 3, hold: "pays" }];
    const record = (over: Partial<Parameters<AuditLog["record"]>[0]>): number => audit.record({ tool: "computer.act", args: {}, result: "done", isError: false, conversationId: "c1", runId: run, ...over });
    record({ skipped });
    record({ skipped: [{ step: 1, hold: "not judged", unjudged: true }] });
    record({ skipped: [] });
    record({});
    expect(runSteps(ws.db, run)!.steps.map((s) => s.wouldAsk)).toEqual([2, undefined, undefined, undefined]);
  });

  it("holds the calls of a run's chat made while it ran, kept with no run id, and lists the rest outside a run by who started them", () => {
    const old = runs.start("chat", "c1");
    step(undefined, "files.read");
    step(undefined, "files.write", true);
    step(undefined, "elsewhere", false, "c2");
    runs.finish(old, "ok");
    clock += 10;
    step(undefined, "after");
    clock += 5;
    const named = runs.start("chat", "c1");
    step(named, "files.read");
    clock += 1;
    // A page's own call in the chat while the turn ran: the turn's too.
    step(undefined, "route.call");
    clock += 1;
    runs.finish(named, "ok");
    clock += 10;
    audit.record({ tool: "files.reveal", args: {}, result: "", isError: false, userId: "owner" });
    audit.record({ tool: "shell", args: {}, result: "", isError: true, userId: "owner", approvalId: 7 });

    const page = timeline(ws.db, { now: clock });
    const [late, early] = page.runs;
    expect([early!.steps, early!.failedSteps]).toEqual([2, 1]);
    expect(late!.steps).toBe(2);
    expect(runSteps(ws.db, old)!.steps.map((s) => s.runId)).toEqual([old, old]);
    expect(runSteps(ws.db, named)!.total).toBe(2);
    // Outside a run: a chat with no run then, the gap between turns, the owner's own act, a yes carried out.
    const byOrigin = Object.fromEntries(["kos", "you", "approval"].map((o) => [o, page.loose.filter((b) => b.origin === o).reduce((n, b) => n + b.n, 0)]));
    expect(byOrigin).toEqual({ kos: 2, you: 1, approval: 1 });
    expect(page.loose.find((b) => b.origin === "approval")).toMatchObject({ failed: 1 });
    expect(looseSteps(ws.db, { from: 0, to: clock + 1, origin: "kos", now: clock }).steps.map((s) => s.title)).toEqual(["Elsewhere", "After"]);
  });

  it("holds an older fixed-step schedule run's calls by its thread, and counts a call two windows hold once", () => {
    const job = runs.start("cron", "7");
    step(undefined, "files.read", false, "cron:7");
    const turn = runs.start("chat", "cron:7", job);
    step(undefined, "notify", false, "cron:7");
    clock += 1;
    runs.finish(turn, "ok");
    runs.finish(job, "ok");
    const [top] = timeline(ws.db, { now: clock }).runs;
    expect(top).toMatchObject({ id: job, steps: 2 });
    expect(runSteps(ws.db, job)!.total).toBe(2);
    expect(timeline(ws.db, { now: clock }).loose).toEqual([]);
  });

  it("gives each call kept with no run id one owner, the newest run in its thread holding it, and loses none", () => {
    // A schedule's run, waiting: the owner answers in its thread, and a call lands in both windows.
    const job = runs.start("cron", "7");
    clock += 10;
    const reply = runs.start("chat", "cron:7");
    step(undefined, "files.read", false, "cron:7");
    clock += 10;
    runs.finish(reply, "ok");
    step(undefined, "notify", false, "cron:7");
    // A missed run noted while the job's run still goes: an empty window holds nothing.
    runs.finish(runs.start("cron", "7"), "skipped", "missed");
    step(undefined, "files.write", false, "cron:7");
    clock += 10;
    runs.finish(job, "ok");
    // Two runs of one chat meeting at one millisecond: the call at it is the later run's.
    const first = runs.start("chat", "c1");
    clock += 10;
    runs.finish(first, "ok");
    const second = runs.start("chat", "c1");
    audit.record({ tool: "edge", args: {}, result: "", isError: false, conversationId: "c1" });
    clock += 10;
    runs.finish(second, "ok");
    step(undefined, "later", false, "c9");

    const page = timeline(ws.db, { now: clock });
    const steps = new Map(page.runs.map((r) => [r.id, r.steps]));
    expect(steps.get(reply)).toBe(1);
    expect(steps.get(job)).toBe(2);
    expect(steps.get(first)).toBe(0);
    expect(steps.get(second)).toBe(1);
    // Every call kept with no run id is a run's or outside a run, once.
    const untagged = ws.db.prepare(`SELECT COUNT(*) FROM audit_log WHERE run_id IS NULL`).pluck().get() as number;
    const outside = page.loose.reduce((n, b) => n + b.n, 0);
    expect([...steps.values()].reduce((n, x) => n + x, 0) + outside).toBe(untagged);
    expect(outside).toBe(1);
  });

  it("puts a quarter hour's calls outside a run on one page, so a row's count and its list agree", () => {
    clock = 15 * 60_000 * 4 + 60_000;
    const old = runs.start("chat", "c1");
    runs.finish(old, "ok");
    audit.record({ tool: "outside", args: {}, result: "", isError: false, userId: "owner" });
    clock += 60_000;
    runs.finish(runs.start("chat", "c2"), "ok");
    const first = timeline(ws.db, { limit: 1, now: clock });
    const second = timeline(ws.db, { before: first.before!, now: clock });
    expect(first.looseFrom % (15 * 60_000)).toBe(0);
    const counted = [...first.loose, ...second.loose].reduce((n, b) => n + b.n, 0);
    const [bucket] = [...first.loose, ...second.loose];
    expect(counted).toBe(1);
    expect(looseSteps(ws.db, { from: bucket!.at, to: bucket!.at + 15 * 60_000, origin: "you", now: clock }).total).toBe(1);
  });

  it("pages by what a filter keeps, reading on through the log so every page adds matches, and says when there are no more", () => {
    const failed: number[] = [];
    for (let i = 0; i < 1200; i += 1) {
      const id = runs.start("chat", `c${i}`);
      const bad = i % 400 === 0;
      runs.finish(id, bad ? "error" : "ok", bad ? "boom" : null);
      if (bad) failed.unshift(id);
    }
    const keep = (run: { status: string }) => run.status === "error";
    const first = timeline(ws.db, { limit: 2, keep });
    expect(first.runs.map((r) => r.id)).toEqual(failed.slice(0, 2));
    const second = timeline(ws.db, { limit: 2, keep, before: first.before! });
    expect(second.runs.map((r) => r.id)).toEqual(failed.slice(2));
    expect(second.before).toBeNull();
    // Words a run's steps hold, read only when the test asks for them.
    const id = runs.start("chat", "c-steps");
    step(id, "browser.act");
    const found = timeline(ws.db, { keep: (_r, _i, steps) => steps().some((w) => w.includes("Work in a page") && w.includes("notes/browser.act.md")) });
    expect(found.runs.map((r) => r.id)).toEqual([id]);
    // A run with more steps than a search reads: the newer run's steps are read first, and the page says some went unread.
    const long = runs.start("chat", "c-long");
    ws.db.transaction(() => {
      for (let i = 0; i < 2100; i += 1) audit.record({ tool: "files.read", args: { path: `old/${i}.md` }, result: "", isError: false, runId: long });
    })();
    const fresh = runs.start("chat", "c-fresh");
    step(fresh, "web.fetch");
    const read = timeline(ws.db, { keep: (_r, _i, steps) => steps().some((w) => w.includes("web.fetch.md")), scanMax: 10 });
    expect(read.runs.map((r) => r.id)).toEqual([fresh]);
    expect(read.stepsCut).toBe(true);
    // A search reads at most so many runs a page, and says it stopped short with more to read.
    const capped = timeline(ws.db, { keep: () => false, scanMax: 300 });
    expect(capped).toMatchObject({ runs: [], scanned: 300, stopped: true });
    expect(capped.before).not.toBeNull();
    const next = timeline(ws.db, { keep: () => false, scanMax: 300, before: capped.before! });
    expect(next.scanned).toBe(300);
    // Out of time inside a chunk: it stops at the run it reached, and says how far it read.
    let calls = 0;
    const slow = timeline(ws.db, { keep: () => { calls += 1; const end = Date.now() + 2; while (Date.now() < end); return false; }, budgetMs: 20 });
    expect(slow.stopped).toBe(true);
    expect(slow.scanned).toBe(calls);
    expect(calls).toBeLessThan(100);
  });

  it("reads runs again by id, as the timeline has them", () => {
    const going = runs.start("chat", "c1");
    step(going, "files.read");
    expect(timelineRuns(ws.db, [going, 999])).toEqual([expect.objectContaining({ id: going, status: "running", steps: 1 })]);
    expect(timelineRuns(ws.db, [])).toEqual([]);
  });

  it("pages by id, newest first", () => {
    const ids = Array.from({ length: 5 }, (_, i) => {
      const id = runs.start("chat", `c${i}`);
      runs.finish(id, i % 2 === 0 ? "error" : "ok", i % 2 === 0 ? "boom" : null);
      return id;
    });
    const first = timeline(ws.db, { limit: 2 });
    expect(first.runs.map((r) => r.id)).toEqual([ids[4], ids[3]]);
    const second = timeline(ws.db, { limit: 2, before: first.before! });
    expect(second.runs.map((r) => r.id)).toEqual([ids[2], ids[1]]);
    expect(timeline(ws.db, { limit: 2, before: second.before! })).toMatchObject({ runs: [expect.objectContaining({ id: ids[0] })], before: null });
  });
});
