import type { Db } from "../store/db.js";

/**
 * What callers have done through the MCP endpoint, kept so the rules about
 * it can be checked later: which chats are a caller's jobs, which asks in
 * the owner's Inbox a caller raised and what came of them, and what each
 * request id already answered.
 *
 * A job's chat is the one fact the kernel reads from here: every turn in it
 * that is not the owner's own is held to the outside rules (kernel.ts,
 * `outsideJob`). Rows name the caller by id and by name: the name stays
 * true for the record after a key is revoked.
 */

/** A chat a caller's job runs in. The chat's id is the job's id. */
export interface CallerJob {
  conversationId: string;
  callerId: number;
  caller: string;
  startedAt: number;
}

/** An ask a caller raised for the owner, and what it came to once decided and done. */
export interface CallerAsk {
  approvalId: number;
  callerId: number;
  caller: string;
  /** What was done on the owner's yes, as the caller is told it; null until then. */
  result: string | null;
}

/** How long a request id answers again with what it answered first. */
export const REQUEST_TTL_MS = 24 * 60 * 60 * 1000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS caller_jobs (
  conversation_id TEXT PRIMARY KEY,
  caller_id INTEGER NOT NULL,
  caller TEXT NOT NULL,
  started_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_caller_jobs_caller ON caller_jobs (caller_id, started_at);
CREATE TABLE IF NOT EXISTS caller_asks (
  approval_id INTEGER PRIMARY KEY,
  caller_id INTEGER NOT NULL,
  caller TEXT NOT NULL,
  result TEXT
);
CREATE TABLE IF NOT EXISTS caller_requests (
  caller_id INTEGER NOT NULL,
  request_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  result TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (caller_id, request_id)
);
`;

interface JobRow {
  conversation_id: string;
  caller_id: number;
  caller: string;
  started_at: number;
}

function toJob(r: JobRow): CallerJob {
  return { conversationId: r.conversation_id, callerId: r.caller_id, caller: r.caller, startedAt: r.started_at };
}

/** What a request id is to a call that carries it: new, answered before, or still being answered. */
export type Claim = { state: "new" } | { state: "done"; result: string } | { state: "running" } | { state: "other"; tool: string };

export class CallerLedger {
  constructor(private readonly db: Db, private readonly now: () => number = Date.now) {
    this.db.exec(SCHEMA);
  }

  addJob(conversationId: string, caller: { id: number; name: string }): CallerJob {
    this.db.prepare(`INSERT INTO caller_jobs (conversation_id, caller_id, caller, started_at) VALUES (?, ?, ?, ?)`).run(conversationId, caller.id, caller.name, this.now());
    return this.jobOf(conversationId)!;
  }

  /** The job a chat is, when a caller started it. */
  jobOf(conversationId: string): CallerJob | undefined {
    const r = this.db.prepare(`SELECT * FROM caller_jobs WHERE conversation_id = ?`).get(conversationId) as JobRow | undefined;
    return r ? toJob(r) : undefined;
  }

  /** A caller's jobs, newest first. */
  jobsOf(callerId: number): CallerJob[] {
    return (this.db.prepare(`SELECT * FROM caller_jobs WHERE caller_id = ? ORDER BY started_at DESC, rowid DESC`).all(callerId) as JobRow[]).map(toJob);
  }

  /** How many jobs a caller started in [since, until). */
  jobsStarted(callerId: number, since: number, until: number): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM caller_jobs WHERE caller_id = ? AND started_at >= ? AND started_at < ?`).get(callerId, since, until) as { n: number }).n;
  }

  addAsk(approvalId: number, caller: { id: number; name: string }): void {
    this.db.prepare(`INSERT INTO caller_asks (approval_id, caller_id, caller) VALUES (?, ?, ?)`).run(approvalId, caller.id, caller.name);
  }

  askOf(approvalId: number): CallerAsk | undefined {
    const r = this.db.prepare(`SELECT * FROM caller_asks WHERE approval_id = ?`).get(approvalId) as { approval_id: number; caller_id: number; caller: string; result: string | null } | undefined;
    return r ? { approvalId: r.approval_id, callerId: r.caller_id, caller: r.caller, result: r.result } : undefined;
  }

  settleAsk(approvalId: number, result: string): void {
    this.db.prepare(`UPDATE caller_asks SET result = ? WHERE approval_id = ?`).run(result, approvalId);
  }

  /**
   * Take a request id for a call, or learn what it already answered. Ids
   * older than a day are forgotten first, so one may be used again then.
   * An id used for another tool is said to be so rather than answered with
   * that tool's result.
   */
  claim(callerId: number, requestId: string, tool: string): Claim {
    this.db.prepare(`DELETE FROM caller_requests WHERE created_at < ?`).run(this.now() - REQUEST_TTL_MS);
    const made = this.db.prepare(`INSERT OR IGNORE INTO caller_requests (caller_id, request_id, tool, created_at) VALUES (?, ?, ?, ?)`).run(callerId, requestId, tool, this.now());
    if (made.changes > 0) return { state: "new" };
    const was = this.db.prepare(`SELECT tool, result FROM caller_requests WHERE caller_id = ? AND request_id = ?`).get(callerId, requestId) as { tool: string; result: string | null };
    if (was.tool !== tool) return { state: "other", tool: was.tool };
    return was.result === null ? { state: "running" } : { state: "done", result: was.result };
  }

  /** Keep what a claimed request answered. */
  answer(callerId: number, requestId: string, result: string): void {
    this.db.prepare(`UPDATE caller_requests SET result = ? WHERE caller_id = ? AND request_id = ?`).run(result, callerId, requestId);
  }

  /** Let a claimed request go: it failed before doing anything, and may be tried again under the same id. */
  release(callerId: number, requestId: string): void {
    this.db.prepare(`DELETE FROM caller_requests WHERE caller_id = ? AND request_id = ? AND result IS NULL`).run(callerId, requestId);
  }
}
