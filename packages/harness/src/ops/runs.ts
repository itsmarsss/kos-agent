import type { Db } from "../store/db.js";

/**
 * "partial": it ran to its end, but some of its steps failed; `error` says how many.
 * "interrupted": KOS stopped under it, so it never reached an end; `error` says why.
 */
export type RunStatus = "running" | "ok" | "partial" | "error" | "skipped" | "interrupted";

/** The statuses that say a run did not do what it was for. */
export const FAILED_RUNS: readonly RunStatus[] = ["error", "interrupted"];

export interface RunRecord {
  id: number;
  kind: string;
  ref: string | null;
  status: RunStatus;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
  durationMs: number | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs_log (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  ref TEXT,
  status TEXT NOT NULL,
  error TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  duration_ms INTEGER
);
CREATE INDEX IF NOT EXISTS runs_log_kind_started ON runs_log (kind, started_at);
CREATE INDEX IF NOT EXISTS runs_log_kind_ref ON runs_log (kind, ref, id);
`;

/** A tally's bucket: fifteen minutes, so every zone's days (offsets of whole quarter hours) are whole buckets. */
export const TALLY_BUCKET_MS = 15 * 60_000;

/** How many runs of one ref ended one way in one bucket. */
export interface RunTallyRow {
  ref: string | null;
  status: RunStatus;
  /** The bucket's start, epoch ms. */
  at: number;
  n: number;
}

/** Runs of one ref started in one window. */
export interface RunWindow {
  ref: string;
  from: number;
  to: number;
}

interface Row {
  id: number;
  kind: string;
  ref: string | null;
  status: string;
  error: string | null;
  started_at: number;
  finished_at: number | null;
  duration_ms: number | null;
}

function toRecord(row: Row): RunRecord {
  return {
    id: row.id,
    kind: row.kind,
    ref: row.ref,
    status: row.status as RunStatus,
    error: row.error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs: row.duration_ms,
  };
}

/**
 * Append-only log of every cron/job run with status, error, and timing. start()
 * opens a row; finish() closes it with the outcome and duration, so silent
 * failures are visible.
 */
export class RunsLog {
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(SCHEMA);
  }

  start(kind: string, ref: string | null = null): number {
    const info = this.db
      .prepare(
        `INSERT INTO runs_log (kind, ref, status, started_at) VALUES (?, ?, 'running', ?)`,
      )
      .run(kind, ref, this.now());
    return Number(info.lastInsertRowid);
  }

  finish(id: number, status: RunStatus, error: string | null = null): void {
    const row = this.db
      .prepare(`SELECT started_at FROM runs_log WHERE id = ?`)
      .get(id) as { started_at: number } | undefined;
    const finishedAt = this.now();
    const duration = row ? finishedAt - row.started_at : null;
    this.db
      .prepare(
        `UPDATE runs_log SET status = ?, error = ?, finished_at = ?, duration_ms = ? WHERE id = ?`,
      )
      .run(status, error, finishedAt, duration, id);
  }

  /**
   * Close every run still open as interrupted, and give them back.
   *
   * One host runs a workspace, so a row left running when it stops or
   * starts belongs to a process that can no longer finish it. Left open,
   * it read as running forever in Runs, and as nothing at all in the
   * failure count.
   */
  interruptRunning(why: string): RunRecord[] {
    const open = this.db.prepare(`SELECT id FROM runs_log WHERE status = 'running' ORDER BY id`).all() as { id: number }[];
    for (const { id } of open) this.finish(id, "interrupted", why);
    return open.map(({ id }) => this.get(id)).filter((r): r is RunRecord => r !== undefined);
  }

  get(id: number): RunRecord | undefined {
    const row = this.db.prepare(`SELECT * FROM runs_log WHERE id = ?`).get(id) as Row | undefined;
    return row ? toRecord(row) : undefined;
  }

  recent(limit = 50): RunRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM runs_log ORDER BY id DESC LIMIT ?`)
      .all(limit) as Row[];
    return rows.map(toRecord);
  }

  /** Every run started at or after `at`, oldest first: a window, however busy, read whole. */
  since(at: number): RunRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM runs_log WHERE started_at >= ? ORDER BY id`)
      .all(at) as Row[];
    return rows.map(toRecord);
  }

  /**
   * Runs of one kind started in [from, to), counted by ref, outcome and
   * quarter hour, leaving out the refs named: a calendar counts a busy day
   * without reading its rows.
   */
  tally(kind: string, from: number, to: number, without: readonly string[] = []): RunTallyRow[] {
    return this.db
      .prepare(
        `SELECT ref, status, (started_at / ${TALLY_BUCKET_MS}) * ${TALLY_BUCKET_MS} AS at, COUNT(*) AS n FROM runs_log WHERE kind = ? AND started_at >= ? AND started_at < ? AND (ref IS NULL OR ref NOT IN (SELECT value FROM json_each(?))) GROUP BY ref, status, at`,
      )
      .all(kind, from, to, JSON.stringify(without)) as RunTallyRow[];
  }

  /** Runs of one kind in [from, to) whose outcome is one of `statuses`, newest first, at most `limit`, leaving out the refs named. */
  withStatus(kind: string, from: number, to: number, statuses: readonly string[], limit: number, without: readonly string[] = []): RunRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM runs_log WHERE kind = ? AND started_at >= ? AND started_at < ? AND status IN (SELECT value FROM json_each(?)) AND (ref IS NULL OR ref NOT IN (SELECT value FROM json_each(?))) ORDER BY started_at DESC LIMIT ?`,
      )
      .all(kind, from, to, JSON.stringify(statuses), JSON.stringify(without), limit) as Row[];
    return rows.map(toRecord);
  }

  /** Runs of one kind in any of the windows (a ref over some hours), newest first, at most `limit`. */
  inWindows(kind: string, windows: readonly RunWindow[], limit: number): RunRecord[] {
    if (!windows.length) return [];
    const rows = this.db
      .prepare(
        `SELECT r.* FROM runs_log r JOIN json_each(?) w ON r.ref = json_extract(w.value, '$.ref') AND r.started_at >= json_extract(w.value, '$.from') AND r.started_at < json_extract(w.value, '$.to') WHERE r.kind = ? ORDER BY r.started_at DESC LIMIT ?`,
      )
      .all(JSON.stringify(windows), kind, limit) as Row[];
    return rows.map(toRecord);
  }

  /** The finished runs of one thing, newest first: a job's, by its id. */
  finishedFor(kind: string, ref: string, limit = 50): RunRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM runs_log WHERE kind = ? AND ref = ? AND status != 'running' ORDER BY id DESC LIMIT ?`)
      .all(kind, ref, limit) as Row[];
    return rows.map(toRecord);
  }

  /** How many times one thing has finished running, whatever the outcome. */
  countFinished(kind: string, ref: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS n FROM runs_log WHERE kind = ? AND ref = ? AND status != 'running'`)
      .get(kind, ref) as { n: number };
    return row.n;
  }

  /** The newest finished run of one kind: how the last of it went. */
  lastOf(kind: string): RunRecord | undefined {
    const row = this.db
      .prepare(`SELECT * FROM runs_log WHERE kind = ? AND status != 'running' ORDER BY id DESC LIMIT 1`)
      .get(kind) as Row | undefined;
    return row ? toRecord(row) : undefined;
  }

  failures(limit = 50): RunRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM runs_log WHERE status IN ('error', 'interrupted') ORDER BY id DESC LIMIT ?`)
      .all(limit) as Row[];
    return rows.map(toRecord);
  }
}
