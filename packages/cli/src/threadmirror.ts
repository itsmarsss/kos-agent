import { surfaceName, TurnNarrator, type MessageFrom, type OutboundMessage, type ProgressEvent, type Sender } from "@kos/harness";

/**
 * A turn's story, mirrored into the Discord thread (or channel) a chat stands
 * for, as it runs.
 *
 * A turn taken on the dashboard, handed off, or dispatched by an orchestrator
 * showed on Discord only at the end: the thread sat empty until the whole
 * turn was over, then the passed-on message and the answer appeared at once,
 * and a chat the orchestrator had just created had no thread to show them in
 * at all. This drives the thread the way the DM presence drives a DM: the
 * incoming message goes up when the turn starts (the thread made on demand if
 * it is not there yet), the steps narrate in place as they happen, and the
 * answer lands when it is ready.
 *
 * Turns that came in from Discord already show there, so they are left to the
 * presence that is running them; a scheduled run is shown once it ends, by
 * the host, only when it sent nothing else.
 */

/** A live, editable line, as the adapter's openStory returns. */
export interface Story {
  edit(text: string): Promise<void>;
  remove(): Promise<void>;
  /** The turn is over: a surface that kept the line for a restart lets it go. */
  close?(): void;
}

/** The turn:said event the host hands the mirror, so it can post the answer and finalize the story. */
export interface SaidEvent {
  conversationId: string;
  text: string;
  reply: string;
  origin: "owner" | "system";
  channel: string | null;
  resumed?: boolean;
}

export interface ThreadMirrorDeps {
  /** Where a conversation shows on the server: its bound channel or the thread made for it, or nothing yet. */
  targetFor(conversationId: string): string | undefined;
  /** Whether the owner alone reads a conversation's place: a place guests read is shown no turn of the owner's from elsewhere. */
  ownerOnly(conversationId: string): boolean;
  /** The channel key a chat's thread is made under (its project's, or KOS's own at the root), or nothing for a chat that gets none. */
  homeOf(conversationId: string): string | undefined;
  /** Make a thread under a channel key, bound to the conversation once made, and return its id, or nothing when that channel is not there yet. */
  ensureThread(channelKey: string, conversationId: string, title: string): Promise<string | undefined>;
  /** A conversation's title, for a thread's name. */
  titleOf(conversationId: string): string;
  /** Who a chat or schedule speaks as, when a message was passed on. */
  speakerFor(from: MessageFrom): Sender;
  /** The owner as a Discord speaker, for their own words; absent when they cannot be looked up. */
  ownerSender(): Promise<Sender | undefined>;
  /** Who answers from a conversation: the blob, the agent, or KOS. */
  senderFor(conversationId: string): Sender | undefined;
  /** The files that came with a message, read back for Discord; ones gone are dropped. */
  filesFor(files: { name: string; path: string }[]): NonNullable<OutboundMessage["files"]>;
  /** Post a message in a target by id. */
  postIn(target: string, msg: OutboundMessage): Promise<void>;
  /** Whether a chat's history holds text the owner did not write: its answers go without link previews. */
  tainted?(conversationId: string): boolean;
  /** Open a live, editable story line in a target, told by whoever answers there. */
  openStory(target: string, from?: Sender): Promise<Story | undefined>;
  now?: () => number;
  /** How often the story may be redrawn on the thread. */
  narrateEveryMs?: number;
  /** Note a mirror error, without failing the turn. */
  warn?: (message: string) => void;
}

interface Tracked {
  target: string;
  narrator: TurnNarrator;
  story?: Story;
  /** Set once openStory has been tried, so a target that cannot take a story is not asked again. */
  storyTried: boolean;
  lastDrawn: number;
}

const DEFAULT_NARRATE_EVERY_MS = 1200;

export class ThreadMirror {
  private readonly tracked = new Map<string, Tracked>();
  /** One running promise per conversation, so turn-start lands before the steps it precedes. */
  private readonly chains = new Map<string, Promise<void>>();

  constructor(private readonly deps: ThreadMirrorDeps) {}

  /** Await every conversation's queued work. For tests and for a clean shutdown. */
  async settle(): Promise<void> {
    for (let i = 0; i < 50 && this.chains.size > 0; i++) await Promise.all([...this.chains.values()]);
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  /** Queue work for a conversation behind whatever is already running for it. */
  private run(conversationId: string, work: () => Promise<void>): Promise<void> {
    const prev = this.chains.get(conversationId) ?? Promise.resolve();
    const next = prev.then(work).catch((err) => this.deps.warn?.(err instanceof Error ? err.message : String(err)));
    this.chains.set(conversationId, next);
    void next.finally(() => {
      if (this.chains.get(conversationId) === next) this.chains.delete(conversationId);
    });
    return next;
  }

  /** A progress event from the kernel. */
  onProgress(event: ProgressEvent): void {
    const conv = event.conversationId;
    if (event.kind === "turn-start") void this.run(conv, () => this.start(event));
    else if (event.kind === "tool-start" || event.kind === "tool-held" || event.kind === "tool-end" || event.kind === "delta") void this.run(conv, () => this.step(conv, event));
    else if (event.kind === "turn-end") void this.run(conv, () => this.finish(conv));
    else if (event.kind === "heard") void this.run(conv, () => this.heard(event));
  }

  /**
   * Words said on the dashboard while the turn ran, heard by it mid-turn:
   * posted in the thread under the owner's name, where the turn heard them.
   * Said on Discord, they are there already.
   */
  private async heard(event: Extract<ProgressEvent, { kind: "heard" }>): Promise<void> {
    if (event.from === "discord" || !event.said.trim()) return;
    if (!this.deps.ownerOnly(event.conversationId)) return;
    const target = this.tracked.get(event.conversationId)?.target ?? this.deps.targetFor(event.conversationId);
    if (!target) return;
    const owner = await this.deps.ownerSender();
    const text = owner ? event.said.trim() : quotedOwner(event.said, event.from);
    await this.deps.postIn(target, { text, ...(owner ? { from: owner } : {}), silent: true });
  }

  /**
   * A turn's exchange, told to the mirror so it can post the answer and close
   * the story. Returns at once whether the mirror will handle this turn; when
   * it will not, the host does its own thing. The actual posting is queued on
   * the conversation's chain so it lands after the turn's steps.
   */
  onSaid(said: SaidEvent, fallback: () => Promise<void>): void {
    void this.run(said.conversationId, async () => {
      const t = this.tracked.get(said.conversationId);
      if (!t) {
        await fallback();
        return;
      }
      this.tracked.delete(said.conversationId);
      if (t.story) {
        const steps = t.narrator.renderSteps();
        await (steps.trim() ? t.story.edit(steps) : t.story.remove());
        t.story.close?.();
      }
      if (said.reply.trim()) {
        const from = this.deps.senderFor(said.conversationId);
        const quiet = this.deps.tainted?.(said.conversationId) === true;
        await this.deps.postIn(t.target, { text: said.reply, ...(from ? { from } : {}), ...(quiet ? { noPreviews: true } : {}) });
      }
    });
  }

  private async start(event: Extract<ProgressEvent, { kind: "turn-start" }>): Promise<void> {
    const conv = event.conversationId;
    // A turn from Discord is already shown there. A turn with no words is
    // the harness prompting itself, which is what a scheduled run is: its
    // answer is shown, when it sent nothing else, once the run has ended.
    // Anything the owner says in a job's thread is a conversation like any
    // other and is told here.
    if (event.from === "discord" || !event.said?.trim()) return;
    // A place guests read shows only what was said in it: work done on the
    // dashboard or passed on stays the owner's.
    if (!this.deps.ownerOnly(conv)) return;
    let target = this.deps.targetFor(conv);
    if (!target) {
      // Made on first mirror: a project's chat under the project's channel,
      // a chat at the root under KOS's own.
      const home = this.deps.homeOf(conv);
      if (!home) return;
      target = await this.deps.ensureThread(home, conv, this.deps.titleOf(conv));
      if (!target) return;
    }
    const files = event.files?.length ? this.deps.filesFor(event.files) : [];
    const passed = event.origin?.from;
    if (passed && passed.kind !== "guest") {
      // Passed on by a chat or a schedule, or KOS's own: under that sender's name, the line saying when it was passed on.
      await this.deps.postIn(target, { text: passedText(event.said, passed), from: this.deps.speakerFor(passed), silent: true, ...(files.length ? { files } : {}) });
    } else {
      // The owner's own words, under their name and picture; quoted by the bot when they cannot be looked up.
      const owner = await this.deps.ownerSender();
      const text = owner ? event.said.trim() : quotedOwner(event.said, event.from);
      await this.deps.postIn(target, { text, ...(owner ? { from: owner } : {}), silent: true, ...(files.length ? { files } : {}) });
    }
    this.tracked.set(conv, { target, narrator: new TurnNarrator(), storyTried: false, lastDrawn: 0 });
  }

  private async step(conv: string, event: ProgressEvent): Promise<void> {
    const t = this.tracked.get(conv);
    if (!t) return;
    if (!t.narrator.take(event) || !t.narrator.worthShowing()) return;
    if (!t.story && !t.storyTried) {
      t.storyTried = true;
      // Told by whoever will answer, the agent, the orchestrator or the blob,
      // not the bot: a thread's steps and its answer read as one speaker.
      const from = this.deps.senderFor(conv);
      t.story = await this.deps.openStory(t.target, from);
    }
    if (!t.story) return;
    // Drawn on the leading edge of the interval; the finishing redraw catches
    // whatever a skipped edit missed, so no timer is needed.
    const now = this.now();
    if (now - t.lastDrawn < (this.deps.narrateEveryMs ?? DEFAULT_NARRATE_EVERY_MS)) return;
    t.lastDrawn = now;
    await t.story.edit(t.narrator.render());
  }

  /**
   * The turn ended. onSaid usually ran first (it fires before turn-end) and
   * cleared the record; this closes a story left open by a turn that said
   * nothing.
   */
  private async finish(conv: string): Promise<void> {
    const t = this.tracked.get(conv);
    if (!t) return;
    this.tracked.delete(conv);
    if (t.story) {
      const steps = t.narrator.renderSteps();
      await (steps.trim() ? t.story.edit(steps) : t.story.remove());
      t.story.close?.();
    }
  }
}

/** Words passed on, marked as such; KOS's own (a repair it asks of itself) were never passed on, and its name says whose they are. */
export function passedText(said: string, from: MessageFrom): string {
  return from.kind === "kos" ? said.trim() : `${said.trim()}\n-# passed on`;
}

/** The owner's words quoted by the bot, when their own name cannot be posted under, with the surface they said them on. */
function quotedOwner(said: string, from: string | undefined): string {
  const where = !from || from === "dashboard" ? "the dashboard" : surfaceName(from);
  return `${said.trim().split("\n").map((l) => `> ${l}`).join("\n")}\n-# you, on ${where}`;
}
