import { describe, expect, it } from "vitest";
import { instantOf, wallOf } from "@kos/shared/calendar";

import { placeHref, rangeOf, readPlace, shortTitleOf, stepAnchor, titleOf } from "./range.js";

describe("the range a view shows", () => {
  it("is the day, the week from Monday, whole weeks around the month, or the list's 30 days", () => {
    expect(rangeOf("day", "2026-12-03")).toMatchObject({ from: "2026-12-03", to: "2026-12-04" });
    expect(rangeOf("week", "2026-12-03")).toMatchObject({ from: "2026-11-30", to: "2026-12-07" });
    expect(rangeOf("week", "2026-12-06").from).toBe("2026-11-30");
    // On a phone, three days from the day it is on, stepped three at a time.
    expect(rangeOf("week", "2026-12-03", true)).toMatchObject({ from: "2026-12-03", to: "2026-12-06", days: ["2026-12-03", "2026-12-04", "2026-12-05"] });
    expect(stepAnchor("week", "2026-12-03", 1, true)).toBe("2026-12-06");
    expect(titleOf("week", "2026-12-03", true)).toMatch(/3.+5/);
    const month = rangeOf("month", "2026-12-17");
    expect(month).toMatchObject({ from: "2026-11-30", to: "2027-01-04" });
    expect(month.days).toHaveLength(35);
    expect(rangeOf("agenda", "2026-12-03")).toMatchObject({ from: "2026-12-03", to: "2027-01-02" });
  });

  it("goes back and on by a day, a week, a month or the list's length, across years", () => {
    expect(stepAnchor("day", "2026-12-31", 1)).toBe("2027-01-01");
    expect(stepAnchor("week", "2026-12-03", -1)).toBe("2026-11-26");
    // A month on from the 31st is the next month's last day, not a day into the one after.
    expect(stepAnchor("month", "2027-01-31", 1)).toBe("2027-02-28");
    expect(stepAnchor("month", "2026-12-15", 1)).toBe("2027-01-15");
    expect(stepAnchor("agenda", "2026-12-03", 1)).toBe("2027-01-02");
    // A phone's list steps a week, as its week strip does.
    expect(stepAnchor("agenda", "2026-12-03", 1, true)).toBe("2026-12-10");
  });

  it("says the month and the week in words", () => {
    expect(titleOf("month", "2026-12-03")).toMatch(/December 2026/);
    expect(titleOf("week", "2026-12-03")).toMatch(/30/);
  });
});

describe("the days KOS takes", () => {
  it("keeps every step and every address inside 1900 to 2200", () => {
    expect(stepAnchor("month", "1900-01-15", -1)).toBe("1900-01-01");
    expect(stepAnchor("agenda", "2200-11-20", 1)).toBe("2200-11-30");
    expect(rangeOf("agenda", stepAnchor("agenda", "2200-11-20", 1)).to <= "2201-01-01").toBe(true);
    expect(rangeOf("month", "1900-01-01").from).toBe("1900-01-01");
    expect(readPlace("#/calendar?date=2500-01-01")).toEqual({ date: "2200-11-30" });
  });
});

describe("the address", () => {
  it("takes a view and a day it knows, and nothing else", () => {
    expect(readPlace(placeHref("month", "2026-12-03"))).toEqual({ view: "month", date: "2026-12-03" });
    expect(readPlace("#/calendar?view=year&date=2026-13-40")).toEqual({});
    expect(readPlace("#/calendar")).toEqual({});
  });
});

describe("the owner's clock", () => {
  it("reads days and times in the owner's zone, whatever the browser's", () => {
    // 03:30 UTC is still the evening before in Toronto.
    expect(wallOf(Date.parse("2026-12-04T03:30:00Z"), "America/Toronto")).toEqual({ day: "2026-12-03", minutes: 22 * 60 + 30 });
    expect(new Date(instantOf("2026-12-03", 9 * 60, "America/Toronto")).toISOString()).toBe("2026-12-03T14:00:00.000Z");
    // Across the spring change the wall time stays: nine is nine.
    expect(new Date(instantOf("2027-03-15", 9 * 60, "America/Toronto")).toISOString()).toBe("2027-03-15T13:00:00.000Z");
  });
});

describe("the span in a phone's bar", () => {
  it("says a day, a week and a month in a few words, with no year on a day or week", () => {
    expect(shortTitleOf("day", "2026-12-16")).toMatch(/^(Dec 16|16 Dec)$/);
    expect(shortTitleOf("week", "2026-12-16")).not.toMatch(/2026/);
    expect(shortTitleOf("week", "2026-12-16").length).toBeLessThan(titleOf("week", "2026-12-16").length);
    expect(shortTitleOf("month", "2026-12-16")).toMatch(/Dec.*2026/);
    // A phone's list says its month; the week strip under the bar says the days.
    expect(shortTitleOf("agenda", "2026-12-16", true)).toBe(shortTitleOf("month", "2026-12-16"));
    // Across a new year, no years: what a phone's bar has room for.
    expect(shortTitleOf("agenda", "2026-12-16")).not.toMatch(/2026|2027/);
    expect(shortTitleOf("agenda", "2026-12-16")).toMatch(/^(Dec 16\s*–\s*Jan 14|16 Dec\s*–\s*14 Jan)$/);
  });
});
