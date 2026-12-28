import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { APPROVED_PREFIX, DENIED_PREFIX, LAPSED_PREFIX, NOT_RUN_PREFIX } from "./calloutcome.js";
import { readStepEnd, readStepLine, STEP_WORDS, stepEnd, STEPS_LOOK, stepsChip, stepTime, stepWords, turnFoot, type StepSaid, type StepsChip, type TurnFootState } from "./steps.js";

const { steps } = JSON.parse(readFileSync(new URL("../fixtures/chatpieces.json", import.meta.url), "utf8")) as {
  steps: {
    words: unknown;
    look: unknown;
    chip: { steps: StepSaid[]; runs: boolean; open: boolean; lit: boolean; parts: StepsChip["parts"] | null }[];
    times: { ms: number | null; time: string | null }[];
    kept: { end: string | null; failed: true | null; is: string | null }[];
    lines: { line: string; what: string; end: string | null; running: boolean; held: boolean; time: string | null }[];
    foot: (TurnFootState & { says: string | null })[];
  };
};

describe("a turn's steps", () => {
  it("says on the chip what the contract does", () => {
    expect(STEP_WORDS).toEqual(steps.words);
    expect(STEPS_LOOK).toEqual(steps.look);
    for (const { steps: of, runs, open, lit, parts } of steps.chip) expect(stepsChip(of, { runs, open }), JSON.stringify([of, runs, open])).toEqual(parts && { lit, parts });
  });

  it("says a time, a kept step's end, a story's line and the foot as the contract does", () => {
    for (const { ms, time } of steps.times) expect(stepTime(ms ?? undefined), String(ms)).toBe(time);
    for (const { end, failed, is } of steps.kept) expect(readStepEnd(end ?? undefined, failed ?? undefined) ?? null, String(end)).toBe(is);
    for (const { line, ...says } of steps.lines) {
      const { what, end = null, running = false, held = false, time = null } = readStepLine(line);
      expect({ what, end, running, held, time }, line).toEqual(says);
    }
    expect([readStepLine("› Run c · 9.4s so far").soFar, readStepLine("› Run c · 1h 02m so far").soFar]).toEqual([9_400, 3_720_000]);
    for (const { says, ...state } of steps.foot) expect(turnFoot(state), JSON.stringify(state)).toBe(says);
  });

  it("never reads a call that did not run as one that did", () => {
    expect(stepEnd({ result: "ok" })).toBeUndefined();
    expect(stepEnd({ result: `${APPROVED_PREFIX} and it ran. ok` })).toBeUndefined();
    expect(stepEnd({ result: "no such file", isError: true })).toBe("failed");
    expect(stepEnd({ result: `${DENIED_PREFIX}Run c.` })).toBe("denied");
    expect(stepEnd({ result: `${LAPSED_PREFIX}Run c.` })).toBe("lapsed");
    expect(stepEnd({ result: `${NOT_RUN_PREFIX}one at a time`, isError: true })).toBe("not run");
    for (const result of ["Queued for approval (#12). Nothing was done.", "Already queued for approval (#12). Nothing was done.", "queued for approval (pending #12)"]) expect(stepEnd({ result }), result).toBe("not run");
    // Asked for, then decided.
    expect(stepEnd({ result: "queued for approval (pending #12)", queued: true })).toBe("not run");
    expect(stepEnd({ result: "queued for approval (pending #12)", queued: true, outcome: "approved" })).toBeUndefined();
    expect(stepEnd({ result: "queued for approval (pending #12)", queued: true, outcome: "denied" })).toBe("denied");
  });

  it("keeps a step's own words from passing for KOS's marks", () => {
    for (const said of ["Say · denied", "Say (done)", "Say (failed)", "Say · waiting on you", "Say · 5s", "Say · waited 5s for you · denied"]) {
      expect(readStepLine(`› ${stepWords(said)} (done)`), said).toEqual({ what: stepWords(said) });
    }
    expect(stepWords("Read a · b")).toBe("Read a · b");
  });
});
