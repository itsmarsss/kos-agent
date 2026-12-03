import { describe, expect, it } from "vitest";

import type { LocalEvent } from "../api.js";
import { firstDayOf, seriesFields, type Times } from "./edit.js";

const event = (start: string, tz: string, allDay = false): LocalEvent => ({
  id: "evt_00000000000c",
  kind: "event",
  title: "Call",
  notes: null,
  location: null,
  allDay,
  start,
  end: null,
  tz,
  recurrence: "FREQ=WEEKLY",
  exdates: [],
  reminders: [],
  trust: "owner",
  madeBy: "owner",
  seriesOf: null,
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
});

const at = (day: string, startMin: number, endMin: number): Times => ({ allDay: false, startDay: day, startMin, endDay: day, endMin });

describe("a whole series moved from one occurrence", () => {
  it("reads a series kept on another zone on the owner's days before moving it", () => {
    // 01:00 in Paris on 8 September is 19:00 on the 7th in Toronto.
    const paris = event("2026-09-08T01:00", "Europe/Paris");
    expect(firstDayOf(paris, "America/Toronto")).toBe("2026-09-07");
    // Moved from 19:00 to 20:00 the same day, it stays on Monday the 7th.
    expect(seriesFields(at("2026-12-07", 19 * 60, 19 * 60 + 30), at("2026-12-07", 20 * 60, 20 * 60 + 30), paris, "event", "America/Toronto")).toEqual({
      start: "2026-09-07T20:00",
      end: "2026-09-07T20:30",
      tz: "America/Toronto",
    });
  });

  it("keeps the series' own first day, moved by the occurrence's days, on its own zone", () => {
    const toronto = event("2026-09-07T09:00", "America/Toronto");
    expect(firstDayOf(toronto, "America/Toronto")).toBe("2026-09-07");
    expect(seriesFields(at("2026-12-07", 540, 555), at("2026-12-08", 600, 615), toronto, "event", "America/Toronto")).toEqual({
      start: "2026-09-08T10:00",
      end: "2026-09-08T10:15",
    });
  });

  it("reads an all-day series by its date anywhere", () => {
    expect(firstDayOf(event("2026-09-08", "Europe/Paris", true), "America/Toronto")).toBe("2026-09-08");
  });
});
