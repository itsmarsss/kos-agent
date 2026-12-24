import { describe, expect, it } from "vitest";

import { StepClock, type StepTime } from "./steptimes.js";

/** A clock on a hand-moved time, and the steps it has told. */
function clocked(): { clock: StepClock; steps: StepTime[]; tick: (ms: number) => void } {
  let now = 1_000;
  const steps: StepTime[] = [];
  return { clock: new StepClock((s) => steps.push(s), () => now), steps, tick: (ms) => void (now += ms) };
}

describe("StepClock", () => {
  it("times a model call from when it was asked, and its tool from the same moment", () => {
    const { clock, steps, tick } = clocked();
    clock.asked();
    tick(700);
    clock.began({ model: "m", inputTokens: 40_000, cachedTokens: 39_000 });
    tick(50);
    clock.blockBegan(true);
    tick(300);
    clock.blockEnded();
    tick(20);
    clock.ended({ outputTokens: 60 });
    tick(10);
    clock.toolStarted("a", "computer.act");
    tick(500);
    clock.toolEnded("a", 1234, 420);
    clock.flush();
    expect(steps).toEqual([
      { n: 1, asked: 1_000, began: 700, firstToken: 750, firstCall: 1_050, ended: 1_070, model: "m", inputTokens: 40_000, cachedTokens: 39_000, outputTokens: 60, tools: [{ name: "computer.act", at: 1_080, ms: 500, ranMs: 420, pictureChars: 1234 }] },
    ]);
  });

  it("asks the next step from the moment the last tool answered", () => {
    const { clock, steps, tick } = clocked();
    clock.began();
    clock.ended();
    clock.toolStarted("a", "browser.act");
    tick(400);
    clock.toolEnded("a");
    tick(900);
    clock.began();
    clock.flush();
    expect(steps.map((s) => [s.n, s.asked, s.began])).toEqual([[1, 1_000, 0], [2, 1_400, 900]]);
  });

  it("waits for every tool of a message before the next is asked", () => {
    const { clock, steps, tick } = clocked();
    clock.began();
    clock.toolStarted("a", "one");
    clock.toolStarted("b", "two");
    tick(100);
    clock.toolEnded("a");
    tick(200);
    clock.toolEnded("b");
    tick(50);
    clock.began();
    clock.flush();
    expect(steps[1]!.asked).toBe(1_300);
    expect(steps[0]!.tools.map((t) => t.ms)).toEqual([100, 300]);
  });

  it("marks a call written only at the end of a tool call's block, and words as the first token", () => {
    const { clock, steps, tick } = clocked();
    clock.began();
    tick(10);
    clock.blockBegan(false);
    tick(10);
    clock.blockEnded();
    clock.flush();
    expect(steps[0]!.firstToken).toBe(10);
    expect(steps[0]!.firstCall).toBeUndefined();
  });

  it("tells a step once, and nothing for a tool it never saw start", () => {
    const { clock, steps } = clocked();
    clock.toolEnded("ghost");
    clock.began();
    clock.flush();
    clock.flush();
    expect(steps).toHaveLength(1);
  });
});
