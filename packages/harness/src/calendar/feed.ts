import type { SettingsStore } from "../store/settings.js";
import type { GoogleCalendar } from "./google.js";
import type { Reminders } from "./reminders.js";
import { type LocalCalendar, type LocalInput, type LocalPatch, parseLocalId, REMINDER_LEAD_MAX, REMINDERS_MAX } from "./local.js";
import type { RunsCalendar } from "./runs.js";
import type { TasksCalendar } from "./tasks.js";
import { type Authorship, type CalendarItem, type CalendarSource, type ItemDetail, type Range, type Reach, type Scope, SOURCE_IDS, type SourceId, type SourceStatus } from "./types.js";
import { DAY_MS, isoInstant, isZone } from "./zone.js";

/**
 * The calendar: every source read over one range and merged into one feed
 * of dated items, and each change sent to the source the item came from.
 */

export const CALENDAR_SETTINGS_KEY = "calendar";
/** The longest range one read may ask for. */
export const RANGE_DAYS_MAX = 400;

export interface CalendarSettings {
  google: {
    /** Calendar ids to read; "primary" is the owner's own. */
    calendars: string[];
    refreshMinutes: number;
    pastDays: number;
    futureDays: number;
    /** Minutes before a Google event KOS reminds the owner; none by default, since Google reminds them itself. */
    reminders: number[];
  };
  /** Minutes before a timed KOS-calendar event KOS reminds the owner when the event names none. */
  defaultReminders: number[];
  /** Whether each of the owner's turns is told their schedule (note.ts). */
  note: boolean;
}

export const CALENDAR_DEFAULTS: CalendarSettings = {
  google: { calendars: ["primary"], refreshMinutes: 15, pastDays: 7, futureDays: 60, reminders: [] },
  defaultReminders: [10],
  note: true,
};

const LIMITS = { refreshMinutes: [5, 1440], pastDays: [0, 90], futureDays: [1, 365] } as const;
const CALENDAR_ID = /^[A-Za-z0-9._@#+-]{1,200}$/;

function minutesList(value: unknown, name: string): number[] {
  if (!Array.isArray(value) || value.length > REMINDERS_MAX || !value.every((v) => Number.isInteger(v) && v >= 0 && v <= REMINDER_LEAD_MAX)) {
    throw new Error(`${name} is a list of at most ${REMINDERS_MAX} whole minutes, 0 to ${REMINDER_LEAD_MAX}`);
  }
  return [...new Set(value as number[])].sort((a, b) => a - b);
}

function bounded(value: unknown, name: keyof typeof LIMITS): number {
  const [min, max] = LIMITS[name];
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) throw new Error(`google.${name} must be a whole number from ${min} to ${max}`);
  return value as number;
}

/** Settings as stored, each field checked; anything missing or wrong is the default. */
export function parseCalendarSettings(raw: unknown): CalendarSettings {
  const out = structuredClone(CALENDAR_DEFAULTS);
  if (!raw || typeof raw !== "object") return out;
  try {
    return applySettings(out, raw as Record<string, unknown>);
  } catch {
    return out;
  }
}

/** A change to the settings, checked whole: one bad field refuses the change. */
export function applySettings(base: CalendarSettings, patch: Record<string, unknown>): CalendarSettings {
  const out = structuredClone(base);
  if (patch.note !== undefined) {
    if (typeof patch.note !== "boolean") throw new Error("note is true or false");
    out.note = patch.note;
  }
  if (patch.defaultReminders !== undefined) out.defaultReminders = minutesList(patch.defaultReminders, "defaultReminders");
  const g = patch.google;
  if (g !== undefined) {
    if (!g || typeof g !== "object") throw new Error("google is an object");
    const google = g as Record<string, unknown>;
    if (google.calendars !== undefined) {
      if (!Array.isArray(google.calendars) || google.calendars.length < 1 || google.calendars.length > 10 || !google.calendars.every((c) => typeof c === "string" && CALENDAR_ID.test(c))) {
        throw new Error("google.calendars is a list of 1 to 10 calendar ids, such as [\"primary\"]");
      }
      out.google.calendars = [...new Set(google.calendars as string[])];
    }
    for (const key of ["refreshMinutes", "pastDays", "futureDays"] as const) if (google[key] !== undefined) out.google[key] = bounded(google[key], key);
    if (google.reminders !== undefined) out.google.reminders = minutesList(google.reminders, "google.reminders");
  }
  return out;
}

export interface FeedQuery {
  range: Range;
  /** Sources to read; all when absent. */
  sources?: readonly SourceId[];
  /** Never wait on Google: the cache as it is. */
  cachedOnly?: boolean;
  /** Whether this reader may see the owner's Google account (google/reach.ts); withheld, not an error, when not. */
  google: boolean;
  /** The tasks lists and schedules this reader reaches; all when absent. */
  reach?: Reach;
}

export interface Feed {
  from: string;
  to: string;
  timezone: string;
  items: CalendarItem[];
  sources: Partial<Record<SourceId, SourceStatus>>;
}

/** A range from the API's or a tool's words: instants or dates; checked for order and length. */
export function checkRange(range: Range): Range {
  if (!Number.isFinite(range.from) || !Number.isFinite(range.to)) throw new Error("from and to must be times");
  if (range.to <= range.from) throw new Error("to must be after from");
  if (range.to - range.from > RANGE_DAYS_MAX * DAY_MS) throw new Error(`a range may be at most ${RANGE_DAYS_MAX} days`);
  return range;
}

/** Feed order: by start; on the same start all-day first, then by title. */
export function byStart(a: CalendarItem, b: CalendarItem): number {
  return Date.parse(a.start) - Date.parse(b.start) || Number(b.allDay) - Number(a.allDay) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
}

export interface CalendarDeps {
  local: LocalCalendar;
  google: GoogleCalendar;
  runs: RunsCalendar;
  tasks: TasksCalendar;
  settings: SettingsStore;
  timezone: () => string;
}

export class Calendar {
  readonly local: LocalCalendar;
  readonly google: GoogleCalendar;
  private readonly sources: Record<SourceId, CalendarSource>;
  /** Off while the calendar module is switched off: routes refuse, the note says nothing, nothing is posted. */
  active = false;
  /** What posts reminders, once made (index.ts). */
  reminders: Reminders | undefined;

  constructor(private readonly deps: CalendarDeps) {
    this.local = deps.local;
    this.google = deps.google;
    this.sources = { local: deps.local, google: deps.google, cron: deps.runs, task: deps.tasks };
  }

  timezone(): string {
    const zone = this.deps.timezone();
    return isZone(zone) ? zone : "UTC";
  }

  settings(): CalendarSettings {
    return parseCalendarSettings(this.deps.settings.get(CALENDAR_SETTINGS_KEY));
  }

  setSettings(patch: Record<string, unknown>): CalendarSettings {
    const before = this.settings();
    const next = applySettings(before, patch);
    this.deps.settings.set(CALENDAR_SETTINGS_KEY, next);
    // Calendars no longer read are not kept.
    if (next.google.calendars.join("|") !== before.google.calendars.join("|")) this.google.forget();
    return next;
  }

  /** Every source asked over one range, merged. A source that fails says so in its status; the rest still answer. */
  async read(query: FeedQuery): Promise<Feed> {
    const range = checkRange(query.range);
    const wanted = query.sources?.length ? SOURCE_IDS.filter((s) => query.sources!.includes(s)) : SOURCE_IDS;
    const results = await Promise.all(
      wanted.map(async (id): Promise<[SourceId, CalendarItem[], SourceStatus]> => {
        if (id === "google" && !query.google) return [id, [], { ok: true, withheld: true }];
        try {
          const result = await this.sources[id].read(range, { ...(query.cachedOnly ? { cachedOnly: true } : {}), ...(query.reach ? { reach: query.reach } : {}) });
          return [id, result.items, result.status];
        } catch (err) {
          return [id, [], { ok: false, error: err instanceof Error ? err.message : String(err) }];
        }
      }),
    );
    return {
      from: isoInstant(range.from),
      to: isoInstant(range.to),
      timezone: this.timezone(),
      items: results.flatMap(([, items]) => items).sort(byStart),
      sources: Object.fromEntries(results.map(([id, , status]) => [id, status])),
    };
  }

  /** What an item's sheet and hover card add to it: a run's schedule and record, a task's list. Undefined for none. */
  detail(id: string): ItemDetail | undefined {
    if (id.startsWith("cron:")) return this.deps.runs.detail(id);
    const task = /^task:([^/]+)\/(\d+)$/.exec(id);
    if (task) return this.deps.tasks.detail(task[1]!, Number(task[2]));
    return undefined;
  }

  /** A task's due date or time, from a drag on the calendar. */
  setTaskDue(id: string, due: unknown): CalendarItem {
    const task = /^task:([^/]+)\/(\d+)$/.exec(id);
    if (!task) throw new Error(`${id} is not a task; its ids look like task:<list>/<id>`);
    return this.deps.tasks.setDue(task[1]!, Number(task[2]), due);
  }

  create(input: LocalInput, by: Authorship): CalendarItem {
    return this.local.create(input, by);
  }

  update(id: string, patch: LocalPatch, target: { scope?: Scope; occurrence?: string }, by: Authorship): CalendarItem {
    const { eventId, occurrence } = this.localTarget(id, target.occurrence);
    return this.local.update(eventId, patch, { scope: target.scope ?? (occurrence ? "this" : "all"), ...(occurrence ? { occurrence } : {}) }, by);
  }

  remove(id: string, target: { scope?: Scope; occurrence?: string }): { removed: string; scope: Scope; occurrence?: string } {
    const { eventId, occurrence } = this.localTarget(id, target.occurrence);
    return this.local.remove(eventId, { scope: target.scope ?? (occurrence ? "this" : "all"), ...(occurrence ? { occurrence } : {}) });
  }

  /**
   * The KOS-calendar event an id names, with the occurrence the call or the
   * id names (an occurrence's own id means that occurrence unless the scope
   * says the series), or why it cannot be changed here.
   */
  private localTarget(id: string, occurrence?: string): { eventId: string; occurrence?: string } {
    const local = parseLocalId(id);
    if (local) {
      const named = occurrence ?? local.occurrence;
      return { eventId: local.eventId, ...(named ? { occurrence: named } : {}) };
    }
    if (id.startsWith("google:")) throw new Error("Google events are read-only in KOS for now: change it in Google Calendar");
    if (id.startsWith("cron:")) throw new Error("a schedule's run is changed through its schedule (cron tools, or the Schedule page)");
    if (id.startsWith("task:")) throw new Error("a task is changed through its list (tasks.complete, tasks.set_due)");
    throw new Error(`${id} is not an item of KOS's calendar; its ids look like local:evt_… (from calendar.range)`);
  }
}
