import { NO_PROJECT } from "@kos/shared";
import { describe, expect, it } from "vitest";

import type { Conversation, CronJob, Project, RunRecord, TimelineRun } from "./api.js";
import { byDay, checkedWords, dayLabel, errorLine, failStreak, momentInLine, runContext, runKind, runShown, stepsWords, streakWords, viewOfRun } from "./runview.js";

const DAY = 86_400_000;
const at = Date.now();

const run = (over: Partial<TimelineRun>): TimelineRun => ({ id: 1, kind: "chat", ref: "c1", status: "ok", error: null, startedAt: at, finishedAt: at + 10, durationMs: 10, inner: [], steps: 0, failedSteps: 0, ...over });
const crons = [
  { id: 9, name: "Invoice check", schedule: "0 8 * * 2", type: "self_prompt", enabled: true, projectSlug: "bakery", conversationId: "cron:9" },
  { id: 6, name: "blob.recap", schedule: "0 18 * * *", type: "self_prompt", enabled: true, conversationId: "agent:recap" },
  { id: 2, name: "kos.memory", schedule: "0 3 * * *", type: "self_prompt", enabled: true },
] as CronJob[];
const chats = [
  { id: "c1", title: "Weekend menu", projectSlug: "bakery", kind: "chat" },
  { id: "cron:9", title: "Invoice check", projectSlug: "bakery", kind: "schedule" },
  { id: "agent:recap", title: "Recap", projectSlug: null, kind: "agent", role: "recap", face: { hue: 40 } },
  { id: "orchestrator:owner", title: "KOS", projectSlug: null, kind: "orchestrator" },
] as Conversation[];
const projects = [{ slug: "bakery", name: "Bakery" }] as Project[];
const ctx = runContext(crons, chats, projects);
const view = (over: Partial<TimelineRun>) => viewOfRun(run(over), ctx);

describe("a run's view", () => {
  it("names each kind in words, with its project and the chat its words are in", () => {
    expect(view({})).toMatchObject({ kind: "chat", name: "Weekend menu", project: { slug: "bakery" }, chat: "c1" });
    const inner: RunRecord = { id: 2, kind: "chat", ref: "cron:9", status: "error", error: null, startedAt: at };
    expect(view({ kind: "cron", ref: "9", inner: [inner] })).toMatchObject({ kind: "schedule", name: "Invoice check", project: { slug: "bakery" }, chat: "cron:9", job: { id: 9 } });
    expect(view({ kind: "cron", ref: "6" })).toMatchObject({ kind: "blob", name: "Recap", chat: "agent:recap", face: { seed: "recap", look: { hue: 40 } } });
    expect(view({ kind: "cron", ref: "2" })).toMatchObject({ kind: "upkeep", name: "Read chats for memory" });
    expect(view({ ref: "agent:recap" })).toMatchObject({ kind: "blob", name: "Recap" });
    expect(view({ ref: "orchestrator:owner" }).name).toBe("KOS");
    expect(view({ kind: "memory.extract", ref: null })).toMatchObject({ kind: "upkeep", name: "Read the turn for memory" });
    expect(view({ ref: "heartbeat:owner" })).toMatchObject({ kind: "upkeep", name: "Looked around" });
  });

  it("never names a run by an id", () => {
    expect(view({ kind: "cron", ref: "99" }).name).toBe("A schedule since removed");
    expect(view({ ref: "gone:1" }).name).toBe("An archived or deleted chat");
    expect(view({ kind: "memory.unknown_thing", ref: null }).name).not.toMatch(/memory\.|_/);
  });

  it("reads one state from the stored status, a skipped run never as failed", () => {
    expect(view({ status: "error" }).state).toBe("failed");
    expect(view({ status: "interrupted" }).state).toBe("failed");
    expect(view({ status: "partial" }).state).toBe("partial");
    expect(view({ status: "skipped" }).state).toBe("skipped");
    expect(view({ status: "running" }).state).toBe("running");
  });
});

describe("how a schedule's check has gone", () => {
  const at = new Date(2026, 11, 16, 12).getTime();
  const words = (checked: { lookedAt: number | null; foundAt: number | null; inARow: number }) => checkedWords({ check: "stock", checked }, at);

  it("says when it last ran and last had news, and when it always has some", () => {
    const lookedAt = at - 60_000;
    expect(words({ lookedAt, foundAt: new Date(2026, 11, 9, 18).getTime(), inARow: 0 })).toBe(`Checked ${momentInLine(lookedAt, at)}, last news Dec 9`);
    expect(words({ lookedAt, foundAt: at - 86_400_000, inARow: 0 })).toMatch(/, last news yesterday$/);
    expect(words({ lookedAt, foundAt: null, inARow: 0 })).toMatch(/, no news yet$/);
    expect(words({ lookedAt, foundAt: lookedAt, inARow: 1 })).toMatch(/^News /);
    expect(words({ lookedAt, foundAt: lookedAt, inARow: 12 })).toBe("News 12 times in a row");
    expect(words({ lookedAt: null, foundAt: null, inARow: 0 })).toBeNull();
    expect(checkedWords({ check: null })).toBeNull();
  });
});

describe("which runs show", () => {
  const all = [view({}), view({ id: 2, kind: "cron", ref: "9", status: "error", error: "The portal asked for a sign-in" }), view({ id: 3, kind: "cron", ref: "6" }), view({ id: 4, kind: "memory.extract", ref: null })];
  const ids = (filter: Parameters<typeof runShown>[1], project = "") => all.filter((v) => runShown(v, filter, project)).map((v) => v.run.id);

  it("by kind, by failure, and by project or by none, as the host keeps them", () => {
    expect(ids("all")).toEqual([1, 2, 3, 4]);
    expect(ids("chats")).toEqual([1]);
    expect(ids("schedules")).toEqual([2]);
    expect(ids("blobs")).toEqual([3]);
    expect(ids("failed")).toEqual([2]);
    expect(ids("all", "bakery")).toEqual([1, 2]);
    expect(ids("all", NO_PROJECT)).toEqual([3, 4]);
  });

  it("knows a fix chat's own run, so it is never fixed again", () => {
    const fixChat = runContext([], [{ id: "f1", title: "Fix: Invoice check", projectSlug: "maintenance", kind: "chat" } as Conversation], projects);
    expect(viewOfRun(run({ ref: "f1" }), fixChat).fix).toBe(true);
    expect(view({}).fix).toBe(false);
  });
});

describe("days", () => {
  const noon = new Date(2026, 8, 1, 12, 0, 0).getTime();

  it("names the recent days, the weekday within the week, then a date, by calendar day", () => {
    expect(dayLabel(noon, noon)).toBe("Today");
    expect(dayLabel(noon - DAY, noon)).toBe("Yesterday");
    expect(dayLabel(noon - 3 * DAY, noon)).toMatch(/day$/);
    expect(dayLabel(noon - 30 * DAY, noon)).toMatch(/\d/);
    expect(dayLabel(new Date(2026, 7, 31, 23, 0, 0).getTime(), new Date(2026, 8, 1, 1, 0, 0).getTime())).toBe("Yesterday");
  });

  it("groups runs by the day they started, in the order given", () => {
    const rows = [{ run: run({ id: 3, startedAt: noon }) }, { run: run({ id: 2, startedAt: noon - 60_000 }) }, { run: run({ id: 1, startedAt: noon - DAY }) }];
    expect(byDay(rows, (v) => v.run.startedAt, noon).map((d) => [d.day, d.views.map((v) => v.run.id)])).toEqual([
      ["Today", [3, 2]],
      ["Yesterday", [1]],
    ]);
  });
});

describe("words", () => {
  it("names a run's kind as the owner would, never the table's word", () => {
    expect(runKind("chat")).toBe("Chat");
    expect(runKind("cron")).toBe("Schedule");
    expect(runKind("memory.facts")).toBe("Memory");
  });

  it("counts steps and failures", () => {
    expect(stepsWords(1)).toBe("1 step");
    expect(stepsWords(6, 1)).toBe("6 steps, 1 failed");
  });

  it("says a schedule's failures in a row on its latest failed run alone, the same count as its row, and when the errors differ", () => {
    const r = (id: number, status: string, error: string | null) => ({ id, kind: "cron", status, error, startedAt: at - id * DAY });
    const job = { lastRuns: [r(1, "error", "sign-in"), r(2, "error", "sign-in"), r(3, "error", "disk full"), r(4, "error", "sign-in"), r(5, "ok", null)] } as unknown as CronJob;
    expect(failStreak(r(1, "error", "sign-in"), job)).toBe("4th failure in a row (different errors)");
    expect(streakWords(job)).toBe("4th failure in a row (different errors)");
    // An earlier one says nothing: the latest carries it.
    expect(failStreak(r(2, "error", "sign-in"), job)).toBeNull();
    const same = { lastRuns: [r(1, "error", "x"), r(2, "error", "x"), r(3, "ok", null)] } as unknown as CronJob;
    expect(failStreak(r(1, "error", "x"), same)).toBe("2nd failure in a row");
    expect(failStreak(r(1, "error", "x"), { lastRuns: [r(1, "error", "x")] } as unknown as CronJob)).toBeNull();
    expect(failStreak(r(1, "error", "x"), undefined)).toBeNull();
  });

  it("says a moment inside a line as every Runs list does", () => {
    const noon = new Date(2026, 8, 2, 12, 0, 0).getTime();
    expect(momentInLine(noon - DAY, noon)).toMatch(/^yesterday /);
  });

  it("reads an error the way the owner reads one, and cuts it", () => {
    expect(errorLine(null)).toBeNull();
    expect(errorLine("x".repeat(1000))!.length).toBe(400);
  });
});
