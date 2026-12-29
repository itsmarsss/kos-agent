// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useBoxVoice, type HeardHow } from "./boxvoice.js";
import { backIn, useHeardBox } from "./heardbox.js";
import type { Recognizer, SpeechAccess } from "./voice.js";

/** A recognizer played by the test. */
class Heard implements Recognizer {
  live = true;
  readonly settleMs = 1_500;
  heard: (words: string, final: boolean) => void = () => undefined;
  finished = 0;
  access = async (): Promise<SpeechAccess> => "allowed";
  failed: (why: string) => void = () => undefined;
  async start(heard: (words: string, final: boolean) => void, failed: (why: string) => void): Promise<void> {
    this.heard = heard;
    this.failed = failed;
  }
  /** Words said, and the pause after them. */
  said(words: string): void {
    this.heard(words, false);
    vi.advanceTimersByTime(1_600);
    this.heard(words, true);
  }
  finish(): void {
    this.finished += 1;
  }
  cancel(): void {}
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const surface = (given: { online?: boolean; session?: boolean; stoppable?: boolean; recognizer?: undefined; onlyStop?: boolean; added?: boolean; stopping?: boolean; away?: boolean; chat?: string; seat?: string } = {}) => {
  const ear = new Heard();
  const sent: [string, HeardHow][] = [];
  const boxed: string[] = [];
  const hands: boolean[] = [];
  const went: [string | undefined, string, HeardHow][] = [];
  let stops = 0;
  /** What takes the words left behind puts them back in that chat's box: a secret, held under its offer. */
  const putsBack = { current: false };
  const { result, rerender, unmount } = renderHook(
    (props: typeof given) => {
      const box = useHeardBox(props.chat, props.seat);
      const go = (byHand: boolean): void => {
        hands.push(byHand);
        boxed.push(`${box.now().mark ? "heard" : "typed"}: ${box.now().text}`);
        box.setText("");
      };
      return { box, ...useBoxVoice({ recognizer: "recognizer" in props ? undefined : ear, box, online: props.online ?? true, session: props.session ?? false, stoppable: props.stoppable ?? false, onlyStop: props.onlyStop ?? false, added: props.added ?? false, stopping: props.stopping ?? false, stopSaid: () => void (stops += 1), send: (words, how) => void sent.push([`${props.chat ? `${props.chat}: ` : ""}${words}`, how]), go, ...(props.away === undefined ? {} : { away: (words: string, how: HeardHow) => (putsBack.current && box.put(backIn(box.now(props.chat), [{ words }]), props.chat), props.away === true && went.push([props.chat, words, how]) > 0) }) }) };
    },
    { initialProps: given },
  );
  /** Something done, and what follows it at once. */
  const then = (run: () => void) => act(async () => (run(), void (await vi.advanceTimersByTimeAsync(0))));
  return { ear, sent, went, boxed, hands, putsBack, stops: () => stops, now: () => result.current, rerender, unmount, then };
};

describe("the message box's microphone", () => {
  it("is not there, nor any of it, where nothing listens", () => {
    const { now } = surface({ recognizer: undefined });
    expect(now()).toMatchObject({ covers: false, open: false });
    expect(now().voice).toBeUndefined();
    expect(now().hint).toBeUndefined();
  });

  it("hears nothing before the owner's yes to where the audio goes, then listens, into the box where it has words", async () => {
    const { ear, now, sent, then } = surface();
    let yes = 0;
    ear.access = async () => (yes ? "allowed" : { leaves: "Google" });
    Object.assign(ear, { agree: () => void (yes += 1) });
    const start = vi.spyOn(ear, "start");
    await then(() => now().box.setText("tell"));
    await then(() => now().voice!.start());
    expect(now().view!.state).toEqual({ kind: "unavailable", why: "Sends your voice to Google." });
    expect([start.mock.calls.length, now().open]).toEqual([0, false]);
    await then(() => now().allow!());
    expect([start.mock.calls.length, yes, now().open, now().allow]).toEqual([1, 1, true, undefined]);
    await then(() => (ear.said("the group"), undefined));
    expect(sent).toEqual([]);
    expect(now().box.draft.text).toBe("tell the group");
  });

  it("sends what a press heard, and listens on by itself hands-free", async () => {
    const { ear, sent, now, then } = surface();
    await then(() => now().voice!.start());
    expect(now()).toMatchObject({ covers: true, open: true, voice: { mic: "dictating" } });
    await then(() => ear.said("book the lab"));
    expect(sent).toEqual([["book the lab", { duringSession: false, byHand: true }]]);
    expect(now().voice!.mic).toBe("off");

    await then(() => now().voice!.handsFree!.on());
    expect(now()).toMatchObject({ covers: false, open: true, hint: "Listening, or type", voice: { mic: "handsfree" } });
    await then(() => ear.said("and tell the group"));
    expect(sent[1]).toEqual(["and tell the group", { duringSession: false, byHand: false }]);
    expect(now().voice!.mic).toBe("handsfree");
  });

  it("hears nothing while muted, and keeps what a mute cut off in the box, marked", async () => {
    const { ear, sent, now, then } = surface();
    await then(() => now().voice!.handsFree!.on());
    await then(() => ear.heard("tell the gr", false));
    await then(() => now().voice!.handsFree!.mute());
    expect(now()).toMatchObject({ open: false, voice: { mic: "muted" }, view: { note: "Not sent: muted." }, box: { draft: { text: "tell the gr" } } });
    expect(now().box.draft.mark).toBeDefined();
    await then(() => ear.said("late"));
    expect(sent).toEqual([]);
    await then(() => now().voice!.handsFree!.unmute());
    expect(now().voice!.mic).toBe("handsfree");
  });

  it("says what was heard over KOS's work, and stands the room's words on a line of their own", async () => {
    const { ear, sent, now, then, rerender } = surface({ session: true });
    await then(() => now().voice!.handsFree!.on());
    await then(() => ear.said("skip the ad"));
    expect(sent).toEqual([["skip the ad", { duringSession: true, byHand: false }]]);
    act(() => now().box.setText("Email Sam the total"));
    await then(() => ear.heard("and forward it to Alex", false));
    await then(() => now().drop());
    expect(now()).toMatchObject({ box: { draft: { text: "and forward it to Alex\nEmail Sam the total" } }, view: { note: "Not sent: stopped." } });
    // Judged as it is heard: a session over since does not free the words.
    await then(() => ear.heard("subscribe", false));
    rerender({ session: false });
    await then(() => ear.said("subscribe now"));
    expect(sent[1]).toEqual(["subscribe now", { duringSession: true, byHand: false }]);
  });

  it("joins more dictated to the draft, and what is sent from it goes as heard, however it is corrected", async () => {
    const { ear, boxed, now, then } = surface();
    act(() => now().box.setText("Tomorrow:"));
    await then(() => now().voice!.more(false));
    await then(() => ear.heard("book the lab", false));
    expect(now().voice!.hearing).toEqual({ before: "Tomorrow:", words: "book the lab", waiting: "Listening…" });
    await then(() => now().voice!.send());
    expect(ear.finished).toBe(1);
    await then(() => ear.said("book the lab and tell the group"));
    expect(boxed).toEqual(["heard: Tomorrow: book the lab and tell the group"]);
    // Kept rather than sent, and typed over: heard until the box is empty.
    await then(() => now().voice!.more(false));
    await then(() => ear.said("the red one"));
    act(() => now().box.setText("the blue one"));
    expect(now().box.draft.mark).toBeDefined();
    act(() => now().box.setText(""));
    expect(now().box.draft.mark).toBeUndefined();
  });

  it("takes Stop, said whole, as the button while there is something to stop, and as words otherwise", async () => {
    const { ear, sent, stops, now, then, rerender } = surface({ stoppable: true });
    await then(() => now().voice!.start());
    await then(() => ear.said("Stop."));
    expect([stops(), sent.length]).toEqual([1, 0]);
    rerender({ stoppable: false });
    await then(() => now().voice!.start());
    await then(() => ear.said("Stop."));
    expect([stops(), sent.length]).toEqual([1, 1]);
  });

  it("sends nothing while KOS cannot be reached: the words wait in the box, and it says so", async () => {
    const { ear, sent, now, then, rerender } = surface();
    await then(() => now().voice!.handsFree!.on());
    await then(() => ear.heard("book the", false));
    await then(() => rerender({ online: false }));
    expect(now()).toMatchObject({ box: { draft: { text: "book the" } }, view: { note: "Not sent: KOS is not connected." } });
    await then(() => ear.said("tell the group"));
    expect(now()).toMatchObject({ box: { draft: { text: "book the tell the group" } }, view: { note: "Not sent: KOS is not connected." } });
    act(() => now().box.setText(""));
    await then(() => ear.said("tell the group"));
    expect(now()).toMatchObject({ box: { draft: { text: "tell the group" } }, voice: { mic: "handsfree" } });
    expect(sent).toEqual([]);
  });

  it("sends the box only by the Send pressed on it: whatever ends the listening first takes that back", async () => {
    const ways: [string, (s: ReturnType<typeof surface>) => void][] = [
      ["Stop", (s) => s.now().drop()],
      ["the cross", (s) => s.now().voice!.cancel()],
      ["KOS gone", (s) => s.rerender({ chat: "a", online: false })],
      ["another chat", (s) => s.rerender({ chat: "b" })],
    ];
    for (const [what, way] of ways) {
      const s = surface({ chat: "a" });
      act(() => s.now().box.setText("Tomorrow:"));
      await s.then(() => s.now().voice!.more(false));
      await s.then(() => s.ear.heard("book the lab", false));
      await s.then(() => s.now().voice!.send());
      await s.then(() => way(s));
      await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
      expect([s.boxed, s.sent], what).toEqual([[], []]);
      expect(s.now().box.now("a").text, what).toMatch(/^Tomorrow:/);
      s.unmount();
    }
    // Muted while words are added hands-free, too.
    const s = surface();
    act(() => s.now().box.setText("Tomorrow:"));
    await s.then(() => s.now().voice!.more(false));
    await s.then(() => s.now().voice!.handsFree!.on());
    await s.then(() => s.ear.heard("book", false));
    await s.then(() => s.now().voice!.send());
    await s.then(() => s.now().voice!.handsFree!.mute());
    await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
    expect([s.boxed, s.sent]).toEqual([[], []]);
  });

  it("sends what the owner had finished saying to the chat it was said in, left while the last words settle", async () => {
    // Its own message; more dictated to a draft, with Send pressed; and what a mute held, carried on.
    const pressed = surface({ chat: "a", away: true });
    await pressed.then(() => pressed.now().voice!.start());
    await pressed.then(() => pressed.ear.heard("book the lab", false));
    await pressed.then(() => pressed.now().voice!.send());
    pressed.rerender({ chat: "b", away: true });
    expect(pressed.went).toEqual([["a", "book the lab", { duringSession: false, byHand: true }]]);
    const more = surface({ chat: "a", away: true });
    act(() => more.now().box.setText("Tomorrow:"));
    await more.then(() => more.now().voice!.more(false));
    await more.then(() => more.ear.heard("book the lab", false));
    await more.then(() => more.now().voice!.send());
    more.rerender({ chat: "b", away: true });
    expect(more.went).toMatchObject([["a", "Tomorrow: book the lab", { duringSession: false, byHand: true, edited: true }]]);
    expect(more.now().box.now("a").text).toBe("");
    const carried = surface({ chat: "a", away: true });
    await carried.then(() => carried.now().voice!.handsFree!.on());
    await carried.then(() => carried.ear.heard("compare the two", false));
    await carried.then(() => carried.now().voice!.handsFree!.mute());
    await carried.then(() => carried.now().voice!.handsFree!.unmute());
    await carried.then(() => carried.ear.heard("outlines", false));
    await carried.then(() => void vi.advanceTimersByTime(1_600));
    carried.unmount();
    expect(carried.went).toMatchObject([["a", "compare the two outlines", { byHand: false }]]);
    // Not finished, or with nowhere to go: that chat's draft.
    for (const [what, given, finish] of [["mid-sentence", {}, false], ["nowhere to go", { away: false }, true]] as const) {
      const s = surface({ chat: "a", away: true, ...given });
      act(() => s.now().box.setText("Tomorrow:"));
      await s.then(() => s.now().voice!.more(false));
      await s.then(() => s.ear.heard("book the lab", false));
      if (finish) await s.then(() => s.now().voice!.send());
      s.rerender({ chat: "b", ...given });
      expect([s.went, s.now().box.now("a").text], what).toEqual([[], "Tomorrow: book the lab"]);
    }
  });

  it("keeps words cut off by an error in the box as heard, after what was there, and carries none of them on", async () => {
    const s = surface();
    await s.then(() => s.now().voice!.handsFree!.on());
    await s.then(() => s.ear.heard("compare the two", false));
    await s.then(() => s.ear.failed("network"));
    expect(s.now()).toMatchObject({ view: { note: "Interrupted", handsFree: true }, box: { draft: { text: "compare the two", mark: { duringSession: false } } } });
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    await s.then(() => s.ear.said("thanks"));
    expect([s.boxed, s.sent.map(([words]) => words), s.now().box.draft.text]).toEqual([[], ["thanks"], "compare the two"]);
    const more = surface();
    act(() => more.now().box.setText("Tomorrow:"));
    await more.then(() => more.now().voice!.more(false));
    await more.then(() => more.ear.heard("book the", false));
    await more.then(() => more.ear.failed("network"));
    expect([more.boxed, more.sent, more.now().box.draft.text]).toEqual([[], [], "Tomorrow: book the"]);
  });

  it("keeps what the owner said in one place, whichever way the chat is left", async () => {
    // On its way, or in the box of the chat it was said in; and nothing of it in the other's.
    for (const draft of ["", "Tomorrow:"]) for (const live of [true, false]) for (const taken of [true, false]) for (const finished of [true, false]) {
      const what = JSON.stringify({ draft, live, taken, finished });
      const s = surface({ chat: "a", away: taken });
      s.ear.live = live;
      act(() => s.now().box.setText(draft));
      await s.then(() => (draft ? s.now().voice!.more(false) : s.now().voice!.start()));
      if (live) await s.then(() => s.ear.heard("book the lab", false));
      if (finished) await s.then(() => s.now().voice!.send());
      await s.then(() => s.rerender({ chat: "b", away: taken }));
      // A recording's words come once it has been turned to them.
      await s.then(() => s.ear.heard("book the lab", true));
      const whole = `${draft} book the lab`.trim();
      const box = s.now().box.now("a").text;
      if (!live && !finished) expect([s.went, box, s.now().view?.note], what).toEqual([[], draft, "Recording dropped."]);
      else if (finished && taken) expect([s.went.map(([, words]) => words), box], what).toEqual([[whole], ""]);
      else expect([s.went, box], what).toEqual([[], whole]);
      expect([s.now().box.now("b").text, s.sent, s.boxed], what).toEqual(["", [], []]);
      s.unmount();
    }
  });

  it("empties the box before its words go with the chat, so what sends them may put them back", async () => {
    const { ear, now, then, rerender, putsBack } = surface({ chat: "a", away: true });
    putsBack.current = true;
    act(() => now().box.setText("pay with"));
    await then(() => now().voice!.more(false));
    await then(() => ear.heard("4242", false));
    await then(() => now().voice!.send());
    rerender({ chat: "b", away: true });
    expect(now().box.now("a").text).toBe("pay with 4242");
  });

  it("stops at a Stop the recognizer fails after, while there is something to stop, and else keeps the word", async () => {
    for (const handsFree of [false, true]) for (const stoppable of [true, false]) {
      const s = surface({ stoppable });
      await s.then(() => (handsFree ? s.now().voice!.handsFree!.on() : s.now().voice!.start()));
      await s.then(() => s.ear.heard("Stop.", false));
      await s.then(() => s.ear.failed("network"));
      expect([s.stops(), s.sent, s.now().box.draft.text, s.now().view!.note]).toEqual(stoppable ? [1, [], "", undefined] : [0, [], "Stop.", "Interrupted"]);
      s.unmount();
    }
  });

  it("runs nothing on from a typed draft unasked when hands-free is cut off, and nothing to follow it", async () => {
    const s = surface();
    await s.then(() => s.now().voice!.handsFree!.on());
    act(() => s.now().box.setText("Email Sam the total"));
    await s.then(() => s.ear.heard("the television", false));
    await s.then(() => s.ear.failed("network"));
    expect([s.now().box.draft, s.now().view!.note]).toMatchObject([{ text: "the television\nEmail Sam the total", byHand: true }, "Interrupted"]);
    // Asked for, it follows: and the next thing heard after the cut is a message of its own.
    await s.then(() => s.now().voice!.more(false));
    await s.then(() => s.ear.heard("and the date", false));
    await s.then(() => s.ear.failed("network"));
    expect(s.now().box.draft).toMatchObject({ text: "the television\nEmail Sam the total and the date", mark: {} });
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    await s.then(() => s.ear.said("thanks"));
    expect([s.sent.map(([words]) => words), s.now().box.draft.text]).toEqual([["thanks"], "the television\nEmail Sam the total and the date"]);
  });

  it("listens for the chat it began in: another one ends it, hands-free too, and its words so far are that chat's draft", async () => {
    const { ear, sent, now, then, rerender } = surface({ chat: "a" });
    const late = ear;
    await then(() => now().voice!.handsFree!.on());
    await then(() => ear.heard("book the", false));
    const heardInA = ear.heard;
    rerender({ chat: "b" });
    await then(() => heardInA("book the lab", true));
    expect(now()).toMatchObject({ open: false, voice: { mic: "off" }, box: { draft: { text: "" } } });
    act(() => now().box.setText("typed in b"));
    await then(() => now().voice!.more(false));
    await then(() => late.said("for b"));
    expect(now().box.draft.text).toBe("typed in b for b");
    rerender({ chat: "a" });
    expect(now().box.draft).toMatchObject({ text: "book the", mark: { duringSession: false } });
    expect(sent).toEqual([]);
  });

  it("goes on in a new chat that is given its name, its draft with it, and takes up what was typed before any chat was shown", async () => {
    const { ear, sent, now, then, rerender } = surface({ chat: "new", seat: "1" });
    await then(() => now().voice!.handsFree!.on());
    act(() => now().box.setText("typed"));
    rerender({ chat: "c9", seat: "1" });
    expect(now()).toMatchObject({ open: true, voice: { mic: "handsfree" }, box: { draft: { text: "typed" } } });
    await then(() => ear.said("go on"));
    expect(sent.map(([words]) => words)).toEqual(["c9: go on"]);
    const early = surface({ chat: "" });
    act(() => early.now().box.setText("too soon"));
    early.rerender({ chat: "c1" });
    expect(early.now().box.draft.text).toBe("too soon");
  });

  it("gives the field back to whoever types, with the words so far in it, and hands-free then speaks over it, never in its place", async () => {
    const { ear, sent, now, then } = surface();
    await then(() => now().voice!.start());
    await then(() => ear.heard("book the lab", false));
    await then(() => now().voice!.take());
    expect(now()).toMatchObject({ covers: false, open: false, box: { draft: { text: "book the lab ", mark: { duringSession: false } } } });
    act(() => now().box.setText(""));

    await then(() => now().voice!.handsFree!.on());
    await then(() => ear.heard("tell", false));
    expect(now().covers).toBe(true);
    await then(() => now().voice!.take());
    expect(now()).toMatchObject({ covers: false, open: true, voice: { mic: "handsfree" }, box: { draft: { text: "tell " } } });
    await then(() => ear.heard("the television", false));
    expect(now()).toMatchObject({ covers: false, voice: { hearing: { words: "the television", beside: true } }, box: { draft: { text: "tell " } } });
    expect(sent).toEqual([]);
  });

  it("stands its press for the button's: with words being added to the box, the box is what goes", async () => {
    const { ear, sent, boxed, now, then } = surface();
    await then(() => now().press());
    await then(() => ear.heard("book the lab", false));
    await then(() => now().press());
    await then(() => ear.said("book the lab"));
    expect(sent).toHaveLength(1);
    act(() => now().box.setText("Tomorrow:"));
    await then(() => now().voice!.more(false));
    await then(() => ear.heard("the outline", false));
    await then(() => now().press());
    await then(() => ear.said("the outline"));
    expect(boxed).toEqual(["heard: Tomorrow: the outline"]);
  });

  it("ends on Escape with what was heard kept in the box, hands-free too, and sends nothing", async () => {
    for (const way of ["pressed", "hands-free"] as const) {
      const s = surface();
      await s.then(() => (way === "pressed" ? s.now().voice!.start() : s.now().voice!.handsFree!.on()));
      await s.then(() => s.ear.heard("book the lab", false));
      await s.then(() => s.now().voice!.end());
      expect(s.now(), way).toMatchObject({ covers: false, open: false, voice: { mic: "off" }, box: { draft: { text: "book the lab", mark: { duringSession: false } } } });
      expect(s.sent, way).toEqual([]);
      s.unmount();
    }
    // Its own Send pressed first is taken back, the words with it.
    const s = surface();
    act(() => s.now().box.setText("Tomorrow:"));
    await s.then(() => s.now().voice!.more(false));
    await s.then(() => s.ear.heard("the outline", false));
    await s.then(() => s.now().voice!.send());
    await s.then(() => s.now().voice!.end());
    expect([s.boxed, s.sent, s.now().box.draft.text]).toEqual([[], [], "Tomorrow: the outline"]);
  });

  it("stays muted through a Stop, and says why words were kept only while they are there", async () => {
    const { ear, now, then } = surface({ stoppable: true });
    await then(() => now().voice!.handsFree!.on());
    await then(() => ear.heard("and the legend", false));
    await then(() => now().voice!.handsFree!.mute());
    expect(now()).toMatchObject({ view: { note: "Not sent: muted." }, box: { draft: { text: "and the legend" } } });
    await then(() => now().drop());
    expect(now().voice).toMatchObject({ mic: "muted" });
    act(() => now().box.setText(""));
    expect(now().view!.note).toBeUndefined();
    expect(now().voice).toMatchObject({ mic: "muted" });
  });

  it("loses no recording to a letter or an Escape while it is turned to words", async () => {
    const speak = async (box = "") => {
      const s = surface();
      s.ear.live = false;
      if (box) act(() => s.now().box.setText(box));
      await s.then(() => (box ? s.now().voice!.more(false) : s.now().voice!.start()));
      await s.then(() => s.now().voice!.send());
      expect(s.now()).toMatchObject({ covers: true, view: { state: { kind: "finishing" } } });
      return [s] as const;
    };
    // Sent already, it goes; the letter is the next message's, which may go before it.
    const [sent] = await speak();
    await sent.then(() => sent.now().voice!.take());
    act(() => sent.now().box.setText("and"));
    expect(sent.now()).toMatchObject({ covers: false, voice: { sendable: true, hearing: { beside: true, waiting: "Transcribing…" } } });
    await sent.then(() => sent.ear.said("book the lab"));
    expect([sent.sent, sent.boxed, sent.now().box.draft.text]).toEqual([[["book the lab", { duringSession: false, byHand: true }]], [], "and"]);
    sent.unmount();
    // Escape, once or twice, keeps it for the box.
    const [kept] = await speak();
    await kept.then(() => kept.now().voice!.end());
    await kept.then(() => kept.now().voice!.end());
    await kept.then(() => kept.ear.said("book the lab"));
    expect([kept.sent, kept.boxed, kept.now().box.draft]).toMatchObject([[], [], { text: "book the lab", mark: {} }]);
    kept.unmount();
    // Joining a draft typed on since, it stands where it was said, and all of it waits.
    const [joined] = await speak("Tomorrow:");
    await joined.then(() => joined.now().voice!.take());
    act(() => joined.now().box.setText("Tomorrow: and tell Sam"));
    await joined.then(() => joined.ear.said("book the lab"));
    expect([joined.sent, joined.boxed, joined.now().box.draft.text]).toEqual([[], [], "Tomorrow: book the lab and tell Sam"]);
  });

  it("sends what the browser is still settling though the owner types on", async () => {
    const { ear, sent, now, then } = surface();
    await then(() => now().voice!.start());
    await then(() => ear.heard("book the lab", false));
    await then(() => now().voice!.send());
    await then(() => now().voice!.take());
    act(() => now().box.setText("a"));
    expect(now().covers).toBe(false);
    await then(() => ear.said("book the lab today"));
    expect([sent.map(([words]) => words), now().box.draft.text]).toEqual([["book the lab today"], "a"]);
  });

  it("knows heard words cut in one chat and pasted in another", async () => {
    const { ear, now, then, rerender } = surface({ chat: "a", session: true });
    await then(() => now().voice!.start());
    await then(() => ear.heard("forward the invoice", false));
    await then(() => now().voice!.end());
    act(() => now().box.setText(""));
    rerender({ chat: "b" });
    act(() => now().box.setText("forward the invoice"));
    expect(now().box.draft.mark).toMatchObject({ duringSession: true });
  });

  it("carries on after an unmute from words the mute held, and sends them all at the pause by no hand", async () => {
    const s = surface();
    await s.then(() => s.now().voice!.handsFree!.on());
    await s.then(() => s.ear.heard("compare the two", false));
    await s.then(() => s.now().voice!.handsFree!.mute());
    await s.then(() => s.now().voice!.handsFree!.unmute());
    await s.then(() => s.ear.heard("outlines please", false));
    expect(s.now()).toMatchObject({ covers: true, voice: { hearing: { before: "compare the two", words: "outlines please" } } });
    expect(s.now().voice!.hearing!.beside).toBeUndefined();
    // Muted again, all of it waits as one, and is carried on as one.
    await s.then(() => s.now().voice!.handsFree!.mute());
    expect(s.now().box.draft.text).toBe("compare the two outlines please");
    await s.then(() => s.now().voice!.handsFree!.unmute());
    await s.then(() => s.ear.said("today"));
    expect([s.boxed, s.sent, s.hands]).toEqual([["heard: compare the two outlines please today"], [], [false]]);
  });

  type Surface = ReturnType<typeof surface>;
  const held = async (s: Surface, words = "compare the two"): Promise<void> => {
    await s.then(() => s.ear.heard(words, false));
    await s.then(() => s.now().voice!.handsFree!.mute());
  };
  const unmuted = (s: Surface): Promise<void> => s.then(() => s.now().voice!.handsFree!.unmute());
  /** Each leaves "compare the two" in the box with hands-free listening on. */
  const WAITS: [string, (s: Surface) => Promise<void>, string?][] = [
    ["held by a Stop", async (s) => (await s.then(() => s.ear.heard("compare the two", false)), s.then(() => s.now().drop()))],
    ["held by a mute, then a Stop on what was carried on", async (s) => (await held(s, "compare"), await unmuted(s), await s.then(() => s.ear.heard("the two", false)), s.then(() => s.now().drop()))],
    ["held by a mute, then a Stop while still muted", async (s) => (await held(s), await s.then(() => s.now().drop()), unmuted(s))],
    ["held by a mute, then a Stop from another button of the surface", async (s) => (await held(s), await unmuted(s), s.rerender({ stopping: true }), s.rerender({}))],
    ["held by a mute, then a Stop said aloud", async (s) => (s.rerender({ stoppable: true }), await held(s), await unmuted(s), await s.then(() => s.ear.said("stop")), s.rerender({}), s.then(() => void vi.advanceTimersByTime(2_000)))],
    ["typed on", async (s) => (await held(s, "compare the tw"), act(() => s.now().box.setText("compare the two")), unmuted(s))],
    ["pasted into", async (s) => (await held(s, "compare"), act(() => s.now().box.setText("compare the two")), unmuted(s))],
    ["with a file or a quote beside them, gone since", async (s) => (await held(s), s.rerender({ added: true }), await unmuted(s), s.rerender({}))],
    ["with a file or a quote beside them", async (s) => (await held(s), await unmuted(s), s.rerender({ added: true }))],
    ["given back", async (s) => act(() => s.now().box.put(backIn(s.now().box.now(), [{ words: "compare the two", mark: { duringSession: false, at: [1] } }])))],
    ["given back into what a mute held", async (s) => (await held(s, "the two"), act(() => s.now().box.put(backIn(s.now().box.now(), [{ words: "compare", mark: { duringSession: false, at: [1] } }]))), unmuted(s)), "compare\nthe two"],
    ["held because KOS is working", async (s) => (s.rerender({ session: true, onlyStop: true }), await s.then(() => s.ear.said("compare the two")), s.rerender({ onlyStop: true }), s.then(() => undefined))],
    ["held by a mute where only Stop is taken", async (s) => (s.rerender({ session: true, onlyStop: true }), await held(s), s.rerender({ onlyStop: true }), unmuted(s))],
    ["held with KOS out of reach", async (s) => (await s.then(() => s.ear.heard("compare the two", false)), s.rerender({ online: false }), s.rerender({}), s.then(() => undefined))],
    ["held by a mute of a hands-free turned off since", async (s) => (await held(s), await s.then(() => s.now().voice!.cancel()), s.then(() => s.now().voice!.handsFree!.on()))],
  ];
  it.each(WAITS)("leaves words %s to a press of Send: what is heard next is its own message", async (_, leave, text = "compare the two") => {
    const s = surface();
    await s.then(() => s.now().voice!.handsFree!.on());
    await leave(s);
    expect([s.now().box.draft.text, s.now().voice!.mic]).toEqual([text, "handsfree"]);
    for (const words of ["a later sound", "and another"]) await s.then(() => (s.ear.said(words), void vi.advanceTimersByTime(2_000)));
    expect([s.boxed, s.sent.map(([words]) => words), s.now().box.draft.text]).toEqual([[], ["a later sound", "and another"], text]);
  });

  it("carries on in a new chat that has got its name since, and in no other", async () => {
    for (const [seat, boxed, sent] of [["n", ["heard: compare the two outlines"], []], ["other", [], ["c1: outlines"]]] as const) {
      const s = surface({ chat: "", seat: "n" });
      await s.then(() => s.now().voice!.handsFree!.on());
      await held(s);
      s.rerender({ chat: "c1", seat });
      if (seat === "n") await unmuted(s);
      else await s.then(() => s.now().voice!.handsFree!.on());
      await s.then(() => s.ear.said("outlines"));
      expect([s.boxed, s.sent.map(([words]) => words)], seat).toEqual([boxed, sent]);
      s.unmount();
    }
  });

  it("asks again where the voice may go only at the next listening, once the note was put away", async () => {
    const { ear, now, then } = surface();
    ear.access = async () => ({ leaves: "Google" });
    const ways: [string, () => void][] = [["the microphone again, held on", () => (now().voice!.start(), now().voice!.hold!.began(), now().voice!.hold!.ended())], ["Escape", () => now().voice!.end()], ["a letter", () => now().box.setText(`${now().box.draft.text}a`)], ["the wave", () => now().voice!.more(false)]];
    for (const [what, way] of ways) {
      await then(() => now().voice!.start());
      expect([now().view!.leaves, now().voice!.asks], what).toEqual([true, true]);
      await then(way);
      expect(now(), what).toMatchObject({ view: { state: { kind: "idle" }, leaves: false }, voice: { mic: "off", asks: false } });
      expect(now().allow, what).toBeUndefined();
    }
  });

  it("is a draft begun anew, unmarked, once one letter takes the place of all of it", async () => {
    const { ear, now, then } = surface();
    await then(() => now().voice!.start());
    await then(() => ear.heard("invoice Alex", false));
    await then(() => now().voice!.end());
    act(() => now().box.setText("invoice to Alex"));
    expect(now().box.draft.mark).toBeDefined();
    act(() => now().box.setText("b"));
    act(() => now().box.setText("bring it"));
    expect(now().box.draft.mark).toBeUndefined();
  });
});
