import type { GrantHold } from "@kos/browser";
import { AsyncLocalStorage } from "node:async_hooks";

import type { Taint } from "../risk/taint.js";

/**
 * Which conversation is making the current tool call.
 *
 * Turns run concurrently, one lane per conversation, so a single mutable
 * "current conversation" on the kernel is whichever turn started last. A tool
 * that reads it to learn its caller can be told the wrong one: an aside running
 * beside an orchestrator turn took credit for that turn's congregation roster.
 *
 * The toolbox enters this store around each handler it runs, so anything that
 * asks during the call, or in the promise chain the call started, sees the
 * conversation that actually made it. It is a leaf module so the kernel and
 * the toolbox can both import it without a cycle.
 */
export const caller = new AsyncLocalStorage<string>();

/**
 * The model's id for the tool call being executed, where the engine has
 * one. A picture of the browser taken after a step is keyed to it, so the
 * transcript can put the picture under the right card.
 */
export const toolUse = new AsyncLocalStorage<string>();

/**
 * Whether the owner started the turn making the current call.
 *
 * Their own message is attended. A schedule, a blob's own timer, a guest in
 * a channel are not: nobody who could answer a prompt asked for the work.
 * A tool that reaches past the workspace (a computer) reads it to refuse
 * work nobody is watching unless the owner allowed that.
 */
export const attendance = new AsyncLocalStorage<boolean>();

/** True unless the current call is part of a turn the owner did not start. */
export function isAttended(): boolean {
  return attendance.getStore() ?? true;
}

/**
 * Whether the current call is part of the owner's own turn: their own
 * message, on the dashboard or a surface they speak on, and nothing else.
 * Not a schedule's run, a guest's words, a resumed approval, or work another
 * chat passed on, whoever that chat was talking to: what only the owner's
 * turns reach (a blob's artifacts from a root chat) is not laundered through
 * a dispatch. False outside a turn, so a caller that forgets to say is not
 * taken for the owner.
 */
export const ownership = new AsyncLocalStorage<boolean>();

/** True only inside a call of the owner's own turn. */
export function isOwnerTurn(): boolean {
  return ownership.getStore() ?? false;
}

/**
 * Where the turn making the current call came from: the surface its words
 * arrived on ("chrome" for KOS for Chrome's side panel, "mac" for the KOS
 * for Mac window) and those words. A tool that starts something on the
 * owner's own device unasked reads it, so only the owner's words said there
 * do: not a turn typed into the same chat on the dashboard, a dispatch, a
 * schedule or a resumed approval. Absent outside a turn a surface carried.
 */
export interface TurnOrigin {
  surface: string;
  /** The owner's words there; none when a microphone heard them while KOS worked the device. */
  said?: string;
}

export const origin = new AsyncLocalStorage<TurnOrigin>();

/** The surface and words of the turn making the current call, when a surface carried it. */
export function turnOrigin(): TurnOrigin | undefined {
  return origin.getStore();
}

/**
 * The owner's own words, when the current call's turn is them speaking on
 * `surface` and nothing else: the one turn that may start a session on that
 * device without a tool asking for it. Undefined for every other turn.
 */
export function ownWordsOn(surface: string): string | undefined {
  const from = origin.getStore();
  return isOwnerTurn() && isAttended() && from?.surface === surface ? from.said : undefined;
}

/**
 * Which turn is making the current call, beside its conversation. A chat can
 * have two turns alive at once (one suspended on an approval, one answering
 * the next message), and what a turn may reach can belong to that turn alone.
 */
export const turn = new AsyncLocalStorage<string>();

/**
 * The run the current work is part of: its row in the runs log. A turn's
 * calls are its own run's; a schedule's run holds the turn it starts, and
 * a call outside any turn (a job's fixed actions) the run that made it. The
 * audit keeps it on each call, so a run's steps are read by its id.
 */
export const ranIn = new AsyncLocalStorage<number>();

/**
 * The stop of the turn making the current call. A tool that runs something
 * which outlives a promise (a child process) ends it when this aborts, so
 * pressing Stop leaves nothing running behind the turn.
 */
export const turnStop = new AsyncLocalStorage<AbortSignal>();

/**
 * The one site the current call was allowed on without asking, when it was
 * allowed by site (a session's "this site" or an "Always on this site"
 * rule): a run of steps checks it before each, so it cannot carry the yes
 * to another site part way.
 */
export const onSite = new AsyncLocalStorage<string>();

/** A browsing grant's hold on the browser step running now: its hosts and each step's judge (risk/browsegrant.ts). */
export const onGrant = new AsyncLocalStorage<GrantHold>();

/**
 * What a run of browser steps is held to as it goes, where the call was let
 * through on what its page was when it was judged: asked with each later
 * step that acts, it says why that step is not the call's to take on the
 * page as it is by then, or nothing.
 */
export type StepGate = (step: Record<string, unknown>) => Promise<string | undefined>;
export const onStepGate = new AsyncLocalStorage<StepGate>();

/**
 * Whether the current call is one a chat's Auto let run without asking. A
 * tool that runs programs reads it to run them tighter: no network, and git
 * with hooks, the fsmonitor and the pager switched off.
 */
export const underAuto = new AsyncLocalStorage<boolean>();

/**
 * The owner's yes the current call runs on, when it was asked about: the
 * ask's id and who decided. A tool that records each use (a secret's)
 * names the approval it ran under.
 */
export const approvedAs = new AsyncLocalStorage<{ id: number; by: string; call?: string; askedOrder?: number } | undefined>();

/**
 * One count for the order of things a yes is matched by: a call being read
 * for its gate, an ask being raised. A counter, not the clock, which can be
 * set back between the two.
 */
let ordered = 0;
export const callOrder = (): number => (ordered += 1);

/** Where in that order each ask was raised, by its id; the newest few thousand, which is every ask still answerable in one run of the host. */
const askOrders = new Map<number, number>();
const ASK_ORDERS_KEPT = 4_000;

/** An ask was raised now. */
export function askRaised(id: number): void {
  askOrders.set(id, callOrder());
  for (const old of askOrders.keys()) {
    if (askOrders.size <= ASK_ORDERS_KEPT) break;
    askOrders.delete(old);
  }
}

/**
 * Where an ask was raised, for matching its yes to what it was asked on. A
 * copy asked again (`first` the ask it copies, back to the first) is placed
 * where that first ask was: its card describes that ask's screen. 0, before
 * everything, for an ask this run of the host did not raise.
 */
export function askOrder(id: number, first?: number): number {
  const order = askOrders.get(first ?? id) ?? 0;
  if (first !== undefined) askOrders.set(id, order);
  return order;
}

/** A call as an approval is recorded for it: its tool and its arguments as run. */
export const callKey = (tool: string, input: Record<string, unknown>): string => `${tool}\n${JSON.stringify(input)}`;

/**
 * The owner's yes for this very call, or undefined: the approval in
 * context only when it was recorded for this tool with these arguments. A
 * call made from inside an approved one runs on no yes of its own.
 */
export function approvalOf(tool: string, input: Record<string, unknown>): { id: number; by: string; askedOrder?: number } | undefined {
  const yes = approvedAs.getStore();
  return yes?.call === callKey(tool, input) ? yes : undefined;
}

/**
 * The scheduled job whose run is making the current call: a job's prompt
 * or its fixed actions, a blob's own timer. What such a run says without
 * naming where goes to the job's own place on the server, not the owner's
 * inbox.
 */
export const scheduled = new AsyncLocalStorage<number | undefined>();

/** The id of the job whose run is making the current call, when one is. */
export function scheduledJob(): number | undefined {
  return scheduled.getStore();
}

/**
 * The tools the current call's turn may use, as its allow-list has them:
 * undefined inside is unrestricted. Set for every call, so work a call
 * sets up to run later (a schedule) is held to the same list.
 */
export const toolScope = new AsyncLocalStorage<{ allow: readonly string[] | undefined; withhold?: readonly string[] }>();

/** The current call's allow-list, undefined when unrestricted or outside a call. */
export function scopeAllow(): readonly string[] | undefined {
  return toolScope.getStore()?.allow;
}

/** Whether the current call's turn withholds a tool whatever its allow-list says (Google where others read the answer). */
export function scopeWithholds(name: string): boolean {
  const withhold = toolScope.getStore()?.withhold;
  return withhold !== undefined && withhold.length > 0 && allowsTool(withhold, name);
}

/** Another program the owner gave a key (memory/callers.ts): its id, which is never another's, and its name. */
export interface OutsideCaller {
  id: number;
  name: string;
}

/**
 * The caller the current work is for: the whole of a turn in a chat that is
 * that caller's (one it started through the MCP endpoint, a run of a
 * schedule it made, a chat opened because of either), an approved call of
 * such a turn, or the caller's own request at the endpoint. Whatever is
 * made under it (a schedule, a chat, an ask, a turn set going) is written
 * down as that caller's by the store that makes it (store/origins.ts), what
 * it spends is counted as its, and it reaches no more than an app's work
 * may (mcpserver/ceiling.ts) wherever it runs.
 */
export const outsideJob = new AsyncLocalStorage<OutsideCaller | undefined>();

/** The caller behind the current work, when it is one's. */
export function outsideCaller(): OutsideCaller | undefined {
  return outsideJob.getStore();
}

/**
 * True while a tool or a read runs for an outside app: the workspace's file
 * gate refuses KOS's own files to it then (store/workspace.ts), whichever
 * tool asked. Not for the whole of its turn: KOS keeps its own records
 * around the calls.
 */
export const outsideReach = new AsyncLocalStorage<boolean>();

const nobody = AsyncLocalStorage.snapshot();

/**
 * Make something that outlives the call it is made in: a timer, a socket,
 * a listener on either. Node hands such a thing the context it was made
 * in, whole, for as long as it lives, so one made during a call would tick
 * for ever after as whoever's call that was: an outside app that saved a
 * schedule once had every schedule of the owner's run in its name. Made
 * here it is nobody's, as if made when KOS started.
 */
export function asNobody<T>(make: () => T): T {
  return nobody(make);
}

/** The conversation the current call is made in, when inside one. */
export function callerConversationOf(): string | undefined {
  return caller.getStore();
}

/** Whether an allow-list lets a tool through: a name, or a family by its prefix ("memory" for memory.*). Undefined lets all. */
export function allowsTool(allow: readonly string[] | undefined, name: string): boolean {
  return allow === undefined || allow.some((prefix) => name === prefix || name.startsWith(`${prefix}.`));
}

/**
 * The room a guest spoke in, for a turn their words started or work such a
 * turn passed on, however many hops: dispatch and handoff carry it as they
 * carry the owner flag. `project` is that room's project, none for a room
 * outside one. Absent for the owner's turns, a schedule's and KOS's own.
 *
 * Not the owner flag: a schedule's run is not the owner's either, yet
 * Maintenance's run on a timer reaches what Maintenance does. A guest's
 * words reach no further than the project of the room they were said in,
 * wherever the work goes next: never KOS's own tables through Maintenance,
 * and never another project's through its orchestrator.
 */
export interface GuestOrigin {
  project: string | undefined;
  /** The chat their words went to: all a room outside any project reaches. */
  chat: string;
  /** When that chat is a place's room, the chat the place is bound to: its channel and threads are the guest's to read. */
  home?: string;
}

/** Set for every call, cleared when the turn is no guest's, so a call never inherits one. */
export const guested = new AsyncLocalStorage<GuestOrigin | undefined>();

/** The guest's room behind the current call's turn, when a guest's words started it. */
export function guestOrigin(): GuestOrigin | undefined {
  return guested.getStore();
}

/**
 * Why a call that sets up work to run again later is refused, when a
 * guest's words started the work making it: a blob, a schedule or a run of
 * one would carry the guest's ask on past their turn, under no marker of
 * theirs. Those are the owner's to set up. False for anyone else.
 */
export function guestCannot(what: string): string | false {
  return guestOrigin() ? `${what} is the owner's to set up, and a guest's words started this work. Tell the owner what was asked (notify) instead.` : false;
}

/**
 * What the current call's turn has read that the owner did not write
 * (risk/taint.ts): one object for the turn, handed to work it dispatches or
 * hands off as reach is, so a read there taints the turn waiting on its
 * reply too. Absent outside a turn.
 */
export const tainting = new AsyncLocalStorage<Taint>();

/**
 * Whether the current call is part of a run of KOS's own upkeep (a job
 * named kos.*: memory, dream). Such a run, once tainted, changes only
 * memory kept from outside text, held by the memory tools rather than
 * asked about, since nobody is there to ask.
 */
export const upkeepRun = new AsyncLocalStorage<boolean>();

/** True inside a call of an upkeep run. */
export function isUpkeepRun(): boolean {
  return upkeepRun.getStore() === true;
}

/** The current call's turn's taint, when inside one. */
export function turnTaint(): Taint | undefined {
  return tainting.getStore();
}
