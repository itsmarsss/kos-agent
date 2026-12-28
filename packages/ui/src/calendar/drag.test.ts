import { describe, expect, it } from "vitest";
import type { CalendarItem } from "@kos/shared/calendar";

import { canDrag, canResize, clickRange, daySpan, dueOf, movedItem, sweepRange, timesWords } from "./drag.js";
import { timesOf } from "./edit.js";

const ZONE = "America/Toronto";
const base = { allDay: false, trust: "owner" as const, editable: false };

describe("dragging on the calendar", () => {
  it("sweeps out quarter hours from where it was pressed, either way, at least one, inside the day", () => {
    expect(sweepRange(600, 690)).toEqual({ from: 600, to: 690 });
    // Snapped: pressed at 10:07 is the 10:00 quarter; let go at 11:22 is 11:15.
    expect(sweepRange(607, 682)).toEqual({ from: 600, to: 675 });
    // Swept upward: from the pointer to the end of the quarter pressed.
    expect(sweepRange(600, 540)).toEqual({ from: 540, to: 615 });
    expect(sweepRange(600, 601)).toEqual({ from: 600, to: 615 });
    expect(sweepRange(1430, 2000)).toEqual({ from: 1425, to: 1440 });
    expect(sweepRange(10, -50)).toEqual({ from: 0, to: 15 });
  });

  it("makes an hour from the half hour a plain press lands in, kept inside the day", () => {
    expect(clickRange(850)).toEqual({ from: 840, to: 900 });
    expect(clickRange(1430)).toEqual({ from: 1380, to: 1440 });
    expect(daySpan("2026-12-09", "2026-12-07")).toEqual({ first: "2026-12-07", last: "2026-12-09" });
  });

  it("lets a KOS event and an open task be dragged, never Google's or a run, and only a KOS span be grown", () => {
    const local: CalendarItem = { ...base, editable: true, id: "local:evt_000000000001", source: "local", kind: "event", title: "Dentist", start: "2026-12-03T20:00:00Z", end: "2026-12-03T21:00:00Z" };
    const task: CalendarItem = { ...base, id: "task:errands/1", source: "task", kind: "task", title: "Stamps", start: "2026-12-03T20:00:00Z", end: null };
    const google: CalendarItem = { ...base, trust: "external", id: "google:primary/a", source: "google", kind: "event", title: "Lunch", start: "2026-12-03T17:00:00Z", end: "2026-12-03T18:00:00Z" };
    const run: CalendarItem = { ...base, id: "cron:1@x", source: "cron", kind: "run", title: "Digest", start: "2026-12-03T17:00:00Z", end: null, state: "scheduled" };
    expect([local, task, google, run, { ...task, done: true }].map(canDrag)).toEqual([true, true, false, false, false]);
    expect([local, task, { ...local, end: null }].map(canResize)).toEqual([true, false, false]);
  });

  it("moves a task's due by its date or its date and time, and draws an item where it would go", () => {
    const task: CalendarItem = { ...base, id: "task:errands/1", source: "task", kind: "task", title: "Stamps", start: "2026-12-03T20:00:00Z", end: null };
    const was = timesOf(task, ZONE);
    const now = { ...was, startDay: "2026-12-04", endDay: "2026-12-04", startMin: was.startMin + 30, endMin: was.endMin + 30 };
    expect(dueOf(now)).toBe("2026-12-04T15:30");
    expect(movedItem(task, was, now, ZONE)).toMatchObject({ start: "2026-12-04T20:30:00Z", end: null });
    const day: CalendarItem = { ...task, allDay: true, date: "2026-12-03", endDate: "2026-12-04", start: "2026-12-03T05:00:00Z", end: "2026-12-04T05:00:00Z" };
    const dwas = timesOf(day, ZONE);
    const dnow = { ...dwas, startDay: "2026-12-05", endDay: "2026-12-05" };
    expect(dueOf(dnow)).toBe("2026-12-05");
    expect(movedItem(day, dwas, dnow, ZONE)).toMatchObject({ date: "2026-12-05", endDate: "2026-12-06", start: "2026-12-05T05:00:00Z", end: "2026-12-06T05:00:00Z" });
  });

  it("says a move in words, a moment by its start alone", () => {
    const t = { allDay: false, startDay: "2026-12-03", startMin: 570, endDay: "2026-12-03", endMin: 585 };
    expect(timesWords(t, ZONE, false)).toMatch(/^Thu, Dec 3, 9:30.+ to 9:45/);
    expect(timesWords(t, ZONE, true)).toMatch(/^Thu, Dec 3, 9:30\D+$/);
    expect(timesWords({ ...t, allDay: true, endDay: "2026-12-05" }, ZONE, false)).toBe("Thu, Dec 3 to Sat, Dec 5");
  });
});
