import type { DecidedVia } from "@kos/shared";

import type { SecretsRegistry } from "../secrets/secrets.js";
import type { Db } from "../store/db.js";
import type { RiskTier } from "../risk/tiers.js";
import type { StepTally } from "./outcome.js";
import { ensureRunsSchema } from "./runs.js";
import { caller, ranIn, turn } from "../kernel/caller.js";

export interface AuditEntry {
  tool: string;
  args: Record<string, unknown>;
  result: string;
  isError: boolean;
  riskTier?: RiskTier;
  userId?: string;
  /** Who let a risky call run when the owner was not asked: "auto mode" for a chat set to Auto. */
  approvedBy?: string;
  /** Where the yes that let a risky call run came from (see DecidedVia): a surface, a rule, Auto. */
  decidedVia?: DecidedVia | null;
  /** The ask whose yes ran it, when there was one. */
  approvalId?: number;
  /** The conversation whose turn made the call; the calling turn's when not said. */
  conversationId?: string;
  /** The turn that made the call; the calling turn's when not said. */
  turnId?: string;
  /** The run the call is a step of; the calling work's when not said. */
  runId?: number;
}

export interface AuditRecord {
  id: number;
  tool: string;
  args: string;
  result: string;
  isError: boolean;
  riskTier: RiskTier | null;
  userId: string | null;
  approvedBy: string | null;
  /** Null for a safe call, and for a risky one from before this was kept. */
  decidedVia: DecidedVia | null;
  approvalId: number | null;
  conversationId: string | null;
  /** The run it is a step of; null for a call outside any run, and for one kept before runs were named. */
  runId: number | null;
  createdAt: number;
}

/** Calls in one hour, for a chart of how busy KOS has been. */
export interface HourCount {
  /** Start of the hour, epoch ms. */
  hour: number;
  calls: number;
  errors: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  tool TEXT NOT NULL,
  args TEXT NOT NULL,
  result TEXT NOT NULL,
  is_error INTEGER NOT NULL,
  risk_tier TEXT,
  user_id TEXT,
  created_at INTEGER NOT NULL
);
`;

interface Row {
  id: number;
  tool: string;
  args: string;
  result: string;
  is_error: number;
  risk_tier: string | null;
  user_id: string | null;
  approved_by: string | null;
  decided_via: string | null;
  approval_id: number | null;
  conversation_id: string | null;
  run_id?: number | null;
  created_at: number;
}

function toRecord(row: Row): AuditRecord {
  return {
    id: row.id,
    tool: row.tool,
    args: row.args,
    result: row.result,
    isError: row.is_error === 1,
    riskTier: row.risk_tier as RiskTier | null,
    userId: row.user_id,
    approvedBy: row.approved_by ?? null,
    decidedVia: row.decided_via ?? null,
    approvalId: row.approval_id ?? null,
    conversationId: row.conversation_id ?? null,
    runId: row.run_id ?? null,
    createdAt: row.created_at,
  };
}

/**
 * The audit table as this code reads and writes it: made when missing, and
 * an older one given the columns added since, in place, so its history keeps
 * its rows. Called by anything that reads the table without the log itself.
 */
export function ensureAuditSchema(db: Db): void {
  db.exec(SCHEMA);
  // Read first, so an open that needs nothing takes no write lock; when something is missing, the check again and the change
  // in one IMMEDIATE transaction, so two processes opening one workspace cannot both add a column.
  const have = (): Set<string> => new Set((db.prepare(`PRAGMA table_info(audit_log)`).all() as { name: string }[]).map((c) => c.name));
  const present = have();
  if (AUDIT_COLUMNS.every((c) => present.has(c))) return ensureAuditIndexes(db);
  db.transaction(() => {
    const columns = have();
    // Whose turn wrote a file is then known, not inferred.
    if (!columns.has("conversation_id")) db.exec(`ALTER TABLE audit_log ADD COLUMN conversation_id TEXT`);
    // Who let a risky call run unasked: Auto's own runs are then told apart.
    if (!columns.has("approved_by")) db.exec(`ALTER TABLE audit_log ADD COLUMN approved_by TEXT`);
    // Where the yes that let a risky call run came from, and the ask it answered.
    if (!columns.has("decided_via")) db.exec(`ALTER TABLE audit_log ADD COLUMN decided_via TEXT`);
    if (!columns.has("approval_id")) db.exec(`ALTER TABLE audit_log ADD COLUMN approval_id INTEGER`);
    // Which turn made a call: two turns of one chat (a scheduled run waiting on the owner, the next run) are then told apart.
    if (!columns.has("turn_id")) db.exec(`ALTER TABLE audit_log ADD COLUMN turn_id TEXT`);
    // The run each call is a step of, so a run's steps are read by its id and not guessed from its chat and time.
    if (!columns.has("run_id")) {
      db.exec(`ALTER TABLE audit_log ADD COLUMN run_id INTEGER`);
      // A turn's id has been its run's id since turns were kept, so those calls are named exactly; older ones stay null and are read by chat and time.
      db.exec(`UPDATE audit_log SET run_id = CAST(turn_id AS INTEGER) WHERE turn_id IS NOT NULL AND turn_id != '' AND turn_id NOT GLOB '*[^0-9]*'`);
    }
  }).immediate();
  ensureAuditIndexes(db);
}

/** The columns added since the table was first made, in the order they came. */
const AUDIT_COLUMNS = ["conversation_id", "approved_by", "decided_via", "approval_id", "turn_id", "run_id"] as const;

/** The hourly count's statement (`byHour`): read by `audit_log_at`, which the plan test holds it to. */
export const BY_HOUR_SQL = `SELECT (created_at / 3600000) * 3600000 AS hour,
                COUNT(*) AS calls,
                SUM(is_error) AS errors
         FROM audit_log WHERE created_at >= ?
         GROUP BY hour ORDER BY hour`;

/** One chat's calls since a time (`callsSince`): read by `audit_log_at` too, as an index by chat alone would be built over the whole log at an upgrade's first start. */
export const CALLS_SINCE_SQL = `SELECT * FROM audit_log WHERE created_at >= ? AND conversation_id = ? ORDER BY created_at, id`;

/** The run an ask's yes made (`approvedRun`): read for each step a chat left as an ask, by `audit_log_approval`. */
export const APPROVED_RUN_SQL = `SELECT result, is_error FROM audit_log WHERE approval_id = ? ORDER BY id DESC LIMIT 1`;

function ensureAuditIndexes(db: Db): void {
  db.exec(`CREATE INDEX IF NOT EXISTS audit_log_approval ON audit_log (approval_id) WHERE approval_id IS NOT NULL`);
  db.exec(`CREATE INDEX IF NOT EXISTS audit_log_run ON audit_log (run_id) WHERE run_id IS NOT NULL`);
  // Calls with no run, by chat and time (how a run from before run ids finds its steps), and by time alone (what ran outside any run).
  db.exec(`CREATE INDEX IF NOT EXISTS audit_log_unrun ON audit_log (conversation_id, created_at) WHERE run_id IS NULL`);
  db.exec(`CREATE INDEX IF NOT EXISTS audit_log_unrun_at ON audit_log (created_at) WHERE run_id IS NULL`);
  // Every call by time: the Overview counts the last day's by the hour every few seconds, and without this it read the whole log to do it.
  db.exec(`CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log (created_at)`);
}

/**
 * A notify call that names `quiet` at all: a quiet ending, or one refused.
 * Args that are not JSON (none should be) are no quiet ending.
 */
const QUIET_CALL = `(tool = 'notify' AND CASE WHEN json_valid(args) THEN coalesce(json_type(args, '$.quiet'), 'null') != 'null' ELSE 0 END)`;

/** One chat's calls after a mark, and only one turn's when it is named. */
function after(conversationId: string, afterId: number, turnId?: string): { where: string; params: (string | number)[] } {
  return turnId === undefined
    ? { where: `conversation_id = ? AND id > ?`, params: [conversationId, afterId] }
    : { where: `conversation_id = ? AND id > ? AND turn_id = ?`, params: [conversationId, afterId, turnId] };
}

/**
 * Append-only record of every tool call. Args and results are redacted through
 * the secrets registry before storage, so keys never leak into history.
 */
export class AuditLog {
  constructor(
    private readonly db: Db,
    private readonly secrets?: SecretsRegistry,
    private readonly now: () => number = Date.now,
  ) {
    ensureAuditSchema(this.db);
    ensureRunsSchema(this.db);
  }

  /**
   * The run the calling work is part of, while that run is still going: a
   * context a finished run left behind (a timer set up inside a turn) is no
   * run's, as a turn's parent is not.
   */
  callingRun(): number | null {
    const id = ranIn.getStore();
    if (id === undefined) return null;
    const row = this.db.prepare(`SELECT status FROM runs_log WHERE id = ?`).get(id) as { status: string } | undefined;
    return row?.status === "running" ? id : null;
  }

  private redact(text: string): string {
    return this.secrets ? this.secrets.redact(text) : text;
  }

  record(entry: AuditEntry): number {
    const args = this.redact(JSON.stringify(entry.args));
    const result = this.redact(entry.result);
    const info = this.db
      .prepare(
        `INSERT INTO audit_log (tool, args, result, is_error, risk_tier, user_id, approved_by, decided_via, approval_id, conversation_id, turn_id, run_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.tool,
        args,
        result,
        entry.isError ? 1 : 0,
        entry.riskTier ?? null,
        entry.userId ?? null,
        entry.approvedBy ?? null,
        entry.decidedVia ?? null,
        entry.approvalId ?? null,
        entry.conversationId ?? caller.getStore() ?? null,
        entry.turnId ?? turn.getStore() ?? null,
        entry.runId ?? this.callingRun(),
        this.now(),
      );
    return Number(info.lastInsertRowid);
  }

  /**
   * Tool calls that mention a project, newest first.
   *
   * A project's tables, pages and folders are all named after its slug, so
   * the slug appearing in a call's arguments is a good enough answer to
   * "what has been done to this thing". Matched with instr rather than LIKE:
   * a slug contains underscores, LIKE reads those as wildcards, and a pattern
   * that looks exact but is not has already caused one silent bug here.
   */
  touching(slug: string, limit = 20): AuditRecord[] {
    if (slug === "") return [];
    const rows = this.db
      .prepare(
        `SELECT * FROM audit_log
         WHERE instr(args, ?) > 0 OR instr(result, ?) > 0
         ORDER BY id DESC LIMIT ?`,
      )
      .all(slug, slug, limit) as Row[];
    return rows.map(toRecord);
  }

  /**
   * Calls whose tool or arguments hold `term`, newest first: the palette's
   * search of what KOS did. Any case for ASCII, as SQLite lowers only that;
   * instr rather than LIKE, for the reason `touching` gives.
   */
  search(term: string, limit = 20): AuditRecord[] {
    const needle = term.trim().toLowerCase();
    if (needle === "") return [];
    const rows = this.db
      .prepare(`SELECT * FROM audit_log WHERE instr(lower(tool), ?) > 0 OR instr(lower(args), ?) > 0 ORDER BY id DESC LIMIT ?`)
      .all(needle, needle, limit) as Row[];
    return rows.map(toRecord);
  }

  recent(limit = 50): AuditRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM audit_log ORDER BY id DESC LIMIT ?`)
      .all(limit) as Row[];
    return rows.map(toRecord);
  }

  /**
   * Calls per hour since a moment, oldest first. Only hours with a call come
   * back; a chart pads the quiet ones. `hour` is the start of the hour in ms.
   */
  byHour(since: number): HourCount[] {
    return this.db.prepare(BY_HOUR_SQL).all(since) as HourCount[];
  }

  /** Every call one chat made since a time, oldest first. */
  callsSince(conversationId: string, since: number): AuditRecord[] {
    return (this.db.prepare(CALLS_SINCE_SQL).all(since, conversationId) as Row[]).map(toRecord);
  }

  /** The newest call's id, 0 before any: a mark to count a run's own calls from. */
  lastId(): number {
    const row = this.db.prepare(`SELECT MAX(id) AS id FROM audit_log`).get() as { id: number | null };
    return row.id ?? 0;
  }

  /**
   * The calls one chat made after a mark, and the first that failed: one
   * run's steps, for its outcome; one turn's alone when it is named. A
   * refused quiet ending is named first only when nothing else failed: it
   * is the model's slip, which it may have put right, not the job's fault.
   */
  tally(conversationId: string, afterId: number, turnId?: string): StepTally {
    const { where, params } = after(conversationId, afterId, turnId);
    const row = this.db
      .prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(is_error), 0) AS failed FROM audit_log WHERE ${where}`)
      .get(...params) as { total: number; failed: number };
    const first = row.failed > 0
      ? (this.db
          .prepare(`SELECT tool, result FROM audit_log WHERE ${where} AND is_error = 1 ORDER BY ${QUIET_CALL}, id LIMIT 1`)
          .get(...params) as { tool: string; result: string })
      : undefined;
    return { total: row.total, failed: row.failed, firstError: first ? `${first.tool}: ${first.result}` : null };
  }

  /**
   * A chat's notify calls after a mark, one turn's alone when it is named:
   * the messages it delivered (ran and worked), the quiet endings it
   * declared, which posted nothing on purpose, and the quiet endings that
   * were refused (said with a message, or with no reason).
   */
  notified(conversationId: string, afterId: number, turnId?: string): { delivered: number; quiet: number; quietRefused: number } {
    const { where, params } = after(conversationId, afterId, turnId);
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(is_error = 0 AND NOT ${QUIET_CALL}), 0) AS delivered,
                COALESCE(SUM(is_error = 0 AND ${QUIET_CALL}), 0) AS quiet,
                COALESCE(SUM(is_error = 1 AND ${QUIET_CALL}), 0) AS quietRefused
         FROM audit_log WHERE ${where} AND tool = 'notify'`,
      )
      .get(...params) as { delivered: number; quiet: number; quietRefused: number };
    return row;
  }

  /** How the call an ask's yes ran went: its last audited run, none when it never ran. */
  approvedOutcome(approvalId: number): "failed" | "ok" | undefined {
    const run = this.approvedRun(approvalId);
    return run && (run.isError ? "failed" : "ok");
  }

  /** The call an ask's yes ran, as last audited: what it answered, and whether it failed; none when it never ran. */
  approvedRun(approvalId: number): { result: string; isError: boolean } | undefined {
    const row = this.db.prepare(APPROVED_RUN_SQL).get(approvalId) as { result: string | null; is_error: number } | undefined;
    return row && { result: row.result ?? "", isError: row.is_error === 1 };
  }

  /** One call in full, for a reader who opened it. */
  get(id: number): AuditRecord | undefined {
    const row = this.db
      .prepare(`SELECT * FROM audit_log WHERE id = ?`)
      .get(id) as Row | undefined;
    return row ? toRecord(row) : undefined;
  }
}
