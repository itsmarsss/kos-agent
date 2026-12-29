import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { BOX_MICS, BOX_SETTLE_MS, BOX_WIDTHS, BOX_WORDS, boxChipWords, boxNewcomers, boxRow, possibleBox, type BoxRow, type BoxState } from "./composerbox.js";

const contract = JSON.parse(readFileSync(new URL("../fixtures/composer.json", import.meta.url), "utf8")) as {
  settleMs: number;
  states: { words: string[]; working: boolean[]; mic: string[]; auto: boolean[]; width: string[] };
  rows: (BoxState & BoxRow)[];
};

const every: BoxState[] = BOX_WIDTHS.flatMap((width) =>
  BOX_MICS.flatMap((mic) => BOX_WORDS.flatMap((words) => [false, true].flatMap((working) => [false, true].map((auto) => ({ words, working, mic, auto, width }))))),
).filter(possibleBox);
const name = (s: BoxState): string => [s.width, s.mic, s.words, s.working ? "working" : "idle", s.auto ? "auto" : "ask"].join(" ");

describe("the message box's controls", () => {
  it("are the contract's in every state, and the contract has every state once", () => {
    expect(contract.states).toEqual({ words: BOX_WORDS, working: [false, true], mic: BOX_MICS, auto: [false, true], width: BOX_WIDTHS });
    expect(contract.settleMs).toBe(BOX_SETTLE_MS);
    expect(contract.rows.map(name).sort()).toEqual(every.map(name).sort());
    for (const { words, working, mic, auto, width, ...row } of contract.rows) {
      const state = { words, working, mic, auto, width };
      expect(boxRow(state), name(state)).toEqual(row);
    }
  });

  it("keep the spec's rules in the contract itself", () => {
    for (const row of contract.rows) {
      const said = name(row);
      const main = row.right.at(-1);
      const stop = row.right.indexOf("stop");
      expect(["mic", "send", "mute", "unmute"], said).toContain(main);
      // Stop only while there is something to stop, and always straight left of the main button.
      expect(stop, said).toBe(row.working ? row.right.length - 2 : -1);
      expect(row.right.includes("repeat"), said).toBe(row.mic === "dictating");
      expect(row.left[0], said).toBe(row.mic === "off" || row.mic === "none" ? "plus" : "cross");
      // No microphone, and none of its controls.
      if (row.mic === "none") expect([row.right.at(-1), row.left.length], said).toEqual(["send", row.lines === 1 && !row.auto ? 1 : 2]);
      // Hands-free, the button is the microphone's, muted or not, until the owner types.
      if (row.mic === "handsfree" || row.mic === "muted") expect(main, said).toBe(row.words === "typed" || row.words === "edited" ? "send" : row.mic === "muted" ? "unmute" : "mute");
      // Heard words left in the box have a press that sends them, whatever the microphone is at.
      expect(row.right.includes("send"), said).toBe(row.mic === "none" || row.mic === "dictating" || !(row.words === "none" || row.words === "hearing"));
      if (row.width === "tight") expect(row.left.some((c) => c === "chip" || c === "time"), said).toBe(false);
      // Auto is never on without a sign.
      if (row.auto) expect(row.left.some((c) => ["chip", "mode", "time", "bolt"].includes(c)), said).toBe(true);
      expect(row.lines === 1, said).toBe((row.width === "phone" || row.width === "tight") && row.words === "none" && (row.mic === "off" || row.mic === "none"));
    }
  });

  it("say which stand where another stood, and never a Stop come into an empty place", () => {
    const at = (over: Partial<BoxState>): BoxRow => boxRow({ words: "none", working: false, mic: "off", auto: false, width: "wide", ...over });
    expect(boxNewcomers(at({ words: "typed" }), at({}))).toEqual(["mic"]);
    expect(boxNewcomers(at({ words: "typed" }), at({ working: true }))).toEqual(["mic"]);
    expect(boxNewcomers(at({ words: "hearing", mic: "dictating" }), at({ working: true }))).toEqual(["plus", "mic", "stop"]);
    expect(boxNewcomers(at({ mic: "handsfree", auto: true }), at({ auto: true }))).toEqual(["plus", "mic"]);
    // The chip on a phone's line, just emptied, is the one that stood in the row: a tap on it counts.
    expect(boxNewcomers(at({ words: "typed", auto: true, width: "narrow" }), at({ auto: true, width: "phone" }))).toEqual(["mic"]);
    expect(boxNewcomers(at({ words: "typed", auto: true }), at({ auto: true, width: "tight" }))).toEqual(["mic"]);
    expect(boxNewcomers(at({ mic: "handsfree" }), at({ mic: "muted" }))).toEqual(["unmute"]);
    expect(boxNewcomers(at({ working: true }), at({}))).toEqual([]);
    expect(boxNewcomers(at({ auto: true }), at({ auto: true }))).toEqual([]);
  });

  it("say the fullest words first, a model's name whole or not at all, and Auto's sign to the last", () => {
    const model = { name: "Sonnet 5 with 1M context", brief: "Sonnet 5" };
    const words = (mode: Parameters<typeof boxChipWords>[0], m?: typeof model): string[] => boxChipWords(mode, 0, m).map((f) => f.words);
    expect(words({ mode: "ask" }, model)).toEqual(["Sonnet 5 with 1M context · Ask", "Sonnet 5 · Ask", "Ask"]);
    expect(words({ mode: "auto", until: 460 * 60_000 }, model)).toEqual(["Auto 7h 40m · Sonnet 5 with 1M context", "Auto 7h 40m · Sonnet 5", "Auto 7h 40m", "7h 40m"]);
    expect(words({ mode: "auto", until: "task" })).toEqual(["Auto this task", "this task"]);
    expect(words({ mode: "auto" }, { name: "Opus", brief: "Opus" })).toEqual(["Auto · Opus", "Auto"]);
  });
});
