import { createHash } from "node:crypto";

import { isReadOnlyQuery } from "@kos/shared";

import { keptScope } from "../agent/toolscope.js";
import type { Db } from "../store/db.js";
import { UNCHECKED, type CheckState } from "./check.js";
import type { Looks } from "./look.js";
import { TRUST_ROWS_OWNER_ONLY, type PostTemplate } from "./posttemplate.js";
import type {
  CreateCronInput,
  CronCondition,
  CronJob,
  CronType,
  ToolCall,
} from "./types.js";

/** Why and how long a run that met the account's usage limit waits. */
export interface LimitHold {
  /** When the limit resets, or was seen to be over. */
  until?: number;
  /** No call before this ends the wait, so a limit met again is not tried over and over. */
  notBefore: number;
  /** When its tries began to fail for something that may not end by itself. */
  failingSince?: number;
  /** The job as it was: one edited since is owed nothing. */
  shape: string;
}

/** What a job does and when, as one short word: the same after a new name, not after an edit. */
export function shapeOf({ schedule, type, query, condition, actions, prompt, projectSlug, task, agent, toolAllow, postTemplate, check }: CronJob): string {
  return createHash("sha256").update(JSON.stringify([schedule, type, query, condition, actions, prompt, projectSlug, task, agent, toolAllow, postTemplate ?? null, check ?? null])).digest("hex").slice(0, 16);
}

/** A run owed when the usage limit it met is over. */
export interface OwedRun {
  slot: number;
  limit: LimitHold;
}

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
  check_skill: string | null;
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
    toolAllow: keptScope(row.tool_allow),
    postTemplate: row.post_template ? (JSON.parse(row.post_template) as PostTemplate) : null,
    check: row.check_skill ?? null,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastRunAt: row.last_run_at,
  };
}

/** Persistence for cron jobs. Jobs are data, portable and inspectable. */
export class CronStore {
  private readonly removedListeners: ((id: number) => void)[] = [];

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(SCHEMA);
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
    if (!columns.has("looks")) {
      this.db.exec(`ALTER TABLE crons ADD COLUMN looks TEXT`);
    }
    if (!columns.has("check_skill")) {
      this.db.exec(`ALTER TABLE crons ADD COLUMN check_skill TEXT`);
    }
    if (!columns.has("check_state")) {
      this.db.exec(`ALTER TABLE crons ADD COLUMN check_state TEXT`);
    }
    if (!columns.has("owed")) {
      this.db.exec(`ALTER TABLE crons ADD COLUMN owed TEXT`);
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
    const info = this.db
      .prepare(
        `INSERT INTO crons (name, schedule, type, query, condition_json, actions_json, prompt, project_slug, task, agent, tool_allow, post_template, enabled, created_at, updated_at)
         VALUES (@name, @schedule, @type, @query, @condition, @actions, @prompt, @projectSlug, @task, @agent, @toolAllow, @postTemplate, @enabled, @ts, @ts)`,
      )
      .run({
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
    return this.get(Number(info.lastInsertRowid))!;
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

  setEnabled(id: number, enabled: boolean): void {
    this.db
      .prepare(`UPDATE crons SET enabled = ?, updated_at = ? WHERE id = ?`)
      .run(enabled ? 1 : 0, this.now(), id);
  }

  /** What the job's runs were handed of what is still to do (cron/look.ts). */
  looks(id: number): Looks {
    const row = this.db.prepare(`SELECT looks FROM crons WHERE id = ?`).get(id) as { looks: string | null } | undefined;
    return row?.looks ? (JSON.parse(row.looks) as Looks) : { things: {} };
  }

  setLooks(id: number, looks: Looks): void {
    this.db.prepare(`UPDATE crons SET looks = ? WHERE id = ?`).run(JSON.stringify(looks), id);
  }

  /** The run a job is owed for a usage limit, when it is. */
  owed(id: number): OwedRun | undefined {
    const row = this.db.prepare(`SELECT owed FROM crons WHERE id = ?`).get(id) as { owed: string | null } | undefined;
    return row?.owed ? (JSON.parse(row.owed) as OwedRun) : undefined;
  }

  setOwed(id: number, owed: OwedRun | null): void {
    this.db.prepare(`UPDATE crons SET owed = ? WHERE id = ?`).run(owed && JSON.stringify(owed), id);
  }

  /** Set the script that checks before a job's runs, with what is known so far, or take it off; the caller has checked it is the owner's to run. */
  setCheck(id: number, skill: string | null, state: CheckState = UNCHECKED): CronJob | undefined {
    this.db
      .prepare(`UPDATE crons SET check_skill = ?, check_state = ?, updated_at = ? WHERE id = ?`)
      .run(skill, skill === null ? null : JSON.stringify(state), this.now(), id);
    return this.get(id);
  }

  /** What a job's check has said (cron/check.ts). */
  checkState(id: number): CheckState {
    const row = this.db.prepare(`SELECT check_state FROM crons WHERE id = ?`).get(id) as { check_state: string | null } | undefined;
    return row?.check_state ? (JSON.parse(row.check_state) as CheckState) : UNCHECKED;
  }

  /** Keep what a check said, unless the job has another by now. */
  setCheckState(id: number, skill: string, state: CheckState): void {
    this.db.prepare(`UPDATE crons SET check_state = ? WHERE id = ? AND check_skill = ?`).run(JSON.stringify(state), id, skill);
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
