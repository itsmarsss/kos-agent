import { describe, expect, it } from "vitest";

import { openDatabase } from "../store/db.js";
import { AuditLog } from "./audit.js";
import { HealthMonitor } from "./health.js";
import { findUnreachableRuns, POSTED_NOTHING, reclassifyUnreachableRuns } from "./reclassify.js";
import { RunsLog } from "./runs.js";

const SDK_ERROR = "API Error: Can't reach the API server, check your internet or DNS (ENOTFOUND)";

interface Message {
  role: string;
  at?: number;
  content: unknown;
}

/** A store with runs as the scheduler and a turn write them, and transcripts by conversation. */
function setup() {
  const db = openDatabase(":memory:");
  let now = 1_000_000;
  const runs = new RunsLog(db, () => now);
  const audit = new AuditLog(db);
  const health = new HealthMonitor(db, () => now);
  const transcripts = new Map<string, Message[]>();

  /** One scheduled run of a job in a thread: its cron row, its turn's row, what the turn said, and any calls. */
  function run(jobId: number, thread: string, how: { error?: string; reply: string; calls?: number; status?: "error" | "ok" }): number {
    const cronRun = runs.start("cron", String(jobId));
    const turn = runs.start("chat", thread);
    for (let i = 0; i < (how.calls ?? 0); i++) {
      audit.record({ tool: "sql", args: {}, result: "[]", isError: false, userId: "owner", conversationId: thread, turnId: String(turn) });
    }
    now += 5_000;
    transcripts.set(thread, [...(transcripts.get(thread) ?? []), { role: "user", content: [{ type: "text", text: "go" }], at: now - 5_000 }, { role: "assistant", content: [{ type: "text", text: how.reply }], at: now + 10 }]);
    runs.finish(turn, "ok");
    runs.finish(cronRun, how.status ?? "error", how.status === "ok" ? null : (how.error ?? POSTED_NOTHING));
    if (how.status !== "ok") health.observe(`cron:${jobId}`, `job ${jobId}`, false, how.error ?? POSTED_NOTHING);
    else health.observe(`cron:${jobId}`, `job ${jobId}`, true, null);
    now += 60_000;
    return cronRun;
  }

  const deps = {
    db,
    threadOf: (id: number) => (id === 14 ? "agent:briefing" : `cron:${id}`),
    transcript: (id: string) => transcripts.get(id) ?? [],
    health,
  };
  const status = (id: number) => db.prepare("SELECT status, error FROM runs_log WHERE id = ?").get(id) as { status: string; error: string | null };
  return { db, run, deps, health, status };
}

describe("reclassifying past runs that never reached the model", () => {
  it("records only the empty runs whose turn met a transport error as skipped", () => {
    const { run, deps, status } = setup();
    const empty = run(2, "cron:2", { reply: SDK_ERROR });
    const blob = run(14, "agent:briefing", { reply: SDK_ERROR });
    const stepped = run(20, "cron:20", { reply: SDK_ERROR, calls: 2 });
    const spoke = run(28, "cron:28", { reply: "Nothing worth posting today." });
    const login = run(29, "cron:29", { reply: "Failed to authenticate. API Error: 401 OAuth access token has been revoked." });
    const other = run(62, "cron:62", { reply: SDK_ERROR, error: "It ended without posting after a step failed: sql: boom" });

    const found = reclassifyUnreachableRuns(deps);
    expect(found.map((f) => f.runId)).toEqual([empty, blob]);
    expect(status(empty)).toEqual({ status: "skipped", error: `couldn't reach the model: ${SDK_ERROR}` });
    expect(status(blob).status).toBe("skipped");
    for (const left of [stepped, spoke, login, other]) expect(status(left).status).toBe("error");
  });

  it("is idempotent: a second boot finds and changes nothing", () => {
    const { run, deps, db } = setup();
    run(2, "cron:2", { reply: SDK_ERROR });
    expect(reclassifyUnreachableRuns(deps)).toHaveLength(1);
    const before = db.prepare("SELECT * FROM runs_log ORDER BY id").all();
    expect(reclassifyUnreachableRuns(deps)).toEqual([]);
    expect(findUnreachableRuns(deps)).toEqual([]);
    expect(db.prepare("SELECT * FROM runs_log ORDER BY id").all()).toEqual(before);
  });

  it("drops a streak made only of such runs, and keeps the real failures in one", () => {
    const { run, deps, health } = setup();
    run(2, "cron:2", { status: "ok", reply: "Posted." });
    run(2, "cron:2", { reply: SDK_ERROR });
    run(2, "cron:2", { reply: SDK_ERROR });
    run(7, "cron:7", { reply: "Forgot to post.", error: POSTED_NOTHING });
    run(7, "cron:7", { reply: SDK_ERROR });
    run(7, "cron:7", { reply: SDK_ERROR });
    expect(health.failing().map((f) => [f.key, f.streak])).toEqual([["cron:2", 2], ["cron:7", 3]]);

    reclassifyUnreachableRuns(deps);
    expect(health.failing().map((f) => [f.key, f.streak])).toEqual([["cron:7", 1]]);
  });
});
