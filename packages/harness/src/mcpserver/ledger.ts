import type { Db } from "../store/db.js";

/**
 * What callers have done through the MCP endpoint, kept so the rules about
 * it can be checked later.
 *
 * Origin is the fact the kernel reads from here: a chat a caller started,
 * the thread of a schedule a caller made, and a chat KOS opened because of
 * either (a repair) are that caller's for good. Every turn in one, whoever
 * speaks, is held to the outside rules (kernel.ts, `originOf`). Rows name
 * the caller by id and by name: an id is never another caller's
 * (memory/callers.ts), and the name stays true for the record after a key
 * is revoked.
 *
 * Also here: each turn a caller set going, for its daily budget; the asks
 * it left the owner and what came of them; and what each request id
 * answered.
 */

/** job: started with job_start. schedule: the thread of a schedule it made. derived: a chat KOS opened because of one of those. artifact: one its work made or changed. */
export type OriginKind = "job" | "schedule" | "derived" | "artifact";

/** A chat that is a caller's: the chat's id is the job's id when it is a job. */
export interface CallerJob {
  conversationId: string;
  callerId: number;
  caller: string;
  kind: OriginKind;
  /** For a schedule's thread, when that schedule was made: a later schedule given the same id is not this one. */
  stamp: number | null;
  startedAt: number;
}

/** An ask that came from a caller, and what it came to once decided and done. */
export interface CallerAsk {
  approvalId: number;
  callerId: number;
  caller: string;
  /** Raised by a turn its work set going, rather than left by the caller itself. */
  raised: boolean;
  /** What was done on the owner's yes, as the caller is told it; null until then. */
  result: string | null;
}

/** How long a request id answers again with what it answered first. */
export const REQUEST_TTL_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a request may be in flight before its id is taken to have died with the host. */
export const REQUEST_STALE_MS = 2 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
/** No caller has this id: a refusal of nobody known is counted under it. */
const UNKNOWN = 0;
/** Refusals logged a minute and a day, for one key and for everyone unknown together. */
const REFUSALS_A_MINUTE = 20;
export const REFUSALS_A_DAY = 300;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS caller_jobs (
  conversation_id TEXT PRIMARY KEY,
  caller_id INTEGER NOT NULL,
  caller TEXT NOT NULL,
  kind TEXT NOT NULL,
  stamp INTEGER,
  started_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_caller_jobs_caller ON caller_jobs (caller_id, started_at);
CREATE TABLE IF NOT EXISTS caller_turns (
  id INTEGER PRIMARY KEY,
  caller_id INTEGER NOT NULL,
  conversation_id TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_caller_turns_caller ON caller_turns (caller_id, at);
CREATE TABLE IF NOT EXISTS caller_asks (
  approval_id INTEGER PRIMARY KEY,
  caller_id INTEGER NOT NULL,
  caller TEXT NOT NULL,
  raised INTEGER NOT NULL DEFAULT 0,
  result TEXT
);
CREATE TABLE IF NOT EXISTS caller_requests (
  caller_id INTEGER NOT NULL,
  request_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  result TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (caller_id, request_id)
);
`;

interface JobRow {
  conversation_id: string;
  caller_id: number;
  caller: string;
  kind: OriginKind;
  stamp: number | null;
  started_at: number;
}

function toJob(r: JobRow): CallerJob {
  return { conversationId: r.conversation_id, callerId: r.caller_id, caller: r.caller, kind: r.kind, stamp: r.stamp, startedAt: r.started_at };
}

/** The thread a schedule's runs are kept in is named for its job (kernel/session.ts). */
const SCHEDULE_THREAD = /^cron:(\d+)$/;
const threadOf = (scheduleId: number): string => `cron:${scheduleId}`;

/** The schedule a thread belongs to, when it is a schedule's. */
export function scheduleOf(conversationId: string): number | undefined {
  const id = SCHEDULE_THREAD.exec(conversationId)?.[1];
  return id === undefined ? undefined : Number(id);
}

/** An artifact is kept beside the chats under a name no chat has. */
const artifactRow = (id: string): string => `artifact:${id}`;

type Who = { id: number; name: string };

/** What a request id is to a call that carries it. */
export type Claim =
  | { state: "new" }
  | { state: "done"; result: string }
  | { state: "running" }
  /** Used before for another tool, or for the same tool with other input. */
  | { state: "other"; tool: string };

export class CallerLedger {
  /** When each key last called, within the last minute: in memory, as a rate is. */
  private readonly calls = new Map<number, number[]>();
  /** The refusals logged for each key, this minute and today. */
  private readonly refusals = new Map<number, { day: number; today: number; minute: number; thisMinute: number }>();
  /** Turns counted when they were asked for and not yet run, by chat. */
  private readonly ahead = new Map<string, number>();

  constructor(private readonly db: Db, private readonly now: () => number = Date.now) {
    this.db.exec(SCHEMA);
  }

  private add(conversationId: string, caller: Who, kind: OriginKind, stamp: number | null): void {
    this.db.prepare(`INSERT OR REPLACE INTO caller_jobs (conversation_id, caller_id, caller, kind, stamp, started_at) VALUES (?, ?, ?, ?, ?, ?)`).run(conversationId, caller.id, caller.name, kind, stamp, this.now());
  }

  addJob(conversationId: string, caller: Who): void {
    this.add(conversationId, caller, "job", null);
  }

  /** A schedule a caller made, by its id and when it was made. */
  addSchedule(scheduleId: number, madeAt: number, caller: Who): void {
    this.add(threadOf(scheduleId), caller, "schedule", madeAt);
  }

  /** A chat started by a caller's work. One a caller already has stays as it is, and a schedule's thread is its schedule's maker's. */
  adopt(conversationId: string, caller: Who): void {
    if (scheduleOf(conversationId) === undefined && !this.row(conversationId)) this.add(conversationId, caller, "derived", null);
  }

  /** A schedule is gone: its row goes with it, so the next schedule given that id starts as nobody's. */
  dropSchedule(scheduleId: number): void {
    this.db.prepare(`DELETE FROM caller_jobs WHERE conversation_id = ? AND kind = 'schedule'`).run(threadOf(scheduleId));
  }

  /** An artifact a caller's work made or changed: that caller's words are in it from here on. */
  addArtifact(id: string, caller: Who): void {
    if (!this.row(artifactRow(id))) this.add(artifactRow(id), caller, "artifact", null);
  }

  dropArtifact(id: string): void {
    this.db.prepare(`DELETE FROM caller_jobs WHERE conversation_id = ?`).run(artifactRow(id));
  }

  /** The caller whose work made or changed an artifact, when one's did. */
  artifactMaker(id: string): CallerJob | undefined {
    return this.row(artifactRow(id));
  }

  private row(conversationId: string): CallerJob | undefined {
    const r = this.db.prepare(`SELECT * FROM caller_jobs WHERE conversation_id = ?`).get(conversationId) as JobRow | undefined;
    return r ? toJob(r) : undefined;
  }

  /** Whose a chat is, when it is a caller's. Never a schedule's thread: that is `scheduleMaker`'s, which checks which schedule it was. */
  originOf(conversationId: string): CallerJob | undefined {
    const row = this.row(conversationId);
    return row && row.kind !== "schedule" ? row : undefined;
  }

  /** Who made a schedule: the one with this id made at this moment, never a later one that took its id. */
  scheduleMaker(schedule: { id: number; createdAt: number }): CallerJob | undefined {
    const row = this.row(threadOf(schedule.id));
    return row?.kind === "schedule" && row.stamp === schedule.createdAt ? row : undefined;
  }

  /** A caller's chats and schedule threads, newest first. */
  jobsOf(callerId: number): CallerJob[] {
    return (this.db.prepare(`SELECT * FROM caller_jobs WHERE caller_id = ? ORDER BY started_at DESC, rowid DESC`).all(callerId) as JobRow[]).map(toJob);
  }

  private addTurn(callerId: number, conversationId: string): void {
    this.db.prepare(`INSERT INTO caller_turns (caller_id, conversation_id, at) VALUES (?, ?, ?)`).run(callerId, conversationId, this.now());
  }

  /** Count a turn as it is asked for (a job started, more said in one), so a burst of requests is held to the day at the door. */
  countAhead(callerId: number, conversationId: string): void {
    this.addTurn(callerId, conversationId);
    this.ahead.set(conversationId, (this.ahead.get(conversationId) ?? 0) + 1);
  }

  /** A turn runs in a caller's chat, whoever set it going: one of its day's, counted now unless it was when asked for. */
  countRun(callerId: number, conversationId: string): void {
    const owed = this.ahead.get(conversationId) ?? 0;
    if (owed === 0) return this.addTurn(callerId, conversationId);
    if (owed === 1) this.ahead.delete(conversationId);
    else this.ahead.set(conversationId, owed - 1);
  }

  /** The turns a caller set going in [since, until): how many, and in which chats. */
  turns(callerId: number, since: number, until: number): { count: number; chats: string[] } {
    const rows = this.db.prepare(`SELECT conversation_id AS c, COUNT(*) AS n FROM caller_turns WHERE caller_id = ? AND at >= ? AND at < ? GROUP BY conversation_id`).all(callerId, since, until) as { c: string; n: number }[];
    return { count: rows.reduce((sum, r) => sum + r.n, 0), chats: rows.map((r) => r.c) };
  }

  /** An ask of a caller's: left by it, or raised by a turn its work set going, in whatever chat that ran. */
  addAsk(approvalId: number, caller: Who, raised = false): void {
    this.db.prepare(`INSERT INTO caller_asks (approval_id, caller_id, caller, raised) VALUES (?, ?, ?, ?)`).run(approvalId, caller.id, caller.name, raised ? 1 : 0);
  }

  askOf(approvalId: number): CallerAsk | undefined {
    const r = this.db.prepare(`SELECT * FROM caller_asks WHERE approval_id = ?`).get(approvalId) as { approval_id: number; caller_id: number; caller: string; raised: number; result: string | null } | undefined;
    return r ? { approvalId: r.approval_id, callerId: r.caller_id, caller: r.caller, raised: r.raised === 1, result: r.result } : undefined;
  }

  settleAsk(approvalId: number, result: string): void {
    this.db.prepare(`UPDATE caller_asks SET result = ? WHERE approval_id = ?`).run(result, approvalId);
  }

  /**
   * Take a request id for a call, or learn what it already answered. Ids
   * older than a day are forgotten first, so one may be used again then;
   * one left in flight by a host that died is free again after two
   * minutes. An id used before for another tool, or for other input, is
   * said to be so rather than answered with what that call came to.
   */
  claim(callerId: number, requestId: string, tool: string, inputHash: string): Claim {
    const now = this.now();
    this.db.prepare(`DELETE FROM caller_requests WHERE created_at < ? OR (result IS NULL AND created_at < ?)`).run(now - REQUEST_TTL_MS, now - REQUEST_STALE_MS);
    const made = this.db.prepare(`INSERT OR IGNORE INTO caller_requests (caller_id, request_id, tool, input_hash, created_at) VALUES (?, ?, ?, ?, ?)`).run(callerId, requestId, tool, inputHash, now);
    if (made.changes > 0) return { state: "new" };
    const was = this.db.prepare(`SELECT tool, input_hash, result FROM caller_requests WHERE caller_id = ? AND request_id = ?`).get(callerId, requestId) as { tool: string; input_hash: string; result: string | null };
    if (was.tool !== tool || was.input_hash !== inputHash) return { state: "other", tool: was.tool };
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

  /** A revoked caller's request ids answer nobody again. Its chats and asks stay on record: they are still its own. */
  forget(callerId: number): void {
    this.db.prepare(`DELETE FROM caller_requests WHERE caller_id = ?`).run(callerId);
    this.calls.delete(callerId);
  }

  /** Count `n` calls against a key's rate: false, and none counted, once they would pass its minute's worth. */
  withinRate(callerId: number, perMinute: number, n = 1): boolean {
    const now = this.now();
    const recent = (this.calls.get(callerId) ?? []).filter((at) => at > now - MINUTE_MS);
    const ok = recent.length + n <= perMinute;
    if (ok) for (let i = 0; i < n; i += 1) recent.push(now);
    this.calls.set(callerId, recent);
    return ok;
  }

  /**
   * Whether a refusal at the endpoint's door is put on the record, for a
   * caller or for nobody known (null): so many a minute and so many a day,
   * then one line saying the rest are not. The audit log is never trimmed,
   * so this is what bounds what a flood of wrong keys adds to it.
   */
  refusal(callerId: number | null): "log" | "last" | "drop" {
    const now = this.now();
    const key = callerId ?? UNKNOWN;
    const had = this.refusals.get(key);
    const day = Math.floor(now / DAY_MS);
    const minute = Math.floor(now / MINUTE_MS);
    const count = {
      day,
      today: had?.day === day ? had.today : 0,
      minute,
      thisMinute: had?.minute === minute ? had.thisMinute : 0,
    };
    this.refusals.set(key, count);
    if (count.today > REFUSALS_A_DAY || count.thisMinute > REFUSALS_A_MINUTE) return "drop";
    count.today += 1;
    count.thisMinute += 1;
    return count.today > REFUSALS_A_DAY || count.thisMinute > REFUSALS_A_MINUTE ? "last" : "log";
  }
}
