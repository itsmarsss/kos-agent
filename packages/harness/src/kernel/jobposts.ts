import { isReadOnlyQuery } from "@kos/shared";

import { fillPostTemplate, placeholders, type PostTemplate } from "../cron/posttemplate.js";
import type { Db } from "../store/db.js";
import { codeOf, fence, maintains, planOf, type Reach } from "../tools/fence.js";
import type { RowMark } from "./rowmarks.js";

/**
 * A job's fixed post read from its own rows (cron/posttemplate.ts): the
 * template's query judged on the read-only handle through the sql fence for
 * the job's own project (`reach`, never the owner's), so a template reads
 * nothing its job could not and never a table of KOS's own; run apart from
 * the server under a time limit, as a page's query is; and carrying the
 * rowid of the row it posts, so a row a tainted run wrote is told from the
 * rest (kernel/rowmarks.ts).
 */
export interface JobPostDeps {
  /** The read-only handle a query is judged and compiled on. */
  reader: Db;
  /** The handle the fence plans a statement on. */
  db: Db;
  /** Runs one read and gives back its first row, stopped past its time limit. */
  firstRow: (sql: string) => Promise<Record<string, unknown> | undefined>;
  /** The text with every secret the vault knows masked: a post that changes under it carries one. */
  scrub?: (text: string) => string;
}

/** The row a fixed post is filled from. */
export interface PostRow {
  table: string;
  rowid: number;
}

/** Why a fixed post is the owner's to decide, and the row it would post. */
export interface HeldPost {
  why: string;
  row: PostRow;
}

const ROW = "__kos_row";
/** What makes a query's row stand for no one row of its table. */
const NOT_ONE_ROW = /\b(?:group\s+by|distinct|union|intersect|except|window|over\s*\(|count|sum|avg|min|max|total|group_concat|json_group_array|json_group_object)\b/i;
const CARRIES =
  "a post template's query reads one table row by row (no WITH, join, subquery of another table, GROUP BY, DISTINCT, aggregate or UNION), so KOS can tell which row it posts";

/** The query as run: the same, with the rowid of the row it reads first; and that table. Throws when no one row stands behind it. */
export function carried(query: string, reader: Db): { sql: string; table: string } {
  const code = codeOf(query);
  if (!/^\s*select\b/i.test(code) || NOT_ONE_ROW.test(code)) throw new Error(CARRIES);
  const reads = planOf(reader, query)?.reads ?? [];
  if (reads.length !== 1) throw new Error(CARRIES);
  const sql = query.trim().replace(/^select\b/i, `SELECT rowid AS ${ROW},`);
  try {
    reader.prepare(sql);
  } catch {
    throw new Error(CARRIES);
  }
  return { sql, table: reads[0]!.toLowerCase() };
}

/** Throws unless the query is one read this job's fence lets through. */
function judge(reach: Reach, query: string, deps: JobPostDeps): void {
  if (!reach.project || maintains(reach)) {
    throw new Error("a post template reads its job's own project tables, so the job needs a project of its own, not Maintenance");
  }
  if (!isReadOnlyQuery(query)) throw new Error("a post template's query is one read-only SELECT");
  const verdict = fence(deps.db, query, reach);
  if (!verdict.ok) throw new Error(`the template's query was refused: ${verdict.reason}`);
}

/**
 * Throws unless the template can fill from this job's rows: its query is
 * one read the job's fence lets through, of one table row by row, it
 * finishes in time, and it returns every column the text names. Run
 * before a template is stored and before it is previewed.
 */
export async function checkJobPost(reach: Reach, template: PostTemplate, deps: JobPostDeps): Promise<void> {
  judge(reach, template.query, deps);
  const { sql } = carried(template.query, deps.reader);
  const columns = new Set(deps.reader.prepare(template.query).columns().map((c) => c.name));
  const missing = placeholders(template.text).filter((name) => !columns.has(name));
  if (missing.length) throw new Error(`the template names ${missing.map((m) => `{${m}}`).join(", ")}, which its query does not return`);
  await deps.firstRow(sql);
}

/**
 * The job's template filled from its query's first row, escaped for `to`,
 * with that row. Throws when there is no row, and when the post would carry
 * a secret's value: a row should never hold one, and a post is not the
 * place to find out.
 */
export async function fillJobPost(reach: Reach, template: PostTemplate, deps: JobPostDeps, to: string = template.to): Promise<{ text: string; row: PostRow }> {
  judge(reach, template.query, deps);
  const { sql, table } = carried(template.query, deps.reader);
  const row = await deps.firstRow(sql);
  if (!row) throw new Error("the template's query returned no row, so there is nothing to post");
  const text = fillPostTemplate({ ...template, to }, row);
  // Each value as the row holds it, before escaping changes its spelling, and the post as it would go.
  const said = [...placeholders(template.text).map((column) => (row[column] === null || row[column] === undefined ? "" : String(row[column]))), text];
  if (deps.scrub && said.some((part) => deps.scrub!(part) !== part)) throw new Error("the filled post holds a saved secret's value, so it was not sent; look at the rows its query reads");
  return { text, row: { table, rowid: Number(row[ROW]) } };
}

/** The columns a template's query reads: every name in it, or all of them for a `*`. Over-read on purpose. */
export function columnsRead(template: PostTemplate): string[] | "*" {
  const code = codeOf(template.query).toLowerCase();
  return code.includes("*") ? "*" : [...new Set(code.match(/[a-z_][a-z0-9_]*/g) ?? [])];
}

/** The marks on this row the template reads: its own row's cells, and its table's whole-table mark. */
export function marksRead(template: PostTemplate, row: PostRow, marks: readonly RowMark[]): RowMark[] {
  const read = columnsRead(template);
  return marks.filter(
    (m) =>
      m.table === row.table &&
      (m.rowid === "*" || m.rowid === row.rowid) &&
      (m.columns === "*" || read === "*" || m.columns.some((c) => read.includes(c))),
  );
}

/**
 * Why a job's fixed post is the owner's to decide this time, or false: the
 * row it would post has a cell it reads that the model wrote in a tainted
 * turn (this run's or an earlier one's, a guest's included), or its table
 * is marked whole. A run that read outside text could have put anything
 * there, the owner's private data included. Read here, in-process, once:
 * the query is one table, row by row, and finished in time when it was saved.
 */
export function heldJobPost(template: PostTemplate, marks: readonly RowMark[], reader: Db, scrub: (text: string) => string = (t) => t): HeldPost | false {
  if (!marks.length) return false;
  let carry: { sql: string; table: string };
  try {
    carry = carried(template.query, reader);
  } catch {
    return false;
  }
  if (!marks.some((m) => m.table === carry.table)) return false;
  const first = reader.prepare(carry.sql).get() as Record<string, unknown> | undefined;
  if (!first) return false;
  const row = { table: carry.table, rowid: Number(first[ROW]) };
  const hit = marksRead(template, row, marks);
  if (!hit.length) return false;
  if (hit.some((m) => m.rowid === "*")) return { why: `its fixed post reads ${row.table}, which a run changed whole after reading text you did not write`, row };
  // The row as its table holds it, by its own column names, for the card.
  const raw = (reader.prepare(`SELECT * FROM "${row.table.replace(/"/g, '""')}" WHERE rowid = ?`).get(row.rowid) ?? {}) as Record<string, unknown>;
  const read = columnsRead(template);
  const cells = [...new Set(hit.flatMap((m) => (m.columns === "*" ? Object.keys(raw) : m.columns)))].filter((c) => read === "*" || read.includes(c.toLowerCase()));
  const shown = cells
    .filter((c) => c in raw)
    .map((c) => `${c}: "${scrub(String(raw[c] ?? "")).replace(/\s+/g, " ").slice(0, 60)}"`)
    .join(", ");
  return { why: `its fixed post shows row ${row.rowid} of ${row.table}, written by a run after reading text you did not write${shown ? ` (${shown})` : ""}`, row };
}
