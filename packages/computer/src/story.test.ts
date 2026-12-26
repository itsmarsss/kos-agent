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

  const rig = (pieces: boolean, scrub: (t: string) => string = (t) => t) => {
    const sent: StoryParams[] = [];
    let heard = true;
    let story = "";
    const teller = new StoryTeller(() => pieces, scrub);
    const turn = {};
    const tell = (s: string, now = false): void => {
      story = s;
      teller.tell("d", turn, () => story, async (p) => (sent.push(p), heard), now);
    };
    return { sent, teller, turn, tell, deaf: (d: boolean) => void (heard = !d) };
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
    r.teller.end("d", r.turn);
    vi.advanceTimersByTime(1_000);
    expect(r.sent.at(-1)).toEqual({ story: "Once upon a time" });
  });

  /** What the device has drawn, from all it was sent. */
  const drawn = (sent: StoryParams[]): string[] => sent.reduce<string[]>((all, p) => [...all, after(all.at(-1) ?? "", p)], []);

  it("scrubs the story whole before it is cut, so a value whose start is out never gets its rest", () => {
    const KEY = "sk-live-made-up-0123456789";
    const r = rig(true, (t) => t.replaceAll(KEY, "[secret k]"));
    r.tell(`The key is ${KEY.slice(0, 12)}`);
    r.tell(`The key is ${KEY}, and`, true);
    expect(drawn(r.sent)).toEqual([`The key is ${KEY.slice(0, 12)}`, "The key is [secret k], and"]);
    expect(JSON.stringify(r.sent)).not.toContain(KEY.slice(12));
    // What it keeps is counted on what the device has: the label, not the value.
    r.tell(`The key is ${KEY}, and more`, true);
    expect(r.sent.at(-1)).toEqual({ keep: 26, more: " more" });
    // To a device from before pieces, the end of a long story is cut from the scrubbed one too: never through a value.
    const old = rig(false, (t) => t.replaceAll(KEY, "[secret k]"));
    old.tell(`${KEY}${"x".repeat(16_000 - 8)}`);
    expect(JSON.stringify(old.sent)).not.toContain(KEY.slice(-6));
  });

  it("sends the whole where a piece alone would be scrubbed into something else", () => {
    // A code is one only where no letter stands before it: in the story none is, and the line would find one in the piece.
    const r = rig(true, (t) => t.replace(/(?<![a-z])481926/gi, "[secret otp]"));
    r.tell("Part A");
    r.tell("Part A481926", true);
    expect(r.sent.at(-1)).toEqual({ story: "Part A481926" });
  });

  it("tells two turns on the same words apart", () => {
    const sent: string[] = [];
    const teller = new StoryTeller(() => true, (t) => t);
    const [one, two] = [{}, {}];
    const tell = (turn: object, story: string): void => teller.tell("d", turn, () => story, async (p) => (sent.push(JSON.stringify(p)), true), false);
    tell(one, "In the first");
    tell(two, "In the second");
    tell(one, "In the first chat");
    tell(two, "In the second chat");
    // The first's end takes nothing of the second's.
    teller.end("d", one);
    vi.advanceTimersByTime(200);
    expect(sent).toEqual(['{"story":"In the first"}', '{"story":"In the second"}', '{"keep":13,"more":" chat"}']);
  });
});
