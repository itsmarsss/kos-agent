import { describe, expect, it } from "vitest";

import { Stillness } from "./stillness.js";

describe("a screen waited on", () => {
  it("is never settled while it has not changed", () => {
    const still = new Stillness("a", 600);
    for (const at of [500, 1000, 60_000]) {
      still.read("a", at);
      expect(still.settled(at)).toBe(false);
    }
  });

  it("is settled once it has changed and held still for the least time, in however many quick steps it changed", () => {
    const still = new Stillness("working", 600);
    still.read("done", 500);
    expect(still.settled(500)).toBe(false);
    still.read("done", 1000);
    expect(still.settled(1000)).toBe(false);
    still.read("done", 1500);
    expect(still.settled(1500)).toBe(true);
    // The keyboard leaves a button, then the result is drawn half a second on: two changes, and then stillness.
    const steps = new Stillness("pressed", 1667);
    steps.read("working", 0);
    steps.read("result", 500);
    for (const at of [1000, 1500, 2000]) expect(steps.settled(at), String(at)).toBe(false);
    expect(steps.settled(2500)).toBe(true);
  });

  it("is never settled while it keeps a beat: stillness between two ticks is not an end", () => {
    // A count that ticks every five seconds, waited on for thirty (the least is a third of that).
    const still = new Stillness("0%", 10_000);
    for (let at = 500; at <= 30_000; at += 500) {
      still.read(`${Math.floor(at / 5000) * 10}%`, at);
      expect(still.settled(at), String(at)).toBe(false);
    }
    // Once the beat stops it takes twice the beat, and no less than the least, to say so.
    expect(still.settled(39_500)).toBe(false);
    expect(still.settled(40_000)).toBe(true);
  });
});
