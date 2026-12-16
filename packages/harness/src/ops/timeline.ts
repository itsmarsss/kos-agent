import { stepLine } from "@kos/shared";

import type { Db } from "../store/db.js";
import { FAILED_RUNS, type RunRecord, type RunStatus } from "./runs.js";

/**
 * Runs as the owner reads them: one row each, the runs it held and its
 * steps inside it, never interleaved with another run's.
 *
 * A step is tied to its run by the run id the audit keeps on each call. A
 * run from before that was kept finds its steps by its chat and its window:
 * the calls of that chat with no run id, made while it ran.
 */

/** A run with the runs inside it and how many steps they took between them. */
export interface TimelineRun extends RunRecord {
  inner: RunRecord[];
  steps: number;
  failedSteps: number;
}

export interface TimelinePage {
  runs: TimelineRun[];
  /** Where the next page starts (pass as `before`); null once there is no more. */
  before: number | null;
}

/** One step as a list says it: what it did and to what, in words, never its arguments. */
export interface TimelineStep {
  id: number;
  runId: number | null;
  title: string;
  detail?: string;
  isError: boolean;
  /** What went wrong, cut to a line's worth: the whole is the call's own. */
  error?: string;
  createdAt: number;
}

export const TIMELINE_PAGE = 50;
export const STEPS_MAX = 200;
/** How much of a failed step's text a list carries. */
export const STEP_ERROR_MAX = 300;

interface RunRow {
  id: number;
  kind: string;
  ref: string | null;
  status: string;
  error: string | null;
  started_at: number;
  finished_at: number | null;
  duration_ms: number | null;
  parent_id: number | null;
}

const toRun = (r: RunRow): RunRecord => ({
  id: r.id,
  kind: r.kind,
  ref: r.ref,
  status: r.status as RunStatus,
  error: r.error,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  durationMs: r.duration_ms,
  parentId: r.parent_id,
});

/** A chat run's window, for the calls of its chat that carry no run id. */
interface Window {
  id: number;
  c: string;
  from: number;
  to: number;
}

const windowOf = (r: RunRecord, now: number): Window | null => (r.kind === "chat" && r.ref ? { id: r.id, c: r.ref, from: r.startedAt, to: r.finishedAt ?? now } : null);

/** Every run inside these, however deep, with the run at the top it belongs to. */
function innerOf(db: Db, roots: readonly number[]): Map<number, RunRecord[]> {
  const out = new Map<number, RunRecord[]>();
  if (roots.length === 0) return out;
  const rows = db
    .prepare(
      `WITH RECURSIVE d(id, root) AS (
         SELECT id, parent_id FROM runs_log WHERE parent_id IN (SELECT value FROM json_each(?))
         UNION ALL SELECT r.id, d.root FROM runs_log r JOIN d ON r.parent_id = d.id
       )
       SELECT r.*, d.root AS root FROM d JOIN runs_log r ON r.id = d.id ORDER BY r.id`,
    )
    .all(JSON.stringify(roots)) as (RunRow & { root: number })[];
  for (const row of rows) out.set(row.root, [...(out.get(row.root) ?? []), toRun(row)]);
  return out;
}

/** The calls kept with these run ids, as one select over audit_log's columns. */
const TAGGED = `SELECT id, run_id, tool, args, is_error, substr(result, 1, ${STEP_ERROR_MAX * 2}) AS result, created_at FROM audit_log WHERE run_id IN (SELECT value FROM json_each(?))`;
/** The calls with no run id in each window's chat and time, the window's run id beside each. */
const WINDOWED = `SELECT a.id, json_extract(w.value, '$.id') AS run_id, a.tool, a.args, a.is_error, substr(a.result, 1, ${STEP_ERROR_MAX * 2}) AS result, a.created_at
  FROM json_each(?) w JOIN audit_log a
    ON a.run_id IS NULL AND a.conversation_id = json_extract(w.value, '$.c')
   AND a.created_at >= json_extract(w.value, '$.from') AND a.created_at <= json_extract(w.value, '$.to')`;

/** Which of these runs have steps kept by their id, and the windows of the chat runs that have none. */
function split(db: Db, runs: readonly RunRecord[], now: number): { tagged: Map<number, { n: number; f: number }>; windows: Window[] } {
  const tagged = new Map<number, { n: number; f: number }>();
  if (runs.length === 0) return { tagged, windows: [] };
  const rows = db
    .prepare(`SELECT run_id AS id, COUNT(*) AS n, COALESCE(SUM(is_error), 0) AS f FROM audit_log WHERE run_id IN (SELECT value FROM json_each(?)) GROUP BY run_id`)
    .all(JSON.stringify(runs.map((r) => r.id))) as { id: number; n: number; f: number }[];
  for (const t of rows) tagged.set(t.id, { n: t.n, f: t.f });
  const windows = runs.filter((r) => !tagged.has(r.id)).map((r) => windowOf(r, now)).filter((w): w is Window => w !== null);
  return { tagged, windows };
}

/** Steps and failed steps by run: by run id, and for a chat run with none so kept, by its chat and window. */
function tallies(db: Db, runs: readonly RunRecord[], now: number): Map<number, { n: number; f: number }> {
  const { tagged: out, windows } = split(db, runs, now);
  if (windows.length > 0) {
    const rows = db
      .prepare(`SELECT run_id AS id, COUNT(*) AS n, COALESCE(SUM(is_error), 0) AS f FROM (${WINDOWED}) GROUP BY run_id`)
      .all(JSON.stringify(windows)) as { id: number; n: number; f: number }[];
    for (const t of rows) out.set(t.id, { n: t.n, f: t.f });
  }
  return out;
}

/**
 * Runs that ran on their own, newest first, a page at a time, each with
 * the runs it held and its steps counted. `failed` keeps those that did
 * not do what they were for.
 */
export function timeline(db: Db, opts: { before?: number; limit?: number; failed?: boolean; now?: number } = {}): TimelinePage {
  const limit = Math.max(1, Math.min(opts.limit ?? TIMELINE_PAGE, 200));
  const now = opts.now ?? Date.now();
  const rows = db
    .prepare(
      `SELECT * FROM runs_log WHERE parent_id IS NULL AND id < ?${opts.failed ? ` AND status IN (SELECT value FROM json_each(?))` : ""} ORDER BY id DESC LIMIT ?`,
    )
    .all(...[opts.before ?? Number.MAX_SAFE_INTEGER, ...(opts.failed ? [JSON.stringify(FAILED_RUNS)] : []), limit + 1]) as RunRow[];
  const top = rows.slice(0, limit).map(toRun);
  const inner = innerOf(db, top.map((r) => r.id));
  const counts = tallies(db, [...top, ...[...inner.values()].flat()], now);
  const runs = top.map((r): TimelineRun => {
    const held = inner.get(r.id) ?? [];
    let steps = 0;
    let failedSteps = 0;
    for (const each of [r, ...held]) {
      const t = counts.get(each.id);
      steps += t?.n ?? 0;
      failedSteps += t?.f ?? 0;
    }
    return { ...r, inner: held, steps, failedSteps };
  });
  return { runs, before: rows.length > limit ? top[top.length - 1]!.id : null };
}

interface StepRow {
  id: number;
  run_id: number | null;
  tool: string;
  args: string;
  is_error: number;
  result: string;
  created_at: number;
}

const toStep = (s: StepRow): TimelineStep => {
  const line = stepLine(s.tool, s.args);
  const error = s.is_error === 1 ? s.result.replace(/\s+/g, " ").trim() : "";
  return {
    id: s.id,
    runId: s.run_id,
    title: line.title,
    ...(line.detail ? { detail: line.detail } : {}),
    isError: s.is_error === 1,
    ...(error ? { error: error.length > STEP_ERROR_MAX ? `${error.slice(0, STEP_ERROR_MAX - 1)}…` : error } : {}),
    createdAt: s.created_at,
  };
};

/**
 * One run's steps and its inner runs', oldest first, at most `limit` of
 * them, with how many there are in all. Undefined for no such run.
 */
export function runSteps(db: Db, id: number, opts: { limit?: number; now?: number } = {}): { run: RunRecord; steps: TimelineStep[]; total: number } | undefined {
  const row = db.prepare(`SELECT * FROM runs_log WHERE id = ?`).get(id) as RunRow | undefined;
  if (!row) return undefined;
  const run = toRun(row);
  const limit = Math.max(1, Math.min(opts.limit ?? STEPS_MAX, STEPS_MAX));
  const all = [run, ...(innerOf(db, [id]).get(id) ?? [])];
  const { windows } = split(db, all, opts.now ?? Date.now());
  // UNION, not UNION ALL: two windows of one chat may hold the same call.
  const union = `${TAGGED} UNION ${WINDOWED}`;
  const params = [JSON.stringify(all.map((r) => r.id)), JSON.stringify(windows)];
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM (${union})`).get(...params) as { n: number }).n;
  const steps = db.prepare(`SELECT * FROM (${union}) ORDER BY id LIMIT ?`).all(...params, limit) as StepRow[];
  return { run, steps: steps.map(toStep), total };
}
