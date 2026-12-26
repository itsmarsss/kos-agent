import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pieceOf, StoryTeller, type StoryParams } from "./story.js";

const after = (has: string, p: StoryParams): string => ("story" in p ? p.story : [...has].slice(0, p.keep).join("") + p.more);

describe("a story in pieces", () => {
  it.each([
    ["words that follow", "Once", "Once upon"],
    ["a step that ended", "Look.\n› List x · 2s so far", "Look.\n› List x (done)\nThree."],
    ["characters of more than one unit, two sharing their first half", "a 🎉 and 😀", "a 🎉 and 😁!"],
    ["nothing kept", "-# waiting", "Once"],
    ["a story cut short", "Once upon", "Once"],
  ])("turns what a device has into what it should have: %s", (_what, has, story) => {
    const p = pieceOf(has, story);
    expect(after(has, p)).toBe(story);
    expect(p.more).not.toMatch(/^[\uDC00-\uDFFF]/);
  });
});

describe("telling a story to a device", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const rig = (pieces: boolean) => {
    const sent: StoryParams[] = [];
    let heard = true;
    let story = "";
    const teller = new StoryTeller(() => pieces);
    const tell = (s: string, now = false): void => {
      story = s;
      teller.tell("d", "go", () => story, async (p) => (sent.push(p), heard), now);
    };
    return { sent, teller, tell, deaf: (d: boolean) => void (heard = !d) };
  };

  it("sends the first words at once, then what is new every so often, and a step without waiting", () => {
    const r = rig(true);
    r.tell("Once");
    r.tell("Once upon");
    r.tell("Once upon a time");
    expect(r.sent).toEqual([{ story: "Once" }]);
    vi.advanceTimersByTime(200);
    expect(r.sent.slice(1)).toEqual([{ keep: 4, more: " upon a time" }]);
    r.tell("Once upon a time\n› Look", true);
    expect(r.sent.at(-1)).toEqual({ keep: 16, more: "\n› Look" });
    vi.advanceTimersByTime(1_000);
    expect(r.sent).toHaveLength(3);
  });

  it("sends the whole to a device from before pieces, less often, and the end of a long one", () => {
    const r = rig(false);
    r.tell("Once");
    r.tell("Once upon");
    vi.advanceTimersByTime(1_000);
    expect(r.sent).toEqual([{ story: "Once" }]);
    vi.advanceTimersByTime(200);
    expect(r.sent.at(-1)).toEqual({ story: "Once upon" });
    r.tell("x".repeat(20_000), true);
    expect(r.sent.at(-1)).toEqual({ story: `…${"x".repeat(16_000)}` });
  });

  it("sends the whole again once what the device has is not known, and nothing after the end", async () => {
    const r = rig(true);
    r.tell("Once");
    r.teller.forget("d");
    r.tell("Once upon", true);
    expect(r.sent.at(-1)).toEqual({ story: "Once upon" });
    r.deaf(true);
    r.tell("Once upon a", true);
    await vi.advanceTimersByTimeAsync(0);
    r.tell("Once upon a time");
    r.deaf(false);
    vi.advanceTimersByTime(200);
    expect(r.sent.at(-1)).toEqual({ story: "Once upon a time" });
    r.tell("Once upon a time there");
    r.teller.end("d", "go");
    vi.advanceTimersByTime(1_000);
    expect(r.sent.at(-1)).toEqual({ story: "Once upon a time" });
  });
});
