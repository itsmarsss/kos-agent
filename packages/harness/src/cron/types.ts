/**
 * Cron jobs are stored data, not a custom file format: a schedule plus either a
 * list of tool calls (actions) or a self-prompt. The LLM already speaks tool
 * calls and JSON, so there is nothing new to learn.
 */

import type { PostTemplate } from "./posttemplate.js";

export type CronType = "actions" | "self_prompt";

export interface ToolCall {
  tool: string;
  args: Record<string, unknown>;
}

/** A boolean SQL expression evaluated over the job's query scope before running. */
export interface CronCondition {
  test: string;
}

export interface CronJob {
  id: number;
  name: string;
  /** Standard cron expression. */
  schedule: string;
  type: CronType;
  /** SQL whose first result row is the variable scope for condition + templating. */
  query: string | null;
  condition: CronCondition | null;
  /** Tool calls for `actions` jobs. */
  actions: ToolCall[] | null;
  /** Prompt for `self_prompt` jobs. */
  prompt: string | null;
  /** Project context for a self_prompt (manifest + salient memory). */
  projectSlug: string | null;
  /** Which model class answers a self_prompt: the reasoning route, or the cheap one. */
  task: "reasoning" | "cheap";
  /**
   * The role this job is the schedule of, when it is one. It runs in that
   * agent's own thread, under its brief and tool scope, rather than in a
   * thread of the job's own.
   */
  agent: string | null;
  /**
   * The tools the chat that scheduled it had, when it was scoped: the job's
   * actions and its thread's turns have those and no more. Null is
   * unrestricted, as a job the owner made is.
   */
  toolAllow: string[] | null;
  /** The fixed post its runs make with notify({template: true}), when it has one: see cron/posttemplate.ts. */
  postTemplate?: PostTemplate | null;
  /** The promoted script skill that checks first (skills/check.ts): a self_prompt's scheduled run starts its turn only when that finds something. */
  check?: string | null;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  /** When it last actually ran, as opposed to when it was next due. */
  lastRunAt?: number | null;
}

export interface CreateCronInput {
  name: string;
  schedule: string;
  type: CronType;
  query?: string;
  condition?: CronCondition;
  actions?: ToolCall[];
  prompt?: string;
  projectSlug?: string;
  task?: "reasoning" | "cheap";
  agent?: string;
  /** Set when the job is made, never by an edit: see CronJob.toolAllow. */
  toolAllow?: string[];
  /** Set only by the owner: never carried by an edit, which leaves the job's own as it is. */
  postTemplate?: PostTemplate;
  enabled?: boolean;
}
