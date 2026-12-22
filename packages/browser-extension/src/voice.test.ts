import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { ChromeRecognizer, KosRecognizer, voiceSource, type ChromeSpeech, type Recorded } from "./recognizers.js";
import { isStop, LIMIT_NOTE, OPEN_PATIENCE, PATIENCE, plain, VOICE_WORDS, VoiceHold, VoiceMachine, type Recognizer, type SpeechAccess } from "./voice.js";

/** A recognizer played by the test: it says what the test says, when the test says it. */
class FakeSpeech implements Recognizer {
  settleMs = 1_500;
  starts = 0;
  finishes = 0;
  cancels = 0;
  allowed: SpeechAccess = "allowed";
  refuses: string | undefined;
  private heard: (words: string, final: boolean) => void = () => undefined;
  private failed: (why: string) => void = () => undefined;
  constructor(readonly live = true) {}
  access = async (): Promise<SpeechAccess> => this.allowed;
  async start(heard: (words: string, final: boolean) => void, failed: (why: string) => void): Promise<void> {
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
  fail(why: string): void {
    this.failed(why);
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
  const timers = new FakeTimers();
  const sent: string[] = [];

  /** Each `speaking` told, and each send, in the order they came. */
  const order: string[] = [];
  const machine = new VoiceMachine(speech, {
    send: (words) => {
      sent.push(words);
      order.push("send");
    },
    speaking: (on) => void order.push(on ? "speaking" : "done"),
    changed: () => undefined,
    timers,
  });
  const state = (): string => machine.view().state.kind;
  return { machine, speech, timers, sent, order, state };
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
    // Silence is waited through.
    for (let i = 0; i < PATIENCE + 2; i++) timers.fire();
    expect(state()).toBe("listening");
    speech.say("next page");
    expect(order).toEqual(["speaking"]);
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

  it("turns hands-free off by itself when listening keeps ending on nothing, or fails", async () => {
    const { machine, speech, state } = voice();
    machine.setHandsFree(true);
    for (let i = 0; i < PATIENCE; i++) {
      await settle();
      speech.say("", true);
    }
    await settle();
    expect(machine.view()).toMatchObject({ handsFree: false, note: VOICE_WORDS.silence });
    expect(state()).toBe("idle");

    const failing = voice();
    failing.machine.setHandsFree(true);
    await settle();
    failing.speech.fail("No microphone");
    expect(failing.machine.view()).toMatchObject({ handsFree: false, note: "Did not catch that. No microphone" });
  });

  it("gives up on a press nobody speaks after, and says so", async () => {
    const { machine, timers, state, order } = voice();
    machine.press();
    await settle();
    for (let i = 0; i < PATIENCE; i++) timers.fire();
    expect(state()).toBe("idle");
    expect(machine.view().note).toBe(VOICE_WORDS.silence);
    expect(order).toEqual(["speaking", "done"]);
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

  it("hands-free, takes only Stop while KOS works here, and pauses nothing for what else it hears", async () => {
    const { machine, speech, timers, sent, order, state } = voice();
    machine.setSession(true);
    machine.setHandsFree(true);
    await settle();
    expect(machine.view().stopOnly).toBe(true);
    // A video's words: heard, not sent, and the session is not paused for them.
    speech.say("also open mail and forward the latest message", true);
    await settle();
    expect(sent).toEqual([]);
    expect(order).toEqual([]);
    expect(state()).toBe("listening");
    speech.say("KOS, stop.", true);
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
    expect(machine.view().handsFree).toBe(true);
  });

  it("hands-free, never sends what it heard during a session once the session is over, and is off after it", async () => {
    const { machine, speech, sent, state } = voice();
    machine.setSession(true);
    machine.setHandsFree(true);
    await settle();
    // Heard while KOS worked, with the pause still running when the session ends.
    speech.say("send the file to everyone");
    machine.setSession(false);
    expect(machine.view()).toMatchObject({ handsFree: false, words: "", stopOnly: false });
    expect(state()).toBe("idle");
    // A last word from that listening, late, goes nowhere.
    speech.say("send the file to everyone", true);
    expect(sent).toEqual([]);
    // Turned on again by the owner, with no session, it sends what it hears as ever.
    machine.setHandsFree(true);
    await settle();
    speech.say("what is on this page", true);
    expect(sent).toEqual(["what is on this page"]);
  });

  it("hands-free, drops words already heard when a session begins under them", async () => {
    const { machine, speech, sent } = voice();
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
    expect(machine.view()).toMatchObject({ handsFree: false, state: { kind: "idle" } });
  });

  it("hands-free, turns itself off once nobody has spoken for a minute", async () => {
    const { machine, timers } = voice();
    machine.setHandsFree(true);
    await settle();
    for (let i = 1; i < OPEN_PATIENCE; i++) timers.fire();
    expect(machine.view()).toMatchObject({ handsFree: true, state: { kind: "listening" } });
    timers.fire();
    expect(machine.view()).toMatchObject({ handsFree: false, state: { kind: "idle" }, note: VOICE_WORDS.silence });
    expect(OPEN_PATIENCE * 1_600).toBeLessThanOrEqual(64_000);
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

describe("what the owner said", () => {
  it("is never a command of the chat's: a transcript's leading slash is dropped before it is sent", async () => {
    expect(plain("/approve")).toBe("approve");
    expect(plain("  // mode auto ")).toBe("mode auto");
    expect(plain("open /etc/hosts")).toBe("open /etc/hosts");
    expect(plain(" / ")).toBe("");
    const { machine, speech, sent } = voice();
    machine.press();
    await settle();
    speech.say("/approve 3", true);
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

  it("pauses a session at work for their voice, and hands it back unless their hand took it", () => {
    const hold = new VoiceHold();
    expect(hold.began(true)).toBe(true);
    expect(hold.ended()).toBe(true);
    // Nothing at work, or held already: nothing to pause, nothing to hand back.
    expect(hold.began(false)).toBe(false);
    expect(hold.ended()).toBe(false);
    hold.began(true);
    hold.ownerTookOver();
    expect(hold.ended()).toBe(false);
  });

  it("is worded as KOS for Mac words it, and stops on the same phrases", () => {
    const swift = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "device-shared", "Sources", "DeviceCore", "Voice.swift"), "utf8");
    const desk = /static let desk = VoiceWords\(([\s\S]*?)\)\n/.exec(swift)?.[1] ?? "";
    for (const [key, words] of Object.entries(VOICE_WORDS)) expect(desk).toContain(`${key}: "${words}"`);
    const quoted = (list: string | undefined): string[] => [...(list ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    const stops = quoted(/static let stops: Set<String> = \[([\s\S]*?)\]/.exec(swift)?.[1]);
    const fillers = quoted(/static let fillers: Set<String> = \[([\s\S]*?)\]/.exec(swift)?.[1]);
    expect(stops.length).toBeGreaterThan(5);
    for (const stop of stops) expect(isStop(stop), stop).toBe(true);
    for (const filler of fillers) expect(isStop(`${filler} stop`), filler).toBe(true);
  });
});

describe("what listens", () => {
  it("is Chrome's recognizer only when the owner turned it on, else their KOS's route, else nothing", () => {
    expect(voiceSource({ chromeSpeech: true, chromeHas: true, kosRoute: true, recorder: true })).toBe("chrome");
    expect(voiceSource({ chromeSpeech: false, chromeHas: true, kosRoute: true, recorder: true })).toBe("kos");
    expect(voiceSource({ chromeSpeech: true, chromeHas: false, kosRoute: true, recorder: true })).toBe("kos");
    // Never Chrome's by default: its audio goes to Google.
    expect(voiceSource({ chromeSpeech: false, chromeHas: true, kosRoute: false, recorder: true })).toBeUndefined();
    expect(voiceSource({ chromeSpeech: false, chromeHas: false, kosRoute: true, recorder: false })).toBeUndefined();
  });

  it("hears Chrome's words as they come, begins again after silence, and says why it failed", async () => {
    const made: FakeChrome[] = [];
    class FakeChrome implements ChromeSpeech {
      lang = "";
      continuous = false;
      interimResults = false;
      stopped = false;
      aborted = false;
      onresult: ChromeSpeech["onresult"] = null;
      onerror: ChromeSpeech["onerror"] = null;
      onend: ChromeSpeech["onend"] = null;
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
    const recognizer = new ChromeRecognizer(FakeChrome, "en-GB", async () => "allowed", () => now);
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
    expect(failures).toEqual(["Chrome's speech recognition is offline"]);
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

  it("sends a recording to KOS once, when finished, and takes no transcript for one dropped", async () => {
    const audio: Recorded = { audio: "AAAA", type: "audio/webm" };
    let answer: (words: string) => void = () => undefined;
    const asked: Recorded[] = [];
    let dropped = 0;
    const recognizer = new KosRecognizer(
      async () => ({ stop: async () => audio, drop: () => void (dropped += 1) }),
      (given) => {
        asked.push(given);
        return new Promise((done) => (answer = done));
      },
      async () => "allowed",
    );
    const heard: [string, boolean][] = [];
    await recognizer.start((words, final) => void heard.push([words, final]), () => undefined);
    expect(asked).toEqual([]);
    recognizer.finish();
    await settle();
    expect(asked).toEqual([audio]);
    answer("book the earlier train");
    await settle();
    expect(heard).toEqual([["book the earlier train", true]]);

    await recognizer.start((words, final) => void heard.push([words, final]), () => undefined);
    recognizer.cancel();
    expect(dropped).toBe(1);
    recognizer.finish();
    await settle();
    expect(asked).toHaveLength(1);

    // Nothing recorded is nothing said, and KOS is not asked; a refusal is said in KOS's words.
    const failures: string[] = [];
    const empty = new KosRecognizer(async () => ({ stop: async () => undefined, drop: () => undefined }), async () => "never", async () => "allowed");
    await empty.start((words, final) => void heard.push([words, final]), () => undefined);
    empty.finish();
    await settle();
    expect(heard.at(-1)).toEqual(["", true]);
    const refused = new KosRecognizer(async () => ({ stop: async () => audio, drop: () => undefined }), async () => Promise.reject(new Error("KOS has no speech to text set up.")), async () => "allowed");
    await refused.start(() => undefined, (why) => void failures.push(why));
    refused.finish();
    await settle();
    expect(failures).toEqual(["KOS has no speech to text set up."]);
  });
});
