import { isReadOnlyQuery } from "@kos/shared";

import { fillPostTemplate, placeholders, type PostTemplate } from "../cron/posttemplate.js";
import type { WrittenTable } from "../risk/rules.js";
import type { Db } from "../store/db.js";
import { codeOf, fence, maintains, planOf, type Reach } from "../tools/fence.js";

/**
 * A job's fixed post read from its own rows (cron/posttemplate.ts): the
 * template's query judged on the read-only handle through the sql fence for
 * the job's own project (`reach`, never the owner's), so a template reads
 * nothing its job could not and never a table of KOS's own; and run apart
 * from the server under a time limit, as a page's query is.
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

/** A table the model's own sql wrote in a tainted turn, kept in `taint.tables` beside the bare names other writes leave. */
export interface ModelWrite extends WrittenTable {
  by: "model";
}

export function isModelWrite(value: unknown): value is ModelWrite {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return v.by === "model" && typeof v.table === "string" && (v.columns === "*" || (Array.isArray(v.columns) && v.columns.every((c) => typeof c === "string")));
}

/** Throws unless the query is one read this job's fence lets through. */
function judge(reach: Reach, query: string, deps: JobPostDeps): void {
  if (!reach.project || maintains(reach)) {
    throw new Error("a post template reads its job's own project tables, so the job needs a project of its own, not Maintenance");
  }
  if (!isReadOnlyQuery(query)) throw new Error("a post template's query is one read-only SELECT or WITH");
  const verdict = fence(deps.db, query, reach);
  if (!verdict.ok) throw new Error(`the template's query was refused: ${verdict.reason}`);
}

/**
 * Throws unless the template can fill from this job's rows: its query is
 * one read the job's fence lets through, it finishes in time, and it returns
 * every column the text names. Run before a template is stored and before
 * it is previewed, so a broken one is refused when it is written.
 */
export async function checkJobPost(reach: Reach, template: PostTemplate, deps: JobPostDeps): Promise<void> {
  judge(reach, template.query, deps);
  const columns = new Set(deps.reader.prepare(template.query).columns().map((c) => c.name));
  const missing = placeholders(template.text).filter((name) => !columns.has(name));
  if (missing.length) throw new Error(`the template names ${missing.map((m) => `{${m}}`).join(", ")}, which its query does not return`);
  await deps.firstRow(template.query);
}

/**
 * The job's template filled from its query's first row, escaped for `to`.
 * Throws when there is no row, and when the post would carry a secret's
 * value: a row should never hold one, and a post is not the place to find out.
 */
export async function fillJobPost(reach: Reach, template: PostTemplate, deps: JobPostDeps, to: string = template.to): Promise<string> {
  judge(reach, template.query, deps);
  const row = await deps.firstRow(template.query);
  if (!row) throw new Error("the template's query returned no row, so there is nothing to post");
  const text = fillPostTemplate({ ...template, to }, row);
  // Each value as the row holds it, before escaping changes its spelling, and the post as it would go.
  const said = [...placeholders(template.text).map((column) => (row[column] === null || row[column] === undefined ? "" : String(row[column]))), text];
  if (deps.scrub && said.some((part) => deps.scrub!(part) !== part)) throw new Error("the filled post holds a saved secret's value, so it was not sent; look at the rows its query reads");
  return text;
}

/**
 * Why a job's fixed post is the owner's to decide each time, or false: its
 * query reads a column the model's own sql wrote in a tainted turn, this
 * run's or an earlier one's. A run that read outside text could have put
 * anything there (the owner's private data, a message of its own), and the
 * template would carry it to a channel guests read. Over-read on purpose:
 * a column named anywhere in the query, or any `*`, counts. Writes a skill
 * or a program made are not the model's, and do not count.
 */
export function heldJobPost(template: PostTemplate, writes: readonly WrittenTable[], reader: Db): string | false {
  if (!writes.length) return false;
  const reads = new Set((planOf(reader, template.query)?.reads ?? []).map((t) => t.toLowerCase()));
  const code = codeOf(template.query).toLowerCase();
  const named = new Set(code.match(/[a-z_][a-z0-9_]*/g) ?? []);
  const star = code.includes("*");
  for (const write of writes) {
    if (!reads.has(write.table.toLowerCase())) continue;
    if (write.columns === "*" || star || write.columns.some((c) => named.has(c.toLowerCase()))) {
      return `its fixed post reads ${write.table}, which a run wrote after reading text you did not write`;
    }
  }
  return false;
}
