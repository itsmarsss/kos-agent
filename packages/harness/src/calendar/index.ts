import type { CronJob } from "../cron/types.js";
import type { RunRecord, RunTallyRow, RunWindow } from "../ops/runs.js";
import type { Db } from "../store/db.js";
import type { SettingsStore } from "../store/settings.js";
import { Calendar } from "./feed.js";
import { GoogleCalendar } from "./google.js";
import { LocalCalendar } from "./local.js";
import { createCalendarModule } from "./module.js";
import { type ReminderPost, Reminders } from "./reminders.js";
import { RunsCalendar } from "./runs.js";
import { migrateCalendar } from "./schema.js";
import { TasksCalendar } from "./tasks.js";
import type { Trust } from "./types.js";

export { Calendar, CALENDAR_SETTINGS_KEY } from "./feed.js";
export { CALENDAR_FAMILY, CALENDAR_READ_TOOL, reachFilter } from "./module.js";
export { scheduleNote } from "./note.js";
export { ReminderNotSent, type ReminderPost } from "./reminders.js";
export { calendarRoute } from "./routes.js";
export { CALENDAR_TABLES } from "./schema.js";

/** What the calendar is built from: KOS's own stores, the Google server, and the owner's zone. */
export interface CalendarHost {
  db: Db;
  settings: SettingsStore;
  timezone: () => string;
  google: {
    call: (tool: string, args: Record<string, unknown>) => Promise<string>;
    email: () => string | undefined;
    connected: () => boolean;
  };
  jobs: () => CronJob[];
  upcoming: (jobId: number, count: number) => number[];
  tally: (from: number, to: number, without: readonly string[]) => RunTallyRow[];
  withStatus: (from: number, to: number, statuses: readonly string[], limit: number, without: readonly string[]) => RunRecord[];
  inWindows: (windows: readonly RunWindow[], limit: number) => RunRecord[];
  run: (runId: number) => RunRecord | undefined;
  recentRuns: (jobId: number, limit: number) => RunRecord[];
  taskLists: () => { slug: string; name: string }[];
  tableTrust: (table: string) => Trust;
  /** A tasks list changed outside its tools (a task dragged on the calendar). */
  touchList: (slug: string) => void;
  /** Post to the owner alone, never through the calling turn's place (reminders.ts). */
  send: (post: ReminderPost) => Promise<void>;
  halted: () => boolean;
  report: (message: string) => void;
}

/** The calendar, its reminders and its module, its tables brought up to date first. Throws when its tables cannot be (schema.ts). */
export function createCalendar(host: CalendarHost): { calendar: Calendar; module: ReturnType<typeof createCalendarModule> } {
  migrateCalendar(host.db);
  // The sources read the settings and the zone through the calendar, once it exists: called only after.
  const settings = (): ReturnType<Calendar["settings"]> => calendar.settings();
  const zone = (): string => calendar.timezone();
  const calendar: Calendar = new Calendar({
    local: new LocalCalendar(host.db, { timezone: zone, defaultReminders: () => settings().defaultReminders, job: (id) => host.jobs().find((j) => j.id === id) }),
    google: new GoogleCalendar({ db: host.db, ...host.google, settings: () => settings().google, timezone: zone, report: host.report }),
    runs: new RunsCalendar({ jobs: host.jobs, upcoming: host.upcoming, tally: host.tally, withStatus: host.withStatus, inWindows: host.inWindows, run: host.run, recent: host.recentRuns, timezone: zone }),
    tasks: new TasksCalendar({ db: host.db, lists: host.taskLists, trust: host.tableTrust, timezone: zone, touch: host.touchList }),
    settings: host.settings,
    timezone: host.timezone,
  });
  const reminders = new Reminders({ calendar, db: host.db, send: host.send, halted: host.halted, report: host.report });
  calendar.reminders = reminders;
  return { calendar, module: createCalendarModule({ calendar, reminders }) };
}
