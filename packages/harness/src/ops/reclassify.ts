import { UNREACHABLE_REASON, unreachableReply } from "../models/unreachable.js";
import type { Db } from "../store/db.js";

/**
 * Past runs that were never the job's failure, put right at boot.
 *
 * Before runs that never reached the model were left for later, each was
 * judged as a job that "posted nothing", and the health streaks they built
 * kept pinging the owner after the fix shipped. This finds exactly those
 * runs and records them as what they were: skipped, the model out of reach.
 *
 * The signature is narrow on purpose. A run counts only when it failed with
 * the bare "posted nothing." (no step failed, since it took none), its turn
 * in the job's thread made no calls at all, and that thread's reply during
 * the run is the engine saying it could not reach the model. Anything else
 * is left as it was. Run again, it finds nothing: what it changed no longer
 * matches.
 */

/** How a run judged as delivering nothing reads, when it took no step. */
export const POSTED_NOTHING = "It was written to post with notify, and posted nothing.";

/** The reply lands a moment after the run's row is closed. */
const REPLY_SLACK_MS = 10_000;

interface Message {
  role: string;
  at?: number;
  content: unknown;
}

export interface ReclassifyDeps {
  db: Db;
  /** The conversation a job's turns run in, by job id; undefined for a job that is gone. */
  threadOf: (jobId: number) => string | undefined;
  /** A conversation's transcript. */
  transcript: (conversationId: string) => readonly Message[];
  /** The health monitor's streaks, set again from the runs once these are put right. */
  health: { failing: () => { key: string; streak: number }[]; restate: (key: string, streak: number) => void };
}

/** A past run that never reached the model: its row, its job, and what the engine said. */
export interface UnreachableRun {
  runId: number;
  jobId: number;
  said: string;
}

interface RunRow {
  id: number;
  ref: string;
  started_at: number;
  finished_at: number;
}

/** The past runs that match the signature, without changing anything. */
export function findUnreachableRuns(deps: Omit<ReclassifyDeps, "health">): UnreachableRun[] {
  const { db } = deps;
  const candidates = db
    .prepare(`SELECT id, ref, started_at, finished_at FROM runs_log WHERE kind = 'cron' AND status = 'error' AND error = ? AND finished_at IS NOT NULL ORDER BY id`)
    .all(POSTED_NOTHING) as RunRow[];
  const turns = db.prepare(`SELECT id FROM runs_log WHERE kind = 'chat' AND ref = ? AND started_at >= ? AND started_at <= ?`);
  const calls = db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE turn_id = ?`);
  const transcripts = new Map<string, readonly Message[]>();
  const found: UnreachableRun[] = [];
  for (const run of candidates) {
    const jobId = Number(run.ref);
    const thread = Number.isInteger(jobId) ? deps.threadOf(jobId) : undefined;
    if (!thread) continue;
    const turnIds = (turns.all(thread, run.started_at, run.finished_at) as { id: number }[]).map((t) => String(t.id));
    if (turnIds.length === 0) continue;
    if (turnIds.some((id) => (calls.get(id) as { n: number }).n > 0)) continue;
    if (!transcripts.has(thread)) transcripts.set(thread, deps.transcript(thread));
    const said = replyDuring(transcripts.get(thread)!, run.started_at, run.finished_at + REPLY_SLACK_MS);
    if (said !== undefined && unreachableReply(said, 0)) found.push({ runId: run.id, jobId, said });
  }
  return found;
}

/**
 * Record the matching runs as skipped, and set each affected job's health
 * streak from its runs as they now read: forgotten when no failure is
 * left at the end, silently. Idempotent.
 */
export function reclassifyUnreachableRuns(deps: ReclassifyDeps): UnreachableRun[] {
  const found = findUnreachableRuns(deps);
  if (found.length === 0) return found;
  const mark = deps.db.prepare(`UPDATE runs_log SET status = 'skipped', error = ? WHERE id = ? AND status = 'error'`);
  deps.db.transaction(() => {
    for (const run of found) mark.run(`${UNREACHABLE_REASON}: ${run.said}`, run.runId);
  })();
  const streaks = new Map(deps.health.failing().map((f) => [f.key, f.streak]));
  for (const jobId of new Set(found.map((r) => r.jobId))) {
    const key = `cron:${jobId}`;
    const current = streaks.get(key);
    if (current === undefined) continue;
    deps.health.restate(key, Math.min(current, trailingFailures(deps.db, jobId)));
  }
  return found;
}

/** A job's failed runs in a row, newest first; runs that were skipped are passed over. */
function trailingFailures(db: Db, jobId: number): number {
  const rows = db
    .prepare(`SELECT status FROM runs_log WHERE kind = 'cron' AND ref = ? AND status NOT IN ('skipped', 'running') ORDER BY id DESC LIMIT 1000`)
    .all(String(jobId)) as { status: string }[];
  const firstOther = rows.findIndex((r) => r.status !== "error");
  return firstOther === -1 ? rows.length : firstOther;
}

/** The text of the last reply in a transcript said between two times. */
function replyDuring(messages: readonly Message[], from: number, to: number): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== "assistant" || m.at === undefined || m.at < from || m.at > to) continue;
    const blocks = Array.isArray(m.content) ? (m.content as { type?: string; text?: string }[]) : [];
    const text = blocks.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text!).join("\n").trim();
    if (text) return text;
  }
  return undefined;
}
