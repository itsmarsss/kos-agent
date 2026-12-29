export { secretAskElsewhere } from "./decisions.js";
import { AUTO_DECIDER } from "@kos/shared";

import { agentConversationId } from "../agents/roles.js";
import { ChannelRuntime } from "../channels/runtime.js";
import type { ChannelAdapter } from "../channels/types.js";
import type { UserMapping } from "../channels/identity.js";
import type { Kernel } from "./kernel.js";
import { surfaceQuote } from "./origin.js";

/** The channels that are a paired device's own panel, whose decider is that device's id. */
const DEVICE_PANELS: ReadonlySet<string> = new Set(["mac", "chrome", "phone"]);

/** What leads an answer a chat in Auto gave on Discord, SMS or iMessage, where no mode chip shows. */
export const AUTO_MARK = "(Auto)";

export interface ConnectChannelOptions {
  /** Channel-native id of the owner, for outbound notify + approval prompts. */
  ownerRecipientId: string;
  /**
   * Sender -> KOS user, and the inbound authorization gate. Required for any
   * public surface; omitting it trusts every sender (in-process adapters only).
   */
  identity?: UserMapping;
  /**
   * Whether a chat's answers are already shown somewhere of its own on this
   * surface (a channel or thread it is mirrored into): a decision's resumed
   * answer lands there, and is not also sent to the owner here.
   */
  answeredElsewhere?: (conversationId: string) => boolean;
}

/**
 * Bridge a channel adapter to the kernel: inbound messages run the guarded
 * agent loop and the reply is sent back; approve/deny decisions (Discord
 * buttons) resolve the matching pending action and the outcome is sent to the
 * owner. Works with any ChannelAdapter (Discord, in-memory, future SMS).
 *
 * Both paths go through ChannelRuntime, so the identity mapping decides who may
 * run a turn and who may resolve a pending risky action.
 *
 * Note: the kernel's onApprovalRequested (set at boot) should call
 * adapter.requestApproval so risky actions surface as a prompt; this function
 * wires the return path.
 */
export function connectChannel(
  adapter: ChannelAdapter,
  kernel: Kernel,
  options: ConnectChannelOptions,
): ChannelRuntime {
  // The turn's own conversation is known before it runs. A message addressed
  // to an agent runs in the agent's thread; a bound channel's turn runs in
  // the conversation it is bound to.
  // A guest's words run where the place puts them, never in a blob's own thread.
  const blobThread = (ctx: { text?: string; guest?: boolean }): string | undefined => {
    const addressed = ctx.text && !ctx.guest ? kernel.addressedAgent(ctx.text) : undefined;
    return addressed && agentConversationId(addressed.name);
  };
  const conversationOf = (ctx: { text?: string; conversationId?: string; channel: string; userId: string; conversationKey?: string; guest?: boolean }): string => {
    return blobThread(ctx) ?? ctx.conversationId ?? kernel.conversationFor(ctx.channel, ctx.userId, ctx.conversationKey).id;
  };
  // Asks decided from this surface, so a second press says so rather than naming the dashboard.
  const decidedHere = new Set<number>();
  return new ChannelRuntime({
    adapter,
    ownerRecipientId: options.ownerRecipientId,
    ...(options.identity ? { identity: options.identity } : {}),
    // So a prompt sent here is settled when the owner answers it in the
    // dashboard instead, rather than sitting there offering a choice that
    // has already been made.
    watchDecisions: (listener) =>
      kernel.approvals.onDecided((action) => {
        if (action.status === "pending") return;
        // Who, as the owner reads it on the card: Auto by its name, and anyone else is the owner.
        const by = action.status === "expired" ? undefined : action.decidedBy === AUTO_DECIDER ? AUTO_DECIDER : "you";
        listener(String(action.id), action.status, { ...(by ? { by } : {}), ...(action.decidedAt !== null ? { at: action.decidedAt } : {}) });
      }),
    // The turn's own conversation is known before it runs, so its progress
    // can be told on the surface as it happens. A message addressed to an
    // agent runs in the agent's thread, so that is the one to watch.
    watchTurn: (ctx, listener) => {
      const id = conversationOf(ctx);
      return kernel.progress.subscribe((event) => {
        // What a chat uses is the owner's to know, and a room there may have others in it.
        if (event.conversationId === id && event.kind !== "tokens") listener(event);
      });
    },
    // A turn running or queued where the message is going: the surface says "queued".
    claim: ({ mid, as, again }) => kernel.sent.claim(mid, as, again),
    tookBack: (id) => kernel.tookBack(id),
    isBusy: (ctx) => kernel.laneDepth(conversationOf(ctx)) > 0,
    // A chat in Auto says so on its story too, as its answer does.
    isAuto: (ctx) => kernel.chatMode(conversationOf(ctx)).mode === "auto",
    // A blob's story carries its name, as its answer does.
    answeredBy: (ctx) => kernel.senderFor(blobThread(ctx))?.name,
    // The newest step's picture beside the story.
    pictureOf: (frameId) => kernel.frames.pictureOf(frameId),
    scrub: (text) => kernel.secrets.scrub(text),
    handleTurn: async (ctx) => {
      // The kernel owns conversation resolution and the /new, /chats, /switch
      // verbs, so every adapter behaves the same without implementing any of it.
      const { rewind, conversationId } = ctx;
      const turn = (): ReturnType<Kernel["handleChannelTurn"]> => rewind && conversationId !== undefined ? kernel.rewindFrom({
        conversationId,
        channel: ctx.channel,
        rewind,
        text: ctx.text,
        ...(ctx.context ? { context: ctx.context } : {}),
        ...(ctx.contextRides ? { contextRides: true } : {}),
        ...(ctx.contextTaint ? { contextTaint: ctx.contextTaint } : {}),
        ...(ctx.spoken ? { spoken: true } : {}),
        ...(ctx.spoken && ctx.duringSession ? { duringSession: true } : {}),
        ...(ctx.mid !== undefined ? { mid: ctx.mid } : {}),
        ...(adapter.takesBack ? { takesBack: true } : {}),
      }) : kernel.handleChannelTurn({
        text: ctx.text,
        userId: ctx.userId,
        channel: ctx.channel,
        ...(ctx.conversationKey ? { conversationKey: ctx.conversationKey } : {}),
        ...(ctx.conversationId ? { conversationId: ctx.conversationId } : {}),
        ...(ctx.newIn ? { newIn: ctx.newIn } : {}),
        ...(ctx.attachments?.length ? { attachments: ctx.attachments } : {}),
        ...(ctx.guest ? { guest: ctx.guest } : {}),
        ...(ctx.room ? { room: ctx.room } : {}),
        ...(ctx.members?.length ? { members: ctx.members } : {}),
        ...(ctx.context ? { context: ctx.context } : {}),
        ...(ctx.contextRides ? { contextRides: true } : {}),
        ...(ctx.contextTaint ? { contextTaint: ctx.contextTaint } : {}),
        ...(ctx.quote ? { quote: surfaceQuote(ctx.quote) } : {}),
        ...(ctx.roomTalk ? { roomTalk: ctx.roomTalk } : {}),
        ...(ctx.spoken ? { spoken: true } : {}),
        ...(ctx.spoken && ctx.duringSession ? { duringSession: true } : {}),
        ...(ctx.late ? { late: true } : {}),
        ...(ctx.sentAt !== undefined ? { sentAt: ctx.sentAt } : {}),
        ...(ctx.missed?.length ? { missed: ctx.missed } : {}),
        ...(ctx.mid !== undefined ? { mid: ctx.mid } : {}),
        ...(adapter.contained ? { contained: true } : {}),
        ...(adapter.takesBack ? { takesBack: true } : {}),
      });
      const res = await (ctx.mid !== undefined ? kernel.sent.through(ctx.mid, turn) : turn());
      // The owner asked from this surface and the answer lands on it, so
      // the thread is read as far as they are concerned.
      kernel.conversations.markRead(res.conversationId);
      // A blob's answer carries its name, for the surface to show as a tag.
      // A turn waiting on an approval says so, so the surface keeps telling
      // its story until the rest of it has run.
      // Taken into the turn already running here: that turn answers it.
      if (res.steered) return { text: "", steered: true };
      // Taken back while it waited.
      if (res.dropped) return { text: "", dropped: true };
      const waiting = res.suspended ? { suspended: true as const } : {};
      // A chat in Auto went ahead without asking: its answer says so where no chip shows it.
      const reply = res.reply && kernel.ranUnderAuto(res.conversationId) ? `${AUTO_MARK} ${res.reply}` : res.reply;
      // The chat it was said in rides along, so a button on it acts there.
      // A chat whose history holds outside text answers without link previews, which the surface would fetch.
      const said = { conversationId: res.conversationId, ...waiting, ...(kernel.chatTaint(res.conversationId).length ? { noPreviews: true } : {}) };
      if (res.from && reply) return { text: reply, from: res.from, ...said };
      return { text: reply || "(no reply)", ...said };
    },
    /*
     * Only what the prompt itself does not already say.
     *
     * A surface takes a decision by settling its own prompt in place -- the
     * card becomes "Approved, running #96" and the buttons go. Sending
     * "Approved #96." afterwards restated that as a second message, so one
     * decision read as two.
     *
     * Two things still deserve their own message. A resumed turn's reply is
     * the answer the owner is waiting for, and it is not on the prompt. A
     * failure contradicts the prompt, which is left claiming the action is
     * running.
     */
    /*
     * The prompt is labelled as soon as the decision is recorded, from the
     * row itself; the action and the turn it resumes run after, which can
     * take minutes, and a press is answered within seconds or not at all.
     */
    handleDecision: async (ctx) => {
      const id = Number(ctx.pendingId);
      // The answer after the decision shows where the chat is mirrored, so it is not sent here twice.
      const action = kernel.approvals.get(id);
      // Settled already: said as it went, and where, not decided again.
      if (action && action.status !== "pending") return { outcome: action.status, already: true, ...(decidedHere.has(id) ? { here: true } : {}) };
      const chat = action?.conversationId;
      const mirrored = chat ? options.answeredElsewhere?.(chat) === true : false;
      // Recorded before the first await inside: read back at once, below.
      // The surface is named, so a secret's ask is refused here and said where to decide it.
      // A paired device's own panel names the device too, so a yes from where KOS's hand is can be refused. Any other
      // surface (Discord's buttons among them) names none, and is judged as the dashboard is.
      const device: { device?: string } = DEVICE_PANELS.has(ctx.channel) ? { device: ctx.deciderId } : {};
      const run = ctx.approved ? kernel.approve(id, undefined, { remember: ctx.remember === true, surface: ctx.channel, ...device, ...(ctx.code !== undefined ? { code: ctx.code } : {}), ...(ctx.keyed ? { keyed: true } : {}), ...(ctx.unmarked ? { unmarked: true } : {}), ...(ctx.from ? { from: ctx.from } : {}) }) : kernel.deny(id, undefined, { surface: ctx.channel, ...device });
      const recorded = kernel.approvals.get(id)?.status;
      const done = run
        .then(async (res) => {
          let text: string | undefined;
          if (res.reply !== undefined) text = mirrored ? undefined : res.reply;
          else if (ctx.approved && res.isError) text = `Approved #${id} failed: ${res.message}`;
          // A row that was already gone was never settled in place either, so
          // silence here would be a press that did nothing and said nothing.
          // Said by the refusal itself, where the yes was given.
          else if (!res.ok && res.refused === undefined) text = res.message;
          // The answer a decision resumes is the asking chat's: without previews while that chat is tainted.
          const quiet = chat && kernel.chatTaint(chat).length ? { noPreviews: true } : {};
          if (text) await adapter.send(device.device ?? options.ownerRecipientId, { text, ...quiet, ...(chat ? { conversationId: chat } : {}) });
        })
        .catch((err: unknown) => console.error(`[channels] approval #${id} failed after it was recorded: ${err instanceof Error ? err.message : String(err)}`));
      // Nothing was decided: no outcome to label, only what went wrong to say.
      if (recorded === undefined || recorded === "pending") {
        await done;
        const refused = (await run.catch(() => undefined))?.refused;
        return refused === undefined ? undefined : { refused };
      }
      decidedHere.add(id);
      return { outcome: recorded, done };
    },
  });
}
