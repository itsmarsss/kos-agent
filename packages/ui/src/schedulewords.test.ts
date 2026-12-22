import { clockWords, momentWords } from "@kos/shared";
import { describe, expect, it } from "vitest";

import { jobTitle, lastRunWords, nextRunWords } from "./schedulewords.js";

describe("schedule words", () => {
  it("names a schedule by the one name it goes by, and says when it last ran", () => {
    expect([jobTitle("kos.memory"), jobTitle("kos.dream"), jobTitle("blob.plant-watcher"), jobTitle("Morning brief")]).toEqual(["Memory: Read", "Memory: Tidy", "Plant watcher", "Morning brief"]);
    const now = 1_000_000_000_000;
    expect(lastRunWords(now - 6 * 3_600_000, now)).toBe("6h ago");
    expect(lastRunWords(null, now)).toBe("Never run");
  });

  it("says when a schedule runs next as words for a row's line: at a time today, tomorrow, a weekday, a date", () => {
    const now = new Date(2026, 11, 21, 9, 0).getTime();
    const at = (d: number, h: number): number => new Date(2026, 11, d, h, 0).getTime();
    expect(nextRunWords(at(21, 18), now)).toBe(`Next at ${clockWords(at(21, 18))}`);
    expect(nextRunWords(at(22, 7), now)).toBe(`Next ${momentWords(at(22, 7), now).replace(/^./, (c) => c.toLowerCase())}`);
    expect(nextRunWords(at(24, 9), now)).toBe(`Next ${momentWords(at(24, 9), now)}`);
    expect(nextRunWords(at(30, 9), now)).toBe(`Next ${momentWords(at(30, 9), now)}`);
  });
});
