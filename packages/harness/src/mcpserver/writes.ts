import { existsSync, statSync } from "node:fs";

import { summarizeAction } from "@kos/shared";

import { managedPath, refuseLayout } from "../kernel/files.js";
import type { Kernel } from "../kernel/kernel.js";
import { saveSchedule } from "../kernel/schedules.js";
import { cronSessionId } from "../kernel/session.js";
import { callerClaim, callerRemember, CallerMemoryRefusal } from "../memory/callermemory.js";
import type { Caller } from "../memory/callers.js";
import { GLOBAL_SCOPE } from "../memory/facts.js";
import { textOf, type ModelMessage } from "../models/types.js";
import { parseRates, RATES_KEY, sumSpend } from "../ops/spend.js";
import type { CronJob } from "../cron/types.js";
import { askOwner, budgetOf, OUTSIDE, ownJob, Refused, replyJob, startJob } from "./actions.js";

/**
 * What a caller with an act grant changes through the MCP endpoint, and
 * the jobs it hands KOS.
 *
 * Direct, through the functions the dashboard's own routes call: a
 * schedule it makes or one it made before, and a claim it keeps. A delete
 * is never direct: it returns what would go and leaves an ask in the
 * owner's Inbox. A job inside the daily budget starts at once; past it,
 * starting it is an ask too. Nothing here decides an ask.
 */

const NO_END = Number.MAX_SAFE_INTEGER;
const REPLY_SHORT = 600;

/** What a caller is told when its request waits on the owner. */
interface Waiting {
  status: "waiting_for_owner";
  /** The ask's id, for approval_status. */
  approval: number;
  preview: string;
}

function waiting(kernel: Kernel, caller: Caller, tool: string, args: Record<string, unknown>, reason: string): Waiting {
  const action = askOwner(kernel, caller, tool, args, reason);
  return { status: "waiting_for_owner", approval: action.id, preview: summarizeAction(action.tool, action.args) };
}

function scheduleView(kernel: Kernel, job: CronJob): Record<string, unknown> {
  return { id: job.id, name: job.name, schedule: job.schedule, prompt: job.prompt, enabled: job.enabled, ...(job.projectSlug ? { project: job.projectSlug } : {}), next_run_at: job.enabled ? (kernel.cronNextRuns(job.id, 1)[0] ?? null) : null };
}

function saved(result: ReturnType<typeof saveSchedule>): CronJob {
  if ("refused" in result) throw new Refused(result.refused.error);
  return result;
}

/**
 * Make a schedule that runs the caller's words on a timer. Each run is a
 * job of the caller's: its thread is on the ledger, so the run is outside
 * text, unattended and inside the daily budget like any job it starts.
 */
export function createSchedule(kernel: Kernel, caller: Caller, input: { name: string; schedule: string; prompt: string; project?: string; enabled?: boolean }): Record<string, unknown> {
  if (input.project !== undefined && !kernel.manifest.get(input.project)) throw new Refused(`no project called ${input.project}`);
  const job = saved(saveSchedule(kernel, { name: input.name, schedule: input.schedule, type: "self_prompt", prompt: input.prompt, ...(input.project !== undefined ? { projectSlug: input.project } : {}) }));
  kernel.callerLedger.addJob(cronSessionId(job.id), caller);
  if (input.enabled === false) {
    kernel.crons.setEnabled(job.id, false);
    kernel.reloadCron();
  }
  return scheduleView(kernel, kernel.crons.get(job.id)!);
}

/**
 * Change a schedule. Pausing is open for any schedule: it is the safe
 * direction. Anything else (its words, its timing, its name, resuming it)
 * only for a schedule this caller made: the owner's own schedules run as
 * the owner wrote them, and words from outside do not get into them here.
 */
export function changeSchedule(kernel: Kernel, caller: Caller, input: { id: number; name?: string; schedule?: string; prompt?: string; enabled?: boolean }): Record<string, unknown> {
  const job = kernel.crons.get(input.id);
  if (!job) throw new Refused(`no schedule ${input.id}`);
  const mine = kernel.callerLedger.jobOf(cronSessionId(job.id))?.callerId === caller.id;
  const edits = input.name !== undefined || input.schedule !== undefined || input.prompt !== undefined;
  if (!mine && (edits || input.enabled !== false)) throw new Refused("You can pause any schedule, and change or resume only one you made. To change another, hand KOS a job that asks for it: the owner is asked there.");
  if (edits) {
    saved(saveSchedule(kernel, { name: input.name ?? job.name, schedule: input.schedule ?? job.schedule, type: "self_prompt", prompt: input.prompt ?? job.prompt ?? "", ...(job.projectSlug ? { projectSlug: job.projectSlug } : {}), task: job.task }, job.id));
  }
  if (input.enabled !== undefined) {
    kernel.crons.setEnabled(job.id, input.enabled);
    kernel.reloadCron();
  }
  return scheduleView(kernel, kernel.crons.get(job.id)!);
}

export function remember(kernel: Kernel, caller: Caller, input: { key: string; value: string; kind?: string; tags?: string[]; scope?: string }): Record<string, unknown> {
  try {
    const kept = callerRemember({ facts: kernel.facts, ownerId: kernel.profile.ownerId }, caller, input);
    return { key: kept.key, scope: kept.scope === GLOBAL_SCOPE ? "global" : "yours", kept: true };
  } catch (err) {
    if (err instanceof CallerMemoryRefusal) throw new Refused(err.message);
    throw err;
  }
}

/** Ask the owner to delete one thing: what would go is said back, and nothing goes until they say yes in the Inbox. */
export function requestDelete(kernel: Kernel, caller: Caller, input: { kind: "schedule" | "memory" | "file"; id?: number; key?: string; path?: string }): Waiting {
  const why = `${caller.name}, an outside app, asked for this delete`;
  if (input.kind === "schedule") {
    const job = input.id === undefined ? undefined : kernel.crons.get(input.id);
    if (!job) throw new Refused("id names no schedule");
    return waiting(kernel, caller, OUTSIDE.deleteSchedule, { id: job.id, name: job.name, schedule: job.schedule }, why);
  }
  if (input.kind === "memory") {
    const claim = input.key === undefined ? undefined : callerClaim({ facts: kernel.facts, ownerId: kernel.profile.ownerId }, caller, input.key);
    if (!claim) throw new Refused("key names no claim you can see");
    return waiting(kernel, caller, OUTSIDE.forgetMemory, { key: claim.key, scope: claim.scope === GLOBAL_SCOPE ? "global" : "yours", value: claim.value }, why);
  }
  if (input.path === undefined) throw new Refused("path names the file to put in the trash");
  // Through the jail, and refused for what KOS keeps for itself, as the Files page's own trash is.
  const { rel, abs } = managedPath(kernel.workspace, input.path);
  refuseLayout(rel);
  if (!existsSync(abs)) throw new Refused(`no such file: ${rel}`);
  return waiting(kernel, caller, OUTSIDE.trashFile, { path: rel, what: statSync(abs).isDirectory() ? "folder" : "file" }, why);
}

/** Where one of this caller's asks stands: one it left itself, or one a job of its raised. Any other id is unknown to it. */
export function approvalStatus(kernel: Kernel, caller: Caller, input: { id: number }): Record<string, unknown> {
  const action = kernel.approvals.get(input.id);
  const own = kernel.callerLedger.askOf(input.id);
  const inJob = action?.conversationId ? kernel.callerLedger.jobOf(action.conversationId) : undefined;
  if (!action || (own?.callerId !== caller.id && inJob?.callerId !== caller.id)) throw new Refused(`no ask ${input.id} of yours`);
  const base = { id: action.id, status: action.status, asked: summarizeAction(action.tool, action.args) };
  if (action.status !== "approved") return base;
  if (own) return { ...base, result: own.result === null ? null : (JSON.parse(own.result) as unknown) };
  const ran = kernel.audit.approvedOutcome(action.id);
  return { ...base, ...(inJob ? { job: inJob.conversationId } : {}), ...(ran ? { ran } : {}) };
}

/** Hand KOS a job. Inside today's budget it starts now; past it, starting it waits for the owner. */
export function jobStart(kernel: Kernel, caller: Caller, input: { task: string; project?: string }): Record<string, unknown> {
  const budget = budgetOf(kernel, caller);
  if (budget.over) return { ...waiting(kernel, caller, OUTSIDE.startJob, { task: input.task, ...(input.project !== undefined ? { project: input.project } : {}), over: budget.over }, `${caller.name}, an outside app, is past its daily budget: ${budget.over}`) };
  return { status: "started", ...startJob(kernel, caller, input) };
}

/** Say more in a job: an answer to its question, or a follow-up. Past today's budget it waits for the owner, as a new job would. */
export function jobReply(kernel: Kernel, caller: Caller, input: { job: string; text: string }): Record<string, unknown> {
  ownJob(kernel, caller, input.job);
  const budget = budgetOf(kernel, caller);
  // Only the dollars: saying more starts no new job.
  if (budget.usd >= budget.dailyUsd) return { ...waiting(kernel, caller, OUTSIDE.replyJob, { job: input.job, text: input.text, over: budget.over }, `${caller.name}, an outside app, is past its daily budget: ${budget.over}`) };
  return { status: "sent", ...replyJob(kernel, caller, input) };
}

export function jobStop(kernel: Kernel, caller: Caller, input: { job: string }): Record<string, unknown> {
  ownJob(kernel, caller, input.job);
  return { job: input.job, stopped: kernel.stop(input.job) };
}

function lastReply(messages: readonly ModelMessage[]): string | null {
  const last = messages.at(-1);
  // Only an answer that ends the chat as it stands: while the caller's own words are last, there is none yet.
  if (!last || last.role !== "assistant") return null;
  const said = (typeof last.content === "string" ? last.content : textOf(last.content.filter((b) => b.type === "text"))).trim();
  return said || null;
}

/** Where a job stands: working, waiting on the owner, failed or done, with what it last said, what it asks the owner, and what it has cost. */
export function jobStatus(kernel: Kernel, caller: Caller, input: { job: string; detail?: boolean }): Record<string, unknown> {
  const id = ownJob(kernel, caller, input.job);
  const asks = kernel.approvals.pending().filter((a) => a.conversationId === id);
  const failed = kernel.failedConversations().get(id);
  const working = kernel.busyConversations().includes(id) || kernel.queue.depthOf(id) > 0;
  const state = working ? "working" : asks.length > 0 ? "waiting_for_owner" : failed !== undefined ? "failed" : "done";
  const reply = lastReply(kernel.sessions.get(id));
  const spend = sumSpend(kernel.spend.slices(0, NO_END, { in: id }), parseRates(kernel.settings.get(RATES_KEY)));
  return {
    job: id,
    state,
    reply: reply !== null && !input.detail && reply.length > REPLY_SHORT ? `${reply.slice(0, REPLY_SHORT - 1)}…` : reply,
    ...(reply !== null && !input.detail && reply.length > REPLY_SHORT ? { cut: true } : {}),
    ...(failed !== undefined ? { error: failed } : {}),
    asks: asks.map((a) => ({ id: a.id, summary: summarizeAction(a.tool, a.args) })),
    cost_usd: spend.cost === undefined ? null : Math.round(spend.cost * 10000) / 10000,
    model_calls: spend.calls,
  };
}
