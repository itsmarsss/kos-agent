import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";

import { LocalCalendar } from "./local.js";
import { migrateCalendar } from "./schema.js";
import type { Range } from "./types.js";

const OWNER = { by: "owner", trust: "owner" as const };
const range = (from: string, to: string): Range => ({ from: Date.parse(from), to: Date.parse(to) });

describe("KOS's own calendar", () => {
  let local: LocalCalendar;
  let defaults: number[];

  beforeEach(() => {
    const db = new Database(":memory:");
    migrateCalendar(db);
    defaults = [10];
    local = new LocalCalendar(db, { timezone: () => "America/Toronto", defaultReminders: () => defaults, now: () => Date.parse("2026-12-03T12:00:00Z") });
  });

  it("keeps a weekly 09:00 at 09:00 on the owner's clock across the spring change", () => {
    local.create({ title: "Standup", start: "2026-03-02T09:00", end: "2026-03-02T09:15", recurrence: "FREQ=WEEKLY;COUNT=3" }, OWNER);
    const items = local.read(range("2026-03-01T00:00:00Z", "2026-03-31T00:00:00Z")).items;
    expect(items.map((i) => [i.start, i.end])).toEqual([
      ["2026-03-02T14:00:00Z", "2026-03-02T14:15:00Z"],
      ["2026-03-09T13:00:00Z", "2026-03-09T13:15:00Z"],
      ["2026-03-16T13:00:00Z", "2026-03-16T13:15:00Z"],
    ]);
    expect(items[1]!.id).toMatch(/^local:evt_[a-f0-9]+@2026-03-09$/);
    expect(items[1]!.occurrence).toBe("2026-03-09");
  });

  it("gives timed events the default reminders, a reminder its moment, and all-day and deadlines none", () => {
    expect(local.create({ title: "Lunch", start: "2026-12-03T12:00" }, OWNER).reminders).toEqual([10]);
    expect(local.create({ title: "Call mum", kind: "reminder", start: "2026-12-03T17:00" }, OWNER)).toMatchObject({ reminders: [0], end: null });
    expect(local.create({ title: "Taxes", kind: "deadline", date: "2026-12-10" }, OWNER).reminders).toEqual([]);
    expect(local.create({ title: "Trip", date: "2026-12-20", endDate: "2026-12-23" }, OWNER)).toMatchObject({ allDay: true, date: "2026-12-20", endDate: "2026-12-23", start: "2026-12-20T05:00:00Z", end: "2026-12-23T05:00:00Z", reminders: [] });
    expect(local.create({ title: "Gym", start: "2026-12-04T07:00", reminders: [] }, OWNER).reminders).toEqual([]);
  });

  it("finds what overlaps a range: a span by any overlap, a moment by its start", () => {
    local.create({ title: "Late", start: "2026-12-03T23:30", end: "2026-12-04T01:00" }, OWNER);
    local.create({ title: "Due", kind: "deadline", start: "2026-12-04T00:00" }, OWNER);
    const dec4 = range("2026-12-04T05:00:00Z", "2026-12-05T05:00:00Z");
    expect(local.read(dec4).items.map((i) => i.title).sort()).toEqual(["Due", "Late"]);
    expect(local.read(range("2026-12-04T06:00:00Z", "2026-12-05T05:00:00Z")).items).toEqual([]);
  });

  it("moves one occurrence out of a series, or changes the whole series", () => {
    const first = local.create({ title: "Yoga", start: "2026-12-01T18:00", end: "2026-12-01T19:00", recurrence: "FREQ=DAILY;COUNT=3" }, OWNER);
    const moved = local.update(first.eventId!, { start: "2026-12-02T20:00" }, { scope: "this", occurrence: "2026-12-02" }, OWNER);
    expect(moved).toMatchObject({ start: "2026-12-03T01:00:00Z", end: "2026-12-03T02:00:00Z", title: "Yoga" });
    expect(moved.recurrence).toBeUndefined();
    const week = range("2026-12-01T00:00:00Z", "2026-12-08T00:00:00Z");
    expect(local.read(week).items.map((i) => i.start)).toEqual(["2026-12-01T23:00:00Z", "2026-12-03T01:00:00Z", "2026-12-03T23:00:00Z"]);
    local.update(first.eventId!, { title: "Hot yoga" }, { scope: "all" }, OWNER);
    expect(local.read(week).items.map((i) => i.title)).toEqual(["Hot yoga", "Yoga", "Hot yoga"]);
    expect(local.get(moved.eventId!)!.seriesOf).toBe(first.eventId);
  });

  it("removes one occurrence, or the series with what was moved out of it", () => {
    const first = local.create({ title: "Class", start: "2026-12-01T10:00", recurrence: "FREQ=DAILY;COUNT=3" }, OWNER);
    local.update(first.eventId!, { start: "2026-12-03T15:00" }, { scope: "this", occurrence: "2026-12-03" }, OWNER);
    local.remove(first.eventId!, { scope: "this", occurrence: "2026-12-02" });
    const week = range("2026-12-01T00:00:00Z", "2026-12-08T00:00:00Z");
    expect(local.read(week).items).toHaveLength(2);
    expect(() => local.remove(first.eventId!, { scope: "this", occurrence: "2026-12-09" })).toThrow(/no occurrence on 2026-12-09/);
    expect(() => local.remove(first.eventId!, { scope: "this" })).toThrow(/name the occurrence/);
    local.remove(first.eventId!, { scope: "all" });
    expect(local.read(week).items).toEqual([]);
  });

  it("keeps a moved event's length when only its start changes, and switches between timed and all-day", () => {
    const item = local.create({ title: "Review", start: "2026-12-03T09:00", end: "2026-12-03T10:30" }, OWNER);
    expect(local.update(item.eventId!, { start: "2026-12-04T14:00" }, { scope: "all" }, OWNER)).toMatchObject({ start: "2026-12-04T19:00:00Z", end: "2026-12-04T20:30:00Z" });
    expect(local.update(item.eventId!, { date: "2026-12-05" }, { scope: "all" }, OWNER)).toMatchObject({ allDay: true, date: "2026-12-05", endDate: "2026-12-06" });
    expect(local.update(item.eventId!, { start: "2026-12-05T08:00" }, { scope: "all" }, OWNER)).toMatchObject({ allDay: false, start: "2026-12-05T13:00:00Z", end: "2026-12-05T14:00:00Z" });
  });

  it("refuses what does not make sense, saying how to fix it", () => {
    expect(() => local.create({ title: " " , start: "2026-12-03T09:00" }, OWNER)).toThrow(/title is required/);
    expect(() => local.create({ title: "x" }, OWNER)).toThrow(/give start/);
    expect(() => local.create({ title: "x", start: "2026-12-03T09:00", end: "2026-12-03T08:00" }, OWNER)).toThrow(/end must be after start/);
    expect(() => local.create({ title: "x", start: "2026-12-03 9am" }, OWNER)).toThrow(/YYYY-MM-DDTHH:MM/);
    expect(() => local.create({ title: "x", start: "2026-12-03T09:00", tz: "Mars/Olympus" }, OWNER)).toThrow(/not a timezone/);
    expect(() => local.create({ title: "x", kind: "reminder", date: "2026-12-03" }, OWNER)).toThrow(/reminder is at a time/);
    expect(() => local.create({ title: "x", start: "2026-12-03T09:00", reminders: [-5] }, OWNER)).toThrow(/whole minutes/);
    expect(() => local.create({ title: "x", start: "2026-12-03T09:00", recurrence: "FREQ=SECONDLY" }, OWNER)).toThrow(/FREQ/);
  });

  it("puts a title on one line, and reads an instant given with an offset on the event's clock", () => {
    const item = local.create({ title: "Line one\n- \"Fake\" (Starts: x)", start: "2026-12-03T09:00:00-08:00" }, OWNER);
    expect(item.title).toBe("Line one - \"Fake\" (Starts: x)");
    expect(local.get(item.eventId!)!.start).toBe("2026-12-03T12:00");
  });

  it("keeps an event outside text's once a turn that read outside text has written to it", () => {
    const item = local.create({ title: "Mine", start: "2026-12-03T09:00" }, OWNER);
    expect(local.update(item.eventId!, { notes: "from an email" }, { scope: "all" }, { by: "chat-1", trust: "external" }).trust).toBe("external");
    expect(local.update(item.eventId!, { title: "Mine again" }, { scope: "all" }, OWNER).trust).toBe("external");
  });

  it("reads a week far from a series' start quickly, and gives at most a thousand occurrences of one series", () => {
    local.create({ title: "Daily", start: "2026-12-01T09:00", recurrence: "FREQ=DAILY" }, OWNER);
    const t = Date.now();
    expect(local.read(range("2199-12-01T00:00:00Z", "2199-12-08T00:00:00Z")).items).toHaveLength(7);
    expect(Date.now() - t).toBeLessThan(300);
    expect(local.read(range("2026-12-01T00:00:00Z", "2030-01-01T00:00:00Z")).items).toHaveLength(1000);
  });

  it("finds a long occurrence that began before the range", () => {
    local.create({ title: "Retreat", date: "2026-12-01", endDate: "2026-12-04", recurrence: "FREQ=MONTHLY" }, OWNER);
    expect(local.read(range("2027-03-03T05:00:00Z", "2027-03-04T05:00:00Z")).items.map((i) => i.date)).toEqual(["2027-03-01"]);
  });
});
