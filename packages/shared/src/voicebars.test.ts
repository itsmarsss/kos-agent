import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { VOICE_BARS, VoiceBars, voiceLevel } from "./voicebars.js";

const { levels, runs, ...numbers } = (JSON.parse(readFileSync(new URL("../fixtures/composer.json", import.meta.url), "utf8")) as {
  bars: typeof VOICE_BARS & { levels: [number, number][]; runs: { name: string; rms: number[]; heights: number[] }[] };
}).bars;

describe("the listening bars", () => {
  it("are the contract's", () => {
    expect(numbers).toEqual(VOICE_BARS);
    for (const [rms, level] of levels) expect(voiceLevel(rms), String(rms)).toBeCloseTo(level, 3);
  });

  it.each(runs)("follow the microphone: $name", ({ rms, heights }) => {
    const bars = new VoiceBars();
    let drawn: number[] = [];
    rms.forEach((r, i) => (drawn = bars.heights(1_000 + i * VOICE_BARS.stepMs, r)));
    drawn.slice(0, heights.length).forEach((h, i) => expect(h).toBeCloseTo(heights[i]!, 2));
    expect(drawn).toHaveLength(VOICE_BARS.count);
  });

  it("move by the time that passed, however often they are drawn", () => {
    const bars = new VoiceBars();
    const first = bars.heights(0, 0.1);
    expect(bars.heights(20, 0.5)).toEqual(first);
    expect(bars.heights(3 * VOICE_BARS.stepMs, 0).slice(3)[0]).toBeCloseTo(first[0]!);
    // Out of sight for longer than they hold: nothing old is drawn as new.
    expect(bars.heights(60_000, 0).every((h) => h === VOICE_BARS.flat)).toBe(true);
  });
});
