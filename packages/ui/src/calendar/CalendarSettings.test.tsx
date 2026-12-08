// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { CalendarSettings } from "../api.js";
import { accountCalendars, formOf, formProblems, settingsChange, type SettingsAccount } from "./CalendarSettings.js";

const SAVED: CalendarSettings = { google: { calendars: ["primary"], refreshMinutes: 15, pastDays: 7, futureDays: 60, reminders: [] }, accounts: {}, defaultReminders: [10], note: true };
const ON = { mail: true, calendar: true, files: true };
const PERSONAL: SettingsAccount = { id: "acc_3f9a0c12de", provider: "google", label: "Personal", color: "blue", capabilities: ON, createdAt: "2026-11-01T00:00:00Z", address: "me@gmail.com" };
const SCHOOL: SettingsAccount = { id: "acc_77b2e04a91", provider: "microsoft", label: "School", color: "green", capabilities: ON, createdAt: "2026-12-01T00:00:00Z", address: "me@school.edu" };

describe("the calendar's settings", () => {
  it("sends only what changed, numbers as numbers", () => {
    const form = { ...formOf(SAVED), refreshMinutes: "30", note: false };
    expect(settingsChange(form, SAVED)).toEqual({ google: { refreshMinutes: 30 }, note: false });
    expect(settingsChange(formOf(SAVED), SAVED)).toEqual({});
  });

  it("holds a number KOS would refuse, by its field", () => {
    expect(formProblems({ ...formOf(SAVED), refreshMinutes: "2", futureDays: "1.5" })).toEqual({ refreshMinutes: "A whole number from 5 to 1,440.", futureDays: "A whole number from 1 to 365." });
    expect(formProblems(formOf(SAVED))).toEqual({});
  });

  it("reads each account's own calendar until told otherwise: Google's primary, Outlook's default", () => {
    expect(accountCalendars(SAVED, [PERSONAL, SCHOOL])).toEqual({ [PERSONAL.id]: ["primary"], [SCHOOL.id]: ["default"] });
    const set = { ...SAVED, accounts: { [SCHOOL.id]: { calendars: ["default", "AAMkAGI2=="] } } };
    expect(accountCalendars(set, [PERSONAL, SCHOOL])[SCHOOL.id]).toEqual(["default", "AAMkAGI2=="]);
  });

  it("gives the older single Google sign-in's account the calendars it read before", () => {
    const older = { ...SAVED, google: { ...SAVED.google, calendars: ["primary", "team@group.calendar.google.com"] } };
    const later: SettingsAccount = { ...PERSONAL, id: "acc_0000000001", label: "School Google", createdAt: "2026-12-05T00:00:00Z" };
    expect(accountCalendars(older, [later, PERSONAL])).toEqual({ [later.id]: ["primary"], [PERSONAL.id]: ["primary", "team@group.calendar.google.com"] });
  });

  it("sends an account's calendars only once the owner changed them", () => {
    const form = formOf(SAVED, [PERSONAL, SCHOOL]);
    expect(settingsChange(form, SAVED, [PERSONAL, SCHOOL])).toEqual({});
    const changed = { ...form, accounts: { ...form.accounts, [SCHOOL.id]: ["default", "AAMkAGI2=="] } };
    expect(settingsChange(changed, SAVED, [PERSONAL, SCHOOL])).toEqual({ accounts: { [SCHOOL.id]: { calendars: ["default", "AAMkAGI2=="] } } });
  });
});
