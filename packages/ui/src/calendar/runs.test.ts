import { describe, expect, it } from "vitest";
import { foldCount, foldWords, isFold, shownRuns, type CalendarItem, type CalendarRunState, type RunFold } from "@kos/shared/calendar";

import { itemLabel, whenWords } from "./items.js";

const ZONE = "America/Toronto";
const run = (id: string, start: string, state: CalendarRunState, end: string | null = null): CalendarItem => ({ id, source: "cron", kind: "run", title: "Job", start, end, allDay: false, trust: "owner", editable: false, jobId: 1, state });
const fold = (states: RunFold["tally"]["states"], more?: true): RunFold => {
  const total = Object.values(states).reduce((n, c) => n + (c ?? 0), 0);
  return { ...run("cron:day/1@2026-12-03", "2026-12-03T05:00:00Z", "error"), title: "Hourly scan", allDay: true, date: "2026-12-03", endDate: "2026-12-04", end: "2026-12-04T05:00:00Z", tally: { total, states, ...(more ? { more } : {}) } };
};

describe("drawing runs", () => {
  it("says a busy day's runs in words, worst first, and one that all went one way in a word", () => {
    expect(foldWords(fold({ ok: 9, error: 1, scheduled: 14 }))).toBe("24 runs: 1 failed, 9 done, 14 to come");
    expect(foldWords(fold({ ok: 4, interrupted: 1, partial: 2, skipped: 1 }))).toBe("8 runs: 1 failed, 2 partly done, 4 done, 1 skipped");
    expect(foldWords(fold({ scheduled: 24 }))).toBe("24 runs, all to come");
    const checked = fold({ ok: 2, skipped: 22 });
    expect(foldWords({ ...checked, tally: { ...checked.tally, nothingNew: 21 } })).toBe("24 runs: 2 done, 21 with nothing new, 1 skipped");
    // Counted only so far: said on the day, quietly.
    const cut = fold({ scheduled: 520 }, true);
    expect(foldWords(cut)).toBe("520+ runs, all to come");
    expect(foldCount(cut)).toBe("520+");
    expect(itemLabel(cut, ZONE)).toMatch(/^Hourly scan, .+, 520\+ runs, all to come$/);
    expect(isFold(cut) && !isFold(run("x", "2026-12-03T14:00:00Z", "ok"))).toBe(true);
  });

  it("leaves quiet past runs out unless every run is asked for, and keeps failures, runs to come and busy days", () => {
    const items = [run("ok", "2026-12-03T14:00:00Z", "ok"), run("skip", "2026-12-02T14:00:00Z", "skipped"), run("part", "2026-12-03T15:00:00Z", "partial"), run("cut", "2026-12-02T15:00:00Z", "interrupted"), run("now", "2026-12-03T16:00:00Z", "running"), run("next", "2026-12-04T14:00:00Z", "scheduled"), fold({ ok: 24 })];
    expect(shownRuns(items).map((i) => i.id)).toEqual(["part", "cut", "now", "next", "cron:day/1@2026-12-03"]);
    expect(shownRuns(items, { everyRun: true })).toHaveLength(items.length);
  });
});

describe("a time with no length", () => {
  it("says one time for a moment and for a span shorter than the clock reads", () => {
    expect(whenWords(run("b", "2026-12-03T06:07:00Z", "ok", "2026-12-03T06:07:19Z"), ZONE)).not.toContain(" to ");
    expect(whenWords(run("m", "2026-12-03T05:00:00Z", "ok", "2026-12-03T05:00:40Z"), ZONE)).not.toContain(" to ");
    expect(whenWords(run("l", "2026-12-03T12:30:00Z", "partial", "2026-12-03T13:20:00Z"), ZONE)).toContain(" to ");
  });
});
