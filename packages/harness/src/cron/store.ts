import { isReadOnlyQuery } from "@kos/shared";

import type { Db } from "../store/db.js";
import { Origins, type Origin } from "../store/origins.js";
import { TRUST_ROWS_OWNER_ONLY, type PostTemplate } from "./posttemplate.js";
import type {
  CreateCronInput,
  CronCondition,
  CronJob,
  CronType,
  ToolCall,
} from "./types.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS crons (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  schedule TEXT NOT NULL,
  type TEXT NOT NULL,
  query TEXT,
  condition_json TEXT,
  actions_json TEXT,
  prompt TEXT,
  project_slug TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_run_at INTEGER
);
`;

interface Row {
  id: number;
  name: string;
  schedule: string;
  type: string;
  query: string | null;
  condition_json: string | null;
  actions_json: string | null;
  prompt: string | null;
  project_slug: string | null;
  task: string | null;
  agent: string | null;
  tool_allow: string | null;
  post_template: string | null;
  enabled: number;
  created_at: number;
  updated_at: number;
  last_run_at: number | null;
}

function toJob(row: Row): CronJob {
  return {
    id: row.id,
    name: row.name,
    schedule: row.schedule,
    type: row.type as CronType,
    query: row.query,
    condition: row.condition_json
      ? (JSON.parse(row.condition_json) as CronCondition)
      : null,
    actions: row.actions_json
      ? (JSON.parse(row.actions_json) as ToolCall[])
      : null,
    prompt: row.prompt,
    projectSlug: row.project_slug,
    task: row.task === "cheap" ? "cheap" : "reasoning",
    agent: row.agent ?? null,
    toolAllow: row.tool_allow ? (JSON.parse(row.tool_allow) as string[]) : null,
    postTemplate: row.post_template ? (JSON.parse(row.post_template) as PostTemplate) : null,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastRunAt: row.last_run_at,
  };
}

/** Persistence for cron jobs. Jobs are data, portable and inspectable. */
export class CronStore {
  private readonly removedListeners: ((id: number) => void)[] = [];
  private readonly origins: Origins;

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(SCHEMA);
    this.origins = new Origins(db, now);
    /*
     * Added to a table that already exists elsewhere.
     *
     * Until now nothing recorded when a job actually ran: the schedule page
     * showed the last time its conversation was touched, which is a different
     * thing and was quietly wrong. The nightly backup has run since July and
     * reported "never", having no conversation at all.
     */
    const columns = new Set(
      (
        this.db.prepare(`PRAGMA table_info(crons)`).all() as { name: string }[]
      ).map((c) => c.name),
    );
    if (!columns.has("last_run_at")) {
      this.db.exec(`ALTER TABLE crons ADD COLUMN last_run_at INTEGER`);
    }
    if (!columns.has("task")) {
      this.db.exec(`ALTER TABLE crons ADD COLUMN task TEXT`);
    }
    if (!columns.has("agent")) {
      this.db.exec(`ALTER TABLE crons ADD COLUMN agent TEXT`);
    }
    if (!columns.has("tool_allow")) {
      this.db.exec(`ALTER TABLE crons ADD COLUMN tool_allow TEXT`);
    }
    if (!columns.has("post_template")) {
      this.db.exec(`ALTER TABLE crons ADD COLUMN post_template TEXT`);
    }
  }

  create(input: CreateCronInput): CronJob {
    // A job's query is the variable scope, so it must be a read. Rejecting it
    // here means a write can never be stored in that field and quietly execute
    // on every tick at 3am, long after the owner approved "a query".
    if (input.query && !isReadOnlyQuery(input.query)) {
      throw new Error("cron query must be a single read-only SELECT/WITH");
    }
    // A new job is a tool's or a blueprint's to make; trusting its rows is the owner's word, on setPostTemplate alone.
    if (input.postTemplate?.trustRows) throw new Error(TRUST_ROWS_OWNER_ONLY);
    const ts = this.now();
    // Whose work made it goes in with the row. Its number is past every one an app's schedule had, so the thread of one since deleted is never this one's.
    const id = this.db.transaction((): number => {
      const newest = (this.db.prepare(`SELECT MAX(id) FROM crons`).pluck().get() as number | null) ?? 0;
      const next = Math.max(newest, this.origins.highest("schedule")) + 1;
      this.insert(next, input, ts);
      this.origins.mark("schedule", next, ts);
      return next;
    })();
    return this.get(id)!;
  }

  private insert(id: number, input: CreateCronInput, ts: number): void {
    this.db
      .prepare(
        `INSERT INTO crons (id, name, schedule, type, query, condition_json, actions_json, prompt, project_slug, task, agent, tool_allow, post_template, enabled, created_at, updated_at)
         VALUES (@id, @name, @schedule, @type, @query, @condition, @actions, @prompt, @projectSlug, @task, @agent, @toolAllow, @postTemplate, @enabled, @ts, @ts)`,
      )
      .run({
        id,
        name: input.name,
        schedule: input.schedule,
        type: input.type,
        query: input.query ?? null,
        condition: input.condition ? JSON.stringify(input.condition) : null,
        actions: input.actions ? JSON.stringify(input.actions) : null,
        prompt: input.prompt ?? null,
        projectSlug: input.projectSlug ?? null,
        task: input.task ?? null,
        agent: input.agent ?? null,
        toolAllow: input.toolAllow ? JSON.stringify(input.toolAllow) : null,
        postTemplate: input.postTemplate ? JSON.stringify(input.postTemplate) : null,
        enabled: input.enabled === false ? 0 : 1,
        ts,
      });
  }

  /**
   * Change an existing job in place.
   *
   * The same read-only rule as create: a query is the job's variable scope,
   * and an edit is exactly as good a place to slip a write into it.
   */
  /** A new name alone; everything else about the job stays. */
  rename(id: number, name: string): void {
    this.db.prepare(`UPDATE crons SET name = ?, updated_at = ? WHERE id = ?`).run(name, this.now(), id);
  }

  update(id: number, input: CreateCronInput): CronJob | undefined {
    if (!this.get(id)) return undefined;
    if (input.query && !isReadOnlyQuery(input.query)) {
      throw new Error("cron query must be a single read-only SELECT/WITH");
    }
    this.db
      .prepare(
        `UPDATE crons SET name = @name, schedule = @schedule, type = @type,
           query = @query, condition_json = @condition, actions_json = @actions,
           prompt = @prompt, project_slug = @projectSlug, task = @task, agent = @agent, updated_at = @ts
         WHERE id = @id`,
      )
      .run({
        id,
        name: input.name,
        schedule: input.schedule,
        type: input.type,
        query: input.query ?? null,
        condition: input.condition ? JSON.stringify(input.condition) : null,
        actions: input.actions ? JSON.stringify(input.actions) : null,
        prompt: input.prompt ?? null,
        projectSlug: input.projectSlug ?? null,
        task: input.task ?? null,
        agent: input.agent ?? null,
        ts: this.now(),
      });
    return this.get(id);
  }

  get(id: number): CronJob | undefined {
    const row = this.db.prepare(`SELECT * FROM crons WHERE id = ?`).get(id) as
      | Row
      | undefined;
    return row ? toJob(row) : undefined;
  }

  list(enabledOnly = false): CronJob[] {
    const rows = (
      enabledOnly
        ? this.db.prepare(`SELECT * FROM crons WHERE enabled = 1 ORDER BY id`).all()
        : this.db.prepare(`SELECT * FROM crons ORDER BY id`).all()
    ) as Row[];
    return rows.map(toJob);
  }

  /** Set or clear a job's post template, trustRows included; the caller has checked it and that the owner is the one setting it. */
  setPostTemplate(id: number, template: PostTemplate | null): CronJob | undefined {
    if (template && !isReadOnlyQuery(template.query)) {
      throw new Error("a post template's query is one read-only SELECT or WITH");
    }
    this.db
      .prepare(`UPDATE crons SET post_template = ?, updated_at = ? WHERE id = ?`)
      .run(template ? JSON.stringify(template) : null, this.now(), id);
    return this.get(id);
  }

  /** The outside app whose work made a job, when one's did. */
  makerOf(job: Pick<CronJob, "id" | "createdAt">): Origin | undefined {
    return this.origins.scheduleMaker(job);
  }

  setEnabled(id: number, enabled: boolean): void {
    this.db
      .prepare(`UPDATE crons SET enabled = ?, updated_at = ? WHERE id = ?`)
      .run(enabled ? 1 : 0, this.now(), id);
  }

  /** Told after a job is deleted, by any path, so what stood for it (its thread) can be let go. */
  onRemoved(listener: (id: number) => void): void {
    this.removedListeners.push(listener);
  }

  delete(id: number): boolean {
    const removed = this.db.prepare(`DELETE FROM crons WHERE id = ?`).run(id).changes > 0;
    if (removed) for (const listener of this.removedListeners) listener(id);
    return removed;
  }

  /**
   * Record that a job ran, which is what makes a missed run detectable.
   *
   * Separate from updated_at, which moves when the owner edits the job and
   * says nothing about whether it has fired.
   */
  markRun(id: number, at: number = this.now()): void {
    this.db.prepare(`UPDATE crons SET last_run_at = ? WHERE id = ?`).run(at, id);
  }
}
