import { describe, expect, it } from "vitest";

import { decidedWords, refusedWords, saidByThread } from "./decidedwords.js";

describe("what a decision's toast says", () => {
  const plain = { remember: false, kept: false, held: false };
  it("names the ask by what it asked, never its number", () => {
    expect(decidedWords(false, "Fetch the status page", plain)).toBe("Denied: Fetch the status page");
    expect(decidedWords(true, "Run: ls", plain)).toBe("Approved: Run: ls");
  });
  it("says what was remembered, and when the chat still waits", () => {
    expect(decidedWords(true, "Run: ls", { remember: true, kept: true, held: false })).toBe("Approved: Run: ls, and remembered");
    expect(decidedWords(true, "Run: ls", { remember: true, kept: false, held: true })).toBe("Approved: Run: ls; nothing to remember for this one. The chat waits on another ask");
  });
});

describe("a decision the host refused", () => {
  it("says it was not done and how the ask stands now, never that it was", () => {
    const at = Date.now() - 60_000;
    expect(refusedWords(true, "Post the menu", { status: "denied", decidedVia: "discord", decidedAt: at, requestedAt: at - 60_000 }, "no pending action #4")).toMatchObject({ title: "Not approved: Post the menu", description: expect.stringMatching(/^Denied on Discord/) });
    expect(refusedWords(true, "Post the menu", { status: "expired", decidedVia: "timeout", decidedAt: at, requestedAt: at - 30 * 60_000 }, "#4 lapsed")).toMatchObject({ description: "Lapsed: nobody decided in 30 minutes" });
    expect(refusedWords(false, "x", undefined, "The kill switch is thrown")).toEqual({ title: "Not denied: x", description: "The kill switch is thrown" });
  });

  it("leaves a decision to the thread it was made in, but not that it kept nothing or that the chat waits on another ask", () => {
    expect([saidByThread({ remember: false, kept: false, held: false }), saidByThread({ remember: true, kept: true, held: false }), saidByThread({ remember: true, kept: false, held: false }), saidByThread({ remember: false, kept: false, held: true })]).toEqual([true, true, false, false]);
  });
});
