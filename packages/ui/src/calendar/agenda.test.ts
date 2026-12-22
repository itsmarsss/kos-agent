import { describe, expect, it } from "vitest";

import type { CalendarItem } from "../api.js";
import { agendaEntries, RUNS_SHOWN } from "./agenda.js";

const at = (wall: string): string => new Date(Date.parse(`${wall}:00-05:00`)).toISOString();
const run = (job: number, hour: number, state: CalendarItem["state"] = "scheduled"): CalendarItem => ({ id: `cron:${job}@${hour}`, source: "cron", kind: "run", title: `Job ${job}`, start: at(`2026-12-03T${String(hour).padStart(2, "0")}:00`), end: null, allDay: false, trust: "owner", editable: false, jobId: job, state });
const event: CalendarItem = { id: "local:evt_1", source: "local", kind: "event", title: "Dentist", start: at("2026-12-03T15:00"), end: at("2026-12-03T16:00"), allDay: false, trust: "owner", editable: true };

describe("a day of the list as rows", () => {
  it("draws a schedule's runs that day as one row, and one that ran once as its run", () => {
    const entries = agendaEntries([run(1, 7), run(2, 8), event, run(1, 12), run(1, 18)], "2026-12-03");
    expect(entries.map((e) => e.kind)).toEqual(["runs", "item", "item"]);
    expect(entries[0]!.kind === "runs" && entries[0]!.items.map((i) => i.id)).toEqual(["cron:1@7", "cron:1@12", "cron:1@18"]);
    expect(entries[1]!.kind === "item" && entries[1]!.item.id).toBe("cron:2@8");
  });

  it("folds the day's schedules past the first few into one row, never a failed run nor KOS's own", () => {
    const many = Array.from({ length: 70 }, (_, i) => run(i + 1, 9));
    many[50] = run(51, 9, "error");
    const entries = agendaEntries([...many, event], "2026-12-03");
    const kinds = entries.map((e) => e.kind);
    expect(kinds.filter((k) => k === "item")).toHaveLength(RUNS_SHOWN + 2);
    expect(entries.some((e) => e.kind === "item" && e.item.id === "cron:51@9")).toBe(true);
    expect(entries.some((e) => e.kind === "item" && e.item.id === "local:evt_1")).toBe(true);
    const more = entries[entries.length - 1]!;
    expect(more.kind === "more" && more.entries).toHaveLength(70 - RUNS_SHOWN - 1);
  });

  it("keeps a failed or running run its own row beside its schedule's quiet ones", () => {
    const entries = agendaEntries([run(1, 7, "ok"), run(1, 12, "error"), run(1, 18), run(1, 20, "running")], "2026-12-03");
    expect(entries.map((e) => (e.kind === "item" ? e.item.id : e.kind === "runs" ? e.items.map((i) => i.id).join("+") : "more"))).toEqual(["cron:1@7+cron:1@18", "cron:1@12", "cron:1@20"]);
  });
});
