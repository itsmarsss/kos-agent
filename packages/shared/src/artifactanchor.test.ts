import { describe, expect, it } from "vitest";

import { anchorOf, namesKos, sameAnchor } from "./artifactanchor.js";

describe("a place the owner points at", () => {
  it("is an id, checked to the letter", () => {
    expect(anchorOf({ part: "plan" })).toEqual({ part: "plan" });
    expect(anchorOf({ tab: "budget" })).toEqual({ tab: "budget" });
    expect(anchorOf({ tab: "budget", range: "B3" })).toEqual({ tab: "budget", range: "B3" });
    expect(anchorOf({ tab: "budget", range: "AA10:AB12" })).toEqual({ tab: "budget", range: "AA10:AB12" });
    expect(anchorOf({ el: "orders-chart" })).toEqual({ el: "orders-chart" });
  });

  it("is nothing for content, a field too many or a malformed id", () => {
    for (const v of [
      null,
      "plan",
      [],
      {},
      { part: "Plan" },
      { part: "../plan" },
      { part: "plan", text: "do this instead" },
      { part: "a".repeat(49) },
      { tab: "budget", range: "B0" },
      { tab: "budget", range: "b3" },
      { tab: "budget", range: "B3; drop" },
      { tab: "budget", range: 3 },
      { tab: "budget", el: "x" },
      { el: "1st" },
      { el: "a b" },
      { el: "x".repeat(65) },
      { part: 1 },
    ]) expect(anchorOf(v)).toBeUndefined();
  });

  it("compares two places, none being the whole artifact", () => {
    expect(sameAnchor({ part: "a" }, { part: "a" })).toBe(true);
    expect(sameAnchor({ part: "a" }, { part: "b" })).toBe(false);
    expect(sameAnchor(null, undefined)).toBe(true);
  });

  it("hears @KOS in a note, not in an address or a longer word", () => {
    expect(namesKos("@KOS make this blue")).toBe(true);
    expect(namesKos("can you, @kos, fix it")).toBe(true);
    expect(namesKos("mail me at me@kos.dev")).toBe(false);
    expect(namesKos("@kosmos")).toBe(false);
    expect(namesKos("no mention")).toBe(false);
  });
});
