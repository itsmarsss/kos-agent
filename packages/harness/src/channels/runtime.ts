import { messageKey, QUEUED_STORY, type HadMessage, type OffCard, type TaintSource } from "@kos/shared";

import { runAgent, type Inference } from "../agent/loop.js";
import type { MessageRoom, Quote } from "../models/types.js";
import type { Attachment } from "../kernel/attachments.js";
import type { ProgressEvent } from "../kernel/progress.js";
import type { ToolRegistry } from "../agent/registry.js";
import { scrubDeep } from "../secrets/scrub.js";
import { SingleOwnerMapping, type UserMapping } from "./identity.js";
import { TurnNarrator } from "./narrate.js";
import { BindingGoneError, RefusedError, StoppedUnreadError } from "./types.js";
import { surfaceQuote } from "../kernel/origin.js";
import { printOf, type SentAs } from "../kernel/sent.js";
import type {
  ApprovalDecided,
  ApprovalDecision,
  ApprovalOutcome,
  ApprovalRefused,
  ApprovalSettled,
  ChannelAdapter,
  ConversationSeed,
  Guest,
  InboundMessage,
  OutboundMessage,
  SentAgain,
  StoryExtra,
  TurnPresence,
} from "./types.js";

export interface TurnContext {
  userId: string;
  channel: string;
  senderId: string;
  text: string;
  /** Native thread id, when the surface has threads. */
  conversationKey?: string;
  /** The exact conversation, when the surface bound this channel to one. */
  conversationId?: string;
  /** How to make it when it is not there yet. */
  newIn?: ConversationSeed;
  /** Images and text files that came with the message. */
  attachments?: Attachment[];
  /** A guest of the channel spoke, not the owner. */
  guest?: Guest;
  /** Where on the surface it was said, when the surface has rooms. */
  room?: MessageRoom;
  /** Members named in the words, by name and id. */
  members?: { id: string; name: string }[];
  /** Where it was said, for this turn alone. */
  context?: string;
  /** That context only says where: it rides with the words into a turn already running. */
  contextRides?: true;
  /** The words were heard by a device's microphone, not typed. */
  spoken?: true;
  /** Heard while KOS worked that device: the turn that takes them is tainted with them. */
  duringSession?: true;
  /** What the context quoted that the owner did not write. */
  contextTaint?: TaintSource;
  /** What the owner quoted with the words, and where from. */
  quote?: Quote;
  /** What others said in the room in between, kept beside the words. */
  roomTalk?: string;
  /** Sent while KOS was away, and when: too old, it is not run. */
  late?: boolean;
  sentAt?: number;
  /** The id it was sent with, under who sent it. */
  mid?: string;
  /** One of the chat's own messages sent again, not a new one. */
  rewind?: SentAgain;
  /** Several such, too old to run, for one note to list. */
  missed?: string[];
}

/** Handles one user turn and returns the reply text. */
/**
 * Answers a turn. A string is the ordinary case; a message is a turn that
 * chose a shape for its answer.
 */
/**
 * What a turn answers with: words, or a message; `suspended` when the turn
 * is waiting on an approval and will carry on behind the answer, so the
 * story is kept open until it ends rather than closed with this reply.
 */
export type TurnHandler = (ctx: TurnContext) => Promise<string | (OutboundMessage & { suspended?: boolean; steered?: boolean; dropped?: boolean })>;

/** Said where a message was taken into the turn already running, whose answer answers it too. */
export const STEERED_LINE = "-# taken in by the turn already running";
/** Said where a waiting message was taken back before its turn came. */
export const DROPPED_LINE = "-# dropped";

export interface DecisionContext {
  /** KOS user the decider resolved to. */
  userId: string;
  channel: string;
  deciderId: string;
  /** Pending-action id from the approval queue. */
  pendingId: string;
  approved: boolean;
  remember?: boolean;
  /** The one-time code typed into the card of an ask for one. */
  code?: string;
  /** The yes was a key's and not its button's: the host judges it again, and may leave it asked. */
  keyed?: true;
  /** From an app too old to say whether a key gave the yes: judged as a key's. */
  unmarked?: true;
  /** Given away from the opened card: judged again as it is given, and its call runs as Auto would run it. */
  from?: OffCard;
}

/** Handles an approve/deny decision that already passed the identity gate, and says how the ask went. */
export type DecisionHandler = (ctx: DecisionContext) => Promise<ApprovalSettled | ApprovalRefused | void> | ApprovalSettled | ApprovalRefused | void;

/** An inbound event from a sender the identity mapping does not recognize. */
export interface RejectedInbound {
  channel: string;
  senderId: string;
  kind: "message" | "approval";
  /** Pending-action id, for a rejected approval. */
  pendingId?: string;
}

export type RejectionLogger = (event: RejectedInbound) => void;

/** Default: record the attempt for the owner, tell the sender nothing. */
export function logRejectedInbound(event: RejectedInbound): void {
  const target = event.pendingId ? ` for pending #${event.pendingId}` : "";
  console.warn(
    `[channels] dropped ${event.kind}${target} from unauthorized ${event.channel} sender ${event.senderId}`,
  );
}

export interface ChannelRuntimeOptions {
  adapter: ChannelAdapter;
  handleTurn: TurnHandler;
  /** The owner's id on this surface, whose chat a guest's words run in. */
  ownerRecipientId?: string;
  /** Approve/deny sink. Omit to leave the adapter's approval path unwired. */
  handleDecision?: DecisionHandler;
  /**
   * Sender -> KOS user, and thereby who may talk to the agent at all. Defaults
   * to SingleOwnerMapping, which trusts every sender: public surfaces must pass
   * a mapping that rejects (AllowlistMapping).
   */
  identity?: UserMapping;
  /** Reply sent when a turn throws, instead of leaking the error to the user. */
  errorReply?: string;
  /** Where unauthorized attempts are recorded. */
  onRejected?: RejectionLogger;
  /**
   * Optional: be told when an approval is decided anywhere at all.
   *
   * A prompt keeps its buttons until this surface is the one that answers it.
   * Decided from the dashboard, it sat there still offering a choice that had
   * already been made, and pressing it reported the action did not exist.
   * Returns its own unsubscribe.
   */
  watchDecisions?: (
    listener: (id: string, outcome: ApprovalOutcome, decided?: ApprovalDecided) => void,
  ) => () => void;
  /**
   * Optional: follow a turn's progress as it runs, so a surface with a
   * presence can show the owner what the agent is doing before an approval
   * card lands. Returns its own unsubscribe.
   */
  watchTurn?: (ctx: TurnWatch, listener: (event: ProgressEvent) => void) => () => void;
  /** How often the story may be redrawn on the surface. */
  narrateEveryMs?: number;
  /** How often a step's time so far is redrawn while it runs. */
  tickEveryMs?: number;
  /** Whether the chat a turn runs in is set to Auto, for its story to say so. */
  isAuto?: (ctx: TurnWatch) => boolean;
  /** The name of the blob a message is addressed to, whose words the story is; none for the chat's own voice. */
  answeredBy?: (ctx: TurnWatch) => string | undefined;
  /** A step's picture by frame id, base64 JPEG, for the story to show the newest. */
  pictureOf?: (frameId: number) => string | undefined;
  /** Takes a message in by its id, or says how it stands where KOS has it: it runs nothing then. */
  claim?: (ctx: { mid: string; as: SentAs; again?: boolean }) => HadMessage | undefined;
  /** Whether a turn is already running or queued where this message is going, so the surface can say "queued". */
  isBusy?: (ctx: TurnWatch) => boolean;
  /** Told that words a Stop took are kept for the box they came from. */
  tookBack?: (id: string) => void;
  /**
   * Secret values out of text, both ways: what a sender pasted, before the
   * turn or the story matches on it, and every word sent back to the surface.
   */
  scrub?: (text: string) => string;
}

/** Enough to find the conversation a turn will run in, before it does. */
export interface TurnWatch {
  userId: string;
  channel: string;
  conversationKey?: string;
  /** The bound conversation, when the surface named one. */
  conversationId?: string;
  /** What was said, since a message addressed to an agent runs in the agent's thread. */
  text?: string;
  /** A guest said it: their words run in the place's room, whatever blob they name. */
  guest?: boolean;
}

const NARRATE_EVERY_MS = 1_500;
/** To a surface that draws the turn as it arrives: often enough to read as it is said. The surface sends on what each of its devices can take. */
const LIVE_EVERY_MS = 200;
/** A running step's time so far is redrawn this often: often enough to read as live, rarely enough for Discord's edit limits. */
const TICK_EVERY_MS = 10_000;
/** The most of a story handed to the surface: a surface that rolls a long story onto a second message gets all of it. */
const STORY_MAX = 16_000;

/**
 * Binds a channel adapter to a turn handler: inbound message -> resolve user ->
 * run the turn -> send (or complete presence). Channel-agnostic.
 *
 * Every inbound event passes the identity mapping first. A sender that does not
 * resolve to a user never reaches the handler, so an unknown sender cannot run
 * the agent, write memory, enter session history, or decide an approval.
 */
export class ChannelRuntime {
  private readonly adapter: ChannelAdapter;
  private readonly handleTurn: TurnHandler;
  private readonly ownerRecipientId: string | undefined;
  private readonly handleDecision: DecisionHandler | undefined;
  private readonly identity: UserMapping;
  private readonly errorReply: string;
  private readonly onRejected: RejectionLogger;
  private readonly watchDecisions: ChannelRuntimeOptions["watchDecisions"];
  private readonly watchTurn: ChannelRuntimeOptions["watchTurn"];
  private readonly narrateEveryMs: number;
  private readonly claim: ChannelRuntimeOptions["claim"];
  private readonly isBusy: ChannelRuntimeOptions["isBusy"];
  private readonly tookBack: ChannelRuntimeOptions["tookBack"];
  private readonly tickEveryMs: number;
  private readonly isAuto: ChannelRuntimeOptions["isAuto"];
  private readonly answeredBy: ChannelRuntimeOptions["answeredBy"];
  private readonly pictureOf: ChannelRuntimeOptions["pictureOf"];
  private readonly scrub: (text: string) => string;
  private unwatch: (() => void) | undefined;

  constructor(options: ChannelRuntimeOptions) {
    this.adapter = options.adapter;
    this.handleTurn = options.handleTurn;
    this.ownerRecipientId = options.ownerRecipientId;
    this.handleDecision = options.handleDecision;
    this.identity = options.identity ?? new SingleOwnerMapping();
    this.errorReply =
      options.errorReply ?? "Something went wrong handling that.";
    this.onRejected = options.onRejected ?? logRejectedInbound;
    this.watchDecisions = options.watchDecisions;
    this.watchTurn = options.watchTurn;
    this.narrateEveryMs = options.narrateEveryMs ?? NARRATE_EVERY_MS;
    this.claim = options.claim;
    this.isBusy = options.isBusy;
    this.tookBack = options.tookBack;
    this.tickEveryMs = options.tickEveryMs ?? TICK_EVERY_MS;
    this.isAuto = options.isAuto;
    this.answeredBy = options.answeredBy;
    this.pictureOf = options.pictureOf;
    this.scrub = options.scrub ?? ((text) => text);
  }

  /** What goes out to the surface, its words and its card's, with no secret's value in them. */
  private clean(reply: OutboundMessage): OutboundMessage {
    return { ...reply, text: this.scrub(reply.text), ...(reply.card ? { card: scrubDeep(reply.card, this.scrub) } : {}) };
  }

  async start(): Promise<void> {
    this.adapter.setAuthorizer?.((senderId) =>
      this.resolve(this.adapter.name, senderId) !== null,
    );
    this.adapter.onMessage((msg) => this.dispatch(msg));
    if (this.handleDecision) {
      this.adapter.onApproval((decision) => this.decide(decision));
    }
    /*
     * Only where the surface can settle a prompt in place. A decision this
     * surface took itself has already dropped the prompt from its own map, so
     * this settles the ones taken elsewhere and no others.
     */
    if (this.watchDecisions && this.adapter.settleApproval) {
      this.unwatch = this.watchDecisions((id, outcome, decided) => {
        const settled = this.adapter.settleApproval?.(id, outcome, decided);
        // A prompt that cannot be settled is not worth failing a decision over.
        if (settled) void settled.catch(() => undefined);
      });
    }
    await this.adapter.start();
  }

  async stop(): Promise<void> {
    this.unwatch?.();
    this.unwatch = undefined;
    await this.adapter.stop();
  }

  /**
   * Tell the turn's story on the surface as it goes.
   *
   * Where a story is a message of its own, nothing is shown until the turn
   * takes a step: a plain answer gets no extra message. A step is shown at
   * once, so the words that led to an approval are on the surface before
   * its card; text in between is redrawn at most every so often. When the
   * turn ends the story is trimmed to its steps, since the answer is a
   * message of its own.
   *
   * A surface that draws the turn in place (`live`) is told its words from
   * the first, all of them, and nothing as it ends: the finished chat takes
   * the story's place, and trimmed first the words would vanish and come back.
   */
  private narrate(presence: TurnPresence, ctx: TurnWatch, queued = false): { end: () => Promise<void>; wait: () => void } | undefined {
    if (!this.watchTurn) return undefined;
    const narrator = new TurnNarrator();
    const live = presence.live === true;
    const everyMs = live ? Math.min(LIVE_EVERY_MS, this.narrateEveryMs) : this.narrateEveryMs;
    const story = (): string => narrator.render(live ? Infinity : STORY_MAX);
    /*
     * A message that waited behind a running turn hears that turn's events
     * too, since the watch is by conversation: its line was redrawn with the
     * other turn's steps, and ended when the other turn ended. So a queued
     * story takes nothing until its own turn starts: the turn-start that
     * carries its words, or, when a turn carries none, the first start
     * after an end.
     */
    let mine = !queued;
    let sawEnd = false;
    let shownAt = 0;
    let ended = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tick: ReturnType<typeof setTimeout> | undefined;
    let last: Promise<void> = Promise.resolve();
    // What rides beside the words: Auto, said as the answer says it, and the newest step's picture.
    // The picture read once per frame, not on every redraw.
    let picture: { id: number; image: string | undefined } | undefined;
    const extra = (): StoryExtra => {
      const frame = narrator.picture();
      if (frame !== undefined && picture?.id !== frame) picture = { id: frame, image: this.pictureOf?.(frame) };
      const image = frame !== undefined ? picture?.image : undefined;
      const from = this.answeredBy?.(ctx);
      return { ...(this.isAuto?.(ctx) ? { auto: true } : {}), ...(from ? { from } : {}), ...(frame !== undefined && image ? { picture: { id: frame, image } } : {}) };
    };
    const show = (text: string, now = false): void => {
      shownAt = Date.now();
      const more = { ...extra(), ...(live && now ? { now: true as const } : {}) };
      // A live story ends where the finished chat takes its place: nothing of it is said after.
      last = last.then(() => (live && ended ? undefined : presence.update(this.scrub(text), more))).catch(() => undefined);
      // A step at work has its time so far redrawn, now and then.
      if (tick) clearTimeout(tick);
      tick = narrator.ticking() && !ended ? setTimeout(() => redraw(true), this.tickEveryMs) : undefined;
    };
    const redraw = (now: boolean): void => {
      if (!live && !narrator.worthShowing()) return;
      const due = everyMs - (Date.now() - shownAt);
      if (now || due <= 0) {
        if (timer) clearTimeout(timer);
        timer = undefined;
        show(story(), now);
      } else if (!timer) {
        timer = setTimeout(() => {
          timer = undefined;
          show(story());
        }, due);
      }
    };
    let unwatch: () => void = () => undefined;
    const end = async (): Promise<void> => {
      if (ended) return;
      ended = true;
      unwatch();
      if (timer) clearTimeout(timer);
      if (tick) clearTimeout(tick);
      timer = undefined;
      tick = undefined;
      if (!live && narrator.worthShowing()) show(narrator.renderSteps(STORY_MAX));
      await last;
      presence.close?.();
    };
    // The story ends itself when the turn does: a turn that suspended on an
    // approval answered "waiting on you" long before its last step, and the
    // steps after the decision are part of the same story.
    unwatch = this.watchTurn(ctx, (event) => {
      if (!mine) {
        if (event.kind === "turn-end") sawEnd = true;
        if (event.kind === "turn-start" && (event.said !== undefined ? event.said === ctx.text : sawEnd)) mine = true;
        return;
      }
      if (event.kind === "turn-end") {
        void end();
        return;
      }
      if (narrator.take(event)) redraw(event.kind === "tool-start");
    });
    // Held on the owner's decision: the step it waits at says so.
    const wait = (): void => {
      if (ended) return;
      narrator.waiting();
      redraw(true);
    };
    return { end, wait };
  }

  private resolve(channel: string, senderId: string): string | null {
    return this.identity.resolve(channel, senderId) ?? null;
  }

  private async decide(decision: ApprovalDecision): Promise<ApprovalSettled | ApprovalRefused | void> {
    const channel = this.adapter.name;
    const userId = this.resolve(channel, decision.deciderId);
    if (userId === null) {
      this.onRejected({
        channel,
        senderId: decision.deciderId,
        kind: "approval",
        pendingId: decision.id,
      });
      return;
    }
    try {
      return await this.handleDecision?.({
        userId,
        channel,
        deciderId: decision.deciderId,
        pendingId: decision.id,
        approved: decision.approved,
        ...(decision.remember ? { remember: true } : {}),
        ...(decision.approved && decision.code !== undefined ? { code: decision.code } : {}),
        ...(decision.approved && decision.keyed ? { keyed: true } : {}),
        ...(decision.approved && decision.unmarked ? { unmarked: true } : {}),
        ...(decision.approved && decision.from ? { from: decision.from } : {}),
      });
    } catch {
      // The decision path has no reply channel of its own; never surface the
      // raw error to the surface.
      console.error(`[channels] approval #${decision.id} failed`);
    }
  }

  private async dispatch(given: InboundMessage): Promise<void> {
    const msg: InboundMessage = { ...given, text: this.scrub(given.text) };
    // A guest's words run in the owner's chat, as the owner's user and
    // marked as a guest's; the adapter has already checked the channel
    // was opened to guests.
    const userId = this.resolve(msg.channel, msg.senderId) ?? (msg.guest ? (this.ownerRecipientId ? this.resolve(msg.channel, this.ownerRecipientId) : null) : null);
    if (userId === null) {
      // Unknown sender: drop before anything is acknowledged, so no agent run,
      // no memory write, no session history, and no workspace state echoed back.
      this.onRejected({
        channel: msg.channel,
        senderId: msg.senderId,
        kind: "message",
      });
      return;
    }
    const mid = msg.id !== undefined ? messageKey(`${msg.channel}:${msg.senderId}`, msg.id) : undefined;
    const as = { print: msg.print ?? printOf(msg.text, msg.attachments, msg.quote), ...(msg.conversationId !== undefined ? { chat: msg.conversationId } : {}) };
    const had = mid !== undefined ? this.claim?.({ mid, as, ...(msg.again ? { again: true } : {}) }) : undefined;
    if (had) return void (await this.adapter.repeated?.(msg, had).catch(() => undefined));
    let presence: TurnPresence | undefined;
    try {
      presence = await this.adapter.acknowledge?.(given);
    } catch {
      presence = undefined;
    }
    const watch: TurnWatch = {
      userId,
      channel: msg.channel,
      // Said again, words name no blob: they are the chat's own.
      text: msg.rewind ? "" : msg.text,
      ...(msg.conversationKey ? { conversationKey: msg.conversationKey } : {}),
      ...(msg.conversationId ? { conversationId: msg.conversationId } : {}),
      ...(msg.guest ? { guest: true } : {}),
    };
    // Behind a turn already running there: said at once, so a message that
    // waits is not a message that was missed.
    // One sent again never waits: a chat at work refuses it.
    const queued = !!presence && !msg.rewind && (this.isBusy?.(watch) ?? false);
    if (presence && queued) {
      await presence.update(QUEUED_STORY).catch(() => undefined);
    }
    // One that goes to a copy has its story there, in a chat not made yet: this one's is not its.
    const story = presence && !msg.rewind?.copy ? this.narrate(presence, watch, queued) : undefined;
    const guest = msg.guest ? { guest: msg.guest } : {};

    try {
      const answer = await this.handleTurn({
        userId,
        channel: msg.channel,
        senderId: msg.senderId,
        text: msg.text,
        ...(msg.conversationKey ? { conversationKey: msg.conversationKey } : {}),
        ...(msg.conversationId ? { conversationId: msg.conversationId } : {}),
        ...(msg.newIn ? { newIn: msg.newIn } : {}),
        ...(msg.room ? { room: msg.room } : {}),
        ...(msg.members?.length ? { members: msg.members } : {}),
        ...(msg.context ? { context: msg.context } : {}),
        ...(msg.contextRides ? { contextRides: true as const } : {}),
        ...(msg.spoken ? { spoken: true as const } : {}),
        ...(msg.spoken && msg.duringSession ? { duringSession: true as const } : {}),
        ...(msg.contextTaint ? { contextTaint: msg.contextTaint } : {}),
        ...(msg.quote ? { quote: surfaceQuote(msg.quote) } : {}),
        ...(msg.roomTalk ? { roomTalk: msg.roomTalk } : {}),
        ...(msg.attachments?.length ? { attachments: msg.attachments } : {}),
        ...(msg.late ? { late: true } : {}),
        ...(msg.sentAt !== undefined ? { sentAt: msg.sentAt } : {}),
        ...(msg.missed?.length ? { missed: msg.missed } : {}),
        ...(mid !== undefined ? { mid } : {}),
        ...(msg.rewind ? { rewind: msg.rewind } : {}),
        ...guest,
      });
      const { suspended = false, steered = false, dropped = false, ...message } = typeof answer === "string" ? { text: answer } : answer;
      // Dropped while it waited: its line says so, and nothing answers it.
      if (dropped) {
        await story?.end();
        if (presence) await presence.update(DROPPED_LINE);
        return;
      }
      // Heard by the turn already running: its answer is the answer, and here it is only said that it was heard.
      if (steered) {
        await story?.end();
        if (presence) await presence.complete({ text: STEERED_LINE }, { heard: true });
        return;
      }
      const reply: OutboundMessage = message;
      // A turn that answered with a card and nothing else still said
      // something; only an empty one needs standing in for.
      if (!reply.text && !reply.card) reply.text = "(no reply)";
      // Waiting on the owner: the story stays open for the steps that follow
      // the decision, and closes itself when the turn ends.
      if (!suspended) await story?.end();
      else story?.wait();
      if (presence) {
        await presence.complete(this.clean(reply), suspended ? { waiting: true } : undefined);
      } else {
        await this.adapter.send(msg.senderId, this.clean(reply));
      }
    } catch (err) {
      // Said in the log whatever happens next: a reply lost to a surface
      // that was unreachable for a moment is otherwise a message the owner
      // never got and nobody can account for.
      console.error(
        `[channels] ${this.adapter.name}: the turn failed or its reply was not delivered`,
        err instanceof Error ? err.message : String(err),
      );
      await story?.end().catch(() => undefined);
      /*
       * Telling the owner it went wrong can itself go wrong.
       *
       * This was the last unguarded await on the path: a surface that could
       * not deliver threw out of dispatch, out of the onMessage callback, and
       * took the host down with it. There is nowhere left to report to by
       * this point, so it goes to the log and the process stays up.
       */
      // A room bound to something gone is told so, in the kernel's words; so are words a Stop took before they were read, and what cannot be done now.
      const said = err instanceof BindingGoneError || err instanceof StoppedUnreadError || err instanceof RefusedError ? err.message : this.errorReply;
      try {
        if (presence) {
          // Words a Stop took, or a chat deleted under them, go back as they stood, for a surface with a box to put them in.
          const words = err instanceof StoppedUnreadError || err instanceof BindingGoneError ? err.words : undefined;
          const back = await presence.fail(this.scrub(said), words === undefined ? undefined : this.scrub(words), err instanceof BindingGoneError);
          if (back !== false && err instanceof StoppedUnreadError && err.back) this.tookBack?.(err.back);
        } else {
          await this.adapter.send(msg.senderId, { text: this.scrub(said) });
        }
      } catch (err) {
        console.error(
          `[channels] ${this.adapter.name}: could not deliver a reply`,
          err instanceof Error ? err.message : String(err),
        );
      }
    }
  }
}

export interface AgentTurnOptions {
  system?: string;
  maxIterations?: number;
}

/**
 * Build a TurnHandler that runs the agent loop for each message and returns the
 * agent's final text.
 */
export function createAgentTurnHandler(
  inference: Inference,
  registry: ToolRegistry,
  options: AgentTurnOptions = {},
): TurnHandler {
  return async (ctx) => {
    const result = await runAgent(inference, registry, ctx.text, {
      task: "reasoning",
      ...(options.system ? { system: options.system } : {}),
      ...(options.maxIterations ? { maxIterations: options.maxIterations } : {}),
    });
    return result.finalText;
  };
}
