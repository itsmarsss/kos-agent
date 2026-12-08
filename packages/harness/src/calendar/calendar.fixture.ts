import Database from "better-sqlite3";

import type { CronJob } from "../cron/types.js";
import { type RunRecord, TALLY_BUCKET_MS } from "../ops/runs.js";
import { SettingsStore } from "../store/settings.js";
import { Calendar } from "./feed.js";
import { GoogleCalendar } from "./google.js";
import { LocalCalendar } from "./local.js";
import { RunsCalendar } from "./runs.js";
import { migrateCalendar } from "./schema.js";
import { TasksCalendar } from "./tasks.js";
import type { Trust } from "./types.js";

/** A calendar over an in-memory database with a stand-in Google server, for tests. */
export interface CalendarFixture {
  db: Database.Database;
  calendar: Calendar;
  clock: { now: number };
  google: { up: boolean; email: string | undefined; answer: () => string; calls: Record<string, unknown>[] };
  jobs: CronJob[];
  upcoming: Map<number, number[]>;
  runs: RunRecord[];
  lists: { slug: string; name: string }[];
  outside: Set<string>;
  /** Tasks lists marked changed, in order. */
  touched: string[];
}

export const FIXTURE_ZONE = "America/Toronto";

export function calendarFixture(now = Date.parse("2026-12-03T15:00:00Z")): CalendarFixture {
  const db = new Database(":memory:");
  migrateCalendar(db);
  const settings = new SettingsStore(db);
  const clock = { now };
  const google = { up: true, email: "me@example.com" as string | undefined, answer: () => "No events found in calendar 'primary' for me@example.com for the specified time range.", calls: [] as Record<string, unknown>[] };
  const fixture: Omit<CalendarFixture, "calendar"> = { db, clock, google, jobs: [], upcoming: new Map(), runs: [], lists: [], outside: new Set(), touched: [] };
  const zone = (): string => FIXTURE_ZONE;
  const calendar: Calendar = new Calendar({
    local: new LocalCalendar(db, { timezone: zone, defaultReminders: () => calendar.settings().defaultReminders, job: (id) => fixture.jobs.find((j) => j.id === id), now: () => clock.now }),
    google: new GoogleCalendar({
      db,
      call: async (tool, args) => {
        google.calls.push({ tool, ...args });
        if (!google.up) throw new Error("not connected");
        return google.answer();
      },
      email: () => google.email,
      connected: () => google.up,
      settings: () => calendar.settings().google,
      timezone: zone,
      now: () => clock.now,
    }),
    runs: new RunsCalendar({
      jobs: () => fixture.jobs,
      upcoming: (id, count) => (fixture.upcoming.get(id) ?? []).slice(0, count),
      // As RunsLog answers them, over the fixture's rows.
      tally: (from, to, without) => {
        const rows = new Map<string, { ref: string | null; status: RunRecord["status"]; at: number; n: number }>();
        for (const r of fixture.runs.filter((r) => r.startedAt >= from && r.startedAt < to && !without.includes(r.ref ?? ""))) {
          const at = Math.floor(r.startedAt / TALLY_BUCKET_MS) * TALLY_BUCKET_MS;
          const key = `${r.ref}|${r.status}|${at}`;
          const row = rows.get(key) ?? { ref: r.ref, status: r.status, at, n: 0 };
          row.n += 1;
          rows.set(key, row);
        }
        return [...rows.values()];
      },
      withStatus: (from, to, statuses, limit, without) =>
        fixture.runs.filter((r) => r.startedAt >= from && r.startedAt < to && statuses.includes(r.status) && !without.includes(r.ref ?? "")).sort((a, b) => b.startedAt - a.startedAt).slice(0, limit),
      inWindows: (windows, limit) => fixture.runs.filter((r) => windows.some((w) => r.ref === w.ref && r.startedAt >= w.from && r.startedAt < w.to)).sort((a, b) => b.startedAt - a.startedAt).slice(0, limit),
      timezone: zone,
      run: (id) => fixture.runs.find((r) => r.id === id),
      recent: (jobId, limit) => fixture.runs.filter((r) => r.ref === String(jobId) && r.status !== "running").sort((a, b) => b.id - a.id).slice(0, limit),
      now: () => clock.now,
    }),
    tasks: new TasksCalendar({ db, lists: () => fixture.lists, trust: (t): Trust => (fixture.outside.has(t) ? "external" : "owner"), timezone: zone, touch: (slug) => fixture.touched.push(slug) }),
    settings,
    timezone: zone,
  });
  calendar.active = true;
  return { ...fixture, calendar };
}

/** One basic get_events line, as workspace-mcp 2.7.0 writes it. */
export function googleLine(summary: string, start: string, end: string, id: string): string {
  return `- "${summary}" (Starts: ${start}, Ends: ${end}) ID: ${id} | Link: https://www.google.com/calendar/event?eid=${Buffer.from(id).toString("base64url")}`;
}

export function googlePage(lines: string[]): string {
  return `Successfully retrieved ${lines.length} events from calendar 'primary' for me@example.com:\n${lines.join("\n")}`;
}
