import type { Escalation } from "./tiers.js";

/**
 * Reusable argument-escalation rules. Tools attach these so a safe-floor tool
 * (e.g. sql, http.fetch, files) escalates to risky when its arguments cross a
 * line the spec calls out: a write to a sensitive table, a fetch to a
 * non-allowlisted domain, a path outside the scratch area.
 */

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const SQL_WRITE_RE =
  /\b(insert|update|delete|drop|alter|create|replace|truncate)\b/i;

/** True if the SQL is a write/DDL statement rather than a pure read. */
export function isSqlWrite(sql: string): boolean {
  return SQL_WRITE_RE.test(sql);
}

const SQL_DESTRUCTIVE_RE = /\b(update|delete|replace|truncate|drop|alter)\b/i;

/**
 * True if the SQL changes or removes what is there. An INSERT only adds a
 * row to a table of the owner's own, so it runs; an UPDATE overwrites and a
 * DELETE removes, so those ask.
 */
export function isSqlDestructive(sql: string): boolean {
  return SQL_DESTRUCTIVE_RE.test(sql);
}

/** Escalate a sql write that touches any table flagged sensitive. */
export function sqlWriteEscalation(sensitiveTables: string[]): Escalation {
  const patterns = sensitiveTables.map(
    (t) => new RegExp(`\\b${escapeRegex(t)}\\b`, "i"),
  );
  return (input) => {
    const sql = typeof input.sql === "string" ? input.sql : "";
    if (!isSqlWrite(sql)) return false;
    return patterns.some((re) => re.test(sql));
  };
}

export function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

/** Escalate an http fetch to a host not on the allowlist (or unparseable). */
export function domainAllowlistEscalation(allowed: string[]): Escalation {
  const set = new Set(allowed.map((d) => d.toLowerCase()));
  return (input) => {
    const url = typeof input.url === "string" ? input.url : "";
    const host = hostOf(url);
    if (host === undefined) return true;
    return !set.has(host);
  };
}

/**
 * Migrate ops that only add to a project's own namespaced schema. They destroy
 * no existing data and no existing identifier, and the timed git snapshots
 * already cover undo, so they run at the safe floor. Every other op (drop,
 * rename) loses data or breaks references that queries and page specs hold, so
 * it stays risky. The migrator namespaces every table to the project slug, so
 * an additive op cannot reach another project's tables.
 */
const ADDITIVE_MIGRATE_OPS = new Set([
  "create_table",
  "add_column",
  "create_index",
]);

/**
 * True only for a changeSpec positively identified as an additive op. Anything
 * malformed, missing, or unrecognized is not additive, so new ops added to
 * ChangeSpec are risky until classified here on purpose.
 */
export function isAdditiveMigration(spec: unknown): boolean {
  if (typeof spec !== "object" || spec === null || Array.isArray(spec)) {
    return false;
  }
  const op = (spec as { op?: unknown }).op;
  return typeof op === "string" && ADDITIVE_MIGRATE_OPS.has(op);
}

/** Escalate a migrate whose spec is not a known additive schema change. */
export const migrationEscalation: Escalation = (input) =>
  !isAdditiveMigration(input.spec);

function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "");
}

/** Escalate a file path that leaves the scratch prefix or traverses upward. */
export function pathOutsideScratchEscalation(scratchPrefix: string): Escalation {
  const prefix = normalizeSlashes(scratchPrefix);
  return (input) => {
    const path = typeof input.path === "string" ? input.path : "";
    if (path === "") return true;
    if (path.split(/[/\\]/).includes("..")) return true;
    const normalized = normalizeSlashes(path);
    return normalized !== prefix && !normalized.startsWith(`${prefix}/`);
  };
}

/**
 * The tables a write statement touches, lower-cased, in order of appearance.
 *
 * Used to name the scope of a remembered permission: "sql writes to this
 * table" is a thing an owner can mean, "sql writes" is not. Deliberately
 * simple: the statement shapes the agent produces are INSERT INTO t, UPDATE
 * t, DELETE FROM t, and the DDL forms. A statement this cannot read yields
 * no tables, and a rule with no table never matches it.
 */
export function writtenTables(sql: string): string[] {
  const out: string[] = [];
  const re = /\b(?:insert\s+into|update|delete\s+from|alter\s+table|drop\s+table(?:\s+if\s+exists)?|create\s+table(?:\s+if\s+not\s+exists)?|truncate(?:\s+table)?|replace\s+into)\s+[`"\[]?([a-z_][a-z0-9_]*)/gi;
  for (const m of sql.matchAll(re)) {
    const t = m[1]!.toLowerCase();
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

/** A table a write statement changes, and which of its columns: "*" for rows added or removed, or a SET this cannot read. */
export interface WrittenTable {
  table: string;
  columns: string[] | "*";
}

/**
 * What a write statement changes, by table and column, from its code
 * (literals and comments out, as `codeOf` gives it). An UPDATE that names
 * its columns in a plain SET changes those; anything else (an insert, a
 * delete, an upsert, a SET of a row value) is the whole table. Over-reading
 * is the safe side: every `name =` in a SET counts, a comparison in a
 * subquery included.
 */
export function writtenColumns(code: string): WrittenTable[] {
  const tables = writtenTables(code);
  // UPDATE OR REPLACE may delete the rows it collides with, so it is the whole table too.
  const update = /^\s*update\s+(or\s+\w+\s+)?[`"[]?([a-z_][a-z0-9_]*)[`"\]]?\s+set\s+([\s\S]*?)(?:\bwhere\b|\breturning\b|\bfrom\b|$)/i.exec(code);
  if (update?.[1]) return [{ table: update[2]!.toLowerCase(), columns: "*" }];
  if (!update || /^\s*\(/.test(update[3]!)) return tables.map((table) => ({ table, columns: "*" }));
  const columns = [...update[3]!.matchAll(/[`"[]?([a-z_][a-z0-9_]*)[`"\]]?\s*=/gi)].map((m) => m[1]!.toLowerCase());
  return tables.map((table) => ({ table, columns: table === update[2]!.toLowerCase() && columns.length ? [...new Set(columns)] : "*" }));
}

/**
 * The first word of a shell command, when it is one command and not a
 * pipeline, a chain, a substitution or an assignment. Undefined otherwise,
 * so nothing is named: a decision remembered for "git" must not cover
 * "git status && rm -rf ." on the strength of its first word.
 */
export function programOf(command: string): string | undefined {
  const text = command.trim();
  if (!text || /[|;&`\n]|\$\(/.test(text)) return undefined;
  const first = text.split(/\s+/)[0]!;
  if (first.includes("=")) return undefined;
  return first.includes("/") ? first.slice(first.lastIndexOf("/") + 1) : first;
}
