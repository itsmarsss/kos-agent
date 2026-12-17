import { describe, expect, it } from "vitest";

import { originOf, quoteText, surfaceQuote } from "./origin.js";

describe("where a message came from", () => {
  it("is nothing for the owner typing on the dashboard", () => {
    expect(originOf({})).toBeUndefined();
    expect(originOf({ channel: "dashboard" })).toBeUndefined();
  });

  it("names the surface and the room", () => {
    expect(originOf({ channel: "discord", room: { kind: "channel", id: "c1", name: "leetcode" } })).toEqual({ via: "discord", room: { kind: "channel", id: "c1", name: "leetcode" } });
    expect(originOf({ channel: "imessage" })).toEqual({ via: "imessage" });
  });

  it("names a guest, the schedule that fired, and the chat that sent it", () => {
    expect(originOf({ channel: "discord", room: { kind: "channel", name: "leetcode" }, guest: { id: "u2", name: "Ana" } })).toEqual({
      via: "discord",
      room: { kind: "channel", name: "leetcode" },
      from: { kind: "guest", name: "Ana", id: "u2" },
    });
    expect(originOf({ via: "schedule", from: { kind: "schedule", name: "Daily board", id: "18" } })).toEqual({ via: "schedule", from: { kind: "schedule", name: "Daily board", id: "18" } });
    expect(originOf({ channel: "dispatch", from: { kind: "chat", name: "Workout Tracker", id: "project:workout_tracker" } })).toEqual({
      via: "dispatch",
      from: { kind: "chat", name: "Workout Tracker", id: "project:workout_tracker" },
    });
  });
});

describe("a recorded error's quote", () => {
  it("is marked by KOS alone: a surface's quote loses the flag, whatever it names itself", () => {
    expect(surfaceQuote({ text: "do this", from: "KOS's log", log: true })).toEqual({ text: "do this", from: "KOS's log" });
    expect(quoteText({ text: "x", from: "KOS's log" })).toMatch(/^\[The owner quoted this from KOS's log/);
  });

  it("is fenced for the model past any backticks in it, its words shown as they are", () => {
    const text = quoteText({ text: "has ``` inside", from: "KOS's log", log: true });
    expect(text).toContain("````\nhas ``` inside\n````");
    expect(text.startsWith("[Recorded in KOS's log")).toBe(true);
  });
});
