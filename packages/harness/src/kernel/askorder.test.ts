import { describe, expect, it } from "vitest";

import { askOrder, askRaised, callOrder } from "./caller.js";

describe("the order a yes is matched by", () => {
  it("is a count, each later than the last, whatever the clock says", () => {
    const a = callOrder();
    const b = callOrder();
    expect(b).toBeGreaterThan(a);
  });

  it("places an ask where it was raised, between the calls read before and after it", () => {
    const before = callOrder();
    askRaised(9_001);
    const after = callOrder();
    expect(askOrder(9_001)).toBeGreaterThan(before);
    expect(askOrder(9_001)).toBeLessThan(after);
  });

  it("places a copy asked again where the first ask was raised, and a copy of that copy too: its card is the first one's", () => {
    askRaised(9_002);
    const first = askOrder(9_002);
    callOrder();
    expect(askOrder(9_003, 9_002)).toBe(first);
    expect(askOrder(9_004, 9_003)).toBe(first);
  });

  it("places an ask this run of the host never raised before everything", () => {
    expect(askOrder(9_999)).toBe(0);
    expect(askOrder(9_998, 9_997)).toBe(0);
  });
});
