import { describe, expect, it } from "vitest";
import { itemsByDay, type Dated } from "@kos/shared/calendar";

import { allDayLane, layoutColumns, timedPieces, type Piece } from "./layout.js";

const ZONE = "America/Toronto";
/** An instant from a wall time in Toronto in December (UTC-5). */
const at = (wall: string): string => new Date(Date.parse(`${wall}:00-05:00`)).toISOString();
const timed = (title: string, from: string, to: string | null): Dated & { title: string } => ({ title, start: at(from), end: to ? at(to) : null, allDay: false });
const allDay = (title: string, date: string, endDate: string): Dated & { title: string } => ({ title, start: at(`${date}T00:00`), end: at(`${endDate}T00:00`), allDay: true, date, endDate });
const piece = (top: number, bottom: number): Piece<string> => ({ item: `${top}-${bottom}`, day: "2026-12-03", top, bottom, col: 0, cols: 1, fromBefore: false, goesOn: false });

describe("overlapping events, side by side", () => {
  it("gives a group as many columns as it needs at its busiest, each in the first free one", () => {
    const pieces = layoutColumns([piece(14 * 60, 15 * 60 + 30), piece(13 * 60 + 30, 17 * 60), piece(14 * 60 + 30, 15 * 60), piece(15 * 60, 16 * 60)]);
    const by = Object.fromEntries(pieces.map((p) => [p.item, [p.col, p.cols]]));
    expect(by["810-1020"]).toEqual([0, 3]);
    expect(by["840-930"]).toEqual([1, 3]);
    expect(by["870-900"]).toEqual([2, 3]);
    // Free again once the 1:1 ends at three: the dentist takes its column.
    expect(by["900-960"]).toEqual([2, 3]);
  });

  it("keeps events that do not overlap at the full width, even beside a busy group", () => {
    const pieces = layoutColumns([piece(9 * 60, 10 * 60), piece(9 * 60 + 30, 10 * 60), piece(11 * 60, 12 * 60)]);
    expect(pieces.map((p) => [p.col, p.cols])).toEqual([
      [0, 2],
      [1, 2],
      [0, 1],
    ]);
  });

  it("lays out back to back events in one column, and gives a moment a line's room", () => {
    expect(layoutColumns([piece(540, 600), piece(600, 660)]).map((p) => p.cols)).toEqual([1, 1]);
    // Two runs five minutes apart would draw over each other at their least height.
    expect(layoutColumns([piece(480, 480), piece(485, 485)]).map((p) => p.col)).toEqual([0, 1]);
  });
});

describe("timed pieces by day", () => {
  it("cuts an event that crosses midnight into a piece on each day, on the owner's clock", () => {
    const flight = timed("Night flight", "2026-12-09T22:00", "2026-12-10T06:00");
    const days = timedPieces([flight], ["2026-12-09", "2026-12-10"], ZONE);
    expect(days.get("2026-12-09")!.map((p) => [p.top, p.bottom, p.goesOn])).toEqual([[22 * 60, 1440, true]]);
    expect(days.get("2026-12-10")!.map((p) => [p.top, p.bottom, p.fromBefore])).toEqual([[0, 6 * 60, true]]);
  });

  it("ends an event at midnight on its own day, with no empty piece after it", () => {
    const late = timed("Late", "2026-12-03T23:00", "2026-12-04T00:00");
    const days = timedPieces([late], ["2026-12-03", "2026-12-04"], ZONE);
    expect(days.get("2026-12-03")!.map((p) => [p.top, p.bottom])).toEqual([[23 * 60, 1440]]);
    expect(days.get("2026-12-04")).toEqual([]);
  });

  it("keeps a span that ends in its first minute past midnight on that one day, never the whole of it", () => {
    // A run from 00:00:00 to 00:00:40 drew as a stripe down the whole day.
    const blink = { title: "Blink", start: at("2026-12-01T00:00"), end: new Date(Date.parse(at("2026-12-01T00:00")) + 40_000).toISOString(), allDay: false };
    expect(timedPieces([blink], ["2026-12-01"], ZONE).get("2026-12-01")!.map((p) => [p.top, p.bottom])).toEqual([[0, 0]]);
    expect(itemsByDay([blink], ["2026-11-30", "2026-12-01"], ZONE).get("2026-11-30")).toEqual([]);
  });

  it("puts a run on the day it started, however late it finished", () => {
    const run = { ...timed("Backup", "2026-12-03T23:50", "2026-12-04T00:20"), kind: "run" };
    const days = itemsByDay([run], ["2026-12-03", "2026-12-04"], ZONE);
    expect([days.get("2026-12-03")!.length, days.get("2026-12-04")!.length]).toEqual([1, 0]);
  });

  it("draws what it is told is a moment at its start alone, whatever its end", () => {
    const run = timed("Briefing", "2026-12-03T07:30", "2026-12-03T08:20");
    expect(timedPieces([run], ["2026-12-03"], ZONE, () => true).get("2026-12-03")!.map((p) => [p.top, p.bottom])).toEqual([[450, 450]]);
  });

  it("leaves all-day items to the lane", () => {
    expect(timedPieces([allDay("Trip", "2026-12-03", "2026-12-05")], ["2026-12-03"], ZONE).get("2026-12-03")).toEqual([]);
  });
});

describe("the all-day lane", () => {
  const week = ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"];

  it("spans each item over its days, stacking those that share one", () => {
    const bars = allDayLane([allDay("Trip", "2026-12-01", "2026-12-04"), allDay("Taxes", "2026-12-03", "2026-12-04"), allDay("Gift", "2026-12-05", "2026-12-06")], week);
    expect(bars.map((b) => [b.item.title, b.col, b.span, b.row])).toEqual([
      ["Trip", 1, 3, 0],
      ["Taxes", 3, 1, 1],
      ["Gift", 5, 1, 0],
    ]);
  });

  it("cuts an item at the week's edges and says it goes on", () => {
    const [bar] = allDayLane([allDay("Holiday", "2026-11-28", "2026-12-09")], week);
    expect(bar).toMatchObject({ col: 0, span: 7, fromBefore: true, goesOn: true });
  });
});

describe("a day's items", () => {
  it("lists what lasts all day first, then what goes on from the day before, then by the clock", () => {
    const items = [timed("Flight", "2026-12-09T22:00", "2026-12-10T06:00"), timed("Gym", "2026-12-10T07:00", "2026-12-10T08:00"), allDay("Trip", "2026-12-10", "2026-12-14")];
    expect(itemsByDay(items, ["2026-12-10"], ZONE).get("2026-12-10")!.map((i) => i.title)).toEqual(["Trip", "Flight", "Gym"]);
  });
});
