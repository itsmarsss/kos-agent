import { randomBytes } from "node:crypto";

import type { CronJob } from "../cron/types.js";
import type { Db } from "../store/db.js";
import { Origins } from "../store/origins.js";
import { expandDates, formatRule, parseRule } from "./recurrence.js";
import { jobWork } from "./runs.js";
import type { Authorship, CalendarItem, Range, Scope, SourceResult, Trust, WritableSource } from "./types.js";
import {
  addDays,
  addWallMinutes,
  type CivilDate,
  dateAt,
  daysBetween,
  formatDate,
  formatWall,
  instantOf,
  isoInstant,
  isZone,
  parseDate,
  parseInstant,
  parseWall,
  startOfDate,
  type Wall,
  wallAt,
  wallMinutes,
} from "./zone.js";

/**
 * KOS's own calendar: events, deadlines and reminders the owner or KOS
 * made, kept as the owner said them (a wall time in a zone, or a date) and
 * turned into instants when read. The one writable source today; a
 * writable Google calendar would be another WritableSource beside it.
 */

export type LocalKind = "event" | "deadline" | "reminder";

/** A new event. Timed by `start` (and `end`), or all-day by `date` (and `endDate`). */
export interface LocalInput {
  title: string;
  kind?: LocalKind;
  /** "YYYY-MM-DDTHH:MM" on the event's wall clock, or an RFC 3339 instant. */
  start?: string;
  end?: string | null;
  /** "YYYY-MM-DD": an all-day item. */
  date?: string;
  /** The day after the last, "YYYY-MM-DD"; one day when absent. */
  endDate?: string | null;
  /** IANA zone of the wall times; the owner's when absent. */
  tz?: string;
  /** RRULE subset (recurrence.ts), or null for none. */
  recurrence?: string | null;
  /** Minutes before the start KOS reminds the owner; the defaults when absent. */
  reminders?: number[];
  notes?: string | null;
  location?: string | null;
}

export type LocalPatch = Partial<LocalInput>;

interface Row {
  id: string;
  kind: LocalKind;
  title: string;
  notes: string | null;
  location: string | null;
  all_day: number;
  start_local: string;
  end_local: string | null;
  tz: string;
  rrule: string | null;
  exdates: string;
  reminders: string;
  trust: Trust;
  made_by: string;
  series_of: string | null;
  created_at: number;
  updated_at: number;
}

/** A stored event, as the API returns it with GET /api/calendar/events/<id>. */
export interface LocalEvent {
  id: string;
  kind: LocalKind;
  title: string;
  notes: string | null;
  location: string | null;
  allDay: boolean;
  /** "YYYY-MM-DDTHH:MM" (timed) or "YYYY-MM-DD" (all-day). */
  start: string;
  /** Timed: the end wall time; all-day: the day after the last; null for a moment. */
  end: string | null;
  tz: string;
  recurrence: string | null;
  /** Dates of a series left out ("YYYY-MM-DD"). */
  exdates: string[];
  reminders: number[];
  trust: Trust;
  madeBy: string;
  /** The series an occurrence was moved out of. */
  seriesOf: string | null;
  createdAt: string;
  updatedAt: string;
}

export const TITLE_MAX = 200;
export const NOTES_MAX = 2000;
export const LOCATION_MAX = 200;
export const REMINDERS_MAX = 5;
/** Four weeks, in minutes: the earliest a reminder may come. */
export const REMINDER_LEAD_MAX = 40_320;
/** An event's default length when it gives no end. */
const DEFAULT_MINUTES = 60;
/** The most occurrences of one series a read gives back. */
export const OCCURRENCES_MAX = 1000;
/** The longest one occurrence may last. */
const SPAN_DAYS_MAX = 366;

/** Control and direction characters, which have no place in a title: a line break could pass for a new line of a listing. */
const UNPRINTED = /[\p{Cc}\p{Cf}\u2028\u2029]+/gu;

function text(value: unknown, name: string, max: number, required: boolean): string | null {
  if (value === undefined || value === null || value === "") {
    if (required) throw new Error(`${name} is required`);
    return null;
  }
  if (typeof value !== "string") throw new Error(`${name} must be text`);
  const clean = (name === "notes" ? value.replace(/[\p{Cf}\u2028\u2029]+/gu, "").replace(/[^\S\n]+/g, " ") : value.replace(UNPRINTED, " ").replace(/\s+/g, " ")).trim();
  if (!clean) {
    if (required) throw new Error(`${name} is required`);
    return null;
  }
  if (Array.from(clean).length > max) throw new Error(`${name} is longer than ${max} characters`);
  return clean;
}

function reminderList(value: unknown): number[] {
  if (!Array.isArray(value)) throw new Error("reminders must be a list of minutes before the start, such as [10] or [0, 60]");
  const minutes = value.map((v) => {
    const n = typeof v === "string" ? Number(v) : v;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > REMINDER_LEAD_MAX) throw new Error(`each reminder is whole minutes before the start, 0 to ${REMINDER_LEAD_MAX}`);
    return n;
  });
  const unique = [...new Set(minutes)].sort((a, b) => a - b);
  if (unique.length > REMINDERS_MAX) throw new Error(`at most ${REMINDERS_MAX} reminders`);
  return unique;
}

/** A start or end as the event's wall clock: a wall time as given, or an instant read in the zone. */
function wallIn(value: string, tz: string, name: string): Wall {
  const wall = parseWall(value);
  if (wall) return wall;
  const at = parseInstant(value);
  if (at === undefined) throw new Error(`${name} must be "YYYY-MM-DDTHH:MM" (in the event's zone) or a time with an offset such as 2026-12-03T09:00:00-05:00`);
  return wallAt(at, tz);
}

function dateIn(value: string, name: string): CivilDate {
  const date = parseDate(value);
  if (!date) throw new Error(`${name} must be a date, "YYYY-MM-DD"`);
  return date;
}

/** The shape a stored row has, validated: what create and update both write. */
interface Shape {
  kind: LocalKind;
  title: string;
  notes: string | null;
  location: string | null;
  allDay: boolean;
  start: string;
  end: string | null;
  tz: string;
  rrule: string | null;
  reminders: number[];
}

/** Validate a whole event, given or merged from a stored one with a patch. */
function shape(input: LocalInput & { kind: LocalKind; tz: string; reminders: number[] }): Shape {
  const { kind, tz } = input;
  if (!["event", "deadline", "reminder"].includes(kind)) throw new Error("kind must be event, deadline or reminder");
  if (!isZone(tz)) throw new Error(`${tz} is not a timezone this KOS knows; use an IANA name such as America/Toronto`);
  const title = text(input.title, "title", TITLE_MAX, true)!;
  const notes = text(input.notes, "notes", NOTES_MAX, false);
  const location = text(input.location, "location", LOCATION_MAX, false);
  const rrule = input.recurrence ? formatRule(parseRule(input.recurrence)) : null;
  const reminders = reminderList(input.reminders);
  const allDay = input.date !== undefined && input.date !== null && input.date !== "";
  if (allDay && input.start) throw new Error("give start (a timed item) or date (an all-day item), not both");
  if (!allDay && !input.start) throw new Error("give start (\"YYYY-MM-DDTHH:MM\") for a timed item, or date (\"YYYY-MM-DD\") for an all-day one");
  if (allDay) {
    if (kind === "reminder") throw new Error("a reminder is at a time: give start, not date");
    const date = dateIn(input.date!, "date");
    const endDate = input.endDate ? dateIn(input.endDate, "endDate") : addDays(date, 1);
    if (kind === "deadline" && daysBetween(date, endDate) !== 1) throw new Error("a deadline is one day: leave endDate out");
    const days = daysBetween(date, endDate);
    if (days < 1) throw new Error("endDate is the day after the last day, so it must be after date");
    if (days > SPAN_DAYS_MAX) throw new Error(`an event may last at most ${SPAN_DAYS_MAX} days`);
    return { kind, title, notes, location, allDay, start: formatDate(date), end: formatDate(endDate), tz, rrule, reminders };
  }
  const start = wallIn(input.start!, tz, "start");
  let end: string | null = null;
  if (kind === "event") {
    const endWall = input.end ? wallIn(input.end, tz, "end") : addWallMinutes(start, DEFAULT_MINUTES);
    const minutes = wallMinutes(start, endWall);
    if (minutes <= 0) throw new Error("end must be after start");
    if (minutes > SPAN_DAYS_MAX * 1440) throw new Error(`an event may last at most ${SPAN_DAYS_MAX} days`);
    end = formatWall(endWall);
  } else if (input.end) {
    throw new Error(`a ${kind} is a moment: leave end out`);
  }
  return { kind, title, notes, location, allDay, start: formatWall(start), end, tz, rrule, reminders };
}

function toEvent(row: Row): LocalEvent {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    notes: row.notes,
    location: row.location,
    allDay: row.all_day === 1,
    start: row.start_local,
    end: row.end_local,
    tz: row.tz,
    recurrence: row.rrule,
    exdates: JSON.parse(row.exdates) as string[],
    reminders: JSON.parse(row.reminders) as number[],
    trust: row.trust,
    madeBy: row.made_by,
    seriesOf: row.series_of,
    createdAt: isoInstant(row.created_at),
    updatedAt: isoInstant(row.updated_at),
  };
}

export interface LocalDeps {
  /** The owner's zone: the default for new events, and the zone all-day dates are read in. */
  timezone: () => string;
  /** Minutes before a timed event KOS reminds the owner, when the event names none. */
  defaultReminders: () => number[];
  /** A schedule by its id, for an event one of its runs wrote: whose work that is. */
  job?: (id: number) => Pick<CronJob, "agent" | "projectSlug"> | undefined;
  now?: () => number;
}

/**
 * Whose work an event is, by the thread that last wrote it: a blob's own
 * thread is the blob, a project's the project, a schedule's run the job's
 * blob and project, any other chat the chat. The owner's own, KOS's own
 * thread and KOS outside any thread are no one's: no mention leads to a
 * thread that is not a chat.
 */
export function workOf(madeBy: string, job: LocalDeps["job"] = () => undefined): Pick<CalendarItem, "blob" | "project" | "chat"> {
  if (madeBy === "owner" || madeBy === "kos" || madeBy.startsWith("orchestrator:")) return {};
  if (madeBy.startsWith("agent:")) return { blob: madeBy.slice("agent:".length) };
  if (madeBy.startsWith("project:")) return { project: madeBy.slice("project:".length) };
  if (madeBy.startsWith("cron:")) return jobWork(job(Number(madeBy.slice("cron:".length))));
  return { chat: madeBy };
}

/** The id a local item has in the feed. */
export function localItemId(eventId: string, occurrence?: string): string {
  return occurrence ? `local:${eventId}@${occurrence}` : `local:${eventId}`;
}

/** An event's id from a feed id ("local:evt_x@2026-12-03"), a bare id, or undefined when it names another source. */
export function parseLocalId(id: string): { eventId: string; occurrence?: string } | undefined {
  const m = /^(?:local:)?(evt_[a-z0-9]+)(?:@(\d{4}-\d{2}-\d{2}))?$/.exec(id.trim());
  if (!m) return undefined;
  return { eventId: m[1]!, ...(m[2] ? { occurrence: m[2] } : {}) };
}

export class LocalCalendar implements WritableSource<LocalInput, LocalPatch> {
  readonly id = "local" as const;
  private readonly now: () => number;
  private readonly origins: Origins;

  constructor(
    private readonly db: Db,
    private readonly deps: LocalDeps,
  ) {
    this.now = deps.now ?? Date.now;
    this.origins = new Origins(db, this.now);
  }

  get(id: string): LocalEvent | undefined {
    const row = this.db.prepare(`SELECT * FROM calendar_events WHERE id = ?`).get(id) as Row | undefined;
    return row ? toEvent(row) : undefined;
  }

  private row(id: string): Row {
    const row = this.db.prepare(`SELECT * FROM calendar_events WHERE id = ?`).get(id) as Row | undefined;
    if (!row) throw new Error(`no event ${id} in KOS's calendar`);
    return row;
  }

  private defaults(kind: LocalKind, allDay: boolean): number[] {
    if (kind === "reminder") return [0];
    if (kind === "deadline" || allDay) return [];
    return this.deps.defaultReminders();
  }

  private insert(s: Shape, by: Authorship, seriesOf: string | null = null): string {
    const id = `evt_${randomBytes(6).toString("hex")}`;
    if (seriesOf === null) this.origins.mark("event", id);
    else this.origins.copy("event", seriesOf, id);
    const at = this.now();
    this.db
      .prepare(
        `INSERT INTO calendar_events (id, kind, title, notes, location, all_day, start_local, end_local, tz, rrule, exdates, reminders, trust, made_by, series_of, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, s.kind, s.title, s.notes, s.location, s.allDay ? 1 : 0, s.start, s.end, s.tz, s.rrule, JSON.stringify(s.reminders), by.trust, by.by, seriesOf, at, at);
    return id;
  }

  create(input: LocalInput, by: Authorship): CalendarItem {
    const kind = input.kind ?? "event";
    const allDay = Boolean(input.date);
    const s = shape({ ...input, kind, tz: input.tz ?? this.deps.timezone(), reminders: input.reminders ?? this.defaults(kind, allDay) });
    const id = this.insert(s, by);
    return this.first(id);
  }

  /** The event's first item: its own start, or a series' first occurrence. */
  private first(id: string): CalendarItem {
    const row = this.row(id);
    const items = this.expand(row, { from: Number.MIN_SAFE_INTEGER, to: Number.MAX_SAFE_INTEGER }, 1);
    if (items[0]) return items[0];
    // A series whose every date was left out still exists; it is shown by its own start.
    return this.itemAt(row, this.startDate(row), false);
  }

  update(id: string, patch: LocalPatch, target: { scope: Scope; occurrence?: string }, by: Authorship): CalendarItem {
    const row = this.row(id);
    const event = toEvent(row);
    const repeating = event.recurrence !== null;
    if (repeating && target.scope === "this") {
      const occurrence = this.occurrenceOf(row, target.occurrence);
      // One occurrence moves out of the series: the series skips its date, and a copy of it, changed, stands alone.
      const at = this.itemAt(row, dateIn(occurrence, "occurrence"), true);
      const base: LocalInput = event.allDay
        ? { title: event.title, kind: event.kind, date: at.date!, endDate: at.endDate!, tz: event.tz, notes: event.notes, location: event.location, reminders: event.reminders }
        : { title: event.title, kind: event.kind, start: formatWall(wallAt(Date.parse(at.start), event.tz)), end: at.end ? formatWall(wallAt(Date.parse(at.end), event.tz)) : null, tz: event.tz, notes: event.notes, location: event.location, reminders: event.reminders };
      const s = shape(merged(base, { ...patch, recurrence: null }));
      const moved = this.db.transaction(() => {
        this.addExdate(row, occurrence);
        return this.insert(s, { by: by.by, trust: joinTrust(row.trust, by.trust) }, id);
      })();
      return this.first(moved);
    }
    const base: LocalInput = event.allDay
      ? { title: event.title, kind: event.kind, date: event.start, endDate: event.end, tz: event.tz, recurrence: event.recurrence, notes: event.notes, location: event.location, reminders: event.reminders }
      : { title: event.title, kind: event.kind, start: event.start, end: event.end, tz: event.tz, recurrence: event.recurrence, notes: event.notes, location: event.location, reminders: event.reminders };
    const s = shape(merged(base, patch));
    this.db
      .prepare(
        `UPDATE calendar_events SET kind = ?, title = ?, notes = ?, location = ?, all_day = ?, start_local = ?, end_local = ?, tz = ?, rrule = ?, reminders = ?, trust = ?, made_by = ?, updated_at = ? WHERE id = ?`,
      )
      .run(s.kind, s.title, s.notes, s.location, s.allDay ? 1 : 0, s.start, s.end, s.tz, s.rrule, JSON.stringify(s.reminders), joinTrust(row.trust, by.trust), by.by, this.now(), id);
    this.origins.mark("event", id);
    return this.first(id);
  }

  remove(id: string, target: { scope: Scope; occurrence?: string }): { removed: string; scope: Scope; occurrence?: string } {
    const row = this.row(id);
    if (row.rrule && target.scope === "this") {
      const occurrence = this.occurrenceOf(row, target.occurrence);
      this.addExdate(row, occurrence);
      return { removed: id, scope: "this", occurrence };
    }
    // A series goes with the occurrences moved out of it.
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM calendar_events WHERE series_of = ?`).run(id);
      this.db.prepare(`DELETE FROM calendar_events WHERE id = ?`).run(id);
    })();
    return { removed: id, scope: "all" };
  }

  /** The occurrence a "this" change names, checked to be one of the series' dates. */
  private occurrenceOf(row: Row, occurrence: string | undefined): string {
    if (!occurrence) throw new Error(`${row.id} repeats: name the occurrence ("YYYY-MM-DD") to change one, or use scope "all" for the series`);
    const date = dateIn(occurrence, "occurrence");
    const dates = expandDates(parseRule(row.rrule!), this.startDate(row), date, new Set(JSON.parse(row.exdates) as string[]));
    if (!dates.some((d) => formatDate(d) === formatDate(date))) throw new Error(`${row.id} has no occurrence on ${occurrence}`);
    return formatDate(date);
  }

  private addExdate(row: Row, occurrence: string): void {
    const exdates = new Set(JSON.parse(row.exdates) as string[]);
    exdates.add(occurrence);
    this.db.prepare(`UPDATE calendar_events SET exdates = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify([...exdates].sort()), this.now(), row.id);
  }

  read(range: Range): SourceResult {
    const rows = this.db.prepare(`SELECT * FROM calendar_events ORDER BY start_local`).all() as Row[];
    const items = rows.flatMap((row) => {
      try {
        return this.expand(row, range);
      } catch {
        // One unreadable row (a zone the runtime lost) hides itself, never the calendar.
        return [];
      }
    });
    return { items: items.sort((a, b) => Date.parse(a.start) - Date.parse(b.start)), status: { ok: true } };
  }

  private startDate(row: Row): CivilDate {
    return row.all_day === 1 ? dateIn(row.start_local, "start") : parseWall(row.start_local)!;
  }

  /** The items of one row that meet the range, at most `limit`. */
  private expand(row: Row, range: Range, limit = OCCURRENCES_MAX): CalendarItem[] {
    const start = this.startDate(row);
    if (!row.rrule) {
      const item = this.itemAt(row, start, false);
      return meets(item, range) ? [item] : [];
    }
    const zone = row.all_day === 1 ? this.deps.timezone() : row.tz;
    const unbounded = range.to >= Number.MAX_SAFE_INTEGER;
    const through = unbounded ? addDays(start, 366 * 50) : addDays(dateAt(range.to, zone), 1);
    // An occurrence that began before the range may still run into it: the walk starts its length before the range does.
    const from = range.from <= Number.MIN_SAFE_INTEGER ? undefined : addDays(dateAt(range.from, zone), -(this.spanDays(row) + 1));
    const out: CalendarItem[] = [];
    const dates = expandDates(parseRule(row.rrule), start, through, new Set(JSON.parse(row.exdates) as string[]), { ...(from ? { from } : {}), limit: limit + this.spanDays(row) + 2 });
    for (const date of dates) {
      const item = this.itemAt(row, date, true);
      if (meets(item, range)) out.push(item);
      if (out.length >= limit) break;
    }
    return out;
  }

  /** Whole days one occurrence can last, at most. */
  private spanDays(row: Row): number {
    if (!row.end_local) return 0;
    if (row.all_day === 1) return daysBetween(dateIn(row.start_local, "start"), dateIn(row.end_local, "end"));
    return Math.ceil(wallMinutes(parseWall(row.start_local)!, parseWall(row.end_local)!) / 1440);
  }

  /** One occurrence of a row on a date (its own start date for a single event). */
  private itemAt(row: Row, date: CivilDate, repeat: boolean): CalendarItem {
    const occurrence = repeat ? formatDate(date) : undefined;
    const made = this.origins.of("event", row.id);
    const common = {
      id: localItemId(row.id, occurrence),
      source: "local" as const,
      kind: row.kind,
      title: row.title,
      trust: made ? "external" : row.trust,
      editable: true,
      eventId: row.id,
      ...(occurrence ? { occurrence } : {}),
      ...(row.location ? { location: row.location } : {}),
      ...(row.notes ? { notes: row.notes } : {}),
      reminders: JSON.parse(row.reminders) as number[],
      ...(row.rrule ? { recurrence: row.rrule } : {}),
      ...workOf(row.made_by, this.deps.job),
      ...(made ? { by: made.name } : {}),
    };
    if (row.all_day === 1) {
      const days = daysBetween(dateIn(row.start_local, "start"), dateIn(row.end_local!, "end"));
      const end = addDays(date, days);
      const zone = this.deps.timezone();
      return { ...common, allDay: true, date: formatDate(date), endDate: formatDate(end), start: isoInstant(startOfDate(date, zone)), end: isoInstant(startOfDate(end, zone)) };
    }
    const first = parseWall(row.start_local)!;
    const wall: Wall = { ...date, hour: first.hour, minute: first.minute };
    const startAt = instantOf(wall, row.tz);
    const end = row.end_local ? instantOf(addWallMinutes(wall, wallMinutes(first, parseWall(row.end_local)!)), row.tz) : null;
    return { ...common, allDay: false, start: isoInstant(startAt), end: end === null ? null : isoInstant(Math.max(end, startAt)) };
  }
}

/** A stored event with a patch over it; a null clears an optional field. */
function merged(base: LocalInput, patch: LocalPatch): LocalInput & { kind: LocalKind; tz: string; reminders: number[] } {
  const out: LocalInput = { ...base };
  for (const [key, value] of Object.entries(patch) as [keyof LocalInput, unknown][]) {
    if (value === undefined) continue;
    (out as unknown as Record<string, unknown>)[key] = value;
  }
  // Moving between timed and all-day: whichever the patch names wins, and the other's fields go.
  if (patch.date) {
    delete out.start;
    if (patch.end === undefined) delete out.end;
    if (patch.endDate === undefined && base.date !== patch.date) delete out.endDate;
  } else if (patch.start) {
    delete out.date;
    delete out.endDate;
    // A new start with no new end keeps the length the event had.
    if (patch.end === undefined && base.start && base.end) {
      const was = parseWall(base.start);
      const wasEnd = parseWall(base.end);
      if (was && wasEnd) out.end = formatWall(addWallMinutes(wallIn(patch.start, out.tz ?? "UTC", "start"), wallMinutes(was, wasEnd)));
    } else if (patch.end === undefined && base.date) {
      delete out.end;
    }
  }
  return { ...out, kind: out.kind ?? "event", tz: out.tz ?? "UTC", reminders: out.reminders ?? [] };
}

/** Once outside text has written into an event, it stays outside text's. */
function joinTrust(a: Trust, b: Trust): Trust {
  return a === "external" || b === "external" ? "external" : "owner";
}

/** Whether an item falls in a half-open range: a moment by its start, a span by any overlap. */
export function meets(item: Pick<CalendarItem, "start" | "end">, range: Range): boolean {
  const start = Date.parse(item.start);
  const end = item.end ? Date.parse(item.end) : null;
  if (end === null || end === start) return start >= range.from && start < range.to;
  return start < range.to && end > range.from;
}
