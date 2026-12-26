// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDictation } from "./dictation.js";

/** The browser's recognizer, played by the test. */
class Heard {
  static last: Heard;
  onresult: ((e: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((e: { error?: string }) => void) | null = null;
  stopped = false;
  constructor() {
    Heard.last = this;
  }
  start(): void {}
  stop(): void {
    this.stopped = true;
  }
  say(words: string): void {
    this.onresult?.({ resultIndex: 0, results: { length: 1, 0: { isFinal: true, 0: { transcript: words } } } });
  }
}

beforeEach(() => vi.stubGlobal("webkitSpeechRecognition", Heard));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const box = (start = "") => {
  const sent: string[] = [];
  const { result } = renderHook(() => {
    const [words, setWords] = useState(start);
    const dictation = useDictation({ words, onText: (said) => setWords((w) => (w ? `${w} ${said}` : said)), onSend: () => (sent.push(words), setWords("")) });
    return { words, ...dictation };
  });
  return { now: () => result.current, sent };
};

describe("dictating on the dashboard", () => {
  it("has no microphone where the browser has none", () => {
    vi.stubGlobal("webkitSpeechRecognition", undefined);
    expect(box().now().voice).toBeUndefined();
  });

  it("puts what it hears in the box, marked heard until the box is empty, and sends nothing by itself", () => {
    const { now, sent } = box();
    act(() => now().voice!.start());
    expect(now().voice).toMatchObject({ mic: "dictating", sendable: false, hearing: { waiting: "Listening…" } });
    act(() => Heard.last.say("Book the lab"));
    expect(now()).toMatchObject({ words: "Book the lab", heard: true });
    expect(now().voice!.hearing).toBeUndefined();
    // The cross ends the microphone and keeps the words.
    act(() => now().voice!.cancel());
    act(() => Heard.last.onend?.());
    expect(now()).toMatchObject({ words: "Book the lab", heard: true, voice: { mic: "off" } });
    expect(sent).toEqual([]);
  });

  it("sends the last phrase with the rest when Send is pressed under it", () => {
    const { now, sent } = box("Tomorrow:");
    act(() => now().voice!.more(false));
    act(() => Heard.last.say("book the lab"));
    act(() => now().voice!.send());
    expect(Heard.last.stopped).toBe(true);
    expect(sent).toEqual([]);
    act(() => {
      Heard.last.say("and tell the group");
      Heard.last.onend?.();
    });
    expect(sent).toEqual(["Tomorrow: book the lab and tell the group"]);
    expect(now().heard).toBe(false);
  });

  it("sends what it has when the recognizer never ends, and takes nothing from it after", () => {
    vi.useFakeTimers();
    const { now, sent } = box("Hello");
    act(() => now().voice!.start());
    act(() => now().voice!.send());
    act(() => vi.advanceTimersByTime(1_500));
    expect(sent).toEqual(["Hello"]);
    act(() => Heard.last.say("late"));
    expect(now().words).toBe("");
  });
});
