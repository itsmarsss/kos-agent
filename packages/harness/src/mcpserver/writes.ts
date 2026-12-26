import { summarizeAction } from "@kos/shared";

import { OUTSIDE_ACTION_PREFIX } from "../kernel/decisions.js";
import type { Kernel } from "../kernel/kernel.js";
import { saveSchedule } from "../kernel/schedules.js";
import { callerClaim, callerRemember, CallerMemoryRefusal } from "../memory/callermemory.js";
import type { Caller } from "../memory/callers.js";
import { GLOBAL_SCOPE } from "../memory/facts.js";
import { textOf, type ModelMessage } from "../models/types.js";
import { parseRates, RATES_KEY, sumSpend } from "../ops/spend.js";
import type { CronJob } from "../cron/types.js";
import { askOrigin, askOwner, askWords, budgetOf, claimTarget, fileTarget, openProject, OUTSIDE, ownJob, Refused, replyJob, schedulesFull, scheduleTarget, startJob } from "./actions.js";
import { type BudgetUse, yesPast } from "./budget.js";

/**
 * What a caller with an act grant changes through the MCP endpoint, and
 * the jobs it hands KOS.
 *
 * Direct, through the functions the dashboard's own routes call, and only
 * on what the caller itself made: a schedule it makes or made before, a
 * claim it keeps. A delete is never direct: it returns what would go and
 * leaves an ask in the owner's Inbox. A job or more words in one, inside
 * the daily budget, starts at once; past it, that is an ask too. Nothing
 * here decides an ask.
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
 * Make a schedule that runs the caller's words on a timer. It is the
 * caller's from the moment it is made (the kernel marks whatever is made
 * during a caller's request), so each run is outside text, unattended and
 * one of its day's turns.
 */
export function createSchedule(kernel: Kernel, caller: Caller, input: { name: string; schedule: string; prompt: string; project?: string; enabled?: boolean }): Record<string, unknown> {
  if (input.project !== undefined) openProject(kernel, input.project);
  const full = schedulesFull(kernel, caller);
  if (full) throw new Refused(`Not made: ${full}. Ask for one to be deleted first.`);
  const job = saved(saveSchedule(kernel, { name: input.name, schedule: input.schedule, type: "self_prompt", prompt: input.prompt, ...(input.project !== undefined ? { projectSlug: input.project } : {}) }));
  if (input.enabled === false) {
    kernel.crons.setEnabled(job.id, false);
    kernel.reloadCron();
  }
  return scheduleView(kernel, kernel.crons.get(job.id)!);
}

/**
 * Change a schedule this caller made: its words, its timing, its name,
 * whether it runs. Any other schedule, the owner's or KOS's own, is not
 * this call's to touch, pausing included.
 */
export function changeSchedule(kernel: Kernel, caller: Caller, input: { id: number; name?: string; schedule?: string; prompt?: string; enabled?: boolean }): Record<string, unknown> {
  const job = kernel.crons.get(input.id);
  if (!job) throw new Refused(`no schedule ${input.id}`);
  if (kernel.crons.makerOf(job)?.id !== caller.id) throw new Refused("You change only a schedule you made. For another, hand KOS a job that asks for it: the owner is asked there.");
  if (input.name !== undefined || input.schedule !== undefined || input.prompt !== undefined) {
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
  // The ask keeps a mark of the thing as it is now: the owner's yes deletes that, or nothing (fingerprint.ts).
  if (input.kind === "schedule") {
    const job = input.id === undefined ? undefined : scheduleTarget(kernel, input.id);
    if (job?.kind !== "schedule") throw new Refused("id names no schedule");
    return waiting(kernel, caller, OUTSIDE.deleteSchedule, { id: job.id, name: job.name, schedule: job.schedule, mark: job.mark }, why);
  }
  if (input.kind === "memory") {
    const seen = input.key === undefined ? undefined : callerClaim({ facts: kernel.facts, ownerId: kernel.profile.ownerId }, caller, input.key);
    const claim = seen ? claimTarget(kernel, seen.key, seen.scope) : undefined;
    if (claim?.kind !== "memory") throw new Refused("key names no claim you can see");
    return waiting(kernel, caller, OUTSIDE.forgetMemory, { key: claim.key, scope: claim.scope === GLOBAL_SCOPE ? "global" : "yours", ...(seen?.by === undefined ? {} : { by: seen.by }), value: claim.value, mark: claim.mark }, why);
  }
  if (input.path === undefined) throw new Refused("path names the file to put in the trash");
  const file = fileTarget(kernel, input.path);
  if (file?.kind !== "file") throw new Refused("no such file");
  return waiting(kernel, caller, OUTSIDE.trashFile, { path: file.path, what: file.what, ...(file.files === undefined ? {} : { files: file.files }), mark: file.mark }, why);
}

/** Where one of this caller's asks stands: one it left itself, or one a job of its raised. Any other id is unknown to it. */
export function approvalStatus(kernel: Kernel, caller: Caller, input: { id: number }): Record<string, unknown> {
  const action = kernel.approvals.get(input.id);
  if (!action || askOrigin(kernel, action)?.id !== caller.id) throw new Refused(`no ask ${input.id} of yours`);
  const base = { id: action.id, status: action.status, asked: askWords(kernel, caller, action) };
  if (action.status !== "approved") return base;
  // Left by the caller itself (`outside.*`), rather than raised by a turn of its work: what came of it is kept for it.
  if (action.tool.startsWith(OUTSIDE_ACTION_PREFIX)) {
    const answer = kernel.callerLedger.answerTo(action.id);
    return { ...base, result: answer === null ? null : (JSON.parse(answer) as unknown) };
  }
  const ran = kernel.audit.approvedOutcome(action.id);
  return { ...base, ...(action.conversationId ? { job: action.conversationId } : {}), ...(ran ? { ran } : {}) };
}

/** Why a job past the day's budget asks, and what a yes opens. */
const pastBudget = (caller: Caller, budget: BudgetUse): string => [`${caller.name}, an outside app, is past its daily budget: ${budget.over}`, yesPast(budget.dailyUsd)].filter(Boolean).join(". ");

/** Hand KOS a job. Inside today's budget it starts now; past it, starting it waits for the owner. */
export function jobStart(kernel: Kernel, caller: Caller, input: { task: string; project?: string }): Record<string, unknown> {
  const budget = budgetOf(kernel, caller);
  if (budget.over) return { ...waiting(kernel, caller, OUTSIDE.startJob, { task: input.task, ...(input.project !== undefined ? { project: input.project } : {}), over: budget.over }, pastBudget(caller, budget)) };
  return { status: "started", ...startJob(kernel, caller, input) };
}

/** Say more in a job: an answer to its question, or a follow-up. It is a turn of the day like a job started; past today's budget it waits for the owner, as a new job would. */
export function jobReply(kernel: Kernel, caller: Caller, input: { job: string; text: string }): Record<string, unknown> {
  ownJob(kernel, caller, input.job);
  const budget = budgetOf(kernel, caller);
  if (budget.over) return { ...waiting(kernel, caller, OUTSIDE.replyJob, { job: input.job, text: input.text, over: budget.over }, pastBudget(caller, budget)) };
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
  // What it said may quote what it read, so its words are given as any chat's are.
  const kept = kernel.keptFrom(caller.id, { kind: "chat", ref: id });
  const reply = kept ? null : lastReply(kernel.sessions.get(id));
  const over = budgetOf(kernel, caller).over;
  const spend = sumSpend(kernel.spend.slices(0, NO_END, { in: id }), parseRates(kernel.settings.get(RATES_KEY)));
  return {
    job: id,
    state,
    reply: reply !== null && !input.detail && reply.length > REPLY_SHORT ? `${reply.slice(0, REPLY_SHORT - 1)}…` : reply,
    ...(reply !== null && !input.detail && reply.length > REPLY_SHORT ? { cut: true } : {}),
    ...(kept ? { withheld: "it holds text of a connected account this key is not granted" } : {}),
    ...(failed !== undefined && !kept ? { error: failed } : {}),
    asks: asks.map((a) => ({ id: a.id, summary: askWords(kernel, caller, a) })),
    cost_usd: spend.cost === undefined ? null : Math.round(spend.cost * 10000) / 10000,
    model_calls: spend.calls,
    ...(over ? { budget_spent: over } : {}),
  };
}
