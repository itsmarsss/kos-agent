/**
 * The microphone button in the side panel, as a small machine: idle, asking
 * leave to listen, listening with the words so far, finishing while the last
 * words firm up, or unavailable, with why. What it hears goes to KOS as the
 * owner's words, whole and once they have finished: nothing is sent, or
 * acted on, mid-sentence.
 *
 * It is KOS for Mac's and KOS for iPhone's machine (device-shared,
 * VoiceModel.swift), rule for rule, in the wording Voice.swift calls `desk`;
 * voice.test.ts holds the two to each other. Three ways in: a press starts
 * it and a press sends, and a pause in speaking sends by itself; a button
 * held listens for as long as it is held and sends on release; hands-free,
 * it listens again after each thing said.
 *
 * Hands-free is the owner's switch: on, it stays on until they turn it off
 * (`cancel`, which closing the side panel also does: the panel is the page
 * that holds the microphone) or the microphone is refused. Nothing else
 * turns it off. Silence is waited through for as long as it lasts, a
 * recognizer that ends by itself is started again quietly, one that fails
 * is tried again, sooner then later (RETRY_MS), and says so meanwhile
 * (`reconnecting`), and a Stop drops what was being heard (`drop`) and it
 * listens on.
 *
 * While KOS works this Chrome, for any chat, hands-free takes only Stop:
 * any other words want the button or the key, so nothing a page plays
 * aloud steers the work. What it hears during a session is dropped, never
 * sent once the session is over; the button or the key, taking such a
 * listening over, starts it afresh; and when the session ends it listens
 * afresh, for anything again.
 *
 * What listens is a Recognizer (recognizers.ts). One that hears words as
 * they are said is `live`. A recording sent to KOS to transcribe is not: no
 * pause can be heard in it, so only a press or a release sends, and
 * hands-free is not offered. At its limit it stops and the recording is
 * dropped, sent nowhere: a press that was forgotten gives no one the room.
 */

export type VoiceState = { kind: "idle" } | { kind: "asking" } | { kind: "listening" } | { kind: "finishing" } | { kind: "unavailable"; why: string };

export type SpeechAccess = "allowed" | "denied" | { unavailable: string };

export interface Recognizer {
  /** Whether words come as they are said. */
  readonly live: boolean;
  /** How long finishing waits for the last words before it sends what it has. */
  readonly settleMs: number;
  /** Whether it may listen, without asking: a side panel cannot show Chrome's prompt, so a page of the extension's asks. */
  access(): Promise<SpeechAccess>;
  /**
   * Start listening. `heard` has everything said so far, and `final` once no more is coming. `failed` says why it
   * stopped, and `refused` when the owner or Chrome will not let it listen at all. Throws with why when it cannot start.
   */
  start(heard: (words: string, final: boolean) => void, failed: (why: string, refused?: boolean) => void): Promise<void>;
  /** No more is to be said: the last words are worked out and come as final. */
  finish(): void;
  /** Stop, and drop what was heard. */
  cancel(): void;
}

/** What the button says when it cannot listen or heard nothing: Voice.swift's `desk`. */
export const VOICE_WORDS = {
  denied: "Microphone access is off",
  noStart: "Could not listen",
  missed: "Did not catch that.",
  empty: "Did not catch that",
  silence: "Heard nothing",
} as const;

/** Said when a recording ran to its limit, which only this device's recordings have. */
export const LIMIT_NOTE = "Stopped at the limit. Not sent.";

const STOPS = new Set(["stop", "stop it", "stop that", "stop now", "stop working", "cancel", "cancel it", "cancel that", "halt", "abort"]);
/** Words around a command that do not change it. */
const FILLERS = new Set(["kos", "hey", "ok", "okay", "please", "now"]);

/**
 * What was heard, as words for KOS and never a command of the chat's: a
 * transcript that starts with a slash ("/approve", "/mode auto") loses it.
 * Commands are typed or pressed; a voice in the room cannot give one.
 */
export function plain(heard: string): string {
  return heard.replace(/^[\s/]+/, "").trim();
}

/**
 * Whether the whole of what was said is Stop, the panel's own command and
 * not words for KOS. "Stop scrolling and open the other one" is steering,
 * and goes to KOS as any words do.
 */
export function isStop(said: string): boolean {
  const words = said.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!words.length || words.length > 6) return false;
  return STOPS.has(words.join(" ")) || STOPS.has(words.filter((w) => !FILLERS.has(w)).join(" "));
}

/**
 * The owner's voice while KOS works this Chrome: speaking pauses the step in
 * flight as their hand would, and once their words have gone the session is
 * handed back, unless their hand took it meanwhile, which holds it as ever.
 */
export class VoiceHold {
  /** Whether the pause now on the session is the voice's own. */
  holding = false;

  /** The owner began to speak. True when the session should be paused for it: one is at work, and not held already. */
  began(working: boolean): boolean {
    this.holding = working;
    return working;
  }

  /** The owner's hand took the session over: the pause is theirs now, and theirs to hand back. */
  ownerTookOver(): void {
    this.holding = false;
  }

  /** Their words went, or were dropped. True when the session should be handed back. */
  ended(): boolean {
    const was = this.holding;
    this.holding = false;
    return was;
  }
}

/** What the panel draws of the machine. */
export interface VoiceView {
  state: VoiceState;
  /** What has been heard so far, while listening. */
  words: string;
  /** Said once by the button: nothing was heard, or listening failed. */
  note: string | undefined;
  handsFree: boolean;
  /** The microphone is not allowed yet: the owner's to allow, on a page of the extension's. */
  denied: boolean;
  /** Listening, or about to: the button and the box show it. */
  active: boolean;
  /** Words come as they are said, so hands-free can be offered. */
  live: boolean;
  /** Hands-free, with KOS working this Chrome: it takes only Stop. */
  stopOnly: boolean;
  /** Hands-free lost the recognizer and is trying it again. */
  reconnecting: boolean;
  /** Hands-free with nothing heard yet: the box is still the owner's to type in. */
  waitingOpen: boolean;
}

export interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(timer: unknown): void;
}

const CLOCK: Timers = { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) };

/** How a listening began, which is how it ends: pressed, a button held, or hands-free (open). */
type Way = "pressed" | "held" | "open";

export interface VoiceOptions {
  /** Where the words heard go: to KOS, as the owner's. */
  send: (words: string) => void;
  /** True once the owner is speaking to KOS (at the press; hands-free, at their first word), false once those words have gone or were dropped. */
  speaking: (on: boolean) => void;
  /** The machine changed: draw it again. */
  changed: () => void;
  /** How long a pause in speaking sends what was heard. */
  pauseMs?: number;
  /** How long a recording runs before it is sent as it is. */
  limitMs?: number;
  timers?: Timers;
}

/** How many pauses with nothing heard a press listens through before it stops by itself. Hands-free never does. */
export const PATIENCE = 5;
/** How long hands-free waits before listening again after the recognizer ended by itself with nothing heard. */
export const AGAIN_MS = 400;
/** How long it waits to try a recognizer that failed: the first tries, then the last of them for good. */
export const RETRY_MS = [1_000, 2_000, 5_000, 10_000] as const;

export class VoiceMachine {
  private state: VoiceState = { kind: "idle" };
  private words = "";
  private note: string | undefined;
  private handsFree = false;
  private denied = false;
  /** Bumped at every start and stop, so a late word from a listening that ended is not taken. */
  private round = 0;
  private timer: unknown;
  private way: Way = "pressed";
  /** Whether `speaking` was told true and not yet false. */
  private spoke = false;
  /** Pauses gone by with nothing heard yet. */
  private quiet = 0;
  /** Failures in a row since hands-free last heard anything: how long the next try waits. */
  private failures = 0;
  /** Whether hands-free has listened since it was turned on: before, what stops it starting ends it; after, it is tried again. */
  private listened = false;
  /** Hands-free is between two listenings, waiting to start the next. */
  private pending = false;
  private reconnecting = false;
  /** KOS is working this Chrome, for whichever chat. */
  private session = false;
  /** Hands-free heard words of this listening while KOS worked: they are never sent, the session over or not. */
  private latched = false;
  private readonly pauseMs: number;
  private readonly limitMs: number;
  private readonly timers: Timers;

  constructor(
    private readonly recognizer: Recognizer,
    private readonly hooks: VoiceOptions,
  ) {
    this.pauseMs = hooks.pauseMs ?? 1_600;
    this.limitMs = hooks.limitMs ?? 120_000;
    this.timers = hooks.timers ?? CLOCK;
  }

  view(): VoiceView {
    const { state, words, note, handsFree, denied } = this;
    const waitingOpen = this.way === "open" && this.active && !words;
    return { state, words, note, handsFree, denied, active: this.active, live: this.recognizer.live, stopOnly: this.session && handsFree, reconnecting: this.reconnecting, waitingOpen };
  }

  private get listening(): boolean {
    return this.state.kind === "listening" || this.state.kind === "finishing";
  }

  private get active(): boolean {
    return this.listening || this.state.kind === "asking";
  }

  /** The button: start listening, or send what was heard. */
  press(): void {
    if (this.state.kind === "idle" || this.state.kind === "unavailable") return this.begin("pressed");
    // Hands-free between two listenings: the press does not wait for it.
    if (this.state.kind === "asking" && this.pending) return this.begin("pressed");
    if (this.state.kind !== "listening") return;
    // What hands-free heard while KOS worked is not the owner's to send with a press: the press listens afresh.
    if (this.onlyStop()) return this.takeOver("pressed");
    // Otherwise a press on what hands-free is hearing makes those words the owner's own, as a press from idle would.
    if (this.way === "open") {
      this.way = "pressed";
      this.mark();
    }
    this.finish();
  }

  /** The button is held: listen for as long as it is. Already listening, the hold takes it over. */
  hold(): void {
    switch (this.state.kind) {
      case "idle":
      case "unavailable":
        return this.begin("held");
      case "listening":
        // Nor theirs to send with the key: held, it listens afresh.
        if (this.onlyStop()) return this.takeOver("held");
        this.way = "held";
        this.timers.clear(this.timer);
        // A recording still ends at its limit, held or not.
        if (!this.recognizer.live) this.wait(this.limitMs, this.round);
        return this.mark();
      case "asking":
        if (this.pending) return this.begin("held");
        this.way = "held";
        return;
      case "finishing":
        return;
    }
  }

  /** The button came up: what was heard goes. Let go before listening began, nothing was said. */
  release(): void {
    if (this.way !== "held") return;
    if (this.state.kind === "listening") this.finish();
    // Let go before listening began: nothing was said. Hands-free on under the button listens on.
    else if (this.state.kind === "asking") return this.handsFree ? this.takeOver("open") : this.cancel();
  }

  /** Hands-free on: it listens now and after each thing said. Off: it stops once what is being said has gone. */
  setHandsFree(on: boolean): void {
    if (on === this.handsFree || (on && !this.recognizer.live)) return;
    this.handsFree = on;
    if (on) {
      this.failures = 0;
      this.listened = false;
      if (!this.active) return this.begin("open");
    } else if (this.way === "open" && (this.state.kind === "asking" || (this.state.kind === "listening" && !this.words))) {
      return this.cancel();
    }
    this.hooks.changed();
  }

  /**
   * KOS began to work this Chrome, or stopped. While it works, hands-free takes only Stop. Once it has
   * stopped, what hands-free was hearing is dropped and it listens afresh, for anything again: it stays on.
   */
  setSession(live: boolean): void {
    if (live === this.session) return;
    this.session = live;
    if (live && this.way === "open" && this.words) this.latched = true;
    if (!live && this.way === "open" && this.active) return this.takeOver("open");
    this.hooks.changed();
  }

  /** A Stop: what was being heard is dropped, and nothing more. Hands-free stays on and listens afresh. */
  drop(): void {
    if (!this.active) return;
    if (!this.handsFree) return this.cancel();
    this.takeOver("open");
  }

  /** The owner's off: the cross, the hands-free control, the panel closing. Listening stops, hands-free too, and what was heard is dropped. */
  cancel(): void {
    this.handsFree = false;
    this.reconnecting = false;
    this.pending = false;
    if (this.active) {
      this.round += 1;
      this.timers.clear(this.timer);
      this.recognizer.cancel();
      this.words = "";
      this.state = { kind: "idle" };
      this.rest();
    }
    this.hooks.changed();
  }

  /** The note was read, or the owner typed: it goes. */
  clearNote(): void {
    if (this.note === undefined) return;
    this.note = undefined;
    this.hooks.changed();
  }

  /** `quietly` is hands-free listening again by itself: the note under the box is the owner's to read, and stays. */
  private begin(way: Way, quietly = false): void {
    // Asking from the press itself, not once access is known: a second press before then starts nothing more.
    if (!quietly) this.note = undefined;
    this.pending = false;
    this.denied = false;
    this.state = { kind: "asking" };
    this.way = way;
    this.latched = false;
    this.round += 1;
    this.hooks.changed();
    void this.listen(this.round);
  }

  private async listen(mine: number): Promise<void> {
    const access = await this.recognizer.access().catch((): SpeechAccess => ({ unavailable: VOICE_WORDS.noStart }));
    if (mine !== this.round || this.state.kind !== "asking") return;
    if (access !== "allowed") {
      // Not the owner's refusal, and hands-free has listened before: something to try again, not an end.
      if (access !== "denied" && this.triesAgain()) return this.retry(mine);
      this.handsFree = false;
      this.reconnecting = false;
      this.denied = access === "denied";
      this.state = { kind: "unavailable", why: access === "denied" ? VOICE_WORDS.denied : access.unavailable };
      return this.hooks.changed();
    }
    this.words = "";
    try {
      await this.recognizer.start(
        (words, final) => this.heard(words, final, mine),
        (why, refused) => this.failed(why, mine, refused === true),
      );
    } catch (err) {
      if (mine !== this.round) return;
      if (this.triesAgain()) return this.retry(mine);
      this.handsFree = false;
      this.state = { kind: "idle" };
      this.note = err instanceof Error && err.message ? err.message : VOICE_WORDS.noStart;
      return this.hooks.changed();
    }
    // Let go, or crossed out, while it was starting: nothing was said.
    if (mine !== this.round || this.state.kind !== "asking") return this.recognizer.cancel();
    this.state = { kind: "listening" };
    this.reconnecting = false;
    this.quiet = 0;
    if (this.way === "open") this.listened = true;
    // A press or a hold is the owner speaking to KOS already; hands-free, their first word is.
    if (this.way !== "open") this.mark();
    if (!this.recognizer.live) this.wait(this.limitMs, mine);
    // A press waits only so long for a first word; hands-free waits for as long as nobody speaks.
    else if (this.way === "pressed") this.wait(this.pauseMs, mine);
    this.hooks.changed();
  }

  /** Hands-free that has listened before does not end on a recognizer that will not start: it is tried again. */
  private triesAgain(): boolean {
    return this.handsFree && this.listened;
  }

  /** The recognizer failed under hands-free: said, and tried again after a wait that grows to the last of RETRY_MS. */
  private retry(mine: number): void {
    const delay = RETRY_MS[Math.min(this.failures, RETRY_MS.length - 1)]!;
    this.failures += 1;
    this.reconnecting = true;
    this.words = "";
    this.state = { kind: "asking" };
    this.way = "open";
    this.listenAgain(delay, mine);
    this.hooks.changed();
  }

  /** Listens again, hands-free, once `ms` have passed, unless something else began or ended meanwhile. */
  private listenAgain(ms: number, mine: number): void {
    this.timers.clear(this.timer);
    this.pending = true;
    this.timer = this.timers.set(() => {
      if (mine !== this.round || !this.handsFree) return;
      this.begin("open", true);
    }, ms);
  }

  private heard(words: string, final: boolean, mine: number): void {
    if (mine !== this.round || !this.listening) return;
    this.words = words;
    if (words) this.failures = 0;
    // Judged as it is heard, not as it is sent: a session that ends before the pause does not free these words.
    if (words && this.way === "open" && this.session) this.latched = true;
    if (words && !this.onlyStop()) this.mark();
    if (final) return this.deliver();
    // Words still coming: the pause starts again from now. Hands-free with nothing heard times nothing.
    if (this.state.kind === "listening" && this.way !== "held" && !(this.way === "open" && !words)) this.wait(this.pauseMs, mine);
    this.hooks.changed();
  }

  private failed(why: string, mine: number, refused: boolean): void {
    if (mine !== this.round || !this.listening) return;
    this.round += 1;
    this.timers.clear(this.timer);
    this.words = "";
    this.rest();
    // Hands-free is not ended by a recognizer that failed: what was being said is lost, and it is tried again.
    // Refused the microphone is the one failure that is the owner's off.
    if (this.handsFree && !refused) {
      if (this.way !== "open") this.note = `${VOICE_WORDS.missed} ${why}`.trim();
      return this.retry(this.round);
    }
    this.handsFree = false;
    this.reconnecting = false;
    this.denied = refused;
    this.state = refused ? { kind: "unavailable", why: why || VOICE_WORDS.denied } : { kind: "idle" };
    if (!refused) this.note = `${VOICE_WORDS.missed} ${why}`.trim();
    this.hooks.changed();
  }

  /** The last words are asked for; whatever has been heard goes once they come, or once they are late. */
  private finish(): void {
    if (this.state.kind !== "listening") return;
    this.state = { kind: "finishing" };
    this.recognizer.finish();
    this.wait(this.recognizer.settleMs, this.round);
    this.hooks.changed();
  }

  private deliver(): void {
    this.round += 1;
    this.timers.clear(this.timer);
    const said = plain(this.words);
    this.words = "";
    this.state = { kind: "idle" };
    const wasOpen = this.way === "open";
    if (said) {
      // Heard hands-free while KOS worked: Stop while it still works, and nothing otherwise.
      if (!this.onlyStop() || (this.session && isStop(said))) this.hooks.send(said);
    } else if (!wasOpen) {
      this.note = VOICE_WORDS.empty;
    }
    // After the words, so a session paused for them is handed back with them already on their way.
    this.rest();
    if (!this.handsFree) return this.hooks.changed();
    // A recognizer that ended by itself with nothing heard is the ordinary case of a quiet room: it listens
    // again in a moment, saying nothing and counting nothing.
    if (wasOpen && !said) {
      this.state = { kind: "asking" };
      this.way = "open";
      this.listenAgain(AGAIN_MS, this.round);
      return this.hooks.changed();
    }
    this.begin("open", true);
  }

  /** Hands-free while KOS works here, or with words heard while it did: Stop or nothing, and pauses nothing. */
  private onlyStop(): boolean {
    return this.way === "open" && (this.session || this.latched);
  }

  /** The button or the key on a listening that takes only Stop: what was heard is dropped, and it listens afresh, theirs. */
  private takeOver(way: Way): void {
    this.round += 1;
    this.timers.clear(this.timer);
    this.recognizer.cancel();
    this.words = "";
    this.begin(way);
  }

  /** A press nobody spoke into: it stops, and says so. Hands-free on under it listens on. */
  private giveUp(): void {
    this.round += 1;
    this.timers.clear(this.timer);
    this.recognizer.cancel();
    this.words = "";
    this.state = { kind: "idle" };
    this.rest();
    this.note = VOICE_WORDS.silence;
    if (this.handsFree) return this.begin("open", true);
    this.hooks.changed();
  }

  private mark(): void {
    if (this.spoke) return;
    this.spoke = true;
    this.hooks.speaking(true);
  }

  private rest(): void {
    if (!this.spoke) return;
    this.spoke = false;
    this.hooks.speaking(false);
  }

  /** After `ms` in this round: listening, a pause (or a recording's limit) sends; finishing, the late last words are not waited for. */
  private wait(ms: number, mine: number): void {
    this.timers.clear(this.timer);
    this.timer = this.timers.set(() => {
      if (mine !== this.round) return;
      if (this.state.kind === "finishing") return this.deliver();
      if (this.state.kind !== "listening") return;
      // A recording at its limit is dropped where it is: no provider is sent two minutes of a forgotten press.
      if (!this.recognizer.live) {
        this.cancel();
        this.note = LIMIT_NOTE;
        return this.hooks.changed();
      }
      // A pause before any word is heard is not the end of a question: a press listens on, for a while.
      if (!this.words) {
        if (this.way !== "pressed") return;
        this.quiet += 1;
        if (this.quiet < PATIENCE) return this.wait(ms, mine);
        return this.giveUp();
      }
      this.finish();
    }, ms);
  }
}
