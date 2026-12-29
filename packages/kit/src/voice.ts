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
 * Words once heard are never lost to a later result that carries less
 * (Utterance), and go at the owner's own pause or press, and nothing else: a
 * recognizer that ends by itself mid-sentence is started again for the same
 * thing said, and a listening cut off by an error hands its words back
 * ("Interrupted"). Once the owner has finished, an error or the wait for a
 * last result running out sends what was heard. Words
 * not sent on purpose are handed back with why (`dropped`), never
 * discarded silently. A press ends by itself unheard only after
 * FIRST_WORD_MS with no word at all.
 *
 * While KOS works this Chrome, for any chat, what is heard still goes, as
 * the owner steering the work, and says it was heard during a session: KOS
 * takes such words as it takes a page's text, so nothing they lead to
 * rides Auto or a saved yes. The owner may have hands-free take only Stop
 * meanwhile instead (`setOnlyStop`): then any other words want the button
 * or the key, what it hears during a session is dropped with the reason
 * shown, never sent once the session is over, and when the session ends it
 * listens afresh, for anything again.
 *
 * What listens is a Recognizer (recognizers.ts). One that hears words as
 * they are said is `live`. A recording sent to KOS to transcribe is not: no
 * pause can be heard in it, so only a press or a release sends, and
 * hands-free is not offered. At its limit it stops and the recording is
 * dropped, sent nowhere: a press that was forgotten gives no one the room.
 */

export type VoiceState = { kind: "idle" } | { kind: "asking" } | { kind: "listening" } | { kind: "finishing" } | { kind: "unavailable"; why: string };

/** `leaves`: the audio would go to that company, and the owner has not said yes to it. */
export type SpeechAccess = "allowed" | "denied" | { unavailable: string } | { leaves: string };

export interface Recognizer {
  /** Whether words come as they are said. */
  readonly live: boolean;
  /** How long finishing waits for the last words before it sends what it has. */
  readonly settleMs: number;
  /** Whether it may listen, without asking: a side panel cannot show Chrome's prompt, so a page of the extension's asks. */
  access(): Promise<SpeechAccess>;
  /** The owner said yes to where the audio goes: kept, and not asked again. */
  agree?(): void;
  /**
   * Start listening. `heard` has everything said so far, and `final` once no more is coming. `failed` says why it
   * stopped, and `refused` when the owner or Chrome will not let it listen at all. Throws with why when it cannot start.
   */
  start(heard: (words: string, final: boolean) => void, failed: (why: string, refused?: boolean) => void): Promise<void>;
  /** No more is to be said: the last words are worked out and come as final. */
  finish(): void;
  /** Stop, and drop what was heard. */
  cancel(): void;
  /** How loud the microphone is now, as RMS from 0 to 1, where a stream of KOS's own is open: never kept, never sent. */
  level?(): number | undefined;
  /** A recording being turned to words is let come, whatever is started or cancelled from here on. */
  letGo?(): void;
}

/** What the button says when it cannot listen or heard nothing: Voice.swift's `desk`. */
export const VOICE_WORDS = {
  denied: "Microphone access is off",
  noStart: "Could not listen",
  missed: "Did not catch that.",
  empty: "Did not catch that",
  silence: "Heard nothing",
  working: "Not sent: KOS is working. Hold to talk.",
  stopped: "Not sent: stopped.",
  muted: "Not sent: muted.",
  tookOver: "Earlier words dropped.",
  /** Cut off by neither the owner's pause nor their press: a recognizer that failed, or would not start again. */
  interrupted: "Interrupted",
  /** Hands-free words went to a session the owner's hand holds: sent, and it stays theirs (ChatModel.heardHeld). */
  heardHeld: "Heard. Hand back to continue.",
} as const;

/** Why words the owner watched being heard were not sent, when that was on purpose (Voice.swift's VoiceDrop). */
export type VoiceDrop = "working" | "stopped" | "muted" | "tookOver" | "offline" | "interrupted";

/** KOS's line went while the owner spoke. Chrome's own words, as the next are: Voice.swift's `desk` has neither. */
export const OFFLINE_NOTE = "Not sent: KOS is not connected.";
/** A Stop, or the line going, ended a recording KOS had not turned to words. */
export const RECORDING_DROPPED = "Recording dropped.";

/** After why words were not sent, where the box had text and did not take them (Voice.swift's notKept). */
export const NOT_KEPT = "Not kept: the box has text.";
/** How a note begins of words that never went and wait in another chat's box. */
export const KEPT_IN = "Not sent: kept in ";
/** Words kept in the box of a chat not in sight, by its title, after what became of them where that is known (Voice.swift's moved). */
export function keptInChat(title: string | undefined, why?: string): string {
  const chat = title || "its chat";
  return why ? `${/[.?!]$/.test(why) ? why : `${why}.`} Kept in ${chat}.` : `${KEPT_IN}${chat}.`;
}

/** What became of a turn in a chat not in sight, by its title. */
export const saidOfChat = (title: string | undefined, why: string): string => `${title || "A chat"}: ${why}`;

/** Words heard and not sent on purpose, with what the message they would have been was to say of them (Voice.swift's Unsent). */
export interface Unsent {
  words: string;
  why: VoiceDrop;
  /** Any of them heard while KOS worked this Chrome. */
  duringSession: boolean;
  /** The owner's press or hold was behind them. */
  byHand: boolean;
}

/**
 * What has been heard of one thing said, as the recognizer's results come
 * (Voice.swift's Utterance). An empty result changes nothing. One less than
 * half as long as what the segment held is not a revision: as a partial it
 * is the recognizer starting a new segment, so the old one is kept and this
 * follows it; as the last result it is a truncation, and what was heard
 * stands.
 */
export class Utterance {
  private done = "";
  private live = "";

  get text(): string {
    return !this.done ? this.live : !this.live ? this.done : `${this.done} ${this.live}`;
  }

  hear(words: string, final: boolean): void {
    const heard = words.trim();
    if (!heard) return;
    if (heard.length * 2 < this.live.length) {
      if (final) return;
      this.done = this.text;
    }
    this.live = heard;
  }

  /** The recognizer ended and another takes its place for the same thing said: what was heard stands, and what the next one hears follows it. */
  close(): void {
    if (!this.live) return;
    this.done = this.text;
    this.live = "";
  }
}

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
  /** Nothing listened: the audio leaves the computer, and the owner has yet to say yes to that. */
  leaves: boolean;
  /** Listening, or about to: the button and the box show it. */
  active: boolean;
  /** Words come as they are said, so hands-free can be offered. */
  live: boolean;
  /** Hands-free, with KOS working this Chrome and the owner's choice of Stop alone. */
  stopOnly: boolean;
  /** Hands-free lost the recognizer and is trying it again. */
  reconnecting: boolean;
  /** Hands-free with nothing heard yet: the box is still the owner's to type in. */
  waitingOpen: boolean;
  /** The owner muted hands-free: nothing is captured until they unmute. */
  muted: boolean;
}

export interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(timer: unknown): void;
}

const CLOCK: Timers = { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) };

/** How a listening began, which is how it ends: pressed, a button held, or hands-free (open). */
type Way = "pressed" | "held" | "open";

export interface VoiceOptions {
  /** Where the words heard go: to KOS, as the owner's, with whether any of them were heard while KOS worked this Chrome. */
  /** `byHand`: the owner's press or hold was behind the words; hands-free, no hand was, and they hand no paused session back. */
  send: (words: string, duringSession: boolean, byHand: boolean) => void;
  /** Words the owner watched being heard were not sent on purpose, and why: the panel keeps them for the owner, or says false when its box does not take them. */
  dropped?: (unsent: Unsent) => boolean;
  /** Stop, said whole and then cut off by an error: true when there was something to stop, and it was. Else it is a word like any other. */
  stopped?: () => boolean;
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

/** How long a press waits for a first word before it stops with "Heard nothing": the only way it ends by itself unheard. */
export const FIRST_WORD_MS = 20_000;
/** How long hands-free waits before listening again after the recognizer ended by itself with nothing heard. */
export const AGAIN_MS = 400;
/** How long it waits to try a recognizer that failed: the first tries, then the last of them for good. */
export const RETRY_MS = [1_000, 2_000, 5_000, 10_000] as const;

export class VoiceMachine {
  private state: VoiceState = { kind: "idle" };
  private words = "";
  private note: string | undefined;
  private handsFree = false;
  private muted = false;
  private denied = false;
  private leaves = false;
  /** Bumped at every start and stop, so a late word from a listening that ended is not taken. */
  private round = 0;
  private timer: unknown;
  private way: Way = "pressed";
  /** Whether `speaking` was told true and not yet false. */
  private spoke = false;
  /** What has been heard of the thing being said: never less than was heard, whatever the recognizer says last. */
  private utterance = new Utterance();
  /** A press's recognizer being started again after it ended by itself unheard (listenOn). */
  private reopening: unknown;
  /** Failures in a row since hands-free last heard anything: how long the next try waits. */
  private failures = 0;
  /** Whether hands-free has listened since it was turned on: before, what stops it starting ends it; after, it is tried again. */
  private listened = false;
  /** Hands-free is between two listenings, waiting to start the next. */
  private pending = false;
  private reconnecting = false;
  /** KOS is working this Chrome, for whichever chat. */
  private session = false;
  /** The owner's choice: while KOS works this Chrome, hands-free takes Stop and nothing else. */
  private onlyStopInSession = false;
  /** Words of this listening were heard while KOS worked, the session over since or not: they go marked so, and hands-free taking only Stop never sends them. */
  private during = false;
  private readonly pauseMs: number;
  private readonly limitMs: number;
  private readonly timers: Timers;

  constructor(
    private readonly recognizer: Recognizer,
    private hooks: VoiceOptions,
  ) {
    this.pauseMs = hooks.pauseMs ?? 1_600;
    this.limitMs = hooks.limitMs ?? 120_000;
    this.timers = hooks.timers ?? CLOCK;
  }

  view(): VoiceView {
    const { state, words, note, handsFree, denied, leaves, muted } = this;
    const waitingOpen = this.way === "open" && this.active && !words;
    return { state, words, note, handsFree, denied, leaves, active: this.active, live: this.recognizer.live, stopOnly: this.session && handsFree && this.onlyStopInSession, reconnecting: this.reconnecting, waitingOpen, muted };
  }

  private get listening(): boolean {
    return this.state.kind === "listening" || this.state.kind === "finishing";
  }

  private get active(): boolean {
    return this.listening || this.state.kind === "asking";
  }

  /** The button: start listening, or send what was heard. */
  press(): void {
    if (this.muted) return;
    if (this.state.kind === "idle" || this.state.kind === "unavailable") return this.begin("pressed");
    // Hands-free between two listenings: the press does not wait for it.
    if (this.state.kind === "asking" && this.pending) return this.begin("pressed");
    if (this.state.kind !== "listening") return;
    // What hands-free heard while KOS worked is not the owner's to send with a press: the press listens afresh.
    if (this.onlyStop()) return this.takeOver("pressed", "tookOver");
    // Otherwise a press on what hands-free is hearing makes those words the owner's own, as a press from idle would.
    if (this.way === "open") {
      this.way = "pressed";
      this.mark();
    }
    this.finish();
  }

  /** The button is held: listen for as long as it is. Already listening, the hold takes it over. */
  hold(): void {
    if (this.muted) return;
    switch (this.state.kind) {
      case "idle":
      case "unavailable":
        return this.begin("held");
      case "listening":
        // Nor theirs to send with the key: held, it listens afresh.
        if (this.onlyStop()) return this.takeOver("held", "tookOver");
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
    else if (this.state.kind === "asking") return this.handsFree ? this.takeOver("open", "tookOver") : this.cancel();
  }

  /** Hands-free on: it listens now and after each thing said. Off: it stops once what is being said has gone. */
  setHandsFree(on: boolean): void {
    if (on === this.handsFree || (on && !this.recognizer.live)) return;
    if (this.muted) return this.cancel();
    this.handsFree = on;
    if (on) {
      this.failures = 0;
      this.listened = false;
      if (!this.active) return this.begin("open");
      // Turned on under a press nobody has spoken into yet: the same listening goes on with no hand on it, and the
      // session the press paused is given back.
      if (this.way === "pressed" && !this.words && this.state.kind !== "finishing") {
        this.rest();
        this.timers.clear(this.timer);
        this.way = "open";
        this.listened = this.state.kind === "listening";
      }
    } else if (this.way === "open" && (this.state.kind === "asking" || (this.state.kind === "listening" && !this.words))) {
      return this.cancel();
    }
    this.hooks.changed();
  }

  /**
   * The owner's mute of hands-free: the microphone closes now, whatever it was in the middle of, and stays closed.
   * What was heard and not yet sent is not sent.
   */
  mute(): void {
    if (this.muted || !this.handsFree) return;
    this.muted = true;
    const said = plain(this.words);
    this.round += 1;
    this.clearTimers();
    this.recognizer.cancel();
    this.pending = false;
    this.reconnecting = false;
    this.failures = 0;
    this.words = "";
    this.state = { kind: "idle" };
    this.rest();
    if (said) this.keep(said, "muted");
    this.hooks.changed();
  }

  /** Hands-free listens again, afresh. */
  unmute(): void {
    if (!this.muted) return;
    this.muted = false;
    this.begin("open");
  }

  /**
   * KOS began to work this Chrome, or stopped. What is being heard as it does either was heard during a session.
   * Where hands-free takes only Stop, what it was hearing when the session stops is dropped and it listens
   * afresh, for anything again: it stays on.
   */
  setSession(live: boolean): void {
    if (live === this.session) return;
    const wasOnlyStop = this.onlyStop();
    this.session = live;
    if (this.words) this.during = true;
    if (!live && wasOnlyStop && this.active) return this.takeOver("open", "working");
    this.hooks.changed();
  }

  /** The owner's choice (the extension's settings): while KOS works this Chrome, hands-free takes Stop and nothing else. */
  setOnlyStop(on: boolean): void {
    if (on === this.onlyStopInSession) return;
    this.onlyStopInSession = on;
    this.hooks.changed();
  }

  /**
   * A Stop, or KOS's line gone: what was being heard is not sent, and is kept with why, under a press too. A recording
   * has no words to keep, which is said. Hands-free stays on and listens afresh.
   */
  drop(why: "stopped" | "offline" = "stopped"): void {
    // Muted, there is nothing being heard: the mute is the owner's, and stays.
    if (this.muted || !this.active) return;
    if (!this.handsFree) {
      const said = plain(this.words);
      const recorded = !this.recognizer.live && this.state.kind !== "asking";
      this.cancel();
      if (said) this.keep(said, why);
      else if (recorded) this.note = RECORDING_DROPPED;
      return this.hooks.changed();
    }
    this.takeOver("open", why);
  }

  /** The owner's off: the cross, the hands-free control, the panel closing. Listening stops, hands-free too, and what was heard is dropped. */
  cancel(): void {
    this.handsFree = false;
    this.muted = false;
    this.reconnecting = false;
    this.pending = false;
    if (this.active) {
      this.round += 1;
      this.clearTimers();
      this.recognizer.cancel();
      this.words = "";
      this.state = { kind: "idle" };
      this.rest();
    }
    this.hooks.changed();
  }

  /**
   * The chat it listened for was left: what was being heard is kept for that chat, and nothing listens, hands-free too.
   * Finished already, by their press or pause, with only the last of it settling, it goes to `send`, there being one: at
   * once, or for a recording as it is turned to words, where `missed` hears that none came.
   * What to say of it where the owner is now: a recording not finished has no words to keep.
   */
  leave(send?: (words: string, duringSession: boolean, byHand: boolean) => void, missed?: (why: string) => void): string | undefined {
    const goes = send !== undefined && this.finished && !this.onlyStop();
    if (goes && !this.recognizer.live) {
      this.note = undefined;
      this.hooks = { ...this.hooks, send, changed: () => this.note !== undefined && missed?.(this.note) };
      return void this.recognizer.letGo?.();
    }
    const said = plain(this.words);
    const recorded = !this.recognizer.live && this.listening;
    // The words before the rest, as everywhere: a session paused for them goes on with them on their way.
    if (goes) send(said, this.during, this.byHand);
    this.cancel();
    if (said && !goes) this.keep(said, "stopped");
    return recorded ? RECORDING_DROPPED : undefined;
  }

  /**
   * The owner ends it and keeps the words: what was heard so far is theirs, for the box, and nothing listens,
   * hands-free too. Where hands-free took only Stop, what it heard is kept as it would be at any other end.
   */
  end(): { words: string; duringSession: boolean } | undefined {
    const words = plain(this.words);
    const { during: duringSession } = this;
    const only = this.onlyStop();
    this.cancel();
    if (!words) return undefined;
    if (!only) return { words, duringSession };
    this.keep(words, "working");
    this.hooks.changed();
    return undefined;
  }

  /**
   * The owner types: what was heard so far is theirs to type on, so it is not sent. Hands-free listens on, afresh; a
   * press ends. Where hands-free takes only Stop, what it heard is not for the box.
   */
  yield(): { words: string; duringSession: boolean } | undefined {
    if (!this.active) return undefined;
    if (this.onlyStop()) return void this.takeOver("open", "working");
    const words = plain(this.words);
    const duringSession = this.during;
    this.words = "";
    if (this.handsFree) this.takeOver("open", "stopped");
    else this.cancel();
    return words ? { words, duringSession } : undefined;
  }

  /** Why nothing listened was read: it goes, and the next listening asks again. */
  dismiss(): void {
    if (this.state.kind !== "unavailable") return;
    this.state = { kind: "idle" };
    this.denied = false;
    this.leaves = false;
    this.hooks.changed();
  }

  /** Said under the box from outside the machine: what became of words that went. It stays as its own notes do. */
  tell(note: string): void {
    this.note = note;
    this.hooks.changed();
  }

  /** The owner has finished: only the last of their words is awaited, or a recording's. */
  get finished(): boolean {
    return this.state.kind === "finishing";
  }

  /** Finished, and heard but for the last of it. */
  get settling(): boolean {
    return this.finished && this.recognizer.live;
  }

  /** What was heard goes now, with no more wait for the last of it. */
  settle(): void {
    if (this.settling) this.deliver();
  }

  /** Whether the listening now, or the one just ended, was the owner's press or hold: hands-free, no hand was on it. */
  get byHand(): boolean {
    return this.way !== "open";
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
    this.leaves = false;
    this.state = { kind: "asking" };
    this.way = way;
    this.during = false;
    this.utterance = new Utterance();
    this.round += 1;
    this.hooks.changed();
    void this.listen(this.round);
  }

  private async listen(mine: number): Promise<void> {
    const access = await this.recognizer.access().catch((): SpeechAccess => ({ unavailable: VOICE_WORDS.noStart }));
    if (mine !== this.round || this.state.kind !== "asking") return;
    if (access !== "allowed") {
      // Not the owner's refusal, and hands-free has listened before: something to try again, not an end.
      const leaves = typeof access === "object" && "leaves" in access;
      if (access !== "denied" && !leaves && this.triesAgain()) return this.retry(mine);
      this.handsFree = false;
      this.reconnecting = false;
      this.denied = access === "denied";
      this.leaves = leaves;
      this.state = { kind: "unavailable", why: access === "denied" ? VOICE_WORDS.denied : "leaves" in access ? `Sends your voice to ${access.leaves}.` : access.unavailable };
      return this.hooks.changed();
    }
    this.words = "";
    try {
      await this.open(mine);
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
    if (this.way === "open") this.listened = true;
    // A press or a hold is the owner speaking to KOS already; hands-free, their first word is.
    if (this.way !== "open") this.mark();
    if (!this.recognizer.live) this.wait(this.limitMs, mine);
    // A press waits a good while for a first word; hands-free waits for as long as nobody speaks.
    else if (this.way === "pressed") this.wait(FIRST_WORD_MS, mine);
    this.hooks.changed();
  }

  private open(mine: number): Promise<void> {
    return this.recognizer.start(
      (words, final) => this.heard(words, final, mine),
      (why, refused) => this.failed(why, mine, refused === true),
    );
  }

  /**
   * A press or a hold whose recognizer ended by itself before any word, or a hold still on whose recognizer ended
   * with words: the listening is still the owner's, so the recognizer is started again in a moment. A press's long
   * wait for a first word runs on; a hold's words are kept, and what it hears next follows them. One that will not
   * start again ends the listening: with what was heard handed back, or saying so.
   */
  private listenOn(mine: number): void {
    this.timers.clear(this.reopening);
    this.reopening = this.timers.set(() => {
      if (mine !== this.round || this.state.kind !== "listening" || (this.words && this.way !== "held")) return;
      this.open(mine).catch((err: unknown) => {
        if (mine !== this.round) return;
        if (this.words) return this.cut();
        this.round += 1;
        this.clearTimers();
        this.state = { kind: "idle" };
        this.rest();
        this.note = err instanceof Error && err.message ? err.message : VOICE_WORDS.noStart;
        if (this.handsFree) return this.begin("open", true);
        this.hooks.changed();
      });
    }, AGAIN_MS);
  }

  /** The recognizer ended by itself with words heard and the owner not finished: another takes its place for the same thing said. */
  private renew(mine: number): void {
    this.utterance.close();
    this.open(mine).catch(() => mine === this.round && this.listening && this.cut());
  }

  /** Cut off mid-sentence by no doing of the owner's: nothing goes, and the words are handed back. Hands-free is tried again. */
  private cut(): void {
    const said = plain(this.words);
    this.round += 1;
    this.clearTimers();
    this.recognizer.cancel();
    this.words = "";
    this.state = { kind: "idle" };
    this.rest();
    this.handBack(said);
    if (this.handsFree) return this.retry(this.round);
    this.hooks.changed();
  }

  /** What was cut off, for the box: but a Stop stops, since one too many costs little and one lost does not. */
  private handBack(said: string): void {
    if (said && !(isStop(said) && this.hooks.stopped?.())) this.keep(said, "interrupted");
  }

  private clearTimers(): void {
    this.timers.clear(this.timer);
    this.timers.clear(this.reopening);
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

  private heard(heard: string, final: boolean, mine: number): void {
    if (mine !== this.round || !this.listening) return;
    // Never less than was heard: an empty result, a last one that holds only the tail, changes nothing (Utterance).
    this.utterance.hear(heard, final);
    const before = this.words;
    const words = (this.words = this.utterance.text);
    if (words) this.failures = 0;
    // Judged as it is heard, not as it is sent: a session that ends before the pause does not free these words.
    if (words && this.session) this.during = true;
    if (words && !this.onlyStop()) this.mark();
    // Ended by itself with nothing heard, under a press or a hold: the owner has not finished, so it listens on.
    if (final && !words && this.way !== "open" && this.state.kind === "listening" && this.recognizer.live) return this.listenOn(mine);
    // A hold still on is the owner still speaking, whatever the recognizer ended on: only letting go sends.
    if (final && this.way === "held" && this.state.kind === "listening" && this.recognizer.live) {
      this.utterance.close();
      this.hooks.changed();
      return this.listenOn(mine);
    }
    // Nor is the end of a recognizer the end of what a press or hands-free hears: the pause is, and it runs on.
    if (final && words && this.state.kind === "listening" && this.recognizer.live) {
      if (words !== before) this.wait(this.pauseMs, mine);
      this.hooks.changed();
      return this.renew(mine);
    }
    if (final) return this.deliver();
    // Words still coming: the pause starts again from now. Before any word, a press keeps its long first wait and
    // hands-free times nothing.
    if (this.state.kind === "listening" && this.way !== "held" && words && this.recognizer.live) this.wait(this.pauseMs, mine);
    this.hooks.changed();
  }

  private failed(why: string, mine: number, refused: boolean): void {
    if (mine !== this.round || !this.listening) return;
    // The owner had finished, and only the last words were awaited: what was heard goes. Else it was cut off.
    if (this.words && !refused) return this.state.kind === "finishing" ? this.deliver() : this.cut();
    const said = plain(this.words);
    this.round += 1;
    this.clearTimers();
    this.words = "";
    this.rest();
    // Hands-free is not ended by a recognizer that failed: it is tried again.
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
    else this.handBack(said);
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

  /** The thing said has ended: the recognizer's last result, its error, the wait for a last result running out. Whatever was heard goes, or is kept with why it did not. */
  private deliver(): void {
    this.round += 1;
    this.clearTimers();
    const said = plain(this.words);
    this.words = "";
    this.state = { kind: "idle" };
    const wasOpen = this.way === "open";
    if (said) {
      // Where hands-free takes only Stop while KOS works: Stop while it still works, and nothing otherwise.
      if (!this.onlyStop() || (this.session && isStop(said))) this.hooks.send(said, this.during, !wasOpen);
      else this.keep(said, "working");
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

  /** Words not sent on purpose: said why under the box, and handed to the panel to keep for the owner. */
  private keep(said: string, why: VoiceDrop): void {
    // The Stop they said and the one they pressed are one.
    if (why === "stopped" && isStop(said)) return;
    const kept = this.hooks.dropped?.({ words: said, why, duringSession: this.during, byHand: this.byHand });
    const note = why === "offline" ? OFFLINE_NOTE : VOICE_WORDS[why];
    this.note = kept === false ? `${note.replace(/\.?$/, ".")} ${NOT_KEPT}` : note;
  }

  /** The owner's choice of Stop alone, and hands-free while KOS works here or with words heard while it did: Stop or nothing, and it pauses nothing. */
  private onlyStop(): boolean {
    return this.onlyStopInSession && this.way === "open" && (this.session || this.during);
  }

  /**
   * A listening begun afresh in place of the one going: the button or the key on one that takes only Stop, a
   * session ending, a Stop. What was heard is dropped, and when there was something the owner is told why.
   */
  private takeOver(way: Way, why: VoiceDrop): void {
    const said = plain(this.words);
    this.round += 1;
    this.clearTimers();
    this.recognizer.cancel();
    this.words = "";
    this.rest();
    if (said) this.keep(said, why);
    this.begin(way, said !== "");
  }

  /** A press nobody spoke into: it stops, and says so. Hands-free on under it listens on. */
  private giveUp(): void {
    this.round += 1;
    this.clearTimers();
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
      if (this.state.kind === "finishing") {
        // Given up on: nothing of it may go on listening.
        this.recognizer.cancel();
        return this.deliver();
      }
      if (this.state.kind !== "listening") return;
      // A recording at its limit is dropped where it is: no provider is sent two minutes of a forgotten press.
      if (!this.recognizer.live) {
        this.cancel();
        this.note = LIMIT_NOTE;
        return this.hooks.changed();
      }
      // No word in all of a press's first wait: the one way it ends by itself, and it says so.
      if (!this.words) {
        if (this.way === "pressed") this.giveUp();
        return;
      }
      this.finish();
    }, ms);
  }
}
