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

  it("is settled once it has changed and held still for the least time", () => {
    const still = new Stillness("working", 600);
    still.read("done", 500);
    expect(still.settled(500)).toBe(false);
    still.read("done", 1000);
    expect(still.settled(1000)).toBe(false);
    still.read("done", 1500);
    expect(still.settled(1500)).toBe(true);
  });

  it("gives a screen that moves in steps twice its longest step before calling it still", () => {
    // A count that ticks every two seconds is still between ticks, and not done.
    const still = new Stillness("0%", 2000);
    still.read("10%", 500);
    for (const at of [1000, 1500, 2000]) {
      still.read("10%", at);
      expect(still.settled(at), String(at)).toBe(false);
    }
    still.read("20%", 2500);
    for (const at of [3000, 3500, 4000, 4500, 5000, 5500, 6000]) {
      still.read("20%", at);
      expect(still.settled(at), String(at)).toBe(false);
    }
    still.read("20%", 6500);
    expect(still.settled(6500)).toBe(true);
  });
});
