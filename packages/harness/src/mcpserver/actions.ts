import { titleFromText } from "../kernel/conversations.js";
import { trashEntry } from "../kernel/filetrash.js";
import type { Kernel } from "../kernel/kernel.js";
import type { Caller } from "../memory/callers.js";
import { callerScope, GLOBAL_SCOPE } from "../memory/facts.js";
import type { PendingAction } from "../ops/approvals.js";
import { parseRates, RATES_KEY } from "../ops/spend.js";
import { budgetUse, type BudgetUse } from "./budget.js";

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

/**
 * Tools a job never holds, whatever its chat's scope: handing its work to
 * another chat (which would shed these rules), a paired device or the
 * owner's Chrome, and the secrets tools.
 */
export const OUTSIDE_WITHHELD: readonly string[] = ["chats.handoff", "computer", "chrome", "secrets"];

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

export type CallerRef = Pick<Caller, "id" | "name">;

/** A request that cannot be met, said to the caller as it is. */
export class Refused extends Error {}

/** What a caller's budget stands at now. */
export function budgetOf(kernel: Kernel, caller: Pick<Caller, "id" | "grant">): BudgetUse {
  return budgetUse(caller, { ledger: kernel.callerLedger, spend: kernel.spend, runs: kernel.runs, rates: parseRates(kernel.settings.get(RATES_KEY)), timezone: kernel.profile.timezone });
}

/** Say the caller's words in a job's chat, as that caller's and nobody else's. The turn runs behind; its end is read from the chat. */
function sayInJob(kernel: Kernel, caller: CallerRef, job: string, text: string): void {
  void kernel
    .handleMessage(text, { sessionId: job, origin: "system", attended: false, via: JOB_CHANNEL, from: { kind: "app", name: caller.name } })
    .catch((err: unknown) => console.error(`job ${job}: ${err instanceof Error ? err.message : String(err)}`));
}

/** Start a job: a new chat, in a project when one is named, with the task as its first words. */
export function startJob(kernel: Kernel, caller: CallerRef, input: { task: string; project?: string }): { job: string } {
  if (kernel.killSwitch.halted) throw new Refused("KOS is halted, so no job starts until the owner resumes it");
  if (input.project !== undefined && !kernel.manifest.get(input.project)) throw new Refused(`no project called ${input.project}`);
  const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, channel: JOB_CHANNEL, title: titleFromText(input.task), ...(input.project !== undefined ? { projectSlug: input.project } : {}) });
  kernel.callerLedger.addJob(chat.id, caller);
  if (input.project !== undefined) kernel.manifest.touchProject(input.project);
  sayInJob(kernel, caller, chat.id, input.task);
  return { job: chat.id };
}

/** Say more in a job the caller started. */
export function replyJob(kernel: Kernel, caller: CallerRef, input: { job: string; text: string }): { job: string } {
  if (kernel.killSwitch.halted) throw new Refused("KOS is halted, so nothing is said until the owner resumes it");
  ownJob(kernel, caller, input.job);
  sayInJob(kernel, caller, input.job, input.text);
  return { job: input.job };
}

/** A job by its id, when it is this caller's and its chat is still there: any other id is unknown to it. */
export function ownJob(kernel: Kernel, caller: CallerRef, job: string): string {
  if (kernel.callerLedger.jobOf(job)?.callerId !== caller.id || !kernel.conversations.get(job)) throw new Refused(`no job ${job} of yours`);
  return job;
}

/** Leave an ask in the owner's Inbox for a caller. Nothing is done until the owner says yes there. */
export function askOwner(kernel: Kernel, caller: CallerRef, tool: string, args: Record<string, unknown>, reason: string): PendingAction {
  const action = kernel.raiseAsk({
    tool,
    args: { caller: caller.name, ...args },
    riskTier: "risky",
    reason,
    userId: `caller:${caller.name}`,
    owner: false,
    attended: false,
    taint: [{ kind: "agent", where: caller.name }],
  });
  kernel.callerLedger.addAsk(action.id, caller);
  return action;
}

/** Who asked, for an ask that came from a caller: one it left itself, or one raised inside a job of its. */
export function outsideAsker(kernel: Kernel, action: Pick<PendingAction, "id" | "conversationId">): string | undefined {
  const name = kernel.callerLedger.askOf(action.id)?.caller ?? (action.conversationId ? kernel.callerLedger.jobOf(action.conversationId)?.caller : undefined);
  return name === undefined ? undefined : `${name}, an outside app`;
}

function text(input: Record<string, unknown>, key: string): string {
  const v = input[key];
  if (typeof v !== "string" || !v) throw new Refused(`the ask holds no ${key}`);
  return v;
}

/** The thing an approved ask does, through the functions the dashboard's own routes call. */
function perform(kernel: Kernel, caller: Caller, tool: string, input: Record<string, unknown>): Record<string, unknown> {
  switch (tool) {
    case OUTSIDE.deleteSchedule: {
      const id = Number(input.id);
      if (!kernel.deleteSchedule(id)) throw new Refused("that schedule is no longer there");
      return { deleted: "schedule", id };
    }
    case OUTSIDE.forgetMemory: {
      const key = text(input, "key");
      const scope = input.scope === "global" ? GLOBAL_SCOPE : callerScope(caller.name);
      const gone = kernel.facts.delete(kernel.profile.ownerId, key, scope);
      if (gone.evidence.length) kernel.events.redact(gone.evidence);
      if (!gone.removed) throw new Refused("that claim is no longer there");
      return { deleted: "memory", key };
    }
    case OUTSIDE.trashFile: {
      const item = trashEntry(kernel.workspace, text(input, "path"));
      return { deleted: "file", path: item.path, trash: item.id };
    }
    case OUTSIDE.startJob:
      return startJob(kernel, caller, { task: text(input, "task"), ...(typeof input.project === "string" ? { project: input.project } : {}) });
    case OUTSIDE.replyJob:
      return replyJob(kernel, caller, { job: text(input, "job"), text: text(input, "text") });
    default:
      throw new Refused(`KOS does not know the request ${tool}`);
  }
}

/**
 * Carry out an ask the owner approved (kernel/decisions.ts). Held to the
 * caller as it stands now: a key revoked, or a grant narrowed to reading,
 * since it asked does nothing. What came of it is kept for the caller.
 */
export async function performOutsideAction(kernel: Kernel, action: PendingAction, input: Record<string, unknown>): Promise<{ content: string; isError: boolean }> {
  const ask = kernel.callerLedger.askOf(action.id);
  const caller = ask ? kernel.callers.get(ask.callerId) : undefined;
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
