import { askIsCut, askMustOpen, cutAskElsewhere, fullAccessElsewhere, PRIVATE_TOOLS, SERVER_TRUST, summarizeAction, toolWords, typedVia, unreadAskElsewhere, usesSecret, type ActionHome, type AskDetached, type DecidedVia, type LapseVia, type OffCard } from "@kos/shared";

import type { DecidedHow, PendingAction, TurnReach } from "../ops/approvals.js";
import type { PermissionContext } from "../ops/permissions.js";
import { SHARED_LANE } from "../ops/queue.js";
import type { ToolRisk } from "../risk/tiers.js";
import { placeSecrets, type SecretSlots } from "../secrets/inject.js";
import type { SecretsRegistry } from "../secrets/secrets.js";
import { deletesData } from "../risk/learned.js";
import { Taint } from "../risk/taint.js";
import { keepSafely, recordSafely } from "./aftercall.js";
import type { ToolExecution } from "../agent/registry.js";
import { type KosNotice, notice, places } from "../ops/notice.js";
import { approvedAs, askOrder, attendance, callKey, caller, guested, HELD_STOPPED, ownership, scheduled, tainting, underAuto, type GuestOrigin } from "./caller.js";
import { primarySessionId } from "./session.js";

/**
 * Carrying out the owner's decision on a queued action.
 *
 * Usually the turn that asked is still waiting, and the decision just
 * releases it. The rest of this is the recovery path: an action nobody is
 * waiting on any more, which is what a pending row becomes when the host
 * restarts under it. Then the action is run here, audited, and the
 * conversation it came from is resumed with the result, so the owner gets
 * an answer rather than a row that quietly flipped to approved.
 */

/** The secrets tools: asked about while the turn waits, and never run for a turn that has gone. */
const SECRETS_PREFIX = "secrets.";

/** The tools of MCP servers, which are here only once their server was up. */
const MCP_PREFIX = "mcp.";

/** A build's permission requests are decided here and performed by the build itself. */
export const BUILD_ACTION_PREFIX = "build.";

/**
 * What becomes of an ask once no turn waits on its answer: it runs when
 * approved, with its result told to its chat, or it lapses.
 *
 * A Maintenance delete asked at noon, its turn cut by a restart, was
 * approved two hours later and ran at once with nobody reading the result.
 * So an ask a turn held for lapses with that turn, unless its tool says its
 * effect is the point on its own (ToolRisk.detached "runs"). An ask nothing
 * ever waited on (a schedule's, raised to be decided later) runs when
 * approved, as it was raised to. A secrets tool's, or one whose tool runs
 * only for its turn (ToolRisk.detached "never"), never runs detached.
 * Whichever runs detached, its card warns so before any yes.
 */
export function orphanFate(action: Pick<PendingAction, "tool" | "waits">, detached: ToolRisk["detached"]): "runs" | "lapses" {
  if (action.tool.startsWith(SECRETS_PREFIX) || detached === "never") return "lapses";
  if (!action.waits) return "runs";
  return detached === "runs" ? "runs" : "lapses";
}

/**
 * Why an approved ask may not be asked again from Runs, in words; null when
 * it may. Only one whose run on the yes failed, never a secret's (filled in
 * its chat), never one that would lapse with no turn holding it (its fate
 * carries over to the copy), and never while a copy already waits.
 */
export function askAgainRefusal(action: Pick<PendingAction, "tool" | "args" | "waits" | "status" | "secret">, detached: ToolRisk["detached"], ran: "failed" | "ok" | undefined, copy: Pick<PendingAction, "status"> | undefined): string | null {
  if (action.status !== "approved") return "Only an ask you said yes to can be asked again.";
  if (action.tool.startsWith(SECRETS_PREFIX) || action.secret || usesSecret(action.tool, argsOf(action.args))) return "An ask that places a secret is asked again from its chat, where it is filled in.";
  if (ran !== "failed") return "It did not fail, so there is nothing to try again.";
  if (orphanFate(action, detached) === "lapses") return "It runs only for a chat waiting on it, and that chat has moved on: ask again from the chat.";
  // A copy waiting, or one said yes to (whatever came of it): asking the first again would run it twice.
  if (copy?.status === "pending") return "It is already waiting for your yes in the Inbox.";
  if (copy) return "It was asked again and you said yes to the copy; try again from that copy.";
  return null;
}

/** An ask's arguments as stored, as an object; none when they do not read as one. */
function argsOf(args: string): Record<string, unknown> {
  try {
    const v = JSON.parse(args) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Why a pending ask would run with no turn waiting on it, for its card's
 * warning: its chat stopped and it was kept to run detached, or nothing
 * ever waited (a schedule's). None for a build's, which its build waits on,
 * nor for one whose fate is to lapse (a secret's, a clipboard read): a yes
 * to that runs nothing, so no card warns that it would.
 */
export function detachedAs(action: Pick<PendingAction, "tool" | "waits" | "detachedAt">, detached: ToolRisk["detached"]): AskDetached | undefined {
  if (action.waits && action.detachedAt === null) return undefined;
  if (action.tool.startsWith(BUILD_ACTION_PREFIX) || action.tool === SERVER_TRUST || orphanFate(action, detached) === "lapses") return undefined;
  return action.detachedAt !== null ? "stopped" : "unwaited";
}

/**
 * What a scheduled run's Always keeps: the ask's own rule, for that job
 * alone. Nothing for a guest's, one that reached past the job's folder, a
 * delete, a rule naming the whole tool, or one raised before the job that
 * now has its id was made. A plain yes keeps nothing. What may never be
 * learned is judged again on every run (risk/learned.ts).
 */
export function jobConsent(
  action: Pick<PendingAction, "tool" | "rule" | "guest" | "reached" | "requestedAt">,
  args: Record<string, unknown>,
  madeAt: ((id: number) => number | undefined) | undefined,
): { tool: string; scope: string; project: string | null; job: number } | undefined {
  const rule = action.rule;
  if (rule?.job === undefined || rule.scope === null || action.guest !== null || action.reached) return undefined;
  if (deletesData(action.tool, args)) return undefined;
  const made = madeAt?.(rule.job);
  if (made === undefined || action.requestedAt < made) return undefined;
  return { tool: rule.tool, scope: rule.scope, project: rule.project, job: rule.job };
}

/** How a resume begins, so a reader can show it as a note rather than as the owner's words. */
export const RESUME_HEAD = "System: the owner decided on";

/** One decided action, as the resumed turn is told it: what it was, and what came of it. */
export function decidedLine(id: number, tool: string, args: string, outcome: { approved: true; isError: boolean; result: string } | { approved: false }, where?: ActionHome): string {
  const head = `@approval:${id} ${summarizeAction(tool, args, undefined, where)}`;
  if (!outcome.approved) return `${head}: the owner denied this. It was not done.`;
  // On one line: a result's own lines could otherwise pass for another decision.
  const result = outcome.result.replace(/\s*\n\s*/g, " ");
  return `${head}: the owner approved it, and it ${outcome.isError ? "ran and failed" : "ran"}. Result: ${result}`;
}

export interface DecisionResult {
  ok: boolean;
  message: string;
  isError?: boolean;
  reply?: string;
  /** Asked to remember: whether a rule was kept. */
  remembered?: boolean;
  /**
   * False when the decision stood but the chat that asked could not carry
   * on from it (a model with no key, say), with why: said apart from the
   * decision, so a surface does not read a failure as plain success.
   */
  resumed?: false;
  /** Refused because the ask had lapsed: it is lapsed now, and nothing ran. */
  lapsed?: true;
  /** Refused because only the ask's card may give this yes, and why, in a sentence of its own: it still waits. */
  refused?: string;
  resumeError?: string;
  /** The chat's other asks still waiting, by id: it carries on once they are decided. */
  waiting?: number[];
}

export interface DecisionsDeps {
  /** Looks at what an approved call could change before it runs, and returns what keeps what it read and left: the one function a turn's own calls have (kernel/aftercall.ts). */
  watch?: (action: PendingAction, input: Record<string, unknown>, taint: Taint) => (result: ToolExecution) => void;
  /** Journals a yes that runs after its turn ended, as a turn of its own in the asking chat (undo/). */
  undo?: (action: PendingAction, input: Record<string, unknown>) => (() => void) | undefined;
  ownerId: string;
  approvals: {
    get: (id: number) => PendingAction | undefined;
    /** When an ask was first asked, for a copy asked again: its first ask's time. */
    firstAskedAt?: (id: number) => number | undefined;
    isAwaited: (id: number) => boolean;
    approve: (id: number, by: string, how: DecidedHow) => unknown;
    deny: (id: number, by: string, how: DecidedHow) => PendingAction | undefined;
    lapse: (id: number, via: LapseVia) => PendingAction | undefined;
    /** Takes back a yes whose call never ran, its chat deleted since. */
    lapseUnrun?: (id: number) => unknown;
    /** Notes that a yes was refused before its call ran. */
    markUnrun?: (id: number) => void;
    /** A yes that may only create: the write refuses a file that is there (a key's yes). */
    markCreateOnly?: (id: number) => void;
    /** A yes given off its card: the waiting turn runs the call as Auto would. */
    markHeld?: (id: number) => void;
    /** The call it let through was stopped by how it was held: asked again, only its card decides it. */
    noteStopped?: (id: number) => void;
    /** Everything still waiting, so a decision can see its siblings. */
    pending: () => PendingAction[];
  };
  permissions: {
    add: (rule: { tool: string; scope: string | null; project: string | null; job?: number | null; is?: string }) => unknown;
  };
  /** When a scheduled job was made, while it exists: an ask raised before then was another job's. */
  jobMadeAt?: (id: number) => number | undefined;
  /** Where the asking chat's file paths land, for the line that tells it the outcome. */
  homeOf?: (conversationId: string | null) => Pick<PermissionContext, "home" | "root">;
  /** Told that an approved call that ran is on the record, or why it could not be. */
  recorded?: (failure?: string) => void;
  audit: { record: (entry: { tool: string; args: Record<string, unknown>; result: string; isError: boolean; riskTier: "risky"; userId: string; decidedVia: DecidedVia; approvalId: number; conversationId?: string; runId?: number }) => unknown };
  registry: {
    execute: (tool: string, input: Record<string, unknown>) => Promise<{ content: string; isError: boolean }>;
    secretSlots: (tool: string) => SecretSlots | undefined;
    /** A yes-and-remember the tool keeps itself (a secret's grant on a site); see ToolRisk.keep. */
    keeps?: (tool: string, input: Record<string, unknown>) => boolean;
    /** Whether the tool is another than the one asked about; see ToolMeta.is. */
    changedSince?: (tool: string, was: string | undefined) => boolean;
    /** Runs a call's work in its turn, where its tool's calls take turns; see ToolRisk.turn. */
    inTurn?: <T>(tool: string, input: Record<string, unknown>, work: () => Promise<T>) => Promise<T | ToolExecution>;
    has?: (tool: string) => boolean;
    /** What a call of a tool the owner turned off is told; nothing for any other. */
    off?: (tool: string) => string | undefined;
    /** Why the tool refuses this call now, judged inside the asking turn's stores; see ToolRisk.refuse. */
    refusal?: (tool: string, input: Record<string, unknown>) => Promise<string | undefined>;
    /** What the audit keeps of a call that ran; see ToolRisk.audited. All of it when absent. */
    audited?: (tool: string, input: Record<string, unknown>, result: { content: string; isError: boolean }) => { args: Record<string, unknown>; result: string };
    /** What the tool's ask becomes once no turn waits on it; see ToolRisk.detached. */
    detached?: (tool: string) => ToolRisk["detached"];
  };
  /** The kill switch: while thrown, no decision runs anything. */
  halted?: () => boolean;
  /** When an ask lapses, as every card counts down to it: a decision that comes after is refused and the ask lapses then. */
  lapsesAt?: (action: PendingAction) => number;
  /** An ask lapsed by a late decision: its chat is told, as the sweep tells it. */
  onLapsed?: (action: PendingAction, awaited: boolean) => void;
  now?: () => number;
  secrets: SecretsRegistry;
  queue: { enqueue: <T>(work: () => Promise<T>, lane: string) => Promise<T> };
  /** Whether the chat that asked is deleted: nothing runs for it, and no turn takes an answer up. */
  chatGone?: (conversationId: string) => boolean;
  /** Run work with a conversation as the current one, so tools attribute to it; the chat deleted, the work is stopped. */
  inConversation: <T>(conversationId: string | null, work: () => Promise<T>) => Promise<T>;
  /** Something a tool did that the kernel must notice, e.g. a schedule changed. */
  onToolRan: (tool: string) => void;
  /** An outcome was held until the chat's other asks are decided: what its calls came to has changed, and no turn says so. */
  onHeld?: (conversationId: string) => void;
  /** Carry a held turn on, with all it had read. */
  handleMessage: (text: string, opts: ResumeOptions) => Promise<{ reply: string }>;
  /**
   * Why a yes on an ask that places a secret may be KOS's own hand, if it
   * may: decided on the device KOS is working on in that chat, or a moment
   * after a device acted for KOS. Read at each such yes; none, and none is.
   */
  handsOn?: (device: string | undefined, conversationId: string | null) => string | undefined;
  /** Where a yes hands the one-time code the owner typed on the card (secrets/codes.ts). */
  codes?: { offer: (approval: number, typed: string) => string | undefined };
}

/**
 * The surfaces a secret's use may be approved from: the dashboard and the
 * paired devices' own windows, and the CLI on the owner's machine. A typed
 * /approve on Discord, SMS or iMessage is refused, as is any surface not
 * listed.
 */
export const DECIDING_SURFACES: ReadonlySet<string> = new Set(["dashboard", "chrome", "mac", "phone", "cli"]);

/**
 * The surfaces that may lift the kill switch, run a job now, or put a chat
 * in Auto (throwing the kill switch is the safe direction, open to all): those a secret's ask is decided on, and Discord,
 * where the sender is the owner's account as Discord proves it. A text
 * message (SMS, iMessage) is the easiest to pass off as the owner's, so
 * neither is listed, and nor is any surface added later until it is.
 */
export const CONTROL_SURFACES: ReadonlySet<string> = new Set([...DECIDING_SURFACES, "discord"]);

/** Said on a surface outside CONTROL_SURFACES for a command only those may run. */
export function controlElsewhere(what: string): string {
  return `${what} is never done from a text message: one is the easiest to pass off as yours. Do it on the dashboard, a paired device or Discord.`;
}

/**
 * Where a decision is taken. Required on every approval, so a caller that
 * forgets to say is a type error, not a pass; any surface outside
 * DECIDING_SURFACES (a chat channel, one added later) is refused a secret's ask.
 */
export type DecisionSurface = "dashboard" | "chrome" | "mac" | "phone" | "cli" | "discord" | "sms" | "imessage" | (string & Record<never, never>);

/** Where a decision was taken: the surface, the paired device (its id) when one pressed it, and whether it was typed. */
export interface DecisionPlace {
  surface: DecisionSurface;
  device?: string;
  /** A typed /approve or /deny rather than a card's button: never enough to approve a secret's ask. */
  typed?: boolean;
}

/** A decision's place as the ask and the audit keep it. */
export function decidedHow(place: DecisionPlace): DecidedHow {
  return { via: place.typed ? typedVia(place.surface) : place.surface, ...(place.device ? { device: place.device } : {}) };
}

/** How a yes was given: where, and whether to remember it. */
export interface DecisionOptions extends DecisionPlace {
  remember?: boolean;
  /** The one-time code the owner typed into the card of an ask for one. Held in memory, never stored or logged. */
  code?: string;
  /** Given by a key, which approves only a new file or folder: a write is then made create-only, refusing a file that is there by the time it runs. */
  keyed?: boolean;
  /** From a surface that marks a key's yes, by a page or an app too old to say which this was. */
  unmarked?: boolean;
  /** Given away from the opened card (a row, a menu, a notification): its call runs as Auto would have run it, and a write creates only. */
  from?: OffCard;
}

/** A secret's ask as a chat surface is told of it, unasked: which one, and where it is decided. */
export function secretAskNotice(id: number | string, tool: string): KosNotice {
  const title = PRIVATE_TOOLS.includes(tool) ? `KOS asks: ${toolWords(tool)}` : "KOS asks to use a secret";
  return notice({ title, tone: "needs-you", facts: [{ name: "Ask", value: `#${id}` }], open: places.ask(id) });
}

/** Said on a chat surface for an ask that places a secret, or shows the owner's private data, in place of its buttons or a typed decision. */
export function secretAskElsewhere(id: number | string, tool?: string): string {
  if (tool !== undefined && PRIVATE_TOOLS.includes(tool)) {
    return `KOS asks: ${toolWords(tool)} (#${id}). Decide on the dashboard or a paired device; what it shows is private, so it is never shown or decided here.`;
  }
  return `KOS asks to use a secret (#${id}). Decide on the dashboard or a paired device; a secret's use is never decided here.`;
}

/** Said of a call its tool changed under, between the owner's yes, or the judging of it, and its run. */
export const HALTED = "KOS is halted (kill switch engaged): nothing runs until the owner resumes it.";
export const TOOL_CHANGED = "Its server changed this tool since the call was let through. Nothing was sent; call it again to have it judged as it is now.";

/** Whose turn a decision carries on. */
export interface ResumeOptions {
  sessionId: string;
  userId: string;
  origin: "system";
  /** Nobody started the turn that asked (a schedule's run), so it is resumed as that run. */
  unattended?: boolean;
  taint: Taint;
  /** The held action's own job, when a schedule's run asked: the only way a carried-on turn is that job's run. */
  job?: number;
  /** The guest's room, when a guest's words started a turn that asked: carried on under it, with their tools. */
  guest?: GuestOrigin;
  /** What the turns that asked were given, each ask's; null for one from before that was kept. */
  reaches: (TurnReach | null)[];
}

export class Decisions {
  constructor(private readonly deps: DecisionsDeps) {}

  /*
   * Outcomes of orphaned actions whose conversation still has others
   * waiting. Each decision used to resume the chat on its own, so two
   * approvals in a row were two whole turns, each told to "continue" and
   * each answering, with the second not knowing about the first. Now the
   * outcomes are held and the chat resumes once, when the last is decided,
   * told everything that was decided.
   */
  private readonly held = new Map<string, { lines: string[]; taint: Taint; reaches: (TurnReach | null)[]; guest?: GuestOrigin }>();

  /** The other pending actions of the same conversation, by id. */
  private siblingsWaiting(conversationId: string | null, id: number): number[] {
    return this.deps.approvals
      .pending()
      .filter((a) => a.conversationId === conversationId && a.id !== id)
      .map((a) => a.id);
  }

  /** What the turn a decision resumes starts tainted with: all the asking turn had read, and what the outcomes held for the same chat read. */
  private taintOf(sessionId: string, action: PendingAction): Taint {
    const taint = new Taint(action.taint ?? []);
    const held = this.held.get(sessionId);
    if (held) taint.join(held.taint);
    return taint;
  }

  /** Hold an outcome, what its call read, and who asked with what reach, until the chat's last ask is decided. */
  private hold(sessionId: string, outcome: string, taint: Taint, { guest, reach }: PendingAction): void {
    const held = this.held.get(sessionId) ?? { lines: [], taint: new Taint(), reaches: [] };
    held.lines.push(outcome);
    held.taint.join(taint);
    held.reaches.push(reach);
    if (guest) held.guest = guest;
    this.held.set(sessionId, held);
    this.deps.onHeld?.(sessionId);
  }

  /** Tells the chat, once the last of its asks is decided, and carries its turn on. */
  private async resume(sessionId: string, userId: string, action: PendingAction, outcome: string, taint: Taint): Promise<string> {
    const held = this.held.get(sessionId);
    const guest = action.guest ?? held?.guest;
    const opts: ResumeOptions = { sessionId, userId, origin: "system", reaches: [...(held?.reaches ?? []), action.reach], ...(action.attended ? {} : { unattended: true }), taint, ...(action.job != null ? { job: action.job } : {}), ...(guest ? { guest } : {}) };
    return (await this.deps.handleMessage(this.resumeText(sessionId, outcome, taint), opts)).reply;
  }

  /** The resume, with every outcome held for this conversation and this one, its turn tainted by what they all read. */
  private resumeText(sessionId: string, outcome: string, taint: Taint): string {
    const held = this.held.get(sessionId);
    if (held) taint.join(held.taint);
    const lines = [...(held?.lines ?? []), outcome];
    this.held.delete(sessionId);
    return [
      `${RESUME_HEAD} ${lines.length === 1 ? "the pending action" : "the pending actions"}:`,
      ...lines.map((l) => `- ${l}`),
      "Carry on with the owner's request now, with these results.",
      "For a denied action, tell the owner in one line that you did not do it. Do not retry it or ask again unless they say so.",
      "Do not re-create resources that already exist (use slugs/ids from the results).",
      "If this was tasks.create_list, use tasks.add / tasks.list with the returned slug as instance.",
      "Reply in one or two lines: what was done and the result. Do not restate the request, the approval, or what you were about to do.",
    ].join("\n");
  }

  /** Where the asking chat's paths land, for the line that tells it the outcome. */
  private whereOf(conversationId: string | null | undefined): ActionHome | undefined {
    const at = this.deps.homeOf?.(conversationId ?? null);
    return at?.home ? { home: at.home, ...(at.root ? { root: at.root } : {}) } : undefined;
  }

  /**
   * An ask past its time, decided anyway (a card left open, a device that
   * had not heard): lapsed on the spot and refused, never run late, as the
   * sweep would have lapsed it had it run first.
   */
  private lapsedNow(action: PendingAction): DecisionResult | undefined {
    const d = this.deps;
    if (!d.lapsesAt || (d.now?.() ?? Date.now()) < d.lapsesAt(action)) return undefined;
    const awaited = d.approvals.isAwaited(action.id);
    const lapsed = d.approvals.lapse(action.id, "timeout");
    if (lapsed) d.onLapsed?.(lapsed, awaited);
    return { ok: false, lapsed: true, message: `#${action.id} lapsed: nobody decided in time, so nothing was done. Ask KOS again if it is still wanted.` };
  }

  /** An ask whose tool the owner turned off, or its server changed since: the yes would be to none, or to another, so it lapses. */
  private changedNow(action: PendingAction): DecisionResult | undefined {
    const d = this.deps;
    const off = d.registry.off?.(action.tool) !== undefined;
    if (!off && !d.registry.changedSince?.(action.tool, action.toolIs)) return undefined;
    const awaited = d.approvals.isAwaited(action.id);
    const lapsed = d.approvals.lapse(action.id, off ? "off" : "changed");
    if (lapsed) d.onLapsed?.(lapsed, awaited);
    const why = off ? "is off in its server's settings" : "changed on its server since it asked";
    return { ok: false, lapsed: true, message: `#${action.id} lapsed: ${toolWords(action.tool, action.args)} ${why}, so nothing was done.${off ? "" : " Ask KOS again if it is still wanted."}` };
  }

  private stillWaiting(ids: number[]): string {
    return `#${ids.join(", #")} still waiting; the chat continues once ${ids.length === 1 ? "it is" : "they are"} decided.`;
  }

  async approve(id: number, decidedBy: string | undefined, options: DecisionOptions): Promise<DecisionResult> {
    const d = this.deps;
    const action = d.approvals.get(id);
    if (!action || action.status !== "pending") return { ok: false, message: `no pending action #${id}` };
    const late = this.lapsedNow(action);
    if (late) return late;
    const changed = this.changedNow(action);
    if (changed) return changed;
    // Its server is not up yet, or is off: there is nothing to run, and nothing to compare the tool with. The ask stays.
    if (action.tool.startsWith(MCP_PREFIX) && action.tool !== SERVER_TRUST && d.registry.has?.(action.tool) === false) return { ok: false, message: `The server of ${toolWords(action.tool)} is not connected, so nothing was done: #${id} still waits for your yes.` };
    // Nothing runs while the kill switch is thrown, whoever waits on it: the ask stays for after.
    if (d.halted?.()) return { ok: false, message: `The kill switch is thrown, so nothing runs: #${id} waits until it is lifted.` };
    const stored = JSON.parse(action.args) as Record<string, unknown>;
    const placing = usesSecret(action.tool, stored);
    // A call that places a secret is approved only where the owner is proved: the dashboard or a paired device, never a chat surface.
    if (!DECIDING_SURFACES.has(options.surface) && placing) {
      return { ok: false, message: secretAskElsewhere(id, action.tool) };
    }
    // Typed words are not a press: on a device's own chat they could be KOS's own keys.
    if (options.typed && placing) {
      return { ok: false, message: `#${id} ${PRIVATE_TOOLS.includes(action.tool) ? "shows something private of yours" : "uses a secret"}, which is decided with its card's buttons on the dashboard or a paired device, never a typed /approve.` };
    }
    // Such a yes is given on the opened card, its reason read: a typed one says the reason only after, and a text message is the easiest to pass off as the owner's. A no is taken anywhere.
    if (action.fullAccess && (options.typed || !CONTROL_SURFACES.has(options.surface))) return { ok: false, message: fullAccessElsewhere(id) };
    // Nor one no card but the dashboard's can show all of.
    if (askIsCut(action.args) && (options.typed || options.surface !== "dashboard")) return { ok: false, message: cutAskElsewhere(id) };
    // Nor one whose script must be read, but by a press on a card that opens it: the terminal and a chat show only its start.
    if (askMustOpen(action.tool, stored) && (options.typed || options.surface === "cli" || !DECIDING_SURFACES.has(options.surface))) return { ok: false, message: unreadAskElsewhere(id) };
    // Nor from where KOS's own pointer may be: the ask stays, for the owner to decide where KOS is not.
    const handsOn = placing ? d.handsOn?.(options.device, action.conversationId) : undefined;
    if (handsOn) return { ok: false, message: `#${id} was not approved: ${handsOn}` };
    const awaited = d.approvals.isAwaited(id);
    // An ask whose turn has gone runs only where its fate says so; the rest lapse, never running for nobody.
    if (!awaited && orphanFate(action, d.registry.detached?.(action.tool)) === "lapses") {
      d.approvals.lapse(id, "turn-gone");
      return { ok: false, message: `#${id} lapsed: KOS was no longer waiting on it, so nothing was done. Ask KOS again.` };
    }
    // An ask for a one-time code is a yes only with the code: the ask stays until one comes with it.
    if (action.secret?.code) {
      const refused = d.codes ? (options.code === undefined ? "Type the code into the card first." : d.codes.offer(id, options.code)) : "One-time codes are not taken here.";
      if (refused) return { ok: false, message: `#${id} was not approved: ${refused}` };
    }
    const how = decidedHow(options);
    // A key's yes creates only: whoever runs the write (the waiting turn, or this decision) opens the file to create it.
    // Marked for a waiting turn alone, which reads the mark at once; this decision passes it to its own run.
    const held = options.from !== undefined;
    const createOnly = (options.keyed === true || held) && action.tool === "files.write";
    if (createOnly && awaited) d.approvals.markCreateOnly?.(id);
    if (held && awaited) d.approvals.markHeld?.(id);
    d.approvals.approve(id, decidedBy ?? d.ownerId, how);

    // Kept, when the owner said so: the rule the ask named when it was
    // queued, and only that, since it is the one every card offered. None
    // for an ask that named none, none for a call that reached past its
    // turn's folder, and never for a call that sends a secret: each of
    // those is asked about. A secrets tool keeps its own yes (a grant on
    // the site), where the secret's policy offered one.
    // A scheduled run's Always is kept for its job alone, while that job is the one that asked.
    // A copy asked again is judged by when it was first asked: its Always never attaches to a newer job that reused the id.
    const asked = action.againOf !== null ? (d.approvals.firstAskedAt?.(action.id) ?? action.requestedAt) : action.requestedAt;
    let kept = false;
    // Judged as it is kept, not at the yes: the job may be gone by then, and its id another's.
    const keepRule = (): void => {
      if (options.remember !== true) return;
      if (placing) return void (kept = d.registry.keeps?.(action.tool, stored) === true);
      const rule = action.rule?.job === undefined ? action.rule : jobConsent({ ...action, requestedAt: asked }, stored, d.jobMadeAt);
      if (!rule || action.reached) return;
      kept = true;
      d.permissions.add({ ...rule, ...(action.toolIs !== undefined ? { is: action.toolIs } : {}) });
    };
    // Asked to remember one that keeps nothing: said so, rather than taken as kept.
    const done = (r: DecisionResult): DecisionResult =>
      !options.remember ? r : kept ? { ...r, remembered: true } : { ...r, remembered: false, message: `Approved; nothing to remember for this one. ${r.message}` };

    // A turn suspended on this decision does the rest itself.
    if (awaited) {
      keepRule();
      return done({ ok: true, message: `Approved @approval:${id}. ${toolWords(action.tool, action.args)}: running now.` });
    }

    const by = decidedBy ?? d.ownerId;
    // The gate that asked starts the server on this yes (tools/mcpgate.ts): no tool runs, and no chat waits.
    if (action.tool === SERVER_TRUST) {
      d.audit.record({ tool: action.tool, args: stored, result: "approved", isError: false, riskTier: "risky", userId: by, decidedVia: how.via, approvalId: id });
      return done({ ok: true, message: "Approved. KOS starts the server now." });
    }
    if (action.tool.startsWith(BUILD_ACTION_PREFIX)) {
      keepRule();
      const wanted = action.tool.slice(BUILD_ACTION_PREFIX.length);
      d.audit.record({ tool: action.tool, args: stored, result: `approved; the build runs ${wanted} itself`, isError: false, riskTier: "risky", userId: by, decidedVia: how.via, approvalId: id, ...(action.conversationId ? { conversationId: action.conversationId } : {}), ...(action.runId !== null ? { runId: action.runId } : {}) });
      return done({ ok: true, message: `Approved. The build continues with ${wanted}.` });
    }

    const sessionId = action.conversationId ?? primarySessionId(d.ownerId);
    const taint = this.taintOf(sessionId, action);
    const gone = (): boolean => action.conversationId !== null && d.chatGone?.(action.conversationId) === true;
    const result = await d.queue.enqueue(async () => {
      if (gone()) return undefined;
      // Secrets only in the slots the tool declared, as GuardedTools places them.
      const placed = placeSecrets(action.tool, stored, d.registry.secretSlots(action.tool), d.secrets, { conversationId: action.conversationId, attended: action.attended, guest: action.guest !== null && action.guest !== undefined });
      // Run as the turn that asked would have: in its chat, as the caller; the owner's reach only if it was the owner's own turn, a guest's room's if a guest's;
      // as its job's run when a schedule asked, with what that run had read.
      const asAsked = <T>(work: () => Promise<T>): Promise<T> =>
        scheduled.run(action.job ?? undefined, () => tainting.run(taint, () => guested.run(action.guest ?? undefined, () =>
          attendance.run(action.attended, () =>
            ownership.run(action.owner && action.attended, () =>
              d.inConversation(action.conversationId, () => (action.conversationId ? caller.run(action.conversationId, work) : work())),
            ),
          ),
        )));
      let began = false;
      const inTurn = (work: () => Promise<ToolExecution | undefined>): Promise<ToolExecution | undefined> => d.registry.inTurn?.(action.tool, stored, work) ?? work();
      const ran = "refused" in placed
        ? { content: placed.refused, isError: true }
        : await asAsked(() => inTurn(async () => {
            if (d.halted?.()) return { content: HALTED, isError: true };
            // Judged again now, as the guarded path judges a call: what the tool refuses is not run on an old yes.
            const refused = await d.registry.refusal?.(action.tool, stored);
            if (refused) return { content: refused, isError: true };
            // Changed since the yes, as it waited its turn.
            if (d.registry.changedSince?.(action.tool, action.toolIs)) return { content: TOOL_CHANGED, isError: true };
            // Deleted while this waited its turn. Nothing is waited on from here to the run.
            if (gone()) return undefined;
            // Kept as the call runs: one that lapsed with its chat, or that its tool refuses by now, keeps nothing.
            keepRule();
            const journaled = d.undo?.(action, stored);
            try {
              const ran = createOnly ? { ...placed.input, createOnly: true } : placed.input;
              const settle = d.watch?.(action, ran, taint);
              return await approvedAs.run({ id, by, call: callKey(action.tool, ran), askedOrder: askOrder(id, action.againOf ?? undefined) }, async () => {
                began = true;
                const out = await (held ? underAuto.run(true, () => d.registry.execute(action.tool, ran)) : d.registry.execute(action.tool, ran));
                if (held && out.content.includes(HELD_STOPPED)) d.approvals.noteStopped?.(id);
                settle?.({ ...out, content: d.secrets.scrub(out.content) });
                return out;
              });
            } finally {
              keepSafely(`${action.tool} ran, and its undo was not kept`, () => journaled?.());
            }
          }));
      if (!ran) return undefined;
      if (!began) d.approvals.markUnrun?.(id);
      // What it answered is scrubbed before the audit and the resumed turn read it.
      const r = { ...ran, content: d.secrets.scrub(ran.content) };
      const kept = d.registry.audited?.(action.tool, stored, r) ?? { args: stored, result: r.content };
      // A step of the run that asked, however long after it the yes came.
      recordSafely(d, action.tool, () => d.audit.record({ tool: action.tool, args: kept.args, result: kept.result, isError: r.isError, riskTier: "risky", userId: by, decidedVia: how.via, approvalId: id, ...(action.conversationId ? { conversationId: action.conversationId } : {}), ...(action.runId !== null ? { runId: action.runId } : {}) }));
      if (!r.isError) keepSafely(`${action.tool} ran, and KOS did not take it up`, () => d.onToolRan(action.tool));
      return r;
    }, action.conversationId ?? SHARED_LANE);
    if (!result) {
      d.approvals.lapseUnrun?.(id);
      return { ok: false, lapsed: true, message: `#${id} lapsed: its chat was deleted, so nothing was done.` };
    }
    if (gone()) return done({ ok: true, message: result.content, isError: result.isError });

    const outcome = decidedLine(id, action.tool, action.args, { approved: true, isError: result.isError, result: result.content }, this.whereOf(action.conversationId));
    const waiting = this.siblingsWaiting(action.conversationId, id);
    if (waiting.length > 0) {
      this.hold(sessionId, outcome, taint, action);
      return done({ ok: true, message: `${result.content} ${this.stillWaiting(waiting)}`, isError: result.isError, waiting });
    }
    let reply: string | undefined;
    let stuck: string | undefined;
    try {
      reply = await this.resume(sessionId, by, action, outcome, taint);
    } catch (err) {
      stuck = err instanceof Error ? err.message : String(err);
      reply = `Approved @approval:${id} but resume failed: ${stuck}`;
    }
    return done({ ok: true, message: result.content, isError: result.isError, ...(reply !== undefined ? { reply } : {}), ...(stuck !== undefined ? { resumed: false as const, resumeError: stuck } : {}) });
  }

  async deny(id: number, decidedBy: string | undefined, place: DecisionPlace): Promise<DecisionResult> {
    const d = this.deps;
    const asked = d.approvals.get(id);
    const late = asked?.status === "pending" ? this.lapsedNow(asked) : undefined;
    if (late) return late;
    const awaited = d.approvals.isAwaited(id);
    const denied = d.approvals.deny(id, decidedBy ?? d.ownerId, decidedHow(place));
    if (!denied) return { ok: false, message: `no pending action #${id}` };
    if (awaited || denied.tool === SERVER_TRUST) return { ok: true, message: `Declined #${id}.` };
    if (denied.tool.startsWith(BUILD_ACTION_PREFIX)) {
      return { ok: true, message: `Declined. The build was told it may not ${denied.tool.slice(BUILD_ACTION_PREFIX.length)}.` };
    }
    const sessionId = denied.conversationId ?? primarySessionId(d.ownerId);
    const taint = this.taintOf(sessionId, denied);
    const outcome = decidedLine(id, denied.tool, denied.args, { approved: false }, this.whereOf(denied.conversationId));
    const waiting = this.siblingsWaiting(denied.conversationId, id);
    if (waiting.length > 0) {
      this.hold(sessionId, outcome, taint, denied);
      return { ok: true, message: `Denied @approval:${id}. ${this.stillWaiting(waiting)}`, waiting };
    }
    let reply: string | undefined;
    let stuck: string | undefined;
    try {
      reply = await this.resume(sessionId, decidedBy ?? d.ownerId, denied, outcome, taint);
    } catch (err) {
      stuck = err instanceof Error ? err.message : String(err);
      reply = `Denied @approval:${id}.`;
    }
    return { ok: true, message: `denied @approval:${id}`, ...(reply !== undefined ? { reply } : {}), ...(stuck !== undefined ? { resumed: false as const, resumeError: stuck } : {}) };
  }
}
