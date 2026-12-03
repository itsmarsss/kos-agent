import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { customFrom, endProblem, formatRepeat, offeredKey, parseRepeat, presetsFor, repeatDraftOf, repeatSummary, ruleFrom, shiftRule, withEnd, type Repeat } from "./repeat.js";

/** The vectors DeviceCore's tests read too, so both sides say and write a rule the same. */
const vectors = JSON.parse(readFileSync(join(import.meta.dirname, "repeat.vectors.json"), "utf8")) as {
  rules: { rule: string; start: string; summary: string; editor: Repeat | null; opens: string }[];
  presets: { start: string; labels: string[] }[];
  moves: { rule: string; from: string; to: string; rule_after: string }[];
  shifts: { rule: string; days: number; after: string | null }[];
};

describe("repeat rules, as both sides read them", () => {
  it.each(vectors.rules)("$rule: says it, reads it into the editor and writes it back unchanged", ({ rule, start, summary, editor, opens }) => {
    expect(repeatSummary(rule, start)).toBe(summary);
    expect(parseRepeat(rule)).toEqual(editor);
    if (editor) expect(formatRepeat(editor)).toBe(rule);
    const draft = repeatDraftOf(rule, start);
    expect(draft.repeat).toBe(opens);
    expect(ruleFrom(draft, start)).toBe(rule);
  });

  it.each(vectors.moves)("$rule opened on $from and saved for $to keeps repeating, on the new day's own terms", ({ rule, from, to, rule_after }) => {
    const draft = repeatDraftOf(rule, from);
    expect(ruleFrom(draft, to)).toBe(rule_after);
    // The editor always shows a choice it offers.
    const shown = offeredKey(draft.repeat, to);
    expect(shown === "custom" || presetsFor(to).some((p) => p.key === shown)).toBe(true);
  });

  it.each(vectors.shifts)("$rule moved $days days as a series is $after", ({ rule, days, after }) => {
    expect(shiftRule(rule, days)).toBe(after);
  });

  it.each(vectors.presets)("offers Google Calendar's presets for $start", ({ start, labels }) => {
    expect(presetsFor(start).map((p) => p.label)).toEqual(labels);
    // Every preset is a rule KOS takes and the editor reads back.
    for (const p of presetsFor(start)) if (p.rule) expect(parseRepeat(p.rule)).not.toBeNull();
  });

  it("puts an end on a rule in KOS's order, keeps one the editor cannot show, and checks the end", () => {
    expect(withEnd("FREQ=WEEKLY;BYDAY=MO,WE", { kind: "count", count: 5 })).toBe("FREQ=WEEKLY;COUNT=5;BYDAY=MO,WE");
    expect(withEnd("FREQ=WEEKLY;COUNT=5;BYDAY=MO", { kind: "until", date: "2027-01-31" })).toBe("FREQ=WEEKLY;UNTIL=20270131;BYDAY=MO");
    expect(withEnd("FREQ=WEEKLY;UNTIL=20270131;BYDAY=MO", { kind: "never" })).toBe("FREQ=WEEKLY;BYDAY=MO");
    expect(withEnd("FREQ=MONTHLY;BYDAY=2TU,4TU", { kind: "count", count: 3 })).toBe("FREQ=MONTHLY;BYDAY=2TU,4TU");
    expect(endProblem({ kind: "count", count: 0 }, "2026-12-03")).toMatch(/1 to 1,000/);
    expect(endProblem({ kind: "until", date: "2026-12-02" }, "2026-12-03")).toMatch(/on or after/);
    expect(endProblem({ kind: "until", date: "2026-12-03" }, "2026-12-03")).toBeNull();
    expect(customFrom(null, "2026-12-03")).toMatchObject({ freq: "WEEKLY", days: ["TH"] });
    expect(customFrom("FREQ=WEEKLY", "2026-12-03").days).toEqual(["TH"]);
  });
});
