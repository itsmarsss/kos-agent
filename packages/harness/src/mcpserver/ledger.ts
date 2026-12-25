import type { Db } from "../store/db.js";
import { Origins, type Origin } from "../store/origins.js";

/**
 * What callers have spent, asked and sent through the MCP endpoint, and
 * whose each thing their work made is (store/origins.ts, which the stores
 * themselves write).
 *
 * Kept here: each turn a caller set going, for its daily budget; what came
 * of the asks it left the owner; and what each request id answered.
 */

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
CREATE TABLE IF NOT EXISTS caller_turns (
  id INTEGER PRIMARY KEY,
  caller_id INTEGER NOT NULL,
  conversation_id TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_caller_turns_caller ON caller_turns (caller_id, at);
CREATE TABLE IF NOT EXISTS caller_answers (
  approval_id INTEGER PRIMARY KEY,
  result TEXT NOT NULL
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

/** The schedule a thread belongs to, when it is a schedule's: named for its job (kernel/session.ts). */
export function scheduleOf(conversationId: string): number | undefined {
  const id = /^cron:(\d+)$/.exec(conversationId)?.[1];
  return id === undefined ? undefined : Number(id);
}

/** What a request id is to a call that carries it. */
export type Claim =
  | { state: "new" }
  | { state: "done"; result: string }
  | { state: "running" }
  /** Used before for another tool, or for the same tool with other input. */
  | { state: "other"; tool: string };

interface Held {
  callerId: number;
  conversationId: string;
  usd: number;
  /** Its turn has started: another in the same chat holds its own. */
  begun: boolean;
}

/** What one turn holds of its caller's day, until it is ended. */
export interface Hold {
  usd: number;
  end: () => void;
}

export class CallerLedger {
  /** When each key last called, within the last minute: in memory, as a rate is. */
  private readonly calls = new Map<number, number[]>();
  /** The refusals logged for each key, this minute and today. */
  private readonly refusals = new Map<number, { day: number; today: number; minute: number; thisMinute: number }>();
  /** Dollars held for turns asked for or under way. In memory: a host that dies takes its turns with it. */
  private readonly held = new Set<Held>();
  private readonly origins: Origins;

  constructor(private readonly db: Db, private readonly now: () => number = Date.now) {
    this.db.exec(SCHEMA);
    this.origins = new Origins(db, now);
  }

  /**
   * Whose a chat is, when it is a caller's: one its work opened, or the
   * thread of a schedule it made. A schedule's thread stays its maker's
   * once the schedule is deleted, and is nobody's while another by that id
   * is there (one restored, or made before origins were kept).
   */
  chatOf(conversationId: string, schedule?: { createdAt: number }): Origin | undefined {
    const id = scheduleOf(conversationId);
    if (id === undefined) return this.origins.of("chat", conversationId);
    return schedule ? this.origins.scheduleMaker({ id, createdAt: schedule.createdAt }) : this.origins.of("schedule", id);
  }

  /** The caller whose work made or changed an artifact, when one's did. */
  artifactMaker(id: string): Origin | undefined {
    return this.origins.of("artifact", id);
  }

  /** The caller an ask is from: one it left itself, one its work raised, or a copy of either asked again. */
  askOf(approvalId: number): Origin | undefined {
    return this.origins.of("ask", approvalId);
  }

  /** The chats that are a caller's, its schedules' threads among them. */
  chatsOf(callerId: number): string[] {
    return [...this.origins.madeBy(callerId, "chat"), ...this.origins.madeBy(callerId, "schedule").map((id) => `cron:${id}`)];
  }

  /** A chat its caller asked for, by the id it is given. */
  markJob(conversationId: string): void {
    this.origins.markJob(conversationId);
  }

  /**
   * Count a turn as it is asked for (a job started, more said in one) and
   * hold its share of the day's dollars, so a burst of requests is held to
   * the day at the door. The turn takes the hold up when it runs (`begin`);
   * whoever asked ends it when nothing more can come of the asking.
   */
  reserve(callerId: number, conversationId: string, usd: number): Hold {
    this.count(callerId, conversationId);
    return this.hold({ callerId, conversationId, usd, begun: false });
  }

  /** A turn of a caller's work runs, whoever set it going: on what was held for it when it was asked for, else counted and held now. */
  begin(callerId: number, conversationId: string, usd: number): Hold {
    const kept = [...this.held].find((h) => !h.begun && h.callerId === callerId && h.conversationId === conversationId);
    if (!kept) {
      this.count(callerId, conversationId);
      return this.hold({ callerId, conversationId, usd, begun: true });
    }
    kept.begun = true;
    return this.hold(kept);
  }

  private count(callerId: number, conversationId: string): void {
    this.db.prepare(`INSERT INTO caller_turns (caller_id, conversation_id, at) VALUES (?, ?, ?)`).run(callerId, conversationId, this.now());
  }

  private hold(held: Held): Hold {
    this.held.add(held);
    return { usd: held.usd, end: () => void this.held.delete(held) };
  }

  /** The dollars a caller's turns under way or waiting to run may still spend: held until each one's cost is known. */
  heldBy(callerId: number): number {
    return [...this.held].reduce((sum, h) => sum + (h.callerId === callerId ? h.usd : 0), 0);
  }

  /** The chats a caller's turns run in now, or are asked for in: another's chat among them, where its work set one going there. */
  running(callerId: number): string[] {
    return [...this.held].filter((h) => h.callerId === callerId).map((h) => h.conversationId);
  }

  /** How many turns a caller's work has taken in [since, until). */
  turns(callerId: number, since: number, until: number): number {
    return this.db.prepare(`SELECT COUNT(*) FROM caller_turns WHERE caller_id = ? AND at >= ? AND at < ?`).pluck().get(callerId, since, until) as number;
  }

  /** What came of an ask a caller left, as the caller is told it. */
  settleAsk(approvalId: number, result: string): void {
    this.db.prepare(`INSERT INTO caller_answers (approval_id, result) VALUES (?, ?) ON CONFLICT(approval_id) DO UPDATE SET result = excluded.result`).run(approvalId, result);
  }

  answerTo(approvalId: number): string | null {
    return (this.db.prepare(`SELECT result FROM caller_answers WHERE approval_id = ?`).pluck().get(approvalId) as string | undefined) ?? null;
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
    const recent = (this.calls.get(callerId) ?? []).filter((at) => at > now - MINUTE_MS && at <= now);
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
