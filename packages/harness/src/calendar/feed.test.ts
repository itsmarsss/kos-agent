import { describe, expect, it } from "vitest";

import { applySettings, CALENDAR_DEFAULTS, parseCalendarSettings } from "./feed.js";
import { calendarFixture, GOOGLE_ACCOUNT, googleLine, googlePage } from "./calendar.fixture.js";

const OWNER = { by: "owner", trust: "owner" as const };
const week = { from: Date.parse("2026-12-03T05:00:00Z"), to: Date.parse("2026-12-10T05:00:00Z") };

describe("the feed", () => {
  it("merges every source over one range, in order, all-day first on a shared start", async () => {
    const f = calendarFixture();
    f.calendar.create({ title: "Dinner", start: "2026-12-03T19:00", end: "2026-12-03T21:00" }, OWNER);
    f.calendar.create({ title: "Day off", date: "2026-12-04" }, OWNER);
    f.google.answer = () => googlePage([googleLine("Standup", "2026-12-04T00:00:00-05:00", "2026-12-04T00:15:00-05:00", "g1")]);
    f.jobs.push({ id: 7, name: "Daily digest", schedule: "0 8 * * *", type: "self_prompt", query: null, condition: null, actions: null, prompt: "x", projectSlug: null, task: "reasoning", agent: null, toolAllow: null, enabled: true, createdAt: 0, updatedAt: 0 });
    f.upcoming.set(7, [Date.parse("2026-12-04T13:00:00Z"), Date.parse("2026-12-11T13:00:00Z")]);
    f.runs.push({ id: 3, kind: "cron", ref: "7", status: "error", error: "the model was unreachable", startedAt: Date.parse("2026-12-03T13:00:00Z"), finishedAt: Date.parse("2026-12-03T13:01:00Z"), durationMs: 60_000, parentId: null });
    const feed = await f.calendar.read({ range: week, accounts: true });
    expect(feed.items.map((i) => `${i.source}:${i.title}`)).toEqual(["cron:Daily digest", "local:Dinner", "local:Day off", "google:Standup", "cron:Daily digest"]);
    expect(feed.items[0]).toMatchObject({ kind: "run", state: "error", error: "the model was unreachable", runId: 3, jobId: 7, end: "2026-12-03T13:01:00Z" });
    expect(feed.items[4]).toMatchObject({ kind: "run", state: "scheduled", end: null, start: "2026-12-04T13:00:00Z" });
    expect(feed).toMatchObject({ timezone: "America/Toronto", from: "2026-12-03T05:00:00Z", to: "2026-12-10T05:00:00Z" });
    expect(feed.sources).toMatchObject({ local: { ok: true }, google: { ok: true, stale: false }, cron: { ok: true }, task: { ok: true } });
  });

  it("names whose work an item is: a schedule's blob and project, an event's thread", async () => {
    const f = calendarFixture();
    const job = { schedule: "0 8 * * *", type: "self_prompt" as const, query: null, condition: null, actions: null, prompt: "x", task: "reasoning" as const, toolAllow: null, enabled: true, createdAt: 0, updatedAt: 0 };
    f.jobs.push({ ...job, id: 7, name: "blob.watch", projectSlug: null, agent: "watch" }, { ...job, id: 8, name: "Digest", projectSlug: "school", agent: null });
    f.upcoming.set(7, [Date.parse("2026-12-04T13:00:00Z")]);
    f.upcoming.set(8, [Date.parse("2026-12-04T13:00:00Z")]);
    f.runs.push({ id: 3, kind: "cron", ref: "7", status: "error", error: "x", startedAt: Date.parse("2026-12-03T13:00:00Z"), finishedAt: Date.parse("2026-12-03T13:01:00Z"), durationMs: 60_000, parentId: null });
    for (const by of ["owner", "kos", "orchestrator:owner", "agent:watch", "project:school", "cron:7", "cron:8", "cron:99", "discord:thread:1"]) f.calendar.create({ title: by, start: "2026-12-05T19:00" }, { by, trust: "owner" });
    const feed = await f.calendar.read({ range: week, accounts: true });
    const work = (i: (typeof feed.items)[number]): unknown => ({ blob: i.blob, project: i.project, chat: i.chat });
    expect(Object.fromEntries(feed.items.map((i) => [`${i.title} ${i.state ?? ""}`, work(i)]))).toEqual({
      "blob.watch error": { blob: "watch" },
      "blob.watch scheduled": { blob: "watch" },
      "Digest scheduled": { project: "school" },
      "owner ": {},
      "kos ": {},
      "orchestrator:owner ": {},
      "agent:watch ": { blob: "watch" },
      "cron:7 ": { blob: "watch" },
      "cron:8 ": { project: "school" },
      "cron:99 ": {},
      "project:school ": { project: "school" },
      "discord:thread:1 ": { chat: "discord:thread:1" },
    });
  });

  it("withholds Google where the reader may not see it, without an error and without asking it", async () => {
    const f = calendarFixture();
    const feed = await f.calendar.read({ range: week, accounts: false });
    expect(feed.sources.google).toEqual({ ok: true, withheld: true });
    expect(f.google.calls).toEqual([]);
  });

  it("answers from the other sources when one fails, saying which", async () => {
    const f = calendarFixture();
    f.calendar.create({ title: "Mine", start: "2026-12-03T19:00" }, OWNER);
    f.lists.push({ slug: "Not A Slug", name: "Broken" });
    const feed = await f.calendar.read({ range: week, accounts: true });
    expect(feed.items.map((i) => i.title)).toEqual(["Mine"]);
    expect(feed.sources.task).toMatchObject({ ok: false });
  });

  it("reads only the sources asked for", async () => {
    const f = calendarFixture();
    f.calendar.create({ title: "Mine", start: "2026-12-03T19:00" }, OWNER);
    const feed = await f.calendar.read({ range: week, sources: ["cron"], accounts: true });
    expect(feed.items).toEqual([]);
    expect(Object.keys(feed.sources)).toEqual(["cron"]);
  });

  it("refuses a range backwards or longer than 400 days", async () => {
    const f = calendarFixture();
    await expect(f.calendar.read({ range: { from: week.to, to: week.from }, accounts: true })).rejects.toThrow(/after from/);
    await expect(f.calendar.read({ range: { from: 0, to: 500 * 86_400_000 }, accounts: true })).rejects.toThrow(/400 days/);
  });

  it("sends a schedule's busy day as one counted item, its failures still on their own, and a quiet day run by run", async () => {
    const f = calendarFixture();
    f.jobs.push({ id: 5, name: "Hourly scan", schedule: "7 * * * *", type: "self_prompt", query: null, condition: null, actions: null, prompt: "x", projectSlug: null, task: "reasoning", agent: null, toolAllow: null, enabled: true, createdAt: 0, updatedAt: 0 });
    // From 00:07 to 09:07 in Toronto on Dec 3 it ran ten times, the fifth failed; from 10:07 it fires each hour.
    for (let h = 0; h < 10; h += 1) {
      const at = Date.parse("2026-12-03T05:07:00Z") + h * 3_600_000;
      f.runs.push({ id: 100 + h, kind: "cron", ref: "5", status: h === 4 ? "error" : "ok", error: h === 4 ? "boom\nsecond line" : null, startedAt: at, finishedAt: at + 20_000, durationMs: 20_000, parentId: null });
    }
    f.upcoming.set(5, Array.from({ length: 400 }, (_, i) => Date.parse("2026-12-03T15:07:00Z") + i * 3_600_000));
    // Two runs on Dec 2 are not busy: listed as they are.
    f.runs.push({ id: 90, kind: "cron", ref: "5", status: "ok", error: null, startedAt: Date.parse("2026-12-02T14:07:00Z"), finishedAt: null, durationMs: null, parentId: null });
    f.runs.push({ id: 91, kind: "cron", ref: "5", status: "ok", error: null, startedAt: Date.parse("2026-12-02T15:07:00Z"), finishedAt: null, durationMs: null, parentId: null });
    const feed = await f.calendar.read({ range: { from: Date.parse("2026-12-02T05:00:00Z"), to: Date.parse("2026-12-05T05:00:00Z") }, sources: ["cron"], accounts: true });
    expect(feed.items.map((i) => i.id)).toEqual(["cron:run/90", "cron:run/91", "cron:day/5@2026-12-03", "cron:run/104", "cron:day/5@2026-12-04"]);
    expect(feed.items[2]).toMatchObject({ allDay: true, date: "2026-12-03", endDate: "2026-12-04", start: "2026-12-03T05:00:00Z", jobId: 5, state: "error", nextRun: "2026-12-03T15:07:00Z", tally: { total: 24, states: { ok: 9, error: 1, scheduled: 14 } } });
    expect(feed.items[3]).toMatchObject({ state: "error", error: "boom" });
    expect(feed.items[4]).toMatchObject({ tally: { total: 24, states: { scheduled: 24 } } });
  });

  it("counts a busy day's runs that had nothing new within its skipped", async () => {
    const f = calendarFixture();
    for (let h = 0; h < 10; h += 1) f.runs.push({ id: 100 + h, kind: "cron", ref: "5", status: h ? "skipped" : "ok", error: h > 1 ? "nothing new" : null, startedAt: Date.parse("2026-12-03T05:07:00Z") + h * 3_600_000, finishedAt: null, durationMs: null, parentId: null });
    const { items } = await f.calendar.read({ range: { from: Date.parse("2026-12-03T05:00:00Z"), to: Date.parse("2026-12-04T05:00:00Z") }, sources: ["cron"], accounts: true });
    expect(items).toMatchObject([{ id: "cron:day/5@2026-12-03", state: "ok", tally: { total: 10, states: { ok: 1, skipped: 9 }, nothingNew: 8 } }]);
  });

  it("counts a busy day whole whatever hour a read starts at, so Home and the page fold it the same", async () => {
    const f = calendarFixture();
    f.jobs.push({ id: 5, name: "Hourly scan", schedule: "7 * * * *", type: "self_prompt", query: null, condition: null, actions: null, prompt: "x", projectSlug: null, task: "reasoning", agent: null, toolAllow: null, enabled: true, createdAt: 0, updatedAt: 0 });
    for (let h = 0; h < 10; h += 1) f.runs.push({ id: 100 + h, kind: "cron", ref: "5", status: "ok", error: null, startedAt: Date.parse("2026-12-03T05:07:00Z") + h * 3_600_000, finishedAt: null, durationMs: null, parentId: null });
    f.upcoming.set(5, Array.from({ length: 200 }, (_, i) => Date.parse("2026-12-03T15:07:00Z") + i * 3_600_000));
    const page = await f.calendar.read({ range: { from: Date.parse("2026-12-03T05:00:00Z"), to: Date.parse("2026-12-04T05:00:00Z") }, sources: ["cron"], accounts: true });
    const home = await f.calendar.read({ range: { from: f.clock.now, to: f.clock.now + 3_600_000 }, sources: ["cron"], accounts: true });
    expect(home.items.map((i) => [i.id, i.tally?.total])).toEqual(page.items.map((i) => [i.id, i.tally?.total]));
    expect(page.items).toEqual([expect.objectContaining({ id: "cron:day/5@2026-12-03", tally: { total: 24, states: { ok: 10, scheduled: 14 } } })]);
  });

  it("counts a schedule's runs past the cap no further, and says so on the last day counted", async () => {
    const f = calendarFixture();
    f.jobs.push({ id: 9, name: "Every minute", schedule: "* * * * *", type: "actions", query: null, condition: null, actions: [], prompt: null, projectSlug: null, task: "reasoning", agent: null, toolAllow: null, enabled: true, createdAt: 0, updatedAt: 0 });
    f.upcoming.set(9, Array.from({ length: 20_000 }, (_, i) => f.clock.now + (i + 1) * 60_000));
    const feed = await f.calendar.read({ range: week, sources: ["cron"], accounts: true });
    // From 10:01 on Dec 3 in Toronto: 839 runs that day, then 1,440 a day.
    expect(feed.items.map((i) => [i.date, i.tally?.total, i.tally?.more])).toEqual([
      ["2026-12-03", 839, undefined],
      ["2026-12-04", 1440, undefined],
      ["2026-12-05", 1440, undefined],
      ["2026-12-06", 1440, undefined],
      ["2026-12-07", 1440, undefined],
      ["2026-12-08", 1440, undefined],
      ["2026-12-09", 1440, undefined],
    ]);
    expect(feed.sources.cron).toEqual({ ok: true });
    const longer = await f.calendar.read({ range: { from: week.from, to: week.to + 7 * 86_400_000 }, sources: ["cron"], accounts: true });
    expect(longer.items.at(-1)).toMatchObject({ date: "2026-12-10", tally: { total: 10_000 - 839 - 6 * 1440, more: true } });
    expect(longer.sources.cron).toEqual({ ok: true, truncated: [9] });
  });

  it("sends a change to the source the item came from, and says how to change the others", () => {
    const f = calendarFixture();
    const item = f.calendar.create({ title: "Mine", start: "2026-12-03T19:00", recurrence: "FREQ=DAILY;COUNT=2" }, OWNER);
    expect(f.calendar.update(`local:${item.eventId}@2026-12-04`, { title: "Moved" }, {}, OWNER)).toMatchObject({ title: "Moved", start: "2026-12-05T00:00:00Z" });
    expect(f.calendar.local.get(item.eventId!)!.exdates).toEqual(["2026-12-04"]);
    expect(() => f.calendar.update("google:primary/g1", { title: "x" }, {}, OWNER)).toThrow(/read-only/);
    expect(() => f.calendar.remove("cron:7@2026-12-04T13:00:00Z", {})).toThrow(/its schedule/);
    expect(() => f.calendar.remove("task:chores/1", {})).toThrow(/tasks.set_due/);
  });
});

describe("calendar settings", () => {
  it("checks a change whole and falls back to the defaults for what was stored wrong", () => {
    expect(() => applySettings(CALENDAR_DEFAULTS, { google: { refreshMinutes: 1 } })).toThrow(/refreshMinutes/);
    expect(() => applySettings(CALENDAR_DEFAULTS, { google: { calendars: ["a b"] } })).toThrow(/calendar ids/);
    expect(applySettings(CALENDAR_DEFAULTS, { defaultReminders: [30, 5, 5], google: { reminders: [10] } })).toMatchObject({ defaultReminders: [5, 30], google: { reminders: [10] } });
    expect(parseCalendarSettings({ note: "yes" })).toEqual(CALENDAR_DEFAULTS);
  });

  it("forgets an account's cache when the calendars it reads change, the migrated account's older setting included", async () => {
    const f = calendarFixture();
    f.google.answer = () => googlePage([googleLine("Standup", "2026-12-04T00:00:00-05:00", "2026-12-04T00:15:00-05:00", "g1")]);
    await f.calendar.accounts.refresh(f.calendar.accounts.window());
    const rows = () => f.db.prepare(`SELECT COUNT(*) AS n FROM calendar_account_events WHERE account_id = ?`).get(GOOGLE_ACCOUNT);
    expect(rows()).toEqual({ n: 1 });
    f.calendar.setSettings({ google: { calendars: ["primary", "team@group.calendar.google.com"] } });
    expect(rows()).toEqual({ n: 0 });
    await f.calendar.accounts.refresh(f.calendar.accounts.window());
    f.calendar.setSettings({ accounts: { [GOOGLE_ACCOUNT]: { calendars: ["primary"] } } });
    expect(rows()).toEqual({ n: 0 });
  });
});
