import { describe, expect, it } from "vitest";

import { noticeTitle } from "./webpush.js";

describe("a notification's title", () => {
  it("names who wrote it, and never says KOS for words a turn wrote after reading outside text", () => {
    expect(noticeTitle({ text: "x", kind: "notice" })).toBe("KOS");
    expect(noticeTitle({ text: "x", kind: "notice", from: "Garden" })).toBe("Garden");
    expect(noticeTitle({ text: "x", kind: "notice", from: "Research", outside: true })).toBe("Research says");
    expect(noticeTitle({ text: "x", kind: "notice", outside: true })).toBe("A chat says");
    expect(noticeTitle({ text: "x", kind: "notice", from: "KOS", outside: true })).toBe("A chat says");
    expect(noticeTitle({ text: "x", kind: "reminder", outside: true })).toBe("A reminder says");
    expect(noticeTitle({ text: "x", kind: "reminder" })).toBe("Reminder");
  });
});
