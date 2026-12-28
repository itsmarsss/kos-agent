import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { GiveBacks } from "./givebacks.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("writes a note once, unless the words are back in a box in time", () => {
  const written: string[] = [];
  const backs = new GiveBacks(1000);
  const [taken, late, open] = ["taken", "late", "open"].map((name) => backs.hold(() => written.push(name)));
  backs.took(taken!);
  vi.advanceTimersByTime(999);
  expect(written).toEqual([]);
  backs.took(open!);
  vi.advanceTimersByTime(1);
  expect(written).toEqual(["late"]);
  // Said too late, or twice, it changes nothing.
  backs.took(late!);
  backs.hold(() => written.push("held"));
  backs.flush();
  backs.flush();
  vi.advanceTimersByTime(5000);
  expect(written).toEqual(["late", "held"]);
});
