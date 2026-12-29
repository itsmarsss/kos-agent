import { describe, expect, it } from "vitest";

import { due, Look, LOOKS, REST_MS, type Handed } from "./look.js";

describe("what a job's run is handed", () => {
  it("is a thing for a few runs, then again once it rested, for as long as it is there", () => {
    let handed: Handed = {};
    let now = 1_000;
    for (let i = 0; i < LOOKS; i++) {
      const look = new Look(handed, now, true);
      expect(look.due("a")).toBe(true);
      look.hand(["a"]);
      expect(look.due("a")).toBe(false);
      handed = look.after(["a", "b"], now);
    }
    // Never handed over, so never counted.
    expect(handed).toEqual({ a: { times: LOOKS, at: now } });
    expect([due(handed, "a", now), due(handed, "b", now)]).toEqual([false, true]);
    now += REST_MS;
    expect(due(handed, "a", now)).toBe(true);
    expect(new Look(handed, now, true).after(["b"], now)).toEqual({});
  });
});
