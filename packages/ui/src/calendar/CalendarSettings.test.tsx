// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { CalendarSettings } from "../api.js";
import { accountCalendars, clampCalendar, type SettingsAccount } from "./CalendarSettings.js";

const SAVED: CalendarSettings = { google: { calendars: ["primary"], refreshMinutes: 15, pastDays: 7, futureDays: 60, reminders: [] }, accounts: {}, defaultReminders: [10], note: true };
const ON = { mail: true, calendar: true, files: true };
const PERSONAL: SettingsAccount = { id: "acc_3f9a0c12de", provider: "google", label: "Personal", color: "blue", capabilities: ON, address: "me@gmail.com" };
const SCHOOL: SettingsAccount = { id: "acc_77b2e04a91", provider: "microsoft", label: "School", color: "green", capabilities: ON, address: "me@school.edu" };

describe("the calendar's settings", () => {
  it("holds a number to what KOS takes before it is sent", () => {
    expect(clampCalendar("refreshMinutes", 2)).toBe(5);
    expect(clampCalendar("futureDays", 1.6)).toBe(2);
    expect(clampCalendar("pastDays", 400)).toBe(90);
  });

  it("reads each account's own calendar until told otherwise: Google's primary, Outlook's default", () => {
    expect(accountCalendars(SAVED, [PERSONAL, SCHOOL])).toEqual({ [PERSONAL.id]: ["primary"], [SCHOOL.id]: ["default"] });
    const set = { ...SAVED, accounts: { [SCHOOL.id]: { calendars: ["default", "AAMkAGI2=="] } } };
    expect(accountCalendars(set, [PERSONAL, SCHOOL])[SCHOOL.id]).toEqual(["default", "AAMkAGI2=="]);
  });

  it("gives the account KOS names as the older single Google sign-in's the calendars it read before", () => {
    const older = { ...SAVED, google: { ...SAVED.google, calendars: ["primary", "team@group.calendar.google.com"] } };
    const later: SettingsAccount = { ...PERSONAL, id: "acc_0000000001", label: "School Google" };
    expect(accountCalendars(older, [later, PERSONAL])).toEqual({ [later.id]: ["primary"], [PERSONAL.id]: ["primary"] });
    expect(accountCalendars({ ...older, legacyAccount: PERSONAL.id }, [later, PERSONAL])).toEqual({ [later.id]: ["primary"], [PERSONAL.id]: ["primary", "team@group.calendar.google.com"] });
  });
});
