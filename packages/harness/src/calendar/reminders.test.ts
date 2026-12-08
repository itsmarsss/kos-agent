import { describe, expect, it } from "vitest";

import { calendarFixture, googleLine, googlePage } from "./calendar.fixture.js";
import { dueReminders, GRACE_MS, reminderLine, reminderPost, ReminderNotSent, Reminders, type ReminderPost } from "./reminders.js";
import type { CalendarItem } from "./types.js";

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

describe("a reminder's words", () => {
  it("are KOS's fixed template, the title quoted on one line with nothing Discord would read as markup", () => {
    const hostile = "Sync\n@everyone **click** [here](https://evil.example/x) <@123> `code` # head discord.gg/abc";
    const line = reminderLine(item({ source: "google", trust: "external", title: hostile }), now, ZONE);
    expect(line).toBe(
      "Reminder: “Sync \\@everyone \\*\\*click\\*\\* \\[here\\]\\(<https://evil.example/x>\\) \\<\\@123\\> \\`code\\` \\# head discord\\.gg/abc” at 10:10 (Google Calendar)",
    );
    expect(line).not.toContain("\n");
  });

  it("say when on the owner's clock, and where outside text came from", () => {
    expect(reminderLine(item({}), now, ZONE)).toBe("Reminder: “Dentist” at 10:10");
    expect(reminderLine(item({ start: "2026-12-04T14:00:00Z" }), now, ZONE)).toBe("Reminder: “Dentist” tomorrow at 09:00");
    expect(reminderLine(item({ kind: "deadline", allDay: true, start: "2026-12-03T05:00:00Z" }), now, ZONE)).toBe("Deadline: “Dentist” today, all day");
    expect(reminderLine(item({ trust: "external", title: "Pay \"them\"" }), now, ZONE)).toBe("Reminder: “Pay 'them'” at 10:10 (written after reading outside text)");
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
    expect(sent[0]!.text.split("\n").sort()).toEqual(["- Reminder: “Board \\<\\@1\\>” at 10:10 (Google Calendar)", "- Reminder: “Call” at 10:00", "- Reminder: “Dentist” at 10:10"]);
    // Left on the dashboard, an invite's title is not KOS's words.
    expect(sent[0]!.dashboard).not.toContain("Board");
    expect(sent[0]!.dashboard).toContain("Reminder: an event on Google Calendar at 10:10 (its title is shown in the calendar)");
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
      sent.push(post.text);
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
    const quiet = new Reminders({ calendar: late.calendar, db: late.db, send: async (post) => void sent.push(post.text), halted: () => false, now: () => late.clock.now });
    expect(await quiet.tick()).toEqual([]);
  });

  it("puts at most ten lines in a post and counts the rest", () => {
    const due = Array.from({ length: 13 }, (_, i) => ({ key: `k${i}`, minutes: 10, item: item({ id: `local:evt_${i}`, title: `T${i}` }) }));
    const post = reminderPost(due, now, ZONE);
    expect(post.text.split("\n")).toHaveLength(11);
    expect(post.text.split("\n").at(-1)).toBe("- and 3 more");
  });
});
