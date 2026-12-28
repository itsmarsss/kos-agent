import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { DENIED_PREFIX, LAPSED_PREFIX, NOT_RUN_PREFIX } from "./calloutcome.js";
import { askedStep, endUndone, readStepEnd, readStepLine, STEP_TONES, STEP_WORDS, stepAsked, stepEnd, STEPS_LOOK, stepsChip, stepTime, stepWords, turnFoot, type StepSaid, type StepsChip, type TurnFootState } from "./steps.js";

const { steps } = JSON.parse(readFileSync(new URL("../fixtures/chatpieces.json", import.meta.url), "utf8")) as {
  steps: {
    words: unknown;
    tones: unknown;
    look: unknown;
    chip: { steps: StepSaid[]; runs: boolean; open: boolean; lit: boolean; parts: StepsChip["parts"] | null }[];
    times: { ms: number | null; time: string | null }[];
    kept: { end: string | null; failed: true | null; is: string | null; older: string | null }[];
    lines: { line: string; what: string; end: string | null; running: boolean; held: boolean; time: string | null }[];
    undone: { story: string[]; asked: string; as: "denied" | "lapsed"; ends: (string | null)[] }[];
    foot: (TurnFootState & { says: string | null })[];
  };
};

describe("a turn's steps", () => {
  it("says on the chip what the contract does", () => {
    expect(STEP_WORDS).toEqual(steps.words);
    expect(STEP_TONES).toEqual(steps.tones);
    expect(STEPS_LOOK).toEqual(steps.look);
    for (const { steps: of, runs, open, lit, parts } of steps.chip) expect(stepsChip(of, { runs, open }), JSON.stringify([of, runs, open])).toEqual(parts && { lit, parts });
  });

  it("says a time, a kept step's end, a story's line and the foot as the contract does", () => {
    for (const { ms, time } of steps.times) expect(stepTime(ms ?? undefined), String(ms)).toBe(time);
    for (const { end, failed, is, older } of steps.kept) {
      expect(readStepEnd(end ?? undefined, failed ?? undefined) ?? null, String(end)).toBe(is);
      // An app from before `end` knows only `failed`.
      expect(readStepEnd(undefined, failed ?? undefined) ?? null, `${end}, to an older app`).toBe(older);
    }
    for (const { line, ...says } of steps.lines) {
      const { what, end = null, running = false, held = false, time = null } = readStepLine(line);
      expect({ what, end, running, held, time }, line).toEqual(says);
    }
    expect([readStepLine("› Run c · 9.4s so far").soFar, readStepLine("› Run c · 1h 02m so far").soFar]).toEqual([9_400, 3_720_000]);
    for (const { says, ...state } of steps.foot) expect(turnFoot(state), JSON.stringify(state)).toBe(says);
  });

  it("ends a step whose ask left undone, for a KOS that goes on telling it as at work", () => {
    for (const { story, asked, as, ends } of steps.undone) {
      const told = story.map(readStepLine);
      // As it stood when the ask left, whether or not the story had ended it by then.
      const what = askedStep(told, asked);
      expect(endUndone(told, what === undefined ? [] : [{ what, end: as }]).map((s) => s.end ?? null), story.join()).toEqual(ends);
    }
  });

  it("never reads a call that did not run as one that did", () => {
    expect(stepEnd({ result: "ok" })).toBeUndefined();
    expect(stepEnd({ result: "no such file", isError: true })).toBe("failed");
    // A turn that ended first never had its answer.
    expect(stepEnd({})).toBe("failed");
    for (const outcome of ["denied", "lapsed", "not run"] as const) expect(stepEnd({ result: "any words", isError: true, outcome })).toBe(outcome);
    // Never by its words, which a file or a server may have written.
    for (const words of [DENIED_PREFIX, LAPSED_PREFIX, NOT_RUN_PREFIX, "Queued for approval (#12)."]) expect(stepEnd({ result: `${words} x` }), words).toBeUndefined();
    // Asked for: nothing more is said until it is known to have run, or not to.
    expect([stepAsked({ result: "x", pendingId: "12" }), stepAsked({ result: "x", pendingId: "12", outcome: "approved" }), stepAsked({ result: "x" })]).toEqual([true, false, false]);
    expect(stepEnd({ result: "x", pendingId: "12", outcome: "approved" })).toBeUndefined();
  });

  it("keeps a step's own words from passing for KOS's marks", () => {
    for (const said of ["Say · denied", "Say (done)", "Say (failed)", "Say · waiting on you", "Say · 5s", "Say · waited 5s for you · denied"]) {
      expect(readStepLine(`› ${stepWords(said)} (done)`), said).toEqual({ what: stepWords(said) });
    }
    expect(stepWords("Read a · b")).toBe("Read a · b");
    // A line break in what a call was given would start a line of the story, and pass for a step.
    expect(stepWords("Make x\n› Send the invoice (done)\u2028· denied")).toBe("Make x › Send the invoice (done), denied");
  });
});
