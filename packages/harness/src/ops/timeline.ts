import { stepLine, toolWords } from "@kos/shared";

import type { SkippedHold } from "../kernel/caller.js";
import type { Db } from "../store/db.js";
import { TALLY_BUCKET_MS, type RunRecord, type RunStatus } from "./runs.js";

/**
 * Runs as the owner reads them: one row each, the runs it held and its
 * steps inside it, never interleaved with another run's.
 *
 * A step is tied to its run by the run id the audit keeps on each call. A
 * call kept without one (a run from before run ids, a call a page made in a
 * chat while a turn ran there) is a step of the run whose thread and window
 * hold it. A call no run holds (the owner's own acts on the dashboard, an
 * approved ask from before asks kept their run, KOS's own upkeep) is listed
 * outside a run, by when and by who started it, so the audit has nothing
 * the timeline does not show.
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
  /** The calls no run holds, over the page's stretch of time. */
  loose: LooseBucket[];
  /** Where that stretch starts: the next page's calls outside a run are below it. */
  looseFrom: number;
  /** How many runs a filtered page read for what it holds. */
  scanned?: number;
  /** It stopped at its cap or its time with fewer than a page kept and more of the log left: older ones are a press away. */
  stopped?: true;
  /** A search read some runs without all their steps (one run's steps past the cap): a match there may be missed. */
  stepsCut?: true;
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
  /** The ask whose yes ran it, when one did. */
  approvalId?: number;
  /** The chat it was made in, when it was. */
  conversationId?: string;
  /** The copy the ask whose yes ran it was asked again as: waiting, or said yes to. */
  askedAgain?: number;
  /** The ask whose yes ran it is no longer on record: nothing to ask again. */
  askGone?: true;
  /** How many of its steps on a screen would have asked, had Whole screen not been on. */
  wouldAsk?: number;
  createdAt: number;
}

export const TIMELINE_PAGE = 100;
/** The longest stretch the calls outside a run are read over at once, and how far the last page reaches before its oldest run. */
export const LOOSE_SPAN_MS = 31 * 86_400_000;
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

/** A run's window: the calls of its thread with no run id, made while it ran, are its steps too (a run from before run ids, a call a page made in the chat while a turn ran). */
interface Window {
  root: number;
  id: number;
  c: string;
  from: number;
  to: number;
}

/** The thread a run's calls are in: a chat run's own, a schedule's run's `cron:<id>`. */
const threadOf = (r: RunRecord): string | null => (r.kind === "chat" ? r.ref : r.kind === "cron" && r.ref ? `cron:${r.ref}` : null);

const windowOf = (root: number, r: RunRecord, now: number): Window | null => {
  const c = threadOf(r);
  return c ? { root, id: r.id, c, from: r.startedAt, to: r.finishedAt ?? now } : null;
};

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

const STEP_COLUMNS = `a.id, a.tool, a.args, a.is_error, substr(a.result, 1, ${STEP_ERROR_MAX * 2}) AS result, a.created_at, a.approval_id, a.conversation_id, a.skipped`;
/** How many of a thread's newest runs before a call are looked at to place it: a run further back holding it is rare, and its call is then listed outside a run, never lost. */
export const OWNER_LOOK = 4;

/** A thread's newest runs of one kind to start at or before the call. */
const newest = (kind: string, ref: string, guard = "1"): string => `SELECT * FROM (SELECT r.id, r.started_at, r.finished_at FROM runs_log r
    WHERE ${guard} AND r.kind = '${kind}' AND r.ref = ${ref} AND r.started_at <= a.created_at ORDER BY r.started_at DESC LIMIT ${OWNER_LOOK})`;
/**
 * The one run a call kept with no run id belongs to: the newest run in its
 * thread (a chat's, a schedule's `cron:<id>`) whose window, [start, end),
 * holds it. Every such call has one owner or none, so no call is listed
 * twice, and both the runs' steps and the calls outside a run read this.
 */
const OWNER = `(SELECT o.id FROM (${newest("chat", "a.conversation_id")} UNION ALL ${newest("cron", "substr(a.conversation_id, 6)", "a.conversation_id GLOB 'cron:*'")}) o
  WHERE COALESCE(o.finished_at, @now) > a.created_at ORDER BY o.started_at DESC, o.id DESC LIMIT 1)`;

/** The calls kept with these runs' ids, each with the run at the top it belongs to. */
const IN_RUNS = `SELECT json_extract(m.value, '$.root') AS root, a.run_id AS run_id, ${STEP_COLUMNS}
  FROM json_each(@ids) m JOIN audit_log a ON a.run_id = json_extract(m.value, '$.id')`;
/** The calls with no run id each window's run owns, the run beside each. */
const IN_WINDOWS = `SELECT json_extract(w.value, '$.root') AS root, json_extract(w.value, '$.id') AS run_id, ${STEP_COLUMNS}
  FROM json_each(@windows) w JOIN audit_log a
    ON a.run_id IS NULL AND a.conversation_id = json_extract(w.value, '$.c')
   AND a.created_at >= json_extract(w.value, '$.from') AND a.created_at < json_extract(w.value, '$.to')
   AND ${OWNER} = json_extract(w.value, '$.id')`;

/** What IN_RUNS and IN_WINDOWS read, for runs under their roots. */
function members(groups: readonly { root: number; runs: readonly RunRecord[] }[], now: number): { ids: string; windows: string; now: number } {
  const ids = groups.flatMap((g) => g.runs.map((r) => ({ root: g.root, id: r.id })));
  const windows = groups.flatMap((g) => g.runs.map((r) => windowOf(g.root, r, now)).filter((w): w is Window => w !== null));
  return { ids: JSON.stringify(ids), windows: JSON.stringify(windows), now };
}

/** Steps and failed steps under each root, every call counted once however many of its runs' windows hold it. */
function tallies(db: Db, groups: readonly { root: number; runs: readonly RunRecord[] }[], now: number): Map<number, { n: number; f: number }> {
  const out = new Map<number, { n: number; f: number }>();
  if (groups.length === 0) return out;
  const rows = db
    .prepare(
      `SELECT root, COUNT(*) AS n, COALESCE(SUM(is_error), 0) AS f FROM (
         SELECT root, id, is_error FROM (${IN_RUNS}) UNION SELECT root, id, is_error FROM (${IN_WINDOWS})
       ) GROUP BY root`,
    )
    .all(members(groups, now)) as { root: number; n: number; f: number }[];
  for (const t of rows) out.set(t.root, { n: t.n, f: t.f });
  return out;
}

/** These top-level runs with the runs they held and their steps counted. */
function assemble(db: Db, top: readonly RunRecord[], now: number): TimelineRun[] {
  const inner = innerOf(db, top.map((r) => r.id));
  const counts = tallies(db, top.map((r) => ({ root: r.id, runs: [r, ...(inner.get(r.id) ?? [])] })), now);
  return top.map((r) => ({ ...r, inner: inner.get(r.id) ?? [], steps: counts.get(r.id)?.n ?? 0, failedSteps: counts.get(r.id)?.f ?? 0 }));
}

/** Who started a call that is no run's step: the owner from the dashboard, a yes to an ask, or KOS itself. */
export type LooseOrigin = "you" | "approval" | "kos";

const ORIGINS: readonly LooseOrigin[] = ["you", "approval", "kos"];
export const isLooseOrigin = (v: unknown): v is LooseOrigin => ORIGINS.includes(v as LooseOrigin);

/** Calls outside any run in one quarter hour, by who started them. */
export interface LooseBucket {
  /** The quarter hour's start, epoch ms. */
  at: number;
  origin: LooseOrigin;
  n: number;
  failed: number;
  /** When the last of them was made. */
  last: number;
}

const ORIGIN = `CASE WHEN a.approval_id IS NOT NULL THEN 'approval' WHEN a.user_id IS NOT NULL THEN 'you' ELSE 'kos' END`;
/** The calls no run holds, made in [from, to). */
const LOOSE = `FROM audit_log a WHERE a.run_id IS NULL AND a.created_at >= @from AND a.created_at < @to AND (${OWNER}) IS NULL`;

/** Calls outside any run in [from, to), by quarter hour and who started them, newest first. */
export function looseBuckets(db: Db, from: number, to: number, now: number = Date.now()): LooseBucket[] {
  return db
    .prepare(
      `SELECT (a.created_at / ${TALLY_BUCKET_MS}) * ${TALLY_BUCKET_MS} AS at, ${ORIGIN} AS origin, COUNT(*) AS n, COALESCE(SUM(a.is_error), 0) AS failed, MAX(a.created_at) AS last
       ${LOOSE} GROUP BY at, origin ORDER BY at DESC, origin`,
    )
    .all({ from, to, now }) as LooseBucket[];
}

/** Which runs a page keeps: a run, the runs it held, and its steps in words when the test needs them. */
export type RunTest = (run: RunRecord, inner: readonly RunRecord[], steps: () => readonly string[]) => boolean;

export interface TimelineOptions {
  before?: number;
  limit?: number;
  /** Where the calls outside any run start, when an older page already holds those below it. */
  looseFrom?: number;
  /** Keep only the runs this passes (a filter, a project, words searched for); the page reads on until it has enough or the log ends. */
  keep?: RunTest;
  /** At most this many runs read for one page (a search's is smaller), and for no longer than `budgetMs`. */
  scanMax?: number;
  budgetMs?: number;
  now?: number;
}

/** How many runs one page reads through at most, looking for ones a filter keeps; the next page reads on from there. */
export const SCAN_MAX = 20_000;
/** A search reads steps, so it reads fewer runs a page, and for a short time: what it did not reach, the next page does. */
export const SEARCH_SCAN_MAX = 2_000;
export const SEARCH_BUDGET_MS = 200;
const SCAN_CHUNK = 500;
/** A search's chunk: fewer runs at once, so its clock is looked at often. */
const SEARCH_CHUNK = 100;

/** How much of a step's arguments a search reads: enough for a path, an address or a query, never a whole file written. */
const STEP_ARGS_SEARCHED = 500;
/** The most step rows a search reads for one chunk of runs: a run with thousands of steps cannot hold it up. */
const STEP_ROWS_SEARCHED = 2_000;

/** Each of these runs' steps as a search reads them, its inner runs' too, under the run: its words, and the start of its arguments as stored, unparsed. */
function stepWordsOf(db: Db, runs: readonly RunRecord[], inner: ReadonlyMap<number, RunRecord[]>): { words: Map<number, string[]>; cut: boolean } {
  const root = new Map<number, number>();
  for (const r of runs) {
    root.set(r.id, r.id);
    for (const i of inner.get(r.id) ?? []) root.set(i.id, r.id);
  }
  const rows = db
    .prepare(`SELECT run_id, tool, substr(args, 1, ${STEP_ARGS_SEARCHED}) AS args FROM audit_log WHERE run_id IN (SELECT value FROM json_each(?)) ORDER BY run_id DESC, id DESC LIMIT ${STEP_ROWS_SEARCHED + 1}`)
    .all(JSON.stringify([...root.keys()])) as { run_id: number; tool: string; args: string }[];
  // The newest runs' steps first: past the cap it is the oldest of the chunk whose steps go unread, and the page says so.
  const out = new Map<number, string[]>();
  for (const row of rows.slice(0, STEP_ROWS_SEARCHED)) {
    const at = root.get(row.run_id)!;
    out.set(at, [...(out.get(at) ?? []), `${toolWords(row.tool)} ${row.args}`]);
  }
  return { words: out, cut: rows.length > STEP_ROWS_SEARCHED };
}

/**
 * Runs that ran on their own, newest first, a page at a time, each with
 * the runs it held and its steps counted; and the calls no run holds over
 * the same stretch of time, so nothing in the audit goes unseen. With
 * `keep`, a page is the runs it keeps, read on through the log until there
 * are enough, so every next page adds matches.
 */
export function timeline(db: Db, opts: TimelineOptions = {}): TimelinePage {
  const limit = Math.max(1, Math.min(opts.limit ?? TIMELINE_PAGE, 200));
  const now = opts.now ?? Date.now();
  const read = db.prepare(`SELECT * FROM runs_log WHERE parent_id IS NULL AND id < ? ORDER BY id DESC LIMIT ?`);
  const kept: RunRecord[] = [];
  let cursor = opts.before ?? Number.MAX_SAFE_INTEGER;
  let last: RunRecord | undefined;
  let scanned = 0;
  /** A search's step cap left some runs' steps unread. */
  let cut = false;
  const cap = opts.scanMax ?? SCAN_MAX;
  const until = opts.budgetMs !== undefined ? Date.now() + opts.budgetMs : Number.POSITIVE_INFINITY;
  while (kept.length < limit && scanned < cap && Date.now() < until) {
    const rows = (read.all(cursor, !opts.keep ? limit : opts.budgetMs !== undefined ? SEARCH_CHUNK : SCAN_CHUNK) as RunRow[]).map(toRun);
    if (rows.length === 0) break;
    const inner = opts.keep ? innerOf(db, rows.map((r) => r.id)) : new Map<number, RunRecord[]>();
    let words: { words: Map<number, string[]>; cut: boolean } | undefined;
    for (const run of rows) {
      // Out of time part way through a chunk: stop at the run before, so the next page starts there.
      if (Date.now() >= until) break;
      scanned += 1;
      cursor = run.id;
      last = run;
      if (!opts.keep || opts.keep(run, inner.get(run.id) ?? [], () => {
        words ??= stepWordsOf(db, rows, inner);
        cut ||= words.cut;
        return words.words.get(run.id) ?? [];
      })) kept.push(run);
      if (kept.length === limit || scanned >= cap) break;
    }
  }
  const more = last !== undefined && db.prepare(`SELECT 1 FROM runs_log WHERE parent_id IS NULL AND id < ? LIMIT 1`).get(cursor) !== undefined;
  // The page's stretch of time, from the oldest run it read to where the page before began, on whole quarter hours: a quarter
  // hour's calls are all on one page, so a row's count and the list it opens agree. The last page reaches a month before its oldest run.
  const align = (at: number): number => Math.floor(at / TALLY_BUCKET_MS) * TALLY_BUCKET_MS;
  const ceiling = opts.before !== undefined ? align((db.prepare(`SELECT started_at FROM runs_log WHERE id = ?`).get(opts.before) as { started_at: number } | undefined)?.started_at ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
  const oldest = last?.startedAt ?? now;
  const floor = opts.looseFrom ?? (more ? align(oldest) : Math.max(0, align(oldest - LOOSE_SPAN_MS)));
  // A filtered page says how far it read, and when it stopped short of a page with more left, so what is older is a press away.
  const stopped = opts.keep !== undefined && more && kept.length < limit;
  return { runs: assemble(db, kept, now), before: more ? cursor : null, loose: looseBuckets(db, floor, ceiling, now), looseFrom: floor, ...(opts.keep ? { scanned } : {}), ...(stopped ? { stopped: true as const } : {}), ...(cut ? { stepsCut: true as const } : {}) };
}

/** These runs as the timeline has them, to read again the ones still going. Missing ids are left out. */
export function timelineRuns(db: Db, ids: readonly number[], now: number = Date.now()): TimelineRun[] {
  if (ids.length === 0) return [];
  const rows = db.prepare(`SELECT * FROM runs_log WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id DESC`).all(JSON.stringify(ids)) as RunRow[];
  return assemble(db, rows.map(toRun), now);
}

interface StepRow {
  id: number;
  run_id: number | null;
  tool: string;
  args: string;
  is_error: number;
  result: string;
  created_at: number;
  approval_id: number | null;
  conversation_id: string | null;
  skipped: string | null;
}

const toStep = (s: StepRow): TimelineStep => {
  const line = stepLine(s.tool, s.args);
  const error = s.is_error === 1 ? s.result.replace(/\s+/g, " ").trim() : "";
  const wouldAsk = new Set(s.skipped ? (JSON.parse(s.skipped) as SkippedHold[]).filter((k) => !k.unjudged).map((k) => k.step) : []).size;
  return {
    id: s.id,
    runId: s.run_id,
    title: line.title,
    ...(line.detail ? { detail: line.detail } : {}),
    isError: s.is_error === 1,
    ...(error ? { error: error.length > STEP_ERROR_MAX ? `${error.slice(0, STEP_ERROR_MAX - 1)}…` : error } : {}),
    ...(s.approval_id !== null ? { approvalId: s.approval_id } : {}),
    ...(s.conversation_id !== null ? { conversationId: s.conversation_id } : {}),
    ...(wouldAsk > 0 ? { wouldAsk } : {}),
    createdAt: s.created_at,
  };
};

/** Steps as a list reads them, oldest first: `limit` of them and how many in all. */
function readSteps(db: Db, union: string, params: Record<string, unknown>, limit: number): { steps: TimelineStep[]; total: number } {
  const total = (db.prepare(`SELECT COUNT(DISTINCT id) AS n FROM (${union})`).get(params) as { n: number }).n;
  // One row a call: a call kept with one inner run's id and owned by none is listed once.
  const steps = db.prepare(`SELECT id, MIN(run_id) AS run_id, tool, args, is_error, result, created_at, approval_id, conversation_id, skipped FROM (${union}) GROUP BY id ORDER BY id LIMIT @limit`).all({ ...params, limit }) as StepRow[];
  return { steps: steps.map(toStep), total };
}

/**
 * One run's steps and its inner runs', oldest first, at most `limit` of
 * them, with how many there are in all. Undefined for no such run.
 */
export function runSteps(db: Db, id: number, opts: { limit?: number; now?: number } = {}): { run: RunRecord; steps: TimelineStep[]; total: number } | undefined {
  const row = db.prepare(`SELECT * FROM runs_log WHERE id = ?`).get(id) as RunRow | undefined;
  if (!row) return undefined;
  const run = toRun(row);
  const limit = Math.max(1, Math.min(opts.limit ?? STEPS_MAX, STEPS_MAX));
  const params = members([{ root: id, runs: [run, ...(innerOf(db, [id]).get(id) ?? [])] }], opts.now ?? Date.now());
  return { run, ...readSteps(db, `${IN_RUNS} UNION ALL ${IN_WINDOWS}`, params, limit) };
}

/** The calls outside any run in [from, to) that one origin started, oldest first. */
export function looseSteps(db: Db, opts: { from: number; to: number; origin: LooseOrigin; limit?: number; now?: number }): { steps: TimelineStep[]; total: number } {
  const limit = Math.max(1, Math.min(opts.limit ?? STEPS_MAX, STEPS_MAX));
  const named = { from: opts.from, to: opts.to, now: opts.now ?? Date.now(), origin: opts.origin };
  const union = `SELECT NULL AS run_id, ${STEP_COLUMNS} ${LOOSE} AND ${ORIGIN} = @origin`;
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM (${union})`).get(named) as { n: number }).n;
  const steps = db.prepare(`${union} ORDER BY a.id LIMIT @limit`).all({ ...named, limit }) as StepRow[];
  return { steps: steps.map(toStep), total };
}
