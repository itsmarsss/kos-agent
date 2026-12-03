import { describe, expect, it } from "vitest";

import { applySettings, CALENDAR_DEFAULTS, parseCalendarSettings } from "./feed.js";
import { calendarFixture, googleLine, googlePage } from "./calendar.fixture.js";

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
    f.runs.push({ id: 3, kind: "cron", ref: "7", status: "error", error: "the model was unreachable", startedAt: Date.parse("2026-12-03T13:00:00Z"), finishedAt: Date.parse("2026-12-03T13:01:00Z"), durationMs: 60_000 });
    const feed = await f.calendar.read({ range: week, google: true });
    expect(feed.items.map((i) => `${i.source}:${i.title}`)).toEqual(["cron:Daily digest", "local:Dinner", "local:Day off", "google:Standup", "cron:Daily digest"]);
    expect(feed.items[0]).toMatchObject({ kind: "run", state: "error", error: "the model was unreachable", runId: 3, jobId: 7, end: "2026-12-03T13:01:00Z" });
    expect(feed.items[4]).toMatchObject({ kind: "run", state: "scheduled", end: null, start: "2026-12-04T13:00:00Z" });
    expect(feed).toMatchObject({ timezone: "America/Toronto", from: "2026-12-03T05:00:00Z", to: "2026-12-10T05:00:00Z" });
    expect(feed.sources).toMatchObject({ local: { ok: true }, google: { ok: true, stale: false }, cron: { ok: true }, task: { ok: true } });
  });

  it("withholds Google where the reader may not see it, without an error and without asking it", async () => {
    const f = calendarFixture();
    const feed = await f.calendar.read({ range: week, google: false });
    expect(feed.sources.google).toEqual({ ok: true, withheld: true });
    expect(f.google.calls).toEqual([]);
  });

  it("answers from the other sources when one fails, saying which", async () => {
    const f = calendarFixture();
    f.calendar.create({ title: "Mine", start: "2026-12-03T19:00" }, OWNER);
    f.lists.push({ slug: "Not A Slug", name: "Broken" });
    const feed = await f.calendar.read({ range: week, google: true });
    expect(feed.items.map((i) => i.title)).toEqual(["Mine"]);
    expect(feed.sources.task).toMatchObject({ ok: false });
  });

  it("reads only the sources asked for", async () => {
    const f = calendarFixture();
    f.calendar.create({ title: "Mine", start: "2026-12-03T19:00" }, OWNER);
    const feed = await f.calendar.read({ range: week, sources: ["cron"], google: true });
    expect(feed.items).toEqual([]);
    expect(Object.keys(feed.sources)).toEqual(["cron"]);
  });

  it("refuses a range backwards or longer than 400 days", async () => {
    const f = calendarFixture();
    await expect(f.calendar.read({ range: { from: week.to, to: week.from }, google: true })).rejects.toThrow(/after from/);
    await expect(f.calendar.read({ range: { from: 0, to: 500 * 86_400_000 }, google: true })).rejects.toThrow(/400 days/);
  });

  it("leaves schedules' upcoming runs past the cap listed as cut short", async () => {
    const f = calendarFixture();
    f.jobs.push({ id: 9, name: "Every minute", schedule: "* * * * *", type: "actions", query: null, condition: null, actions: [], prompt: null, projectSlug: null, task: "reasoning", agent: null, toolAllow: null, enabled: true, createdAt: 0, updatedAt: 0 });
    f.upcoming.set(9, Array.from({ length: 100 }, (_, i) => f.clock.now + (i + 1) * 60_000));
    const feed = await f.calendar.read({ range: week, sources: ["cron"], google: true });
    expect(feed.items).toHaveLength(100);
    expect(feed.sources.cron).toEqual({ ok: true, truncated: [9] });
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
});
