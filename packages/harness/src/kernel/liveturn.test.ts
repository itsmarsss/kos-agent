import { describe, expect, it } from "vitest";

import type { ModelMessage } from "../models/types.js";
import { TURN_CONTEXT_HEADER, withoutTurnContext } from "./context.js";
import { afterLive, DEFAULT_LIVE_SETTINGS, limitsOf, parseLiveSettings, stepwiseNote, withReply } from "./liveturn.js";

describe("the owner's live settings", () => {
  it("are words alone and the loop's own limits until set", () => {
    expect(parseLiveSettings(undefined)).toEqual(DEFAULT_LIVE_SETTINGS);
    expect(DEFAULT_LIVE_SETTINGS.pictures).toBe("never");
  });

  it("keep what is a limit, cap it, and drop the rest", () => {
    expect(parseLiveSettings({ pictures: "changed", maxActs: 50.9, maxMinutes: 9_999, actsPerSecond: -1, maxTokens: "lots" })).toEqual({ ...DEFAULT_LIVE_SETTINGS, pictures: "changed", maxActs: 50, maxMinutes: 15 });
    // The ceilings, and a floor under the rate: a slow rate is a long wait before an act, in which the screen can change.
    expect(parseLiveSettings({ maxMinutes: 600, maxActs: 1e9, maxTokens: 1e12, actsPerSecond: 500, pausedMinutes: 1e6 })).toMatchObject({ maxMinutes: 15, maxActs: 500, maxTokens: 1_000_000, actsPerSecond: 5, pausedMinutes: 30 });
    expect(parseLiveSettings({ actsPerSecond: 0.01 }).actsPerSecond).toBe(1);
    expect(limitsOf(parseLiveSettings({ pausedMinutes: 2 }))).toMatchObject({ maxPausedMs: 120_000 });
    expect(parseLiveSettings({ pictures: "always" }).pictures).toBe("never");
    expect(limitsOf(parseLiveSettings({ maxMinutes: 2, stallSeconds: 5 }))).toMatchObject({ maxMs: 120_000, stallMs: 5_000 });
  });
});

describe("a stepwise turn after a live session", () => {
  const opening: ModelMessage = { role: "user", content: [{ type: "text", text: "book the room" }] };
  const note = stepwiseNote("the live session failed", 1);

  it("is told what happened where it is sent and not kept, when nothing was done", () => {
    const sent = afterLive([opening], [], stepwiseNote("no live model route is set", 0));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.content[0]).toMatchObject({ type: "text", text: expect.stringContaining(TURN_CONTEXT_HEADER) as string });
    expect(withoutTurnContext(sent)).toEqual([opening]);
    expect(afterLive("book the room", [], note)[0]!.content.at(-1)).toEqual({ type: "text", text: "book the room" });
  });

  it("is told on the last step's result, after steps were taken", () => {
    const done: ModelMessage[] = [
      { role: "assistant", content: [{ type: "tool_use", id: "a", name: "computer.act", input: {} }] },
      { role: "user", content: [{ type: "tool_result", toolUseId: "a", content: "Done: Clicked.", isError: false }] },
    ];
    const sent = afterLive([opening], done, note);
    expect(sent).toHaveLength(3);
    expect(sent[2]!.content).toEqual([{ type: "tool_result", toolUseId: "a", content: `Done: Clicked.\n\n${note}`, isError: false }]);
    // What was passed in is left as it was.
    expect(done[1]!.content[0]).toMatchObject({ content: "Done: Clicked." });
  });

  it("opens its reply with the line that says so, in what the chat keeps too", () => {
    const result = { messages: [opening, { role: "assistant" as const, content: [{ type: "text" as const, text: "Booked." }] }], finalText: "Booked.", iterations: 1, stopReason: "end_turn" as const, exhausted: false };
    const lined = withReply(result, "Not live: x.\n\nBooked.");
    expect(lined.finalText).toBe("Not live: x.\n\nBooked.");
    expect(lined.messages.at(-1)!.content).toEqual([{ type: "text", text: "Not live: x.\n\nBooked." }]);
    expect(withReply({ ...result, messages: [opening] }, "Only the line.").messages).toHaveLength(2);
  });
});
