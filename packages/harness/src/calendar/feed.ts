import type { SettingsStore } from "../store/settings.js";
import { type AccountCalendars, type AccountSourceStatus, type CalendarAccount, defaultCalendars } from "./accounts.js";
import type { Reminders } from "./reminders.js";
import { type LocalCalendar, type LocalInput, type LocalPatch, parseLocalId, REMINDER_LEAD_MAX, REMINDERS_MAX } from "./local.js";
import type { RunsCalendar } from "./runs.js";
import type { TasksCalendar } from "./tasks.js";
import { ACCOUNT_SOURCES, type Authorship, type CalendarItem, type CalendarSource, type ItemDetail, type Range, type Reach, type Scope, SOURCE_IDS, type SourceId, type SourceStatus } from "./types.js";
import { DAY_MS, isoInstant, isZone } from "./zone.js";

/**
 * The calendar: every source read over one range and merged into one feed
 * of dated items, and each change sent to the source the item came from.
 */

export const CALENDAR_SETTINGS_KEY = "calendar";
/** The longest range one read may ask for. */
export const RANGE_DAYS_MAX = 400;

export interface CalendarSettings {
  /** Every connected account's refresh and reminders (named before there were other providers), and the calendars of the account an older KOS's single Google sign-in became. */
  google: {
    /** That account's calendar ids, until it has its own under `accounts`; "primary" is the owner's own. */
    calendars: string[];
    refreshMinutes: number;
    pastDays: number;
    futureDays: number;
    /** Minutes before a connected account's event KOS reminds the owner; none by default, since the provider reminds them itself. */
    reminders: number[];
  };
  /** Each account's calendar ids, by account id; an account without an entry reads its own (Google "primary", Microsoft "default"). */
  accounts: Record<string, { calendars: string[] }>;
  /** Minutes before a timed KOS-calendar event KOS reminds the owner when the event names none. */
  defaultReminders: number[];
  /** Whether each of the owner's turns is told their schedule (note.ts). */
  note: boolean;
}

export const CALENDAR_DEFAULTS: CalendarSettings = {
  google: { calendars: ["primary"], refreshMinutes: 15, pastDays: 7, futureDays: 60, reminders: [] },
  accounts: {},
  defaultReminders: [10],
  note: true,
};

const LIMITS = { refreshMinutes: [5, 1440], pastDays: [0, 90], futureDays: [1, 365] } as const;
/** A Google calendar id (an address, "primary") or a Microsoft one (base64 with "=", "-", "_"), or "default". */
const CALENDAR_ID = /^[A-Za-z0-9._@#+=\/-]{1,400}$/;
const ACCOUNT_ID = /^acc_[0-9a-f]{10}$/;

function calendarList(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10 || !value.every((c) => typeof c === "string" && CALENDAR_ID.test(c))) {
    throw new Error(`${name} is a list of 1 to 10 calendar ids, such as ["primary"]`);
  }
  return [...new Set(value as string[])];
}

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
    if (google.calendars !== undefined) out.google.calendars = calendarList(google.calendars, "google.calendars");
    for (const key of ["refreshMinutes", "pastDays", "futureDays"] as const) if (google[key] !== undefined) out.google[key] = bounded(google[key], key);
    if (google.reminders !== undefined) out.google.reminders = minutesList(google.reminders, "google.reminders");
  }
  const a = patch.accounts;
  if (a !== undefined) {
    if (!a || typeof a !== "object" || Array.isArray(a)) throw new Error("accounts is an object of account ids");
    for (const [id, entry] of Object.entries(a as Record<string, unknown>)) {
      if (!ACCOUNT_ID.test(id)) throw new Error(`${id} is not an account id`);
      // null goes back to the account's own calendar.
      if (entry === null) {
        delete out.accounts[id];
        continue;
      }
      if (!entry || typeof entry !== "object") throw new Error(`accounts.${id} is { calendars: [...] } or null`);
      out.accounts[id] = { calendars: calendarList((entry as Record<string, unknown>).calendars, `accounts.${id}.calendars`) };
    }
    if (Object.keys(out.accounts).length > 50) throw new Error("at most 50 accounts have calendars of their own");
  }
  return out;
}

export interface FeedQuery {
  range: Range;
  /** Sources to read; all when absent. */
  sources?: readonly SourceId[];
  /** Never wait on a connected account: the cache as it is. */
  cachedOnly?: boolean;
  /** Whether this reader may see the owner's connected accounts (the connections tools' reach); withheld, not an error, when not. */
  accounts: boolean;
  /** The tasks lists and schedules this reader reaches; all when absent. */
  reach?: Reach;
}

export interface Feed {
  from: string;
  to: string;
  timezone: string;
  items: CalendarItem[];
  /** One status per provider, over its accounts (the most stale, the first error): what an older reader shows. */
  sources: Partial<Record<SourceId, SourceStatus>>;
  /** Each connected account's own status, by account id, with its label and colour. */
  accounts: Record<string, AccountSourceStatus>;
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
  accounts: AccountCalendars;
  runs: RunsCalendar;
  tasks: TasksCalendar;
  settings: SettingsStore;
  timezone: () => string;
}

export class Calendar {
  readonly local: LocalCalendar;
  readonly accounts: AccountCalendars;
  private readonly sources: Record<"local" | "cron" | "task", CalendarSource>;
  /** Off while the calendar module is switched off: routes refuse, the note says nothing, nothing is posted. */
  active = false;
  /** What posts reminders, once made (index.ts). */
  reminders: Reminders | undefined;

  constructor(private readonly deps: CalendarDeps) {
    this.local = deps.local;
    this.accounts = deps.accounts;
    this.sources = { local: deps.local, cron: deps.runs, task: deps.tasks };
  }

  timezone(): string {
    const zone = this.deps.timezone();
    return isZone(zone) ? zone : "UTC";
  }

  settings(): CalendarSettings {
    return parseCalendarSettings(this.deps.settings.get(CALENDAR_SETTINGS_KEY));
  }

  /** An account's calendar ids: its own entry, the migrated Google account's older setting, or its provider's default. */
  calendarsOf(account: CalendarAccount, legacy: string | null, settings: CalendarSettings = this.settings()): string[] {
    return settings.accounts[account.id]?.calendars ?? (account.provider === "google" && account.id === legacy ? settings.google.calendars : defaultCalendars(account.provider));
  }

  setSettings(patch: Record<string, unknown>): CalendarSettings {
    const legacy = this.accounts.legacy();
    const before = this.settings();
    const next = applySettings(before, patch);
    this.deps.settings.set(CALENDAR_SETTINGS_KEY, next);
    // An account's calendars no longer read are not kept.
    for (const { account } of this.accounts.sync()) {
      if (this.calendarsOf(account, legacy, before).join("|") !== this.calendarsOf(account, legacy, next).join("|")) this.accounts.forget(account.id);
    }
    return next;
  }

  /** Every source asked over one range, merged. A source that fails says so in its status; the rest still answer. */
  async read(query: FeedQuery): Promise<Feed> {
    const range = checkRange(query.range);
    const wanted = query.sources?.length ? SOURCE_IDS.filter((s) => query.sources!.includes(s)) : SOURCE_IDS;
    const options = { ...(query.cachedOnly ? { cachedOnly: true } : {}), ...(query.reach ? { reach: query.reach } : {}) };
    const own = wanted.filter((id): id is "local" | "cron" | "task" => id in this.sources);
    const providers = ACCOUNT_SOURCES.filter((p) => wanted.includes(p));
    const [results, accounts] = await Promise.all([
      Promise.all(
        own.map(async (id): Promise<[SourceId, CalendarItem[], SourceStatus]> => {
          try {
            const result = await this.sources[id].read(range, options);
            return [id, result.items, result.status];
          } catch (err) {
            return [id, [], { ok: false, error: err instanceof Error ? err.message : String(err) }];
          }
        }),
      ),
      providers.length && query.accounts ? this.accounts.read(range, { ...options, providers }) : Promise.resolve({ items: [], accounts: {} }),
    ]);
    const sources: Partial<Record<SourceId, SourceStatus>> = Object.fromEntries(results.map(([id, , status]) => [id, status]));
    // Withheld only where there is an account to withhold: a provider with none is not connected, here or not.
    const connected = query.accounts ? undefined : new Set(this.accounts.sync().map(({ account }) => account.provider));
    for (const provider of providers) {
      sources[provider] = connected?.has(provider) ? { ok: true, withheld: true } : providerStatus(provider, Object.values(accounts.accounts).filter((a) => a.provider === provider));
    }
    return {
      from: isoInstant(range.from),
      to: isoInstant(range.to),
      timezone: this.timezone(),
      items: [...results.flatMap(([, items]) => items), ...accounts.items].sort(byStart),
      sources,
      accounts: accounts.accounts,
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
    if (id.startsWith("google:") || id.startsWith("microsoft:")) throw new Error("a connected account's events are read-only in KOS: change it in Google Calendar or Outlook");
    if (id.startsWith("cron:")) throw new Error("a schedule's run is changed through its schedule (cron tools, or the Schedule page)");
    if (id.startsWith("task:")) throw new Error("a task is changed through its list (tasks.complete, tasks.set_due)");
    throw new Error(`${id} is not an item of KOS's calendar; its ids look like local:evt_… (from calendar.range)`);
  }
}

const PROVIDER_NAMES: Record<(typeof ACCOUNT_SOURCES)[number], string> = { google: "Google", microsoft: "Microsoft" };

/** A provider's status over its accounts, for a reader that knows one source per provider: none connected, or the most stale and the first error. */
export function providerStatus(provider: (typeof ACCOUNT_SOURCES)[number], accounts: readonly SourceStatus[]): SourceStatus {
  if (!accounts.length) return { ok: false, error: `${PROVIDER_NAMES[provider]} is not connected` };
  const ok = accounts.filter((a) => a.ok);
  if (!ok.length) return { ok: false, error: accounts[0]!.error ?? "unavailable" };
  const stale = ok.some((a) => a.stale);
  const times = ok.map((a) => a.fetchedAt);
  const fetchedAt = times.includes(null) || times.includes(undefined) ? null : times.sort()[0]!;
  const error = accounts.find((a) => a.error)?.error;
  return { ok: true, stale, fetchedAt, ...(error ? { error } : {}) };
}
