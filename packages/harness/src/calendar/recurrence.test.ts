import { describe, expect, it } from "vitest";

import { expandDates, formatRule, parseRule } from "./recurrence.js";
import { formatDate, instantOf, isoInstant, parseDate, parseInstant, wallAt } from "./zone.js";

const d = (text: string) => parseDate(text)!;
const dates = (rule: string, start: string, through: string, skip: string[] = []) => expandDates(parseRule(rule), d(start), d(through), new Set(skip)).map(formatDate);

describe("wall clock to instant", () => {
  it("reads a spring-forward gap with the offset from before it", () => {
    // Toronto, 8 March 2026: 02:00 EST becomes 03:00 EDT, so 02:30 never happens.
    expect(isoInstant(instantOf({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, "America/Toronto"))).toBe("2026-03-08T07:30:00Z");
    expect(wallAt(Date.parse("2026-03-08T07:30:00Z"), "America/Toronto")).toMatchObject({ hour: 3, minute: 30 });
  });

  it("takes the first of an autumn hour that repeats", () => {
    // Toronto, 1 November 2026: 01:30 happens at 05:30Z (EDT) and again at 06:30Z (EST).
    expect(isoInstant(instantOf({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, "America/Toronto"))).toBe("2026-11-01T05:30:00Z");
  });

  it("keeps ordinary times exact on both sides of a change", () => {
    expect(isoInstant(instantOf({ year: 2026, month: 3, day: 7, hour: 9, minute: 0 }, "America/Toronto"))).toBe("2026-03-07T14:00:00Z");
    expect(isoInstant(instantOf({ year: 2026, month: 3, day: 9, hour: 9, minute: 0 }, "America/Toronto"))).toBe("2026-03-09T13:00:00Z");
    expect(isoInstant(instantOf({ year: 2026, month: 3, day: 30, hour: 9, minute: 0 }, "Europe/London"))).toBe("2026-03-30T08:00:00Z");
    expect(isoInstant(instantOf({ year: 2026, month: 12, day: 3, hour: 9, minute: 0 }, "Asia/Kolkata"))).toBe("2026-12-03T03:30:00Z");
  });
});

describe("repeat rules", () => {
  it("parses the subset and writes it back normalised", () => {
    expect(formatRule(parseRule("RRULE:freq=weekly;byday=MO,WE;interval=2"))).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE");
    expect(formatRule(parseRule("FREQ=MONTHLY;BYDAY=-1FR;COUNT=6"))).toBe("FREQ=MONTHLY;COUNT=6;BYDAY=-1FR");
    expect(parseRule("FREQ=DAILY;UNTIL=20261231T235959Z").until).toEqual({ year: 2026, month: 12, day: 31 });
  });

  it("refuses what it does not support, by name, rather than ignoring it", () => {
    expect(() => parseRule("FREQ=HOURLY")).toThrow(/FREQ must be/);
    expect(() => parseRule("FREQ=WEEKLY;BYSETPOS=1")).toThrow(/BYSETPOS is not supported/);
    expect(() => parseRule("FREQ=WEEKLY;BYDAY=2MO")).toThrow(/MONTHLY only/);
    expect(() => parseRule("FREQ=DAILY;COUNT=3;UNTIL=20270101")).toThrow(/both/);
    expect(() => parseRule("FREQ=WEEKLY;WKST=SU")).toThrow(/WKST=MO/);
    expect(() => parseRule("FREQ=DAILY;COUNT=0")).toThrow(/COUNT/);
  });

  it("repeats weekly on the days named, every other week", () => {
    expect(dates("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE", "2026-12-02", "2026-12-31")).toEqual(["2026-12-02", "2026-12-14", "2026-12-16", "2026-12-28", "2026-12-30"]);
  });

  it("counts the start as the first occurrence, and exceptions toward COUNT", () => {
    expect(dates("FREQ=DAILY;COUNT=4", "2026-12-01", "2027-01-31")).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
    expect(dates("FREQ=DAILY;COUNT=4", "2026-12-01", "2027-01-31", ["2026-12-02"])).toEqual(["2026-12-01", "2026-12-03", "2026-12-04"]);
  });

  it("takes the last Friday of each month, and skips a 31st a month lacks", () => {
    expect(dates("FREQ=MONTHLY;BYDAY=-1FR;COUNT=3", "2026-12-25", "2027-12-31")).toEqual(["2026-12-25", "2027-01-29", "2027-02-26"]);
    expect(dates("FREQ=MONTHLY", "2026-01-31", "2026-06-30")).toEqual(["2026-01-31", "2026-03-31", "2026-05-31"]);
    expect(dates("FREQ=MONTHLY;BYMONTHDAY=-1", "2026-01-31", "2026-04-30")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
  });

  it("repeats 29 February only in leap years, and stops at UNTIL", () => {
    expect(dates("FREQ=YEARLY", "2024-02-29", "2033-01-01")).toEqual(["2024-02-29", "2028-02-29", "2032-02-29"]);
    expect(dates("FREQ=WEEKLY;UNTIL=20261216", "2026-12-02", "2027-12-31")).toEqual(["2026-12-02", "2026-12-09", "2026-12-16"]);
  });

  it("ends a walk with no match in reach instead of running on", () => {
    expect(dates("FREQ=MONTHLY;BYMONTHDAY=31", "2026-04-30", "2026-04-30")).toEqual(["2026-04-30"]);
    expect(dates("FREQ=DAILY;BYDAY=SA", "2026-12-01", "2026-12-04")).toEqual(["2026-12-01"]);
  });

  it("takes BYMONTHDAY in a YEARLY rule as that day of every month, and refuses an UNTIL that is no date", () => {
    expect(dates("FREQ=YEARLY;BYMONTHDAY=15", "2026-01-15", "2026-04-30")).toEqual(["2026-01-15", "2026-02-15", "2026-03-15", "2026-04-15"]);
    expect(dates("FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=1", "2026-03-01", "2028-12-31")).toEqual(["2026-03-01", "2027-03-01", "2028-03-01"]);
    expect(() => parseRule("FREQ=DAILY;UNTIL=20261345")).toThrow(/real date/);
    expect(() => parseRule("FREQ=DAILY;UNTIL=99991231")).toThrow(/real date/);
  });

  it("starts a walk near the dates wanted, so a read far from the start costs no more than one near it", () => {
    const rule = parseRule("FREQ=DAILY");
    const t = Date.now();
    const got = expandDates(rule, d("1950-01-01"), d("2199-12-08"), new Set(), { from: d("2199-12-01") });
    expect(Date.now() - t).toBeLessThan(200);
    expect(got.map(formatDate)).toEqual(["2199-12-01", "2199-12-02", "2199-12-03", "2199-12-04", "2199-12-05", "2199-12-06", "2199-12-07", "2199-12-08"]);
    expect(expandDates(parseRule("FREQ=WEEKLY;BYDAY=MO,TU"), d("2026-12-01"), d("2199-12-31"), new Set(), { from: d("2199-12-01") }).map(formatDate)[0]).toBe("2199-12-02");
    expect(expandDates(rule, d("2026-01-01"), d("2199-12-31"), new Set(), { limit: 5 })).toHaveLength(5);
  });

  it("refuses an instant outside 1900 to 2200", () => {
    expect(parseInstant("9999-12-01T00:00:00Z")).toBeUndefined();
    expect(parseInstant("2199-12-01T00:00:00Z")).toBe(Date.UTC(2199, 11, 1));
  });
});
