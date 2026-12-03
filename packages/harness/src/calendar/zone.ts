/**
 * Wall-clock times in a timezone, and the instants they name.
 *
 * A calendar event is kept as the owner said it: 09:00 on a date, in a zone.
 * The instant is worked out when it is read, so a weekly 09:00 stays at
 * 09:00 across a daylight-saving change instead of drifting an hour. Only
 * the runtime's own zone data (Intl) is used.
 */

export const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** A calendar date: month 1 to 12. */
export interface CivilDate {
  year: number;
  month: number;
  day: number;
}

/** A date and a time of day on a wall clock, to the minute. */
export interface Wall extends CivilDate {
  hour: number;
  minute: number;
}

const formats = new Map<string, Intl.DateTimeFormat>();

function formatFor(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formats.set(timeZone, format);
  }
  return format;
}

/** Whether the runtime knows this IANA zone. */
export function isZone(timeZone: string): boolean {
  if (!timeZone || typeof timeZone !== "string") return false;
  try {
    formatFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** The wall clock in `timeZone` at an instant. */
export function wallAt(at: number, timeZone: string): Wall & { second: number } {
  const parts = new Map<string, string>(formatFor(timeZone).formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  const n = (key: string): number => Number(parts.get(key) ?? 0);
  return { year: n("year"), month: n("month"), day: n("day"), hour: n("hour") % 24, minute: n("minute"), second: n("second") };
}

/** Minutes the zone's clock is ahead of UTC at an instant. */
export function offsetAt(at: number, timeZone: string): number {
  const w = wallAt(at, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return Math.round((asUtc - Math.floor(at / 1000) * 1000) / MINUTE_MS);
}

function sameMinute(a: Wall, b: Wall): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute;
}

/**
 * The instant a wall-clock time names in a zone.
 *
 * Twice a year a wall time is not one instant. In the autumn hour that
 * repeats it is the first of the two; in the spring hour that never happens
 * it is read with the offset from before the change (RFC 5545 3.3.5), so
 * 02:30 on a spring-forward night is 03:30.
 */
export function instantOf(wall: Wall, timeZone: string): number {
  const naive = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const before = naive - offsetAt(naive - DAY_MS, timeZone) * MINUTE_MS;
  const after = naive - offsetAt(naive + DAY_MS, timeZone) * MINUTE_MS;
  const fits = [before, after].filter((t) => sameMinute(wallAt(t, timeZone), wall));
  if (fits.length) return Math.min(...fits);
  return before;
}

/** Midnight at the start of a date in a zone. */
export function startOfDate(date: CivilDate, timeZone: string): number {
  return instantOf({ ...date, hour: 0, minute: 0 }, timeZone);
}

/** The date an instant falls on in a zone. */
export function dateAt(at: number, timeZone: string): CivilDate {
  const w = wallAt(at, timeZone);
  return { year: w.year, month: w.month, day: w.day };
}

/** A date moved by whole days. */
export function addDays(date: CivilDate, days: number): CivilDate {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** Days from one date to another. */
export function daysBetween(a: CivilDate, b: CivilDate): number {
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY_MS);
}

/** 0 is Monday, 6 is Sunday. */
export function weekdayOf(date: CivilDate): number {
  return (new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay() + 6) % 7;
}

/** How many days a month has. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** A real date of the proleptic Gregorian calendar. */
function validDate(date: CivilDate): boolean {
  return date.month >= 1 && date.month <= 12 && date.day >= 1 && date.day <= daysInMonth(date.year, date.month) && date.year >= 1900 && date.year <= 2200;
}

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

/** "2026-12-03" */
export function formatDate(date: CivilDate): string {
  return `${pad(date.year, 4)}-${pad(date.month)}-${pad(date.day)}`;
}

/** "2026-12-03T09:30" */
export function formatWall(wall: Wall): string {
  return `${formatDate(wall)}T${pad(wall.hour)}:${pad(wall.minute)}`;
}

const DATE_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WALL_SHAPE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::00)?$/;

/** A "YYYY-MM-DD" date, or undefined when it is not one. */
export function parseDate(text: string): CivilDate | undefined {
  const m = DATE_SHAPE.exec(text.trim());
  if (!m) return undefined;
  const date = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  return validDate(date) ? date : undefined;
}

/** A "YYYY-MM-DDTHH:MM" wall time with no zone, or undefined when it is not one. */
export function parseWall(text: string): Wall | undefined {
  const m = WALL_SHAPE.exec(text.trim());
  if (!m) return undefined;
  const wall = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]), hour: Number(m[4]), minute: Number(m[5]) };
  return validDate(wall) && wall.hour < 24 && wall.minute < 60 ? wall : undefined;
}

/** Minutes from one wall time to another, as written (no zone). */
export function wallMinutes(from: Wall, to: Wall): number {
  return Math.round((Date.UTC(to.year, to.month - 1, to.day, to.hour, to.minute) - Date.UTC(from.year, from.month - 1, from.day, from.hour, from.minute)) / MINUTE_MS);
}

/** A wall time moved by minutes, as written (no zone). */
export function addWallMinutes(wall: Wall, minutes: number): Wall {
  const d = new Date(Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute) + minutes * MINUTE_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes() };
}

/** An instant given as RFC 3339 with an offset or Z, or undefined. A wall time without a zone is not an instant. */
export function parseInstant(text: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i.test(text.trim())) return undefined;
  const at = Date.parse(text.trim());
  // The years parseDate takes, so no range or event reaches a century nobody plans in.
  return Number.isFinite(at) && at >= INSTANT_MIN && at < INSTANT_MAX ? at : undefined;
}

const INSTANT_MIN = Date.UTC(1900, 0, 1);
const INSTANT_MAX = Date.UTC(2201, 0, 1);

/** An instant as RFC 3339 in UTC, to the second. */
export function isoInstant(at: number): string {
  return new Date(Math.floor(at / 1000) * 1000).toISOString().replace(".000Z", "Z");
}

/** An instant as RFC 3339 with the zone's own offset: "2026-12-03T09:00:00-05:00". */
export function isoLocal(at: number, timeZone: string): string {
  const w = wallAt(at, timeZone);
  const off = offsetAt(at, timeZone);
  const sign = off < 0 ? "-" : "+";
  const abs = Math.abs(off);
  return `${formatWall(w)}:${pad(w.second)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}
