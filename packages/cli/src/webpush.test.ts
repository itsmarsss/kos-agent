import { describe, expect, it } from "vitest";

import { noticePush, noticeTitle } from "./webpush.js";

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

describe("what a notification opens", () => {
  it("is what the notice's button does, else the chat it is about", () => {
    const open = (over: object): string => noticePush({ text: "x", kind: "notice", ...over }).url;
    expect(open({ open: "#/settings/system/updates", place: "cron:7" })).toBe("/#/settings/system/updates");
    expect(open({ place: "cron:7" })).toBe("/#/chats/cron%3A7");
    expect(open({})).toBe("/#/chats");
  });

  it("replaces the same words about the same place, and no other", () => {
    const tag = (open: string): string => noticePush({ text: "Garden build finished", kind: "notice", open }).tag;
    expect(tag("#/builds/1")).toBe(tag("#/builds/1"));
    expect(tag("#/builds/1")).not.toBe(tag("#/builds/2"));
  });
});
