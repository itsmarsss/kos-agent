import cron from "node-cron";

import { checkName, nameRefusal, type FieldRefusal } from "@kos/shared";

import type { CreateCronInput, CronJob, ToolCall } from "../cron/types.js";
import { outsideCaller } from "./caller.js";
import type { Kernel } from "./kernel.js";

/**
 * A schedule as a form gives it, checked and saved: the one path for the
 * dashboard's Schedule page and for another program's schedule tools
 * (mcpserver/), so both meet the same rules about names, schedule lines and
 * what a job must hold.
 */

/** kos.* names KOS's own upkeep, which runs apart from every other job (tools/cron.ts refuses a turn the same name). */
const UPKEEP_NAME = /^\s*kos\./i;

/** A schedule line refused, in the owner's words, under the When field. */
export const BAD_SCHEDULE: FieldRefusal = {
  error: "That isn't a schedule KOS can read. Pick when it runs from the choices, or check the line: minute, hour, day of the month, month, day of the week.",
  field: "schedule",
  problem: "invalid",
};

export function parseCronInput(body: Record<string, unknown>): CreateCronInput | FieldRefusal | string {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const schedule = typeof body.schedule === "string" ? body.schedule.trim() : "";
  const named = checkName(name, { noun: "schedule" });
  if (named) return nameRefusal(named);
  if (!cron.validate(schedule)) return BAD_SCHEDULE;

  const type = body.type === "self_prompt" ? "self_prompt" : "actions";
  const input: CreateCronInput = { name, schedule, type };
  if (typeof body.query === "string" && body.query.trim()) input.query = body.query;
  if (typeof body.projectSlug === "string" && body.projectSlug) {
    input.projectSlug = body.projectSlug;
  }

  if (body.task === "cheap" || body.task === "reasoning") input.task = body.task;
  // A role's own schedule keeps its binding through an edit on the Schedule page.
  if (typeof body.agent === "string" && body.agent) input.agent = body.agent;
  if (type === "self_prompt") {
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) return "Say what KOS should do each time it runs.";
    input.prompt = prompt;
    return input;
  }

  if (!Array.isArray(body.actions) || body.actions.length === 0) {
    return "Add at least one step for it to run.";
  }
  const actions: ToolCall[] = [];
  for (const [i, entry] of body.actions.entries()) {
    if (typeof entry !== "object" || entry === null) return `actions[${i}] must be an object`;
    const call = entry as Record<string, unknown>;
    if (typeof call.tool !== "string" || !call.tool) return `actions[${i}] needs a tool`;
    const args = call.args;
    if (args !== undefined && (typeof args !== "object" || args === null || Array.isArray(args))) {
      return `actions[${i}]: args must be an object`;
    }
    actions.push({
      tool: call.tool,
      args: (args as Record<string, unknown> | undefined) ?? {},
    });
  }
  input.actions = actions;
  return input;
}

/** A schedule that was not saved: what to answer, and with which status. */
export interface ScheduleRefusal {
  status: 400 | 404;
  refused: FieldRefusal | { error: string };
}

/**
 * Save a schedule from a form's fields: made new, or the one with `id`
 * changed. Two of one name are refused, as a project's are: a schedule's
 * name is how it is named everywhere.
 */
export function saveSchedule(kernel: Kernel, body: Record<string, unknown>, id?: number): CronJob | ScheduleRefusal {
  const input = parseCronInput(body);
  if (typeof input === "string") return { status: 400, refused: { error: input } };
  if ("field" in input) return { status: 400, refused: input };
  // Never a name another program gives or takes.
  if (outsideCaller() && UPKEEP_NAME.test(input.name)) return { status: 400, refused: { error: "names starting with kos. are KOS's own upkeep jobs; choose another name" } };
  const others = kernel.crons.list().filter((j) => j.id !== id);
  const clash = checkName(input.name, { noun: "schedule", taken: others.map((j) => j.name) });
  if (clash) return { status: 400, refused: nameRefusal(clash) };
  try {
    const job = id !== undefined ? kernel.crons.update(id, input) : kernel.crons.create(input);
    if (!job) return { status: 404, refused: { error: "no such job" } };
    kernel.reloadCron();
    return job;
  } catch (err) {
    return { status: 400, refused: { error: err instanceof Error ? err.message : String(err) } };
  }
}
