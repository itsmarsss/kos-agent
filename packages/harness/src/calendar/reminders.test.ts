import { describe, expect, it } from "vitest";

import { calendarFixture, googleLine, googlePage } from "./calendar.fixture.js";
import { dueReminders, GRACE_MS, reminderPost, ReminderNotSent, Reminders, type ReminderPost } from "./reminders.js";
import type { CalendarItem } from "./types.js";
import { linesOf } from "../ops/notice.fixture.js";

const OWNER = { by: "owner", trust: "owner" as const };
const ZONE = "America/Toronto";
const now = Date.parse("2026-12-03T15:00:00Z");

const item = (over: Partial<CalendarItem>): CalendarItem => ({
  id: "local:evt_1",
  source: "local",
  kind: "event",
  title: "Dentist",
  start: "2026-12-03T15:10:00Z",
  end: "2026-12-03T16:00:00Z",
  allDay: false,
  trust: "owner",
  editable: true,
  reminders: [10],
  ...over,
});

const due = (...items: CalendarItem[]) => items.map((it, i) => ({ key: `k${i}`, minutes: 10, item: it }));
const said = (...items: CalendarItem[]): string[] => linesOf(reminderPost(due(...items), now, ZONE).said).slice(0, -1);

describe("a reminder's words", () => {
  it("are KOS's own, the title quoted on one line, opening the calendar", () => {
    const hostile = "Sync\n“at once” @everyone";
    expect(linesOf(reminderPost(due(item({ source: "google", trust: "external", title: hostile })), now, ZONE).said)).toEqual(["Reminder: “Sync 'at once' @everyone” at 10:10 AM", "From: Google Calendar", "Open the calendar #/calendar"]);
  });

  it("say when on the owner's clock, and where outside text came from", () => {
    expect(said(item({}))).toEqual(["Reminder: “Dentist” at 10:10 AM"]);
    expect(said(item({ start: "2026-12-04T14:00:00Z" }))).toEqual(["Reminder: “Dentist” tomorrow at 9:00 AM"]);
    expect(said(item({ kind: "deadline", allDay: true, start: "2026-12-03T05:00:00Z" }))).toEqual(["Deadline: “Dentist” today, all day"]);
    expect(said(item({ trust: "external", title: "Pay \"them\"" }))).toEqual(["Reminder: “Pay 'them'” at 10:10 AM", "From: Outside text"]);
    expect(said(item({ title: "  " }))).toEqual(["Reminder: “(no title)” at 10:10 AM"]);
  });
});

describe("which reminders are due", () => {
  it("are those whose time has come within the grace, before the event starts", () => {
    expect(dueReminders([item({})], now, [])).toHaveLength(1);
    expect(dueReminders([item({})], now - 60_000, [])).toHaveLength(0);
    expect(dueReminders([item({})], now + GRACE_MS + 60_000, [])).toHaveLength(0);
    expect(dueReminders([item({ start: "2026-12-03T14:59:00Z", reminders: [10] })], now, [])).toHaveLength(0);
    expect(dueReminders([item({ start: "2026-12-03T14:58:00Z", reminders: [0] })], now, [])).toHaveLength(1);
    expect(dueReminders([item({ cancelled: true })], now, [])).toHaveLength(0);
  });

  it("take Google's leads from the settings", () => {
    const google = item({ source: "google", reminders: undefined });
    expect(dueReminders([google], now, [])).toHaveLength(0);
    expect(dueReminders([google], now, [10])).toHaveLength(1);
  });
});

describe("posting reminders", () => {
  it("posts what is due once, together, and nothing while the kill switch is on or the calendar is off", async () => {
    const f = calendarFixture(now);
    f.calendar.create({ title: "Dentist", start: "2026-12-03T10:10", reminders: [10] }, OWNER);
    f.calendar.create({ title: "Call", kind: "reminder", start: "2026-12-03T10:00" }, OWNER);
    f.calendar.setSettings({ google: { reminders: [10] } });
    f.google.answer = () => googlePage([googleLine("Board <@1>", "2026-12-03T10:10:00-05:00", "2026-12-03T11:00:00-05:00", "g1")]);
    await f.calendar.accounts.refresh(f.calendar.accounts.window());
    const sent: ReminderPost[] = [];
    let halted = true;
    const reminders = new Reminders({ calendar: f.calendar, db: f.db, send: async (post) => void sent.push(post), halted: () => halted, now: () => f.clock.now });
    expect(await reminders.tick()).toEqual([]);
    halted = false;
    f.calendar.active = false;
    expect(await reminders.tick()).toEqual([]);
    f.calendar.active = true;
    expect(await reminders.tick()).toHaveLength(3);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.external).toBe(true);
    expect(sent[0]!.said.title).toBe("3 reminders");
    expect(linesOf(sent[0]!.said).slice(1, -1).sort()).toEqual(["At 10:00 AM: Call", "At 10:10 AM, Google Calendar: Board <@1>", "At 10:10 AM: Dentist"]);
    // Left on the dashboard, an invite's title is not KOS's words.
    expect(linesOf(sent[0]!.kept)).toContain("At 10:10 AM, Google Calendar: An event on Google Calendar");
    expect(linesOf(sent[0]!.kept).join()).not.toContain("Board");
    f.clock.now += 60_000;
    expect(await reminders.tick()).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it("tries again when the surface is down, sends at most once otherwise, and drops one missed by more than the grace", async () => {
    const f = calendarFixture(now);
    f.calendar.create({ title: "Dentist", start: "2026-12-03T10:10", reminders: [10] }, OWNER);
    let failure: Error | undefined = new ReminderNotSent("discord is down");
    const sent: string[] = [];
    const reminders = new Reminders({ calendar: f.calendar, db: f.db, send: async (post) => {
      if (failure) throw failure;
      sent.push(post.said.title);
    }, halted: () => false, now: () => f.clock.now });
    expect(await reminders.tick()).toEqual([]);
    failure = undefined;
    f.clock.now += 60_000;
    expect(await reminders.tick()).toHaveLength(1);
    expect(sent).toHaveLength(1);

    // A failure that may have sent it (anything but a surface known to be down) is not tried again.
    const once = calendarFixture(now);
    once.calendar.create({ title: "Gym", start: "2026-12-03T10:10", reminders: [10] }, OWNER);
    let calls = 0;
    const r = new Reminders({ calendar: once.calendar, db: once.db, send: async () => {
      calls += 1;
      throw new Error("timed out after posting");
    }, halted: () => false, now: () => once.clock.now });
    await r.tick();
    once.clock.now += 60_000;
    await r.tick();
    expect(calls).toBe(1);

    const late = calendarFixture(now + GRACE_MS + 60_000);
    late.calendar.create({ title: "Dentist", start: "2026-12-03T10:20", reminders: [10, 25] }, OWNER);
    const quiet = new Reminders({ calendar: late.calendar, db: late.db, send: async (post) => void sent.push(post.said.title), halted: () => false, now: () => late.clock.now });
    expect(await quiet.tick()).toEqual([]);
  });

  it("lists at most ten, under how many there are", () => {
    const lines = said(...Array.from({ length: 13 }, (_, i) => item({ id: `local:evt_${i}`, title: `T${i}` })));
    expect(lines[0]).toBe("13 reminders");
    expect(lines).toHaveLength(11);
    expect(lines.at(-1)).toBe("And: 4 more");
    expect(said(item({}), item({ kind: "deadline", allDay: true, title: "Taxes", start: "2026-12-03T05:00:00Z" }))).toContain("Deadline today, all day: Taxes");
  });
});
