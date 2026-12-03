import { describe, expect, it } from "vitest";

import { calendarFixture } from "./calendar.fixture.js";
import { projectTable } from "../systems/identifiers.js";

const job = { id: 5, name: "Hourly scan", schedule: "7 * * * *", type: "self_prompt" as const, query: null, condition: null, actions: null, prompt: "Scan the boards.\n\nUse key sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA for it.", projectSlug: "career", task: "reasoning" as const, agent: "scout", toolAllow: null, enabled: true, createdAt: 0, updatedAt: 0 };

describe("an item's detail", () => {
  it("says what a run's schedule is and does, how it went lately and when it runs next, its keys masked", () => {
    const f = calendarFixture();
    f.jobs.push(job);
    f.upcoming.set(5, [f.clock.now + 7 * 60_000]);
    for (let i = 1; i <= 7; i += 1) f.runs.push({ id: i, kind: "cron", ref: "5", status: i === 7 ? "error" : "ok", error: i === 7 ? "line one\nline two\nline three\nline four\nline five" : null, startedAt: f.clock.now - (8 - i) * 3_600_000, finishedAt: f.clock.now - (8 - i) * 3_600_000 + 20_000, durationMs: 20_000 });
    const past = f.calendar.detail("cron:run/7")!;
    expect(past.schedule).toMatchObject({ id: 5, name: "Hourly scan", schedule: "7 * * * *", project: "career", blob: "scout", enabled: true, nextRun: "2026-12-03T15:07:00Z" });
    expect(past.schedule!.about).toMatch(/^Scan the boards\. Use key /);
    expect(past.schedule!.about).not.toContain("sk-ant-api03");
    expect(past.schedule!.recent.map((r) => r.runId)).toEqual([7, 6, 5, 4, 3]);
    expect(past.run).toMatchObject({ runId: 7, state: "error", durationMs: 20_000, error: "line one\nline two\nline three\nline four" });
    // An upcoming run and a folded day name the schedule alone.
    expect(f.calendar.detail("cron:5@2026-12-03T15:07:00Z")).toMatchObject({ schedule: { id: 5 } });
    expect(f.calendar.detail("cron:day/5@2026-12-03")?.run).toBeUndefined();
    expect(f.calendar.detail("cron:run/999")).toBeUndefined();
  });

  it("tells a task's list and status, and moves its due date as tasks.set_due does", () => {
    const f = calendarFixture();
    f.lists.push({ slug: "errands", name: "Errands" });
    const table = projectTable("errands", "items");
    f.db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, title TEXT, done INTEGER, created_at INTEGER, due TEXT)`);
    f.db.prepare(`INSERT INTO ${table} (title, done, created_at, due) VALUES ('Stamps', 0, ?, '2026-12-04')`).run(f.clock.now);
    expect(f.calendar.detail("task:errands/1")).toEqual({ task: { list: "errands", listName: "Errands", due: "2026-12-04", done: false, createdAt: "2026-12-03T15:00:00Z" } });
    expect(f.calendar.setTaskDue("task:errands/1", "2026-12-05T09:30")).toMatchObject({ id: "task:errands/1", allDay: false, start: "2026-12-05T14:30:00Z" });
    expect(f.calendar.setTaskDue("task:errands/1", "2026-12-06")).toMatchObject({ allDay: true, date: "2026-12-06" });
    expect(() => f.calendar.setTaskDue("task:errands/1", "Friday")).toThrow(/YYYY-MM-DD/);
    expect(() => f.calendar.setTaskDue("task:errands/9", "2026-12-06")).toThrow(/no task 9/);
    expect(() => f.calendar.setTaskDue("task:nope/1", "2026-12-06")).toThrow(/no tasks list/);
    expect(() => f.calendar.setTaskDue("local:evt_000000000001", "2026-12-06")).toThrow(/not a task/);
  });
});
