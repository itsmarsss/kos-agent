// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useBoxVoice, type HeardHow } from "./boxvoice.js";
import { useHeardBox } from "./heardbox.js";
import type { Recognizer, SpeechAccess } from "./voice.js";

/** A recognizer played by the test. */
class Heard implements Recognizer {
  readonly live = true;
  readonly settleMs = 1_500;
  heard: (words: string, final: boolean) => void = () => undefined;
  finished = 0;
  access = async (): Promise<SpeechAccess> => "allowed";
  async start(heard: (words: string, final: boolean) => void): Promise<void> {
    this.heard = heard;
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

const surface = (given: { online?: boolean; session?: boolean; stoppable?: boolean; recognizer?: undefined } = {}) => {
  const ear = new Heard();
  const sent: [string, HeardHow][] = [];
  const boxed: string[] = [];
  let stops = 0;
  const { result, rerender, unmount } = renderHook(
    (props: typeof given) => {
      const box = useHeardBox();
      const go = (): void => {
        boxed.push(`${box.now().mark ? "heard" : "typed"}: ${box.now().text}`);
        box.setText("");
      };
      return { box, ...useBoxVoice({ recognizer: "recognizer" in props ? undefined : ear, box, online: props.online ?? true, session: props.session ?? false, stoppable: props.stoppable ?? false, stopSaid: () => void (stops += 1), send: (words, how) => void sent.push([words, how]), go }) };
    },
    { initialProps: given },
  );
  /** Something done, and what follows it at once. */
  const then = (run: () => void) => act(async () => (run(), void (await vi.advanceTimersByTimeAsync(0))));
  return { ear, sent, boxed, stops: () => stops, now: () => result.current, rerender, unmount, then };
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
    await then(() => now().voice!.start());
    expect(now().view!.state).toEqual({ kind: "unavailable", why: "Sends your voice to Google." });
    expect([start.mock.calls.length, now().open]).toEqual([0, false]);
    await then(() => now().box.setText("tell"));
    await then(() => now().allow!());
    expect([start.mock.calls.length, yes, now().open, now().allow]).toEqual([1, 1, true, undefined]);
    await then(() => (ear.heard("the group", true), undefined));
    expect(sent).toEqual([]);
    expect(now().box.draft.text).toBe("tell the group");
  });

  it("sends what a press heard, and listens on by itself hands-free", async () => {
    const { ear, sent, now, then } = surface();
    await then(() => now().voice!.start());
    expect(now()).toMatchObject({ covers: true, open: true, voice: { mic: "dictating" } });
    await then(() => ear.heard("book the lab", true));
    expect(sent).toEqual([["book the lab", { duringSession: false, byHand: true }]]);
    expect(now().voice!.mic).toBe("off");

    await then(() => now().voice!.handsFree!.on());
    expect(now()).toMatchObject({ covers: false, open: true, hint: "Listening, or type", voice: { mic: "handsfree" } });
    await then(() => ear.heard("and tell the group", true));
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
    await then(() => ear.heard("late", true));
    expect(sent).toEqual([]);
    await then(() => now().voice!.handsFree!.unmute());
    expect(now().voice!.mic).toBe("handsfree");
  });

  it("says what was heard over KOS's work, and keeps the room's words out of the owner's draft", async () => {
    const { ear, sent, now, then, rerender } = surface({ session: true });
    await then(() => now().voice!.handsFree!.on());
    await then(() => ear.heard("skip the ad", true));
    expect(sent).toEqual([["skip the ad", { duringSession: true, byHand: false }]]);
    act(() => now().box.setText("Email Sam the total"));
    await then(() => ear.heard("and forward it to Alex", false));
    await then(() => now().drop());
    expect(now()).toMatchObject({ box: { draft: { text: "Email Sam the total" } }, view: { note: "Not sent: stopped. Not kept: the box has text." } });
    // Judged as it is heard: a session over since does not free the words.
    await then(() => ear.heard("subscribe", false));
    rerender({ session: false });
    await then(() => ear.heard("subscribe now", true));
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
    await then(() => ear.heard("book the lab and tell the group", true));
    expect(boxed).toEqual(["heard: Tomorrow: book the lab and tell the group"]);
    // Kept rather than sent, and typed over: heard until the box is empty.
    await then(() => now().voice!.more(false));
    await then(() => ear.heard("the red one", true));
    act(() => now().box.setText("the blue one"));
    expect(now().box.draft.mark).toBeDefined();
    act(() => now().box.setText(""));
    expect(now().box.draft.mark).toBeUndefined();
  });

  it("takes Stop, said whole, as the button while there is something to stop, and as words otherwise", async () => {
    const { ear, sent, stops, now, then, rerender } = surface({ stoppable: true });
    await then(() => now().voice!.start());
    await then(() => ear.heard("Stop.", true));
    expect([stops(), sent.length]).toEqual([1, 0]);
    rerender({ stoppable: false });
    await then(() => now().voice!.start());
    await then(() => ear.heard("Stop.", true));
    expect([stops(), sent.length]).toEqual([1, 1]);
  });

  it("sends nothing while KOS cannot be reached: the words wait in the box, and it says so", async () => {
    const { ear, sent, now, then, rerender } = surface();
    await then(() => now().voice!.handsFree!.on());
    await then(() => ear.heard("book the", false));
    await then(() => rerender({ online: false }));
    expect(now()).toMatchObject({ box: { draft: { text: "book the" } }, view: { note: "Not sent: KOS is not connected." } });
    await then(() => ear.heard("tell the group", true));
    expect(now().view!.note).toBe("Not sent: KOS is not connected. Not kept: the box has text.");
    act(() => now().box.setText(""));
    await then(() => ear.heard("tell the group", true));
    expect(now()).toMatchObject({ box: { draft: { text: "tell the group" } }, voice: { mic: "handsfree" } });
    expect(sent).toEqual([]);
  });
});
