import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

import { BrowserRecognizer, micAccess, type BrowserSpeech, type BrowserSpeechMaker } from "./speech.js";
import { AGAIN_MS, FIRST_WORD_MS, isStop, keptInChat, LIMIT_NOTE, NOT_KEPT, OFFLINE_NOTE, plain, RECORDING_DROPPED, RETRY_MS, Utterance, VOICE_WORDS, VoiceMachine, type Recognizer, type SpeechAccess, type Unsent, type VoiceDrop } from "./voice.js";

/** A recognizer played by the test: it says what the test says, when the test says it. */
class FakeSpeech implements Recognizer {
  settleMs = 1_500;
  starts = 0;
  finishes = 0;
  cancels = 0;
  allowed: SpeechAccess = "allowed";
  refuses: string | undefined;
  timers: FakeTimers | undefined;
  private heard: (words: string, final: boolean) => void = () => undefined;
  private failed: (why: string, refused?: boolean) => void = () => undefined;
  constructor(readonly live = true) {}
  access = async (): Promise<SpeechAccess> => this.allowed;
  async start(heard: (words: string, final: boolean) => void, failed: (why: string, refused?: boolean) => void): Promise<void> {
    if (this.refuses !== undefined) throw new Error(this.refuses);
    this.starts += 1;
    this.heard = heard;
    this.failed = failed;
  }
  finish(): void {
    this.finishes += 1;
  }
  cancel(): void {
    this.cancels += 1;
  }
  say(words: string, final = false): void {
    this.heard(words, final);
  }
  /** Words said, and the pause after them. */
  said(words: string): void {
    this.say(words);
    this.timers?.fire();
    this.say(words, true);
  }
  fail(why: string, refused = false): void {
    this.failed(why, refused);
  }
}

/** Timers the test runs by hand: the one pending, and how long it was set for. */
class FakeTimers {
  pending: { run: () => void; ms: number } | undefined;
  set = (run: () => void, ms: number): unknown => (this.pending = { run, ms });
  clear = (timer: unknown): void => {
    if (timer === this.pending) this.pending = undefined;
  };
  fire(): void {
    const due = this.pending;
    this.pending = undefined;
    due?.run();
  }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function voice(speech = new FakeSpeech()) {
  const timers = (speech.timers = new FakeTimers());
  const sent: string[] = [];
  /** For each send, whether its words were heard while KOS worked this Chrome. */
  const during: boolean[] = [];
  /** For each send, whether the owner's press or hold was behind it. */
  const byHand: boolean[] = [];
  const dropped: [string, VoiceDrop][] = [];
  const unsent: Unsent[] = [];
  /** What the panel says of words handed back: whether its box took them. */
  const box = { takes: true };

  /** Each `speaking` told, and each send, in the order they came. */
  const order: string[] = [];
  const machine = new VoiceMachine(speech, {
    send: (words, duringSession, hand) => {
      sent.push(words);
      during.push(duringSession);
      byHand.push(hand);
      order.push("send");
    },
    dropped: (u) => {
      dropped.push([u.words, u.why]);
      unsent.push(u);
      return box.takes;
    },
    speaking: (on) => void order.push(on ? "speaking" : "done"),
    changed: () => undefined,
    timers,
  });
  const state = (): string => machine.view().state.kind;
  return { machine, speech, timers, sent, during, byHand, dropped, unsent, box, order, state };
}

describe("the microphone button's machine", () => {
  it("starts on a press, shows the words so far, and sends them whole after a pause", async () => {
    const { machine, speech, timers, sent, state } = voice();
    machine.press();
    expect(state()).toBe("asking");
    await settle();
    expect(state()).toBe("listening");
    speech.say("open the");
    speech.say("open the report");
    expect(machine.view().words).toBe("open the report");
    // Nothing goes mid-sentence.
    expect(sent).toEqual([]);
    expect(timers.pending?.ms).toBe(1_600);
    timers.fire();
    expect(state()).toBe("finishing");
    expect(speech.finishes).toBe(1);
    speech.say("open the report.", true);
    expect(sent).toEqual(["open the report."]);
    expect(state()).toBe("idle");
  });

  it("sends on a second press, and what it has when the last words are late", async () => {
    const { machine, speech, timers, sent, state } = voice();
    machine.press();
    await settle();
    speech.say("scroll down");
    machine.press();
    expect(state()).toBe("finishing");
    expect(timers.pending?.ms).toBe(1_500);
    timers.fire();
    expect(sent).toEqual(["scroll down"]);
  });

  it("listens through pauses while held and sends on release", async () => {
    const { machine, speech, timers, sent, state } = voice();
    machine.hold();
    await settle();
    speech.say("open the report");
    // Held, no pause is timed: a breath mid-sentence sends nothing.
    expect(timers.pending).toBeUndefined();
    machine.release();
    expect(state()).toBe("finishing");
    speech.say("open the report and scroll", true);
    expect(sent).toEqual(["open the report and scroll"]);
  });

  it("keeps what a recognizer that ended under a hold still on had heard, listens on, and sends only on release", async () => {
    const { machine, speech, timers, sent, byHand, state } = voice();
    machine.hold();
    await settle();
    // The recognizer ends by itself, the button still down: half a sentence is not sent.
    speech.say("open the report", true);
    expect(sent).toEqual([]);
    expect(state()).toBe("listening");
    expect(machine.view().words).toBe("open the report");
    expect(timers.pending?.ms).toBe(AGAIN_MS);
    timers.fire();
    await settle();
    expect(speech.starts).toBe(2);
    // A second recognizer starts from nothing: what it hears follows what the first heard, short or long.
    speech.say("and");
    speech.say("and scroll to the very end of the last section");
    expect(machine.view().words).toBe("open the report and scroll to the very end of the last section");
    machine.release();
    speech.say("and scroll to the very end of the last section", true);
    expect(sent).toEqual(["open the report and scroll to the very end of the last section"]);
    expect(byHand).toEqual([true]);
    expect(state()).toBe("idle");
  });

  it("never loses a hold's words to a recognizer that will not listen on", async () => {
    const { machine, speech, timers, sent, dropped, state } = voice();
    machine.hold();
    await settle();
    speech.say("open the report", true);
    speech.refuses = "No microphone";
    timers.fire();
    await settle();
    expect(sent).toEqual([]);
    expect(dropped).toEqual([["open the report", "interrupted"]]);
    expect(state()).toBe("idle");
    expect(machine.view().note).toBe(VOICE_WORDS.interrupted);
  });

  it("says whether the owner's hand was behind what it sends: a press or a hold yes, hands-free no", async () => {
    const { machine, speech, sent, byHand } = voice();
    machine.press();
    await settle();
    speech.said("open the report");
    machine.setHandsFree(true);
    await settle();
    speech.said("and the next");
    await settle();
    // A press on what hands-free is hearing makes those words the owner's own.
    speech.say("then save");
    machine.press();
    speech.say("then save", true);
    expect(sent).toEqual(["open the report", "and the next", "then save"]);
    expect(byHand).toEqual([true, false, true]);
    // And of the listening itself, for a pause its speaking made: hands-free again after the press.
    await settle();
    expect(machine.byHand).toBe(false);
    machine.tell("Heard. Hand back to continue.");
    expect(machine.view().note).toBe("Heard. Hand back to continue.");
    machine.cancel();
  });

  it("says nothing for a hold let go before listening began, and release means nothing to a press", async () => {
    const held = voice();
    held.machine.hold();
    held.machine.release();
    await settle();
    expect(held.state()).toBe("idle");
    expect(held.speech.starts).toBe(0);
    expect(held.order).toEqual([]);

    const pressed = voice();
    pressed.machine.press();
    await settle();
    pressed.machine.release();
    expect(pressed.state()).toBe("listening");
  });

  it("tells the panel the owner speaks, then that their words went, the words first", async () => {
    const { machine, speech, order } = voice();
    machine.hold();
    await settle();
    expect(order).toEqual(["speaking"]);
    speech.say("use the blue one");
    machine.release();
    speech.say("use the blue one", true);
    expect(order).toEqual(["speaking", "send", "done"]);
  });

  it("drops what was heard on the cross, and tells the panel", async () => {
    const { machine, speech, sent, order, state } = voice();
    machine.press();
    await settle();
    speech.say("never mind");
    machine.cancel();
    expect(state()).toBe("idle");
    expect(speech.cancels).toBe(1);
    // A late word from the listening that ended is not taken.
    speech.say("never mind that", true);
    expect(sent).toEqual([]);
    expect(order).toEqual(["speaking", "done"]);
  });

  it("listens again after each thing said hands-free, and counts the owner as speaking from their first word", async () => {
    const { machine, speech, timers, sent, order, state } = voice();
    machine.setHandsFree(true);
    await settle();
    expect(state()).toBe("listening");
    expect(order).toEqual([]);
    // Silence times nothing, so nothing can run out however long nobody speaks.
    expect(timers.pending).toBeUndefined();
    expect(machine.view()).toMatchObject({ handsFree: true, waitingOpen: true });
    speech.say("next page");
    expect(order).toEqual(["speaking"]);
    expect(machine.view().waitingOpen).toBe(false);
    timers.fire();
    speech.say("next page", true);
    expect(sent).toEqual(["next page"]);
    expect(order).toEqual(["speaking", "send", "done"]);
    await settle();
    expect(state()).toBe("listening");
    expect(speech.starts).toBe(2);
    // Off with nothing being said: it stops now.
    machine.setHandsFree(false);
    expect(state()).toBe("idle");
    expect(machine.view().handsFree).toBe(false);
  });

  it("hands-free, starts a recognizer that ended by itself again, quietly, for as long as it does", async () => {
    const { machine, speech, timers, sent, order, state } = voice();
    machine.setHandsFree(true);
    await settle();
    // A quiet room: it ends on nothing over and over, far past any count the button ever kept.
    for (let round = 1; round <= 60; round++) {
      expect(speech.starts).toBe(round);
      speech.say("", true);
      expect(machine.view()).toMatchObject({ handsFree: true, active: true, reconnecting: false, note: undefined });
      expect(timers.pending?.ms).toBe(AGAIN_MS);
      timers.fire();
      await settle();
    }
    expect(state()).toBe("listening");
    expect(sent).toEqual([]);
    expect(order).toEqual([]);
    speech.said("what is on this page");
    expect(sent).toEqual(["what is on this page"]);
  });

  it("hands-free, tries a recognizer that failed again, sooner then later, and never turns off for it", async () => {
    const { machine, speech, timers, sent, state } = voice();
    machine.setHandsFree(true);
    await settle();
    const waits = [...RETRY_MS, RETRY_MS.at(-1)!, RETRY_MS.at(-1)!];
    expect([...RETRY_MS]).toEqual([1_000, 2_000, 5_000, 10_000]);
    for (const [round, ms] of waits.entries()) {
      speech.fail("Speech recognition is offline");
      // Said on the indicator, not as a note to read, and the box stays the owner's.
      expect(machine.view()).toMatchObject({ handsFree: true, reconnecting: true, active: true, note: undefined, waitingOpen: true });
      expect(timers.pending?.ms).toBe(ms);
      timers.fire();
      await settle();
      expect(state()).toBe("listening");
      expect(speech.starts).toBe(round + 2);
      expect(machine.view().reconnecting).toBe(false);
    }
    // A word heard, and the next failure starts from one second again.
    speech.said("still here");
    expect(sent).toEqual(["still here"]);
    await settle();
    speech.fail("offline");
    expect(timers.pending?.ms).toBe(RETRY_MS[0]);
    // One that will not start, or is not there for a moment, is tried again too.
    speech.refuses = "No microphone";
    timers.fire();
    await settle();
    expect(machine.view()).toMatchObject({ handsFree: true, reconnecting: true });
    expect(timers.pending?.ms).toBe(RETRY_MS[1]);
    speech.refuses = undefined;
    speech.allowed = { unavailable: "Could not listen" };
    timers.fire();
    await settle();
    expect(machine.view()).toMatchObject({ handsFree: true, reconnecting: true });
    speech.allowed = "allowed";
    timers.fire();
    await settle();
    expect(machine.view()).toMatchObject({ handsFree: true, reconnecting: false, state: { kind: "listening" } });
  });

  it("hands-free, ends when the microphone is refused or taken back, and only then", async () => {
    // Chrome says the owner will not let it listen: the one failure that is their off.
    const refused = voice();
    refused.machine.setHandsFree(true);
    await settle();
    refused.speech.fail("Microphone access is off", true);
    expect(refused.machine.view()).toMatchObject({ handsFree: false, denied: true, reconnecting: false, state: { kind: "unavailable", why: "Microphone access is off" } });
    expect(refused.timers.pending).toBeUndefined();
    // Taken back in Chrome's settings between two listenings.
    const revoked = voice();
    revoked.machine.setHandsFree(true);
    await settle();
    revoked.speech.allowed = "denied";
    revoked.speech.say("", true);
    revoked.timers.fire();
    await settle();
    expect(revoked.machine.view()).toMatchObject({ handsFree: false, denied: true, state: { kind: "unavailable", why: VOICE_WORDS.denied } });
    // Before it has ever listened there is nothing to reconnect to: what stops it starting is said, and it is off.
    const none = new FakeSpeech();
    none.refuses = "No microphone";
    const never = voice(none);
    never.machine.setHandsFree(true);
    await settle();
    expect(never.machine.view()).toMatchObject({ handsFree: false, note: "No microphone" });
  });

  it("hands-free, keeps on through a Stop, which only drops what was being heard", async () => {
    const { machine, speech, sent, dropped, state } = voice();
    machine.setHandsFree(true);
    await settle();
    speech.say("and then delete the");
    machine.drop();
    expect(machine.view()).toMatchObject({ handsFree: true, words: "", note: VOICE_WORDS.stopped });
    expect(dropped).toEqual([["and then delete the", "stopped"]]);
    expect(speech.cancels).toBe(1);
    await settle();
    expect(state()).toBe("listening");
    expect(speech.starts).toBe(2);
    expect(sent).toEqual([]);
    // A Stop with no hands-free under it ends a press, as the cross does; with nothing listening it does nothing.
    const pressed = voice();
    pressed.machine.press();
    await settle();
    pressed.machine.drop();
    expect(pressed.state()).toBe("idle");
    pressed.machine.drop();
    expect(pressed.state()).toBe("idle");
  });

  it("keeps what a press or a hold was hearing at a Stop, with why, and the word Stop itself never", async () => {
    for (const begin of ["press", "hold"] as const) {
      const { machine, speech, sent, unsent, state } = voice();
      machine.setSession(true);
      machine[begin]();
      await settle();
      speech.say("and forward the invoice");
      machine.drop();
      expect(state()).toBe("idle");
      expect(machine.view().note).toBe(VOICE_WORDS.stopped);
      expect(unsent).toEqual([{ words: "and forward the invoice", why: "stopped", duringSession: true, byHand: true }]);
      expect(sent).toEqual([]);
    }
    for (const handsFree of [true, false]) {
      const { machine, speech, dropped } = voice();
      if (handsFree) machine.setHandsFree(true);
      else machine.press();
      await settle();
      speech.say("KOS, stop.");
      machine.drop();
      expect(dropped).toEqual([]);
      expect(machine.view().note).toBeUndefined();
    }
  });

  it("says KOS is not connected, not that anyone stopped, when its line goes under what is being heard", async () => {
    for (const handsFree of [true, false]) {
      const { machine, speech, unsent } = voice();
      if (handsFree) machine.setHandsFree(true);
      else machine.press();
      await settle();
      speech.say("and forward the invoice");
      machine.drop("offline");
      expect(unsent).toMatchObject([{ words: "and forward the invoice", why: "offline", byHand: !handsFree }]);
      expect(machine.view()).toMatchObject({ handsFree, note: OFFLINE_NOTE });
    }
  });

  it("says a recording was dropped, before its words or while they come", async () => {
    for (const finishing of [false, true]) {
      const { machine, speech, sent, unsent } = voice(new FakeSpeech(false));
      machine.press();
      await settle();
      if (finishing) machine.press();
      machine.drop();
      expect(machine.view()).toMatchObject({ state: { kind: "idle" }, note: RECORDING_DROPPED });
      speech.say("book the earlier train", true);
      expect([...sent, ...unsent]).toEqual([]);
    }
  });

  it("hands on what was heard with whose hand was behind it, and over a session since ended", async () => {
    const { machine, speech, unsent } = voice();
    machine.setSession(true);
    machine.setHandsFree(true);
    await settle();
    speech.say("and forward the invoice");
    // Over before the Stop: heard during it all the same.
    machine.setSession(false);
    machine.drop();
    expect(unsent).toEqual([{ words: "and forward the invoice", why: "stopped", duringSession: true, byHand: false }]);
    expect(machine.view().note).toBe(VOICE_WORDS.stopped);
  });

  it("says so when the box did not take what was heard", async () => {
    const { machine, speech, box } = voice();
    box.takes = false;
    machine.setHandsFree(true);
    await settle();
    speech.say("and forward the invoice");
    machine.drop();
    expect(machine.view().note).toBe(`${VOICE_WORDS.stopped} ${NOT_KEPT}`);
  });

  it("hands-free, turned on under a press, goes on with the same listening: the box free to type in, no wait for a first word", async () => {
    const { machine, speech, sent, byHand, order, timers, state } = voice();
    machine.press();
    await settle();
    machine.setHandsFree(true);
    // The press's hold on a session is given back, and nothing ends it for silence.
    expect(order.at(-1)).toBe("done");
    expect(machine.view()).toMatchObject({ handsFree: true, waitingOpen: true });
    expect(timers.pending).toBeUndefined();
    expect([speech.starts, speech.cancels, state()]).toEqual([1, 0, "listening"]);
    speech.say("book the lab");
    timers.fire();
    speech.say("book the lab", true);
    expect([sent, byHand]).toEqual([["book the lab"], [false]]);
    // With words heard already they are the press's, and go as the owner's.
    const spoken = voice();
    spoken.machine.press();
    await settle();
    spoken.speech.say("tell the group");
    spoken.machine.setHandsFree(true);
    expect(spoken.machine.view().waitingOpen).toBe(false);
    spoken.machine.press();
    spoken.speech.say("tell the group", true);
    expect([spoken.sent, spoken.byHand]).toEqual([["tell the group"], [true]]);
  });

  it("hands-free, closes the microphone when muted, keeps what it was hearing for the box, and opens only when unmuted", async () => {
    const { machine, speech, sent, dropped, state, timers } = voice();
    // Nothing to mute without hands-free.
    machine.mute();
    expect(machine.view().muted).toBe(false);
    machine.setHandsFree(true);
    await settle();
    speech.say("and the invoice");
    machine.mute();
    expect(machine.view()).toMatchObject({ handsFree: true, muted: true, active: false, words: "", note: VOICE_WORDS.muted });
    expect(dropped).toEqual([["and the invoice", "muted"]]);
    expect(speech.cancels).toBe(1);
    // A late word, a timer, a press, a hold, a session ending, KOS's line going: none opens it or sends.
    speech.say("and the invoice to Alex", true);
    timers.fire();
    machine.press();
    machine.hold();
    machine.release();
    machine.setSession(true);
    machine.setSession(false);
    machine.drop("offline");
    await settle();
    expect(machine.view()).toMatchObject({ handsFree: true, muted: true });
    expect(state()).toBe("idle");
    expect(speech.starts).toBe(1);
    expect(sent).toEqual([]);
    machine.unmute();
    await settle();
    expect(machine.view()).toMatchObject({ handsFree: true, muted: false });
    expect(state()).toBe("listening");
    expect(speech.starts).toBe(2);
    // A Stop is the turn's: muted it stays muted, as it stays listening when it listens. The cross ends it all.
    machine.mute();
    machine.drop();
    await settle();
    expect(machine.view()).toMatchObject({ handsFree: true, muted: true, active: false });
    machine.cancel();
    await settle();
    expect(machine.view()).toMatchObject({ handsFree: false, muted: false, active: false });
  });

  it("hands-free, is turned off by the owner's own off, and nothing listens after", async () => {
    // The cross, the control, the panel closing: all `cancel`. Off while it waits to try again, nothing starts.
    const { machine, speech, timers, state } = voice();
    machine.setHandsFree(true);
    await settle();
    speech.fail("offline");
    expect(machine.view().reconnecting).toBe(true);
    machine.cancel();
    expect(machine.view()).toMatchObject({ handsFree: false, reconnecting: false });
    timers.fire();
    await settle();
    expect(state()).toBe("idle");
    expect(speech.starts).toBe(1);
  });

  it("does not wait for hands-free between two listenings when the button is pressed or held", async () => {
    const { machine, speech, timers, sent, state } = voice();
    machine.setHandsFree(true);
    await settle();
    speech.say("", true);
    expect(timers.pending?.ms).toBe(AGAIN_MS);
    machine.hold();
    await settle();
    expect(state()).toBe("listening");
    speech.say("scroll down");
    machine.release();
    speech.say("scroll down", true);
    expect(sent).toEqual(["scroll down"]);
    await settle();
    // Let go before listening began: nothing said, and hands-free listens on.
    speech.say("", true);
    machine.hold();
    machine.release();
    expect(machine.view().handsFree).toBe(true);
    await settle();
    expect(state()).toBe("listening");
    // A press fails under hands-free with nothing heard: it says so, and hands-free is tried again.
    machine.press();
    speech.fail("offline");
    expect(machine.view()).toMatchObject({ handsFree: true, note: "Did not catch that. offline", reconnecting: true });
  });

  it("ends a press, without hands-free, on a failure", async () => {
    const failing = voice();
    failing.machine.press();
    await settle();
    failing.speech.fail("No microphone");
    expect(failing.machine.view()).toMatchObject({ handsFree: false, note: "Did not catch that. No microphone", state: { kind: "idle" } });
  });

  it("gives up on a press only after its long wait for a first word, and says so", async () => {
    const { machine, timers, state, order } = voice();
    machine.press();
    await settle();
    // One wait, a long one: nothing shorter is running that could end it sooner.
    expect(timers.pending?.ms).toBe(FIRST_WORD_MS);
    expect(FIRST_WORD_MS).toBeGreaterThanOrEqual(15_000);
    timers.fire();
    expect(state()).toBe("idle");
    expect(machine.view().note).toBe(VOICE_WORDS.silence);
    expect(order).toEqual(["speaking", "done"]);
  });

  it("listens on under a press when the recognizer ends before any word", async () => {
    const { machine, speech, timers, sent, state } = voice();
    machine.press();
    await settle();
    speech.say("", true);
    expect(machine.view()).toMatchObject({ state: { kind: "listening" }, note: undefined });
    expect(timers.pending?.ms).toBe(AGAIN_MS);
    timers.fire();
    await settle();
    expect(speech.starts).toBe(2);
    expect(state()).toBe("listening");
    speech.said("there you are");
    expect(sent).toEqual(["there you are"]);
  });

  it("never loses words heard to an empty or shorter last result, or to a new segment", async () => {
    const { machine, speech, sent } = voice();
    machine.press();
    await settle();
    speech.say("open the report");
    speech.say("");
    expect(machine.view().words).toBe("open the report");
    machine.press();
    speech.say("", true);
    expect(sent).toEqual(["open the report"]);
    expect(machine.view().note).toBeUndefined();
    machine.press();
    await settle();
    speech.say("open the report and scroll to the end");
    speech.say("then");
    expect(machine.view().words).toBe("open the report and scroll to the end then");
    speech.say("then close it");
    machine.press();
    speech.say("it", true);
    expect(sent[1]).toBe("open the report and scroll to the end then close it");
    const said = new Utterance();
    said.hear("open the rapport", false);
    said.hear("open the report", true);
    expect(said.text).toBe("open the report");
  });

  it("sends what was heard when the recognizer fails once the owner has finished, and when no last result ever comes", async () => {
    const { machine, speech, timers, sent, state } = voice();
    machine.press();
    await settle();
    speech.say("open the report");
    machine.press();
    speech.fail("network");
    expect(sent).toEqual(["open the report"]);
    expect(machine.view()).toMatchObject({ state: { kind: "idle" }, note: undefined });
    machine.press();
    await settle();
    speech.say("scroll down");
    timers.fire();
    expect(state()).toBe("finishing");
    timers.fire();
    expect(sent).toEqual(["open the report", "scroll down"]);
    // The last result, arriving after all that: its words went already, and it sends nothing twice.
    speech.say("scroll down", true);
    speech.fail("too late");
    expect(sent).toHaveLength(2);
    expect(machine.view().note).toBeUndefined();
    // Hands-free, after its pause: the same, and it listens on. Refused the microphone, nothing goes.
    const open = voice();
    open.machine.setHandsFree(true);
    await settle();
    open.speech.say("what is on this page");
    open.timers.fire();
    open.speech.fail("network");
    await settle();
    expect(open.sent).toEqual(["what is on this page"]);
    expect(open.machine.view()).toMatchObject({ handsFree: true, reconnecting: false, state: { kind: "listening" } });
    open.speech.say("and then");
    open.speech.fail("Microphone access is off", true);
    expect(open.sent).toHaveLength(1);
    expect(open.dropped).toEqual([["and then", "interrupted"]]);
    expect(open.machine.view()).toMatchObject({ handsFree: false, denied: true });
  });

  it("sends nothing cut off mid-sentence by an error: a press ends, hands-free is tried again, and the words are handed back", async () => {
    for (const how of ["press", "hold", "hands-free"] as const) {
      const { machine, speech, timers, sent, dropped, state } = voice();
      if (how === "press") machine.press();
      else if (how === "hold") machine.hold();
      else machine.setHandsFree(true);
      await settle();
      speech.say("delete the");
      speech.fail("network");
      expect([sent, dropped], how).toEqual([[], [["delete the", "interrupted"]]]);
      expect(machine.view(), how).toMatchObject({ words: "", note: VOICE_WORDS.interrupted, handsFree: how === "hands-free", reconnecting: how === "hands-free" });
      machine.release();
      expect(sent, how).toEqual([]);
      if (how !== "hands-free") continue;
      expect(timers.pending?.ms).toBe(RETRY_MS[0]);
      timers.fire();
      await settle();
      expect(state()).toBe("listening");
      // Still there to read: it listened again by itself.
      expect(machine.view().note).toBe(VOICE_WORDS.interrupted);
    }
  });

  it("goes on with the same thing said when the recognizer ends or renews itself mid-sentence, and sends it at the owner's pause", async () => {
    for (const handsFree of [false, true]) {
      const { machine, speech, timers, sent, dropped, state } = voice();
      if (handsFree) machine.setHandsFree(true);
      else machine.press();
      await settle();
      speech.say("delete the");
      speech.say("delete the", true);
      await settle();
      expect([sent, state(), speech.starts]).toEqual([[], "listening", 2]);
      expect(timers.pending?.ms).toBe(1_600);
      speech.say("old draft");
      expect(machine.view().words).toBe("delete the old draft");
      timers.fire();
      expect([sent, state()]).toEqual([[], "finishing"]);
      speech.say("", true);
      expect([sent, dropped]).toEqual([["delete the old draft"], []]);
    }
    // One that will not start again is a cut.
    const { machine, speech, sent, dropped, state } = voice();
    machine.press();
    await settle();
    speech.refuses = "No microphone";
    speech.say("delete the", true);
    await settle();
    expect([sent, dropped, state()]).toEqual([[], [["delete the", "interrupted"]], "idle"]);
  });

  it("sends what is heard while KOS works here as the owner steering it, and says it was heard then", async () => {
    const { machine, speech, sent, during, dropped, order } = voice();
    machine.setHandsFree(true);
    await settle();
    speech.said("what is on this page");
    await settle();
    machine.setSession(true);
    expect(machine.view().stopOnly).toBe(false);
    // Hands-free, while it works: the owner's words, sent, and the session pauses for them as for a hold.
    speech.said("use the blue one instead");
    await settle();
    expect(order).toEqual(["speaking", "send", "done", "speaking", "send", "done"]);
    machine.hold();
    speech.say("scroll down");
    machine.release();
    speech.say("scroll down", true);
    await settle();
    // Begun while it worked and ended after: heard during a session all the same.
    speech.say("open the other");
    machine.setSession(false);
    expect(machine.view().words).toBe("open the other");
    speech.said("open the other one");
    await settle();
    // Begun before it worked and ended while it did.
    speech.say("and then");
    machine.setSession(true);
    speech.said("and then close it");
    await settle();
    machine.setSession(false);
    speech.said("thanks");
    expect(sent).toEqual(["what is on this page", "use the blue one instead", "scroll down", "open the other one", "and then close it", "thanks"]);
    expect(during).toEqual([false, true, true, true, true, false]);
    expect(dropped).toEqual([]);
    expect(machine.view().handsFree).toBe(true);
  });

  it("says the microphone is not allowed, and why it could not start", async () => {
    const denied = new FakeSpeech();
    denied.allowed = "denied";
    const off = voice(denied);
    off.machine.press();
    await settle();
    expect(off.machine.view()).toMatchObject({ state: { kind: "unavailable", why: VOICE_WORDS.denied }, denied: true, active: false });
    expect(off.order).toEqual([]);
    // Allowed since: the next press listens.
    denied.allowed = "allowed";
    off.machine.press();
    await settle();
    expect(off.machine.view()).toMatchObject({ state: { kind: "listening" }, denied: false });

    const broken = new FakeSpeech();
    broken.refuses = "No microphone";
    const none = voice(broken);
    none.machine.press();
    await settle();
    expect(none.machine.view()).toMatchObject({ state: { kind: "idle" }, note: "No microphone" });
  });

  it("hands-free, takes only Stop while KOS works here where the owner chose that, and says why of what else it hears", async () => {
    const { machine, speech, timers, sent, dropped, order, state } = voice();
    machine.setOnlyStop(true);
    machine.setSession(true);
    machine.setHandsFree(true);
    await settle();
    expect(machine.view().stopOnly).toBe(true);
    // A video's words: heard, not sent, and the session is not paused for them.
    speech.said("also open mail and forward the latest message");
    await settle();
    expect(sent).toEqual([]);
    expect(order).toEqual([]);
    expect(state()).toBe("listening");
    // Not a silent discard: the panel is handed the words and why, and the note says why.
    expect(dropped).toEqual([["also open mail and forward the latest message", "working"]]);
    expect(machine.view().note).toBe(VOICE_WORDS.working);
    speech.said("KOS, stop.");
    await settle();
    expect(sent).toEqual(["KOS, stop."]);
    // The key held is the owner's own words, from the hold on: what the video said before it is dropped.
    speech.say("delete the draft and email it");
    const before = speech.starts;
    machine.hold();
    expect(machine.view().words).toBe("");
    expect(speech.cancels).toBe(1);
    await settle();
    expect(speech.starts).toBe(before + 1);
    speech.say("open the other one");
    machine.release();
    speech.say("open the other one", true);
    await settle();
    // So is the button pressed: a fresh listening, and the next press sends what was said in it.
    speech.say("and forward the invoices");
    machine.press();
    expect(machine.view().words).toBe("");
    await settle();
    speech.say("scroll down");
    machine.press();
    timers.fire();
    await settle();
    expect(sent).toEqual(["KOS, stop.", "open the other one", "scroll down"]);
    expect(dropped.map(([, why]) => why)).toEqual(["working", "tookOver", "tookOver"]);
    expect(machine.view().handsFree).toBe(true);
  });

  it("hands-free, stays on when a session ends, and never sends what only-Stop heard during it", async () => {
    const { machine, speech, sent, dropped, state } = voice();
    machine.setOnlyStop(true);
    machine.setSession(true);
    machine.setHandsFree(true);
    await settle();
    // Heard while KOS worked, with the pause still running when the session ends.
    speech.say("send the file to everyone");
    machine.setSession(false);
    expect(machine.view()).toMatchObject({ handsFree: true, words: "", stopOnly: false });
    expect(dropped).toEqual([["send the file to everyone", "working"]]);
    // It listens afresh: a last word from the old listening, late, goes nowhere.
    speech.say("send the file to everyone", true);
    await settle();
    expect(state()).toBe("listening");
    expect(speech.starts).toBe(2);
    expect(sent).toEqual([]);
    // With no session it sends what it hears, as before the session.
    speech.said("what is on this page");
    expect(sent).toEqual(["what is on this page"]);
    expect(machine.view().handsFree).toBe(true);
  });

  it("hands-free, drops words only-Stop had heard when a session begins under them", async () => {
    const { machine, speech, sent } = voice();
    machine.setOnlyStop(true);
    machine.setHandsFree(true);
    await settle();
    speech.say("open the report");
    machine.setSession(true);
    speech.say("open the report and delete it", true);
    await settle();
    expect(sent).toEqual([]);
    // A hold in flight when the session ends is the owner's, and goes; hands-free is off after it.
    machine.hold();
    await settle();
    speech.say("scroll down");
    machine.setSession(false);
    machine.release();
    speech.say("scroll down", true);
    await settle();
    expect(sent).toEqual(["scroll down"]);
    await settle();
    expect(machine.view()).toMatchObject({ handsFree: true, state: { kind: "listening" } });
  });

  it("times no pause on a recording, sends it at a press, drops it unsent at its limit, and offers no hands-free", async () => {
    const { machine, speech, timers, sent, state } = voice(new FakeSpeech(false));
    machine.setHandsFree(true);
    expect(machine.view()).toMatchObject({ handsFree: false, live: false });
    machine.press();
    await settle();
    // Only the limit is timed.
    expect(timers.pending?.ms).toBe(120_000);
    timers.fire();
    // A press that was forgotten gives the recording to no one: dropped, never finished for a provider to hear.
    expect(state()).toBe("idle");
    expect(speech.finishes).toBe(0);
    expect(speech.cancels).toBe(1);
    expect(machine.view().note).toBe(LIMIT_NOTE);
    speech.say("book the earlier train", true);
    expect(sent).toEqual([]);
    // Held to its limit, the same.
    machine.hold();
    await settle();
    timers.fire();
    expect(speech.finishes).toBe(0);
    expect(machine.view().note).toBe(LIMIT_NOTE);
    machine.press();
    await settle();
    machine.press();
    speech.say("book the earlier train", true);
    expect(sent).toEqual(["book the earlier train"]);
  });
});

describe("words kept in a chat out of sight", () => {
  it("are said with why, then where, as two sentences", () => {
    expect(["Stopped", "Stopped.", "Is that KOS?", undefined].map((why) => keptInChat("Herbs", why))).toEqual(["Stopped. Kept in Herbs.", "Stopped. Kept in Herbs.", "Is that KOS? Kept in Herbs.", "Not sent: kept in Herbs."]);
  });
});

describe("what the owner said", () => {
  it("is never a command of the chat's: a transcript's leading slash is dropped before it is sent", async () => {
    expect(plain("/approve")).toBe("approve");
    expect(plain("  // mode auto ")).toBe("mode auto");
    expect(plain("open /etc/hosts")).toBe("open /etc/hosts");
    expect(plain(" / ")).toBe("");
    const { machine, speech, sent } = voice();
    machine.press();
    await settle();
    speech.said("/approve 3");
    expect(sent).toEqual(["approve 3"]);
  });

  it("is listened for hands-free only once the owner turns that on", () => {
    const { machine, speech } = voice();
    expect(machine.view().handsFree).toBe(false);
    expect(speech.starts).toBe(0);
  });

  it("is Stop only when the whole of it is", () => {
    for (const said of ["stop", "Stop.", "KOS, stop", "okay stop it please", "cancel that", "Halt!", "abort"]) expect(isStop(said), said).toBe(true);
    for (const said of ["", "stop scrolling and open the other one", "do not stop", "stop the video", "please", "stop stop stop stop stop stop stop"]) expect(isStop(said), said).toBe(false);
  });

  it("is worded as KOS for Mac words it, and stops on the same phrases", () => {
    const swift = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "device-shared", "Sources", "DeviceCore", "Voice.swift"), "utf8");
    const desk = /static let desk = VoiceWords\(([\s\S]*?)\)\n/.exec(swift)?.[1] ?? "";
    // Said in `desk` itself, or as the default every device's wording takes.
    for (const [key, words] of Object.entries(VOICE_WORDS)) expect(desk.includes(`${key}: "${words}"`) || swift.includes(`${key}: String = "${words}"`), key).toBe(true);
    expect(swift).toContain(`static let notKept = "${NOT_KEPT}"`);
    const quoted = (list: string | undefined): string[] => [...(list ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    const stops = quoted(/static let stops: Set<String> = \[([\s\S]*?)\]/.exec(swift)?.[1]);
    const fillers = quoted(/static let fillers: Set<String> = \[([\s\S]*?)\]/.exec(swift)?.[1]);
    expect(stops.length).toBeGreaterThan(5);
    for (const stop of stops) expect(isStop(stop), stop).toBe(true);
    for (const filler of fillers) expect(isStop(`${filler} stop`), filler).toBe(true);
  });
});

describe("a recognizer given up on", () => {
  it("is let go of, so nothing of it listens on, and what was heard goes", async () => {
    const { machine, speech, timers, sent, state } = voice();
    machine.press();
    await settle();
    speech.say("water the plants");
    machine.press();
    expect([state(), speech.finishes, speech.cancels]).toEqual(["finishing", 1, 0]);
    timers.fire();
    expect([sent, state(), speech.cancels]).toEqual([["water the plants"], "idle", 1]);
  });

  it("hands-free, is let go of and begun again, and hears the next thing said", async () => {
    const { machine, speech, timers, sent, state } = voice();
    machine.setHandsFree(true);
    await settle();
    speech.say("water the plants");
    timers.fire();
    expect(state()).toBe("finishing");
    timers.fire();
    expect([sent, speech.cancels]).toEqual([["water the plants"], 1]);
    await settle();
    expect([state(), machine.view().handsFree, speech.starts]).toEqual(["listening", true, 2]);
    speech.said("and the ferns");
    expect(sent).toEqual(["water the plants", "and the ferns"]);
  });
});

describe("what listens", () => {
  it("hears Chrome's words as they come, begins again after silence, and says why it failed", async () => {
    const made: FakeChrome[] = [];
    class FakeChrome implements BrowserSpeech {
      lang = "";
      continuous = false;
      interimResults = false;
      stopped = false;
      aborted = false;
      onresult: BrowserSpeech["onresult"] = null;
      onerror: BrowserSpeech["onerror"] = null;
      onend: BrowserSpeech["onend"] = null;
      constructor() {
        made.push(this);
      }
      start(): void {}
      stop(): void {
        this.stopped = true;
      }
      abort(): void {
        this.aborted = true;
      }
    }
    let now = 0;
    const heard: [string, boolean][] = [];
    const failures: string[] = [];
    const recognizer = new BrowserRecognizer(FakeChrome, "en-GB", { given: () => true, give: () => undefined }, async () => "allowed", () => now);
    await recognizer.start(
      (words, final) => void heard.push([words, final]),
      (why) => void failures.push(why),
    );
    expect(made[0]).toMatchObject({ lang: "en-GB", continuous: true, interimResults: true });
    // Chrome gives up on silence after some seconds: it listens again, saying nothing of it.
    now = 9_000;
    made[0]!.onerror?.({ error: "no-speech" });
    made[0]!.onend?.();
    expect(made).toHaveLength(2);
    expect(heard).toEqual([]);
    made[1]!.onresult?.({ results: [[{ transcript: "open the " }], [{ transcript: " report" }]] });
    expect(heard).toEqual([["open the report", false]]);
    recognizer.finish();
    expect(made[1]!.stopped).toBe(true);
    made[1]!.onend?.();
    expect(heard.at(-1)).toEqual(["open the report", true]);

    await recognizer.start(
      () => undefined,
      (why) => void failures.push(why),
    );
    made[2]!.onerror?.({ error: "network" });
    made[2]!.onend?.();
    expect(failures).toEqual(["Speech recognition is offline"]);
    // One that ends at once on nothing is not begun again, over and over.
    await recognizer.start(
      () => undefined,
      (why) => void failures.push(why),
    );
    made[3]!.onend?.();
    expect(made).toHaveLength(4);
    expect(failures).toHaveLength(2);
    // Crossed out: aborted, and its end is not heard.
    await recognizer.start(
      (words, final) => void heard.push([words, final]),
      () => undefined,
    );
    recognizer.cancel();
    expect(made[4]!.aborted).toBe(true);
    made[4]!.onend?.();
    expect(heard).toHaveLength(2);
  });

  it("listens only once the owner has said yes to where the audio goes, or where it stays on the computer", async () => {
    const made: { processLocally?: boolean }[] = [];
    const maker = (has: string | undefined, holds = true): BrowserSpeechMaker => {
      class Fake {
        declare processLocally?: boolean;
        constructor() {
          made.push(this);
        }
        start(): void {}
      }
      if (holds) Object.assign(Fake.prototype, { processLocally: false });
      return Object.assign(Fake, has === undefined ? {} : { available: async () => (has === "throws" ? Promise.reject(new Error(has)) : has) }) as unknown as BrowserSpeechMaker;
    };
    let yes = false;
    const listener = (make: BrowserSpeechMaker): BrowserRecognizer => new BrowserRecognizer(make, "en-GB", { given: () => yes, give: () => void (yes = true) }, async () => "allowed");
    vi.stubGlobal("navigator", { vendor: "Google Inc.", userAgentData: { brands: [{ brand: "Chromium" }, { brand: "Google Chrome" }] } });
    // Not known to stay, or it would first have to be fetched: asked, by whom it goes to.
    for (const make of [maker(undefined), maker("downloadable"), maker("unavailable"), maker("throws"), maker("available", false)]) expect(await listener(make).access()).toEqual({ leaves: "Google" });
    vi.stubGlobal("navigator", { vendor: "Apple Computer, Inc." });
    expect(await listener(maker(undefined)).access()).toEqual({ leaves: "Apple" });
    vi.stubGlobal("navigator", { vendor: "" });
    expect(await listener(maker(undefined)).access()).toEqual({ leaves: "your browser's maker" });
    // On the computer: not asked, and held to it.
    const local = listener(maker("available"));
    expect(await local.access()).toBe("allowed");
    await local.start(() => undefined, () => undefined);
    expect(made.at(-1)!.processLocally).toBe(true);
    const away = listener(maker("downloadable"));
    away.agree();
    expect(await away.access()).toBe("allowed");
    await away.start(() => undefined, () => undefined);
    expect(made.at(-1)!.processLocally).toBe(false);
    vi.unstubAllGlobals();
  });

  it("may listen where the page is allowed, or can ask, and never where it is refused", async () => {
    const said = (state?: string) => vi.stubGlobal("navigator", { permissions: { query: async () => (state ? { state } : Promise.reject(new TypeError())) } });
    const got = async (): Promise<unknown[]> => [await micAccess(), await micAccess(true)];
    said("granted");
    expect(await got()).toEqual(["allowed", "allowed"]);
    said("prompt");
    expect(await got()).toEqual(["denied", "allowed"]);
    said("denied");
    expect(await got()).toEqual(["denied", "denied"]);
    said();
    expect(await got()).toEqual([{ unavailable: "No microphone" }, "allowed"]);
    vi.unstubAllGlobals();
  });
});
