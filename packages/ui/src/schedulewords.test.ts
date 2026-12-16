import { describe, expect, it } from "vitest";

import { jobTitle, lastRunWords } from "./schedulewords.js";

describe("schedule words", () => {
  it("names a schedule by the one name it goes by, and says when it last ran", () => {
    expect([jobTitle("kos.memory"), jobTitle("kos.dream"), jobTitle("blob.plant-watcher"), jobTitle("Morning brief")]).toEqual(["Memory: Read", "Memory: Tidy", "Plant watcher", "Morning brief"]);
    const now = 1_000_000_000_000;
    expect(lastRunWords(now - 6 * 3_600_000, now)).toBe("6h ago");
    expect(lastRunWords(null, now)).toBe("Never run");
  });
});
