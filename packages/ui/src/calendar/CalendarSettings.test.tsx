// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { CalendarSettings } from "../api.js";
import { formOf, formProblems, settingsChange } from "./CalendarSettings.js";

const SAVED: CalendarSettings = { google: { calendars: ["primary"], refreshMinutes: 15, pastDays: 7, futureDays: 60, reminders: [] }, defaultReminders: [10], note: true };

describe("the calendar's settings", () => {
  it("sends only what changed, numbers as numbers", () => {
    const form = { ...formOf(SAVED), refreshMinutes: "30", calendars: ["primary", "team@group.calendar.google.com"], note: false };
    expect(settingsChange(form, SAVED)).toEqual({ google: { calendars: ["primary", "team@group.calendar.google.com"], refreshMinutes: 30 }, note: false });
    expect(settingsChange(formOf(SAVED), SAVED)).toEqual({});
  });

  it("holds a number KOS would refuse, by its field", () => {
    expect(formProblems({ ...formOf(SAVED), refreshMinutes: "2", futureDays: "1.5" })).toEqual({ refreshMinutes: "A whole number from 5 to 1,440.", futureDays: "A whole number from 1 to 365." });
    expect(formProblems(formOf(SAVED))).toEqual({});
  });
});
