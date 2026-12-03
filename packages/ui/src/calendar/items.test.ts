import { describe, expect, it } from "vitest";

import type { CalendarItem, LocalEvent } from "../api.js";
import { seriesFields, shifted, timesFields, timesOf } from "./edit.js";
import { draftOf, draftProblem, plainFields, ruleOf } from "./EventSheet.js";
import { dayStrip, googleLink, isRepeating, itemHref, presetOf, repeatWords, splitRule, targetOf } from "./items.js";

const ZONE = "America/Toronto";
const at = (wall: string): string => new Date(Date.parse(`${wall}:00-05:00`)).toISOString().replace(".000Z", "Z");
const item = (over: Partial<CalendarItem>): CalendarItem => ({ id: "local:evt_000000000001", source: "local", kind: "event", title: "Thing", start: at("2026-12-03T09:00"), end: at("2026-12-03T10:00"), allDay: false, trust: "owner", editable: true, eventId: "evt_000000000001", ...over });
const standup = item({ id: "local:evt_000000000002@2026-12-04", eventId: "evt_000000000002", title: "Standup", start: at("2026-12-04T09:30"), end: at("2026-12-04T09:45"), recurrence: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", occurrence: "2026-12-04" });

describe("Google's link", () => {
  it("keeps only Google's own address for the event", () => {
    const g = (link: string): CalendarItem => item({ source: "google", editable: false, trust: "external", link });
    expect(googleLink(g("https://www.google.com/calendar/event?eid=abc"))).toBe("https://www.google.com/calendar/event?eid=abc");
    for (const bad of ["javascript:alert(1)", "http://www.google.com/calendar/event?eid=abc", "https://www.google.com.evil.example/calendar/event?eid=abc", "https://evil.example/calendar/event?eid=abc", "https://www.google.com/calendar/event", "https://user:pw@www.google.com/calendar/event?eid=a", "not a url"]) {
      expect(googleLink(g(bad))).toBeUndefined();
    }
    expect(googleLink(item({ link: "https://www.google.com/calendar/event?eid=abc" }))).toBeUndefined();
  });

  it("opens a run's schedule and a task's list on the dashboard", () => {
    expect(itemHref(item({ source: "cron", jobId: 3 }))).toBe("#/schedule/3");
    expect(itemHref(item({ source: "task", list: "errands" }))).toBe("#/project/errands");
  });
});

describe("which occurrences a change touches", () => {
  it("names the occurrence for this one, the series for all, and nothing for a single event", () => {
    expect(isRepeating(standup)).toBe(true);
    expect(targetOf(standup, "this")).toEqual({ id: "evt_000000000002", scope: "this", occurrence: "2026-12-04" });
    expect(targetOf(standup, "all")).toEqual({ id: "evt_000000000002", scope: "all" });
    expect(targetOf(item({}), "this")).toEqual({ id: "evt_000000000001" });
  });

  it("moves one occurrence as instants, and the series by its first date and new clock time", () => {
    const was = timesOf(standup, ZONE);
    const later = shifted(was, "move", 24 * 60 + 30);
    expect(later).toMatchObject({ startDay: "2026-12-05", startMin: 600, endDay: "2026-12-05", endMin: 615 });
    expect(timesFields(later, "event", ZONE)).toEqual({ start: "2026-12-05T15:00:00Z", end: "2026-12-05T15:15:00Z" });
    const series = { start: "2026-11-30T09:30", end: "2026-11-30T09:45", tz: ZONE } as LocalEvent;
    expect(seriesFields(was, later, series, "event", ZONE)).toEqual({ start: "2026-12-01T10:00", end: "2026-12-01T10:15" });
  });

  it("grows only the end on a resize, and a moment sends no end", () => {
    expect(shifted(timesOf(item({}), ZONE), "resize", 30)).toMatchObject({ startMin: 540, endMin: 630 });
    const reminder = item({ kind: "reminder", end: null });
    expect(timesFields(shifted(timesOf(reminder, ZONE), "move", 60), "reminder", ZONE)).toEqual({ start: "2026-12-03T15:00:00Z", end: null });
  });
});

describe("the event form", () => {
  it("reads a weekday rule as its preset, and sends only what changed", () => {
    const d = draftOf({ item: standup }, ZONE, [10]);
    expect(d.repeat).toBe("weekdays");
    expect(plainFields({ ...d, title: " Standup " }, d)).toEqual({});
    expect(plainFields({ ...d, title: "Sync", location: "Room 4" }, d)).toEqual({ title: "Sync", location: "Room 4" });
    expect(ruleOf({ ...d, ends: "count", count: "5" })).toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=5");
  });

  it("holds a draft with no title or an end before its start", () => {
    const d = draftOf({ at: { allDay: false, startDay: "2026-12-03", startMin: 600, endDay: "2026-12-03", endMin: 660 } }, ZONE, [10]);
    expect(draftProblem(d)).toBe("Give it a title first.");
    expect(draftProblem({ ...d, title: "Call", times: { ...d.times, endMin: 540 } })).toBe("The end must be after the start.");
    expect(d.reminders).toEqual([10]);
  });

  it("keeps a rule no preset makes, and its end", () => {
    expect(presetOf("FREQ=MONTHLY;BYDAY=2TU", "2026-12-08")).toBe("custom");
    expect(splitRule("FREQ=DAILY;INTERVAL=2;UNTIL=20270101")).toEqual({ base: "FREQ=DAILY;INTERVAL=2", until: "2027-01-01" });
    expect(repeatWords("FREQ=WEEKLY;BYDAY=MO;COUNT=4")).toBe("Repeats every week on Monday, 4 times");
  });
});

describe("Home's strip", () => {
  const now = Date.parse(at("2026-12-03T12:00"));
  const items = [
    item({ id: "a", title: "Gym", start: at("2026-12-03T07:00"), end: at("2026-12-03T08:00") }),
    item({ id: "b", title: "Dentist", start: at("2026-12-03T15:00"), end: at("2026-12-03T16:00") }),
    item({ id: "c", source: "cron", kind: "run", title: "Digest", start: at("2026-12-03T18:00"), end: null, state: "scheduled" }),
    item({ id: "d", source: "task", kind: "task", title: "Stamps", start: at("2026-12-03T17:00"), end: null, done: true }),
    item({ id: "e", title: "Taxes", allDay: true, date: "2026-12-03", endDate: "2026-12-04", start: at("2026-12-03T00:00"), end: at("2026-12-04T00:00") }),
    item({ id: "f", source: "google", title: "Lunch", start: at("2026-12-04T12:00"), end: at("2026-12-04T13:00") }),
  ];

  it("shows what is left of today, runs and done tasks left out, then the next thing after today", () => {
    const strip = dayStrip(items, ZONE, now);
    expect(strip.today.map((i) => i.title)).toEqual(["Dentist", "Taxes"]);
    expect(strip.next?.title).toBe("Lunch");
    expect(strip.more).toBe(0);
  });

  it("counts what does not fit", () => {
    expect(dayStrip(items, ZONE, now, 1)).toMatchObject({ more: 1 });
  });
});
