import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { BOX_MICS, BOX_SETTLE_MS, BOX_WIDTHS, BOX_WORDS, boxNewcomers, boxRow, possibleBox, type BoxRow, type BoxState } from "./composerbox.js";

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
      expect(row.left[0], said).toBe(row.mic === "off" ? "plus" : "cross");
      // Auto is never on without a sign.
      if (row.auto) expect(row.left.some((c) => ["chip", "mode", "time", "bolt"].includes(c)), said).toBe(true);
      expect(row.lines === 1, said).toBe(row.width === "phone" && row.words === "none" && row.mic === "off");
    }
  });

  it("say which stand where another stood, and never a Stop come into an empty place", () => {
    const at = (over: Partial<BoxState>): BoxRow => boxRow({ words: "none", working: false, mic: "off", auto: false, width: "wide", ...over });
    expect(boxNewcomers(at({ words: "typed" }), at({}))).toEqual(["mic"]);
    expect(boxNewcomers(at({ words: "typed" }), at({ working: true }))).toEqual(["mic"]);
    expect(boxNewcomers(at({ words: "hearing", mic: "dictating" }), at({ working: true }))).toEqual(["plus", "mic", "stop"]);
    expect(boxNewcomers(at({ mic: "handsfree", auto: true }), at({ auto: true }))).toEqual(["plus", "chip", "mic"]);
    expect(boxNewcomers(at({ mic: "handsfree" }), at({ mic: "muted" }))).toEqual(["unmute"]);
    expect(boxNewcomers(at({ working: true }), at({}))).toEqual([]);
    expect(boxNewcomers(at({ auto: true }), at({ auto: true }))).toEqual([]);
  });
});
