import { describe, expect, it } from "vitest";

import type { CalendarItem, CalendarRunState } from "../api.js";
import { itemLabel, whenWords } from "./items.js";
import { FOLD_AT, foldRuns, foldWords, isFold, type RunFold } from "./runs.js";

const ZONE = "America/Toronto";
const run = (id: string, jobId: number, start: string, state: CalendarRunState, end: string | null = null): CalendarItem => ({ id, source: "cron", kind: "run", title: `Job ${jobId}`, start, end, allDay: false, trust: "owner", editable: false, jobId, state });
/** Hourly from 00:07 in Toronto on Dec 3 (05:07 UTC): the first ten ran, the fifth failed, the rest are to come. */
const hourly = Array.from({ length: 24 }, (_, h) => run(`h${h}`, 1, new Date(Date.parse("2026-12-03T05:07:00Z") + h * 3_600_000).toISOString(), h < 10 ? (h === 4 ? "error" : "ok") : "scheduled"));
const lunch: CalendarItem = { id: "local:evt_000000000001", source: "local", kind: "event", title: "Lunch", start: "2026-12-03T17:00:00Z", end: "2026-12-03T18:00:00Z", allDay: false, trust: "owner", editable: true };

describe("drawing runs", () => {
  it("folds a schedule with more than a few runs a day into one all-day item that lists them", () => {
    const drawn = foldRuns([lunch, ...hourly], ZONE);
    const folds = drawn.filter(isFold);
    expect(folds).toHaveLength(1);
    const fold = folds[0]!;
    expect(fold).toMatchObject({ id: "cron:day/1@2026-12-03", allDay: true, date: "2026-12-03", endDate: "2026-12-04", start: "2026-12-03T05:00:00.000Z", state: "error", jobId: 1, editable: false });
    expect(fold.runs.map((r) => r.id)).toEqual(hourly.map((r) => r.id));
    expect(foldWords(fold)).toBe("24 runs: 1 failed, 9 done, 14 to come");
    // First on its day, as the feed puts all-day items.
    expect(drawn.map((i) => i.id)).toEqual(["cron:day/1@2026-12-03", "local:evt_000000000001"]);
    expect(itemLabel(fold, ZONE)).toMatch(/^Job 1, .+, 24 runs: 1 failed, 9 done, 14 to come$/);
  });

  it("says a day whose runs all went one way in a word", () => {
    const done = { ...hourly[0]!, runs: hourly.slice(0, 5).map((r) => ({ ...r, state: "ok" as const })) } as RunFold;
    expect(foldWords(done)).toBe("5 runs, all done");
  });

  it("leaves quiet past runs out unless every run is asked for, and keeps failures and runs to come", () => {
    const daily = [run("ok", 2, "2026-12-03T14:00:00Z", "ok"), run("skip", 2, "2026-12-02T14:00:00Z", "skipped"), run("part", 3, "2026-12-03T15:00:00Z", "partial"), run("cut", 3, "2026-12-02T15:00:00Z", "interrupted"), run("now", 4, "2026-12-03T16:00:00Z", "running"), run("next", 2, "2026-12-04T14:00:00Z", "scheduled")];
    expect(foldRuns(daily, ZONE).map((i) => i.id)).toEqual(["cut", "part", "now", "next"]);
    expect(foldRuns(daily, ZONE, { everyRun: true }).map((i) => i.id)).toEqual(["skip", "cut", "ok", "part", "now", "next"]);
  });

  it(`folds only past ${FOLD_AT} runs of one schedule on one of the owner's days`, () => {
    const few = hourly.slice(10, 10 + FOLD_AT);
    expect(foldRuns(few, ZONE).some(isFold)).toBe(false);
    // Two schedules three times each on the same day are six runs, but not one schedule's.
    const other = few.map((r) => ({ ...r, id: `${r.id}b`, jobId: 2 }));
    expect(foldRuns([...few, ...other], ZONE).some(isFold)).toBe(false);
  });
});

describe("a time with no length", () => {
  it("says one time for a moment and for a span shorter than the clock reads", () => {
    const blink = run("b", 1, "2026-12-03T06:07:00Z", "ok", "2026-12-03T06:07:19Z");
    expect(whenWords(blink, ZONE)).not.toContain(" to ");
    expect(whenWords(run("m", 1, "2026-12-03T05:00:00Z", "ok", "2026-12-03T05:00:40Z"), ZONE)).not.toContain(" to ");
    expect(whenWords(run("l", 1, "2026-12-03T12:30:00Z", "partial", "2026-12-03T13:20:00Z"), ZONE)).toContain(" to ");
  });
});
