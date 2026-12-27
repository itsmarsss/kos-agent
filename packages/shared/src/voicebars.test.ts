import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { VOICE_BARS, VoiceBars } from "./voicebars.js";

const { speech, runs, ...numbers } = (JSON.parse(readFileSync(new URL("../fixtures/composer.json", import.meta.url), "utf8")) as {
  bars: typeof VOICE_BARS & {
    speech: { perSecond: number[]; sizes: number[]; loud: Record<string, number> };
    runs: { name: string; rms: number[]; heights: number[] }[];
  };
}).bars;

const { count, stepMs, flat, tall } = VOICE_BARS;

/** Steady speech as a microphone hears it: `perSecond` syllables, each swelling and dying away. */
function spoken(perSecond: number, loud: number, step: number): number {
  const at = (step * stepMs * perSecond) / 1000;
  return loud * speech.sizes[Math.floor(at) % speech.sizes.length]! * Math.sin(Math.PI * (at % 1)) ** 1.5;
}

/** The rows drawn over `rms`, a step each, as shares of a full bar. */
function rows(rms: number[]): number[][] {
  const bars = new VoiceBars();
  return rms.map((r, i) => bars.heights(1_000 + i * stepMs, r).map((h) => (h - flat) / (tall - flat)));
}

describe("the listening bars", () => {
  it("are the contract's", () => expect(numbers).toMatchObject(VOICE_BARS));

  it.each(runs)("follow the microphone: $name", ({ rms, heights }) => {
    const drawn = rows(rms).at(-1)!.map((s) => flat + (tall - flat) * s);
    expect(drawn).toHaveLength(count);
    drawn.forEach((h, i) => expect(h).toBeCloseTo(heights[i]!, 2));
  });

  const speakers = speech.perSecond.flatMap((rate) => Object.entries(speech.loud).map(([name, loud]) => ({ rate, name, loud })));
  it.each(speakers)("show the syllables of $name speech, $rate a second", ({ rate, loud }) => {
    const steady = rows(Array.from({ length: 200 }, (_, i) => spoken(rate, loud, i))).slice(count);
    for (const row of steady) {
      expect(row.filter((s) => s > 0.8).length).toBeLessThanOrEqual(count / 2);
      // Never a block, however few of them there is room for: a tall bar has a short one within a syllable of it.
      for (let i = 0; i + 5 <= count; i++) expect(Math.min(...row.slice(i, i + 5))).toBeLessThan(0.6);
      expect(row.slice(1).filter((s, i) => Math.abs(s - row[i]!) > 0.05).length).toBeGreaterThanOrEqual(count * 0.4);
      expect(Math.min(...row)).toBeLessThan(0.35);
    }
    const all = steady.flat();
    const mean = all.reduce((sum, s) => sum + s, 0) / all.length;
    expect(mean).toBeGreaterThan(0.3);
    expect(mean).toBeLessThan(0.65);
    expect(Math.max(...all)).toBeGreaterThan(0.8);
  });

  it("lie flat in a room's own noise, however long it is listened to", () => {
    for (const noise of [0, 0.001, 0.003, 0.005]) {
      const drawn = rows(Array.from({ length: 600 }, (_, i) => noise * (1 + 0.2 * Math.sin(i * 2.4))));
      expect(Math.max(...drawn.flat()), String(noise)).toBeLessThan(0.1);
    }
  });

  it("move by the time that passed, however often they are drawn", () => {
    const bars = new VoiceBars();
    const first = bars.heights(0, 0.1);
    expect(bars.heights(20, 0.5)).toEqual(first);
    expect(bars.heights(3 * stepMs, 0).slice(3)[0]).toBeCloseTo(first[0]!);
    // Out of sight for longer than they hold: nothing old is drawn as new.
    expect(bars.heights(60_000, 0).every((h) => h === flat)).toBe(true);
    // The clock set back: they go on from there.
    bars.heights(10_000, 0.1);
    expect(bars.heights(10_000 + stepMs, 0.1)[0]).toBeGreaterThan(flat);
  });
});
