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

  it("is settled once it has changed once and held still for the least time", () => {
    const still = new Stillness("working", 600);
    still.read("done", 500);
    expect(still.settled(500)).toBe(false);
    still.read("done", 1000);
    expect(still.settled(1000)).toBe(false);
    still.read("done", 1500);
    expect(still.settled(1500)).toBe(true);
  });

  it("is never settled once it has changed twice: a beat is not an end", () => {
    // A count that ticks every five seconds, waited on for thirty: still between ticks, and not done.
    const still = new Stillness("0%", 10_000);
    for (let at = 500; at <= 30_000; at += 500) {
      still.read(`${Math.floor(at / 5000) * 10}%`, at);
      expect(still.settled(at), String(at)).toBe(false);
    }
    // Nor when it stops: the last tick of a count looks like any other.
    for (let at = 30_500; at <= 60_000; at += 500) expect(still.settled(at)).toBe(false);
  });
});
