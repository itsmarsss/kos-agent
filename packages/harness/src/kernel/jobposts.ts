import { readerOf } from "../cron/conditions.js";
import { fillPostTemplate, placeholders, type PostTemplate } from "../cron/posttemplate.js";
import type { CronJob } from "../cron/types.js";
import type { Db } from "../store/db.js";
import { fence, maintains, type Reach } from "../tools/fence.js";

/**
 * A job's fixed post read from its own rows (cron/posttemplate.ts): the
 * template's query run on the read-only handle, through the sql fence for
 * the job's own project, so a template reads nothing its job could not and
 * never a table of KOS's own.
 */
export interface JobPostDeps {
  /** The read-only handle the query runs on. */
  reader: Db;
  /** The handle the fence plans a statement on. */
  db: Db;
  /** Who the job is to the fence: its project, never the owner. */
  reachOf: (job: CronJob) => Reach;
}

/** A reader that runs one read the job's fence lets through. */
function jobReader(job: CronJob, deps: JobPostDeps): (sql: string) => Record<string, unknown> | undefined {
  const reach = deps.reachOf(job);
  if (!job.projectSlug || maintains(reach)) {
    throw new Error("a post template reads its job's own project tables, so the job needs a project of its own, not Maintenance");
  }
  return readerOf(deps.reader, (sql) => {
    const verdict = fence(deps.db, sql, reach);
    if (!verdict.ok) throw new Error(`the template's query was refused: ${verdict.reason}`);
  });
}

/**
 * Throws unless the template can fill from this job's rows: its query is
 * one read the job's fence lets through, and it returns every column the
 * text names. Run before a template is stored, so a broken one is refused
 * when it is written rather than at nine in the morning.
 */
export function checkJobPost(job: CronJob, template: PostTemplate, deps: JobPostDeps): void {
  const read = jobReader(job, deps);
  read(template.query);
  const columns = new Set(deps.reader.prepare(template.query).columns().map((c) => c.name));
  const missing = placeholders(template.text).filter((name) => !columns.has(name));
  if (missing.length) throw new Error(`the template names ${missing.map((m) => `{${m}}`).join(", ")}, which its query does not return`);
}

/** The job's template filled from its query's first row, escaped for `to`. Throws when there is no row. */
export function fillJobPost(job: CronJob, template: PostTemplate, deps: JobPostDeps, to: string = template.to): string {
  const row = jobReader(job, deps)(template.query);
  if (!row) throw new Error("the template's query returned no row, so there is nothing to post");
  return fillPostTemplate({ ...template, to }, row);
}
