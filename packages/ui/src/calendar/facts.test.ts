import { describe, expect, it } from "vitest";
import type { CalendarItem } from "@kos/shared/calendar";

import type { LocalEvent } from "../api.js";
import { fixedWords, itemFacts, trustWords } from "./facts.js";
import { runError, runState } from "./items.js";

const ZONE = "America/Toronto";
const NOW = Date.parse("2026-12-03T15:00:00Z");
const base = { allDay: false, trust: "owner" as const, editable: false };
const work = (item: CalendarItem, more = {}): Record<string, unknown> => Object.fromEntries(itemFacts(item, ZONE, more, NOW).flatMap((f) => (f.work ? [[f.label, f.work]] : [])));
const facts = (item: CalendarItem, more = {}): Record<string, string> => Object.fromEntries(itemFacts(item, ZONE, more, NOW).map((f) => [f.label, f.value]));

describe("what an item's sheet and card say", () => {
  it("tells a run's outcome and length, and its schedule: how often, what it does, where, next", () => {
    const run: CalendarItem = { ...base, id: "cron:run/7", source: "cron", kind: "run", title: "Scan", start: "2026-12-03T14:07:00Z", end: "2026-12-03T14:07:20Z", jobId: 5, runId: 7, state: "error", error: "boom" };
    const detail = { schedule: { id: 5, name: "Scan", schedule: "7 * * * *", enabled: true, type: "self_prompt" as const, project: "career", blob: "scout", about: "Scan the boards.", instructions: "Scan the boards.", nextRun: "2026-12-03T15:07:00Z", recent: [] }, run: { runId: 7, state: "error" as const, start: run.start, end: run.end, durationMs: 20_000, error: "boom\nmore" } };
    const said = facts(run, { detail });
    expect(said).toMatchObject({ Outcome: "Failed", Took: "20s", Does: "Scan the boards." });
    // Whose work it is, as mentions: from the feed, else the schedule's detail.
    expect(work(run, { detail })).toEqual({ Blob: [{ kind: "blob", id: "scout" }], Project: [{ kind: "project", id: "career" }] });
    expect(work({ ...run, blob: "watch" }, {})).toEqual({ Blob: [{ kind: "blob", id: "watch" }] });
    expect(said.Schedule).toBe("Every hour at 7 minutes past");
    expect(said["Next run"]).toMatch(/^Today, 10:07/);
    expect(fixedWords(run)).toBe("Moves with its schedule.");
    const paused = facts(run, { detail: { ...detail, schedule: { ...detail.schedule, enabled: false } } });
    expect(paused.Schedule).toMatch(/, off$/);
    expect(paused["Next run"]).toBeUndefined();
  });

  it("says a run whose check found nothing had nothing new, as Runs does, and not as an error", () => {
    const run: CalendarItem = { ...base, id: "cron:run/8", source: "cron", kind: "run", title: "Scan", start: "2026-12-03T14:07:00Z", end: null, jobId: 5, runId: 8, state: "skipped", error: "nothing new" };
    expect(facts(run).Outcome).toBe("Nothing new");
    expect(runState(run)).toBe("unchanged");
    expect(runError(run)).toBeUndefined();
    expect(facts({ ...run, error: "the model was busy" }).Outcome).not.toBe("Nothing new");
    expect(runError({ ...run, error: "the model was busy" })).toBe("the model was busy");
  });

  it("tells a KOS event's repeat, reminders and who made it, and a task's list and status", () => {
    const standup: CalendarItem = { ...base, editable: true, id: "local:evt_000000000002@2026-12-04", source: "local", kind: "event", title: "Standup", start: "2026-12-04T14:30:00Z", end: "2026-12-04T14:45:00Z", eventId: "evt_000000000002", reminders: [10, 0], recurrence: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", location: "Room 4" };
    const event = { madeBy: "chat_abc", updatedAt: "2026-12-02T20:00:00Z" } as LocalEvent;
    expect(facts(standup, { event })).toMatchObject({ Kind: "Event", Repeats: "Every weekday", Reminds: "10 minutes before, At the start", Where: "Room 4", "Last changed by": "KOS" });
    expect(facts(standup, { event: { ...event, madeBy: "owner" } })["Last changed by"]).toBe("You");
    // The thread that wrote it, from the feed, as its mention.
    expect(itemFacts({ ...standup, chat: "chat_abc" }, ZONE, {}, NOW).find((f) => f.label === "Last changed by")).toEqual({ label: "Last changed by", value: "KOS, in", work: [{ kind: "chat", id: "chat_abc" }] });
    expect(fixedWords(standup)).toBeUndefined();
    const task: CalendarItem = { ...base, id: "task:errands/1", source: "task", kind: "task", title: "Stamps", start: "2026-12-04T05:00:00Z", end: "2026-12-05T05:00:00Z", allDay: true, date: "2026-12-04", endDate: "2026-12-05", list: "errands", taskId: 1, done: false };
    expect(facts(task, { detail: { task: { list: "errands", listName: "Errands", due: "2026-12-04", done: false, createdAt: "2026-12-03T14:00:00Z" } } })).toMatchObject({ List: "Errands", Status: "Open", Added: expect.stringMatching(/^Today, 9:00/) });
    const invite: CalendarItem = { ...base, trust: "external", id: "google:primary/x", source: "google", kind: "event", title: "Lunch", start: "2026-12-04T17:00:00Z", end: "2026-12-04T18:00:00Z", calendarId: "primary" };
    expect(facts(invite)).toMatchObject({ Calendar: "Your own" });
    expect(fixedWords(invite)).toMatch(/Google Calendar/);
  });

  it("says why words may not be the owner's, true of the owner's own Google entries too", () => {
    const at = { start: "2026-12-04T17:00:00Z", end: null, kind: "event" as const };
    expect(trustWords({ ...base, ...at, id: "google:primary/x", source: "google", title: "Dentist", trust: "external" })?.short).toBe("from Google Calendar, may be someone else's invite");
    expect(trustWords({ ...base, ...at, id: "task:shared/1", source: "task", kind: "task", title: "Buy", trust: "external" })?.short).toBe("written by a guest");
    expect(trustWords({ ...base, ...at, id: "local:evt_1", source: "local", title: "Plan", trust: "external" })?.short).toBe("written after reading outside text");
    expect(trustWords({ ...base, ...at, id: "local:evt_2", source: "local", title: "Mine" })).toBeUndefined();
  });
});
