import { existsSync, statSync } from "node:fs";

import { summarizeAction, toolWords } from "@kos/shared";

import { titleFromText } from "../kernel/conversations.js";
import { outsideJob, type OutsideCaller } from "../kernel/caller.js";
import { MAINTENANCE } from "../kernel/caretaker.js";
import { managedPath, refuseLayout } from "../kernel/files.js";
import { placeInTrash, trashEntry } from "../kernel/filetrash.js";
import type { Kernel } from "../kernel/kernel.js";
import { outsideName } from "../kernel/appvoice.js";
import type { Caller } from "../memory/callers.js";
import { callerScope, GLOBAL_SCOPE } from "../memory/facts.js";
import type { PendingAction } from "../ops/approvals.js";
import { parseRates, RATES_KEY } from "../ops/spend.js";
import { NOT_MAINTENANCE } from "../tools/cron.js";
import { removalRefusal } from "../tools/files.js";
import { budgetUse, turnShare, type BudgetUse } from "./budget.js";
import { claimMark, fileMark, filesUnder, scheduleMark } from "./fingerprint.js";

/**
 * What a caller does through the MCP endpoint that outlives the call: the
 * jobs it hands KOS, and the asks it leaves in the owner's Inbox.
 *
 * A job is a chat of its own, started with the caller's words as outside
 * text: never the owner's turn, nobody attending it, every ask queued for
 * the Inbox (the kernel holds every turn in that chat to this, by the
 * ledger). An ask is a pending approval no turn waits on (`outside.*`):
 * the owner's yes performs it here, once, and the caller reads what came
 * of it by polling. Nothing in this file decides an ask.
 */

/** Where a job's chat says it was started, and how its messages say they arrived. */
export const JOB_CHANNEL = "mcp";

/** The asks a caller can leave for the owner, by the tool name their card and record carry. */
export const OUTSIDE = {
  deleteSchedule: "outside.delete_schedule",
  forgetMemory: "outside.forget_memory",
  trashFile: "outside.trash_file",
  startJob: "outside.start_job",
  replyJob: "outside.reply_job",
} as const;

/** A request that cannot be met, said to the caller as it is. */
export class Refused extends Error {}

/** What a caller's budget stands at now. */
export function budgetOf(kernel: Kernel, caller: Pick<Caller, "id" | "grant">): BudgetUse {
  return budgetUse(caller, { ledger: kernel.callerLedger, spend: kernel.spend, rates: parseRates(kernel.settings.get(RATES_KEY)), timezone: kernel.profile.timezone });
}

/** The caller an ask came from: one it left itself, one its work raised in whatever chat, a copy of either, or any in a chat of its. */
export function askOrigin(kernel: Kernel, action: Pick<PendingAction, "id" | "conversationId">): OutsideCaller | undefined {
  const made = kernel.callerLedger.askOf(action.id);
  return made ? { id: made.id, name: made.name } : kernel.originOf(action.conversationId);
}

/** Who asked, as the Inbox names it, for an ask that came from a caller. */
export function outsideAsker(kernel: Kernel, action: Pick<PendingAction, "id" | "conversationId">): string | undefined {
  const from = askOrigin(kernel, action);
  return from && outsideName(from.name);
}

/** A caller's asks that wait on the owner. */
export function asksOf(kernel: Kernel, caller: OutsideCaller): PendingAction[] {
  return kernel.approvals.pending().filter((a) => askOrigin(kernel, a)?.id === caller.id);
}

/** What an ask of a caller's would do, as that caller is told it: by its tool alone when the chat that wrote it is kept from it. */
export function askWords(kernel: Kernel, caller: OutsideCaller, action: Pick<PendingAction, "tool" | "args" | "conversationId">): string {
  const kept = action.conversationId !== null && kernel.keptFrom(caller.id, { kind: "chat", ref: action.conversationId });
  return kept ? toolWords(action.tool) : summarizeAction(action.tool, action.args);
}

/** Why nothing more is asked of the owner for a caller: it may not act any more, or has as many asks waiting as its grant allows. */
export function asksFull(kernel: Kernel, caller: OutsideCaller): string | undefined {
  const grant = kernel.callers.get(caller.id)?.grant;
  if (grant?.mode !== "act") return `${caller.name} may no longer act (its key revoked, or its grant narrowed), so nothing is asked of the owner for it and nothing was done.`;
  const most = grant.maxAsks;
  const waiting = asksOf(kernel, caller).length;
  return waiting >= most ? `${waiting} asks of ${caller.name}'s already wait on the owner, which is as many as it may leave. Nothing more is asked until some are decided.` : undefined;
}

/** Why a caller may make no more schedules: it has as many as its grant allows. */
export function schedulesFull(kernel: Kernel, caller: OutsideCaller): string | undefined {
  const most = kernel.callers.get(caller.id)?.grant?.maxSchedules ?? 0;
  const has = kernel.schedulesOf(caller.id).length;
  return has >= most ? `it already has ${has} schedules, as many as its grant allows` : undefined;
}

/** Do something as a caller's work, whoever had it done: what it makes is marked as that caller's where it is written. */
function asWork<T>(caller: OutsideCaller, work: () => T): T {
  return outsideJob.run({ id: caller.id, name: caller.name }, work);
}

/** Say the caller's words in a job's chat, as that caller's and nobody else's. The turn runs behind; its end is read from the chat. */
function sayInJob(kernel: Kernel, caller: OutsideCaller, job: string, text: string): void {
  // Counted, and its share of the day's dollars held, now, as it is asked for: the day holds at the door, however many arrive at once.
  const hold = kernel.callerLedger.reserve(caller.id, job, turnShare(budgetOf(kernel, kernel.callers.get(caller.id) ?? { id: caller.id, grant: null })));
  void asWork(caller, () => kernel.handleMessage(text, { sessionId: job, origin: "system", attended: false, via: JOB_CHANNEL, from: { kind: "app", name: caller.name } }))
    .catch((err: unknown) => console.error(`job ${job}: ${err instanceof Error ? err.message : String(err)}`))
    .finally(hold.end);
}

/** A project a caller names for its work: one there is, and never Maintenance, which is where KOS repairs itself. */
export function openProject(kernel: Kernel, slug: string): void {
  if (slug === MAINTENANCE.slug) throw new Refused(NOT_MAINTENANCE);
  if (!kernel.manifest.get(slug)) throw new Refused(`no project called ${slug}`);
}

/** Start a job: a new chat, in a project when one is named, with the task as its first words. Its title says whose it is wherever it is listed. */
export function startJob(kernel: Kernel, caller: OutsideCaller, input: { task: string; project?: string }): { job: string } {
  if (kernel.killSwitch.halted) throw new Refused("KOS is halted, so no job starts until the owner resumes it");
  if (input.project !== undefined) openProject(kernel, input.project);
  const chat = asWork(caller, () => kernel.conversations.create({ userId: kernel.profile.ownerId, channel: JOB_CHANNEL, title: titleFromText(`${caller.name}: ${input.task}`), ...(input.project !== undefined ? { projectSlug: input.project } : {}) }));
  kernel.callerLedger.markJob(chat.id);
  if (input.project !== undefined) kernel.manifest.touchProject(input.project);
  sayInJob(kernel, caller, chat.id, input.task);
  return { job: chat.id };
}

/** Say more in a job the caller started. */
export function replyJob(kernel: Kernel, caller: OutsideCaller, input: { job: string; text: string }): { job: string } {
  if (kernel.killSwitch.halted) throw new Refused("KOS is halted, so nothing is said until the owner resumes it");
  ownJob(kernel, caller, input.job);
  sayInJob(kernel, caller, input.job, input.text);
  return { job: input.job };
}

/** A job by its id, when this caller started it and its chat is still there: any other id is unknown to it. */
export function ownJob(kernel: Kernel, caller: OutsideCaller, job: string): string {
  const made = kernel.callerLedger.chatOf(job);
  if (!made?.job || made.id !== caller.id || !kernel.conversations.get(job)) throw new Refused(`no job ${job} of yours`);
  return job;
}

/** Leave an ask in the owner's Inbox for a caller. Nothing is done until the owner says yes there. */
export function askOwner(kernel: Kernel, caller: OutsideCaller, tool: string, args: Record<string, unknown>, reason: string): PendingAction {
  const full = asksFull(kernel, caller);
  if (full) throw new Refused(full);
  return asWork(caller, () =>
    kernel.raiseAsk({
      tool,
      args: { caller: caller.name, ...args },
      riskTier: "risky",
      reason,
      userId: `caller:${caller.name}`,
      owner: false,
      attended: false,
      taint: [{ kind: "agent", where: caller.name }],
    }),
  );
}

function text(input: Record<string, unknown>, key: string): string {
  const v = input[key];
  if (typeof v !== "string" || !v) throw new Refused(`the ask holds no ${key}`);
  return v;
}

/** What a delete would take, found again as the request named it, with the mark that stands for it as it is now. */
export type DeleteTarget =
  | { kind: "schedule"; id: number; name: string; schedule: string; mark: string }
  | { kind: "memory"; key: string; scope: string; value: string; mark: string }
  | { kind: "file"; path: string; what: "folder" | "file"; files?: number; mark: string };

export function scheduleTarget(kernel: Kernel, id: number): DeleteTarget | undefined {
  const job = kernel.crons.get(id);
  return job ? { kind: "schedule", id: job.id, name: job.name, schedule: job.schedule, mark: scheduleMark(job) } : undefined;
}

export function claimTarget(kernel: Kernel, key: string, scope: string): DeleteTarget | undefined {
  const claim = kernel.facts.get(kernel.profile.ownerId, key, scope);
  return claim ? { kind: "memory", key: claim.key, scope: claim.scope, value: claim.value, mark: claimMark(claim) } : undefined;
}

export function fileTarget(kernel: Kernel, path: string): DeleteTarget | undefined {
  // Through the jail, and refused for all files.rm refuses an app's work, and for what the trash itself does.
  const { rel, abs } = managedPath(kernel.workspace, path);
  const why = removalRefusal(kernel.workspace, kernel.pages, rel, { project: undefined, projects: [] }, true);
  if (why) throw new Refused(why);
  refuseLayout(rel);
  if (!existsSync(abs)) return undefined;
  return { kind: "file", path: rel, ...(statSync(abs).isDirectory() ? { what: "folder", files: filesUnder(abs) } : { what: "file" }), mark: fileMark(abs) };
}

const CHANGED = "what this would delete has changed since the owner was shown it, so nothing was done. Ask again.";

/** The thing an approved ask does, through the functions the dashboard's own routes call, once what it names is still what the owner was shown. */
function perform(kernel: Kernel, caller: Caller, tool: string, input: Record<string, unknown>): Record<string, unknown> {
  const same = (now: DeleteTarget | undefined, gone: string): void => {
    if (!now) throw new Refused(gone);
    if (now.mark !== input.mark) throw new Refused(CHANGED);
  };
  switch (tool) {
    case OUTSIDE.deleteSchedule: {
      const id = Number(input.id);
      same(scheduleTarget(kernel, id), "that schedule is no longer there");
      kernel.deleteSchedule(id);
      return { deleted: "schedule", id };
    }
    case OUTSIDE.forgetMemory: {
      const key = text(input, "key");
      const scope = input.scope === "global" ? GLOBAL_SCOPE : callerScope(caller.name);
      same(claimTarget(kernel, key, scope), "that claim is no longer there");
      const gone = kernel.facts.delete(kernel.profile.ownerId, key, scope);
      if (gone.evidence.length) kernel.events.redact(gone.evidence);
      return { deleted: "memory", key };
    }
    case OUTSIDE.trashFile: {
      same(fileTarget(kernel, text(input, "path")), "that file is no longer there");
      const item = trashEntry(kernel.workspace, text(input, "path"));
      kernel.carryOutside(item.path, placeInTrash(item));
      return { deleted: "file", path: item.path, trash: item.id };
    }
    case OUTSIDE.startJob: {
      const started = startJob(kernel, caller, { task: text(input, "task"), ...(typeof input.project === "string" ? { project: input.project } : {}) });
      kernel.letPast(started.job);
      return started;
    }
    case OUTSIDE.replyJob: {
      const said = replyJob(kernel, caller, { job: text(input, "job"), text: text(input, "text") });
      kernel.letPast(said.job);
      return said;
    }
    default:
      throw new Refused(`KOS does not know the request ${tool}`);
  }
}

/**
 * Carry out an ask the owner approved (kernel/decisions.ts). Held to the
 * caller as it stands now: a grant narrowed to reading since it asked does
 * nothing (a revoked caller's asks lapsed with its key, and are refused
 * before they reach here). What came of it is kept for the caller.
 */
export async function performOutsideAction(kernel: Kernel, action: PendingAction, input: Record<string, unknown>): Promise<{ content: string; isError: boolean }> {
  const ask = kernel.callerLedger.askOf(action.id);
  const caller = ask ? kernel.callers.get(ask.id) : undefined;
  const settle = (result: Record<string, unknown>, isError: boolean): { content: string; isError: boolean } => {
    const content = JSON.stringify(result);
    kernel.callerLedger.settleAsk(action.id, content);
    return { content, isError };
  };
  if (!caller || caller.grant?.mode !== "act") return settle({ error: "the app that asked may no longer act, so nothing was done" }, true);
  try {
    return settle(perform(kernel, caller, action.tool, input), false);
  } catch (err) {
    return settle({ error: err instanceof Error ? err.message : String(err) }, true);
  }
}
