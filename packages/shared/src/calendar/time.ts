import { instantOf as sharedInstantOf } from "../time.js";

/**
 * Days and clock times on the owner's clock, which the calendar is drawn
 * in whatever zone the browser is in: the feed says the owner's zone
 * (`timezone`) and every day, "midnight" and hour here is read in it.
 *
 * A day is "YYYY-MM-DD", worked on as a UTC date so adding days never
 * meets a daylight-saving change; only turning a day and a time into an
 * instant (and back) touches the zone.
 */

export type Day = string;

export const DAY_MINUTES = 1440;
const DAY_MS = 86_400_000;

const two = (n: number): string => String(n).padStart(2, "0");

function utcOf(day: Day): number {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

function dayOfUtc(ms: number): Day {
  const t = new Date(ms);
  return `${t.getUTCFullYear()}-${two(t.getUTCMonth() + 1)}-${two(t.getUTCDate())}`;
}

/**
 * The days the calendar can be on: KOS takes dates and instants in the years
 * 1900 to 2200, so a view's days are kept inside them, the latest a month
 * before the end so the month's last week and the list's 30 days still fit.
 */
export const FIRST_DAY: Day = "1900-01-01";
export const LAST_DAY: Day = "2200-11-30";

/** A day kept to the ones the calendar can be on. */
export const clampDay = (day: Day): Day => (day < FIRST_DAY ? FIRST_DAY : day > LAST_DAY ? LAST_DAY : day);

export const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(utcOf(text)) && dayOfUtc(utcOf(text)) === text;

export const addDays = (day: Day, n: number): Day => dayOfUtc(utcOf(day) + n * DAY_MS);

/** Whole days from `a` to `b`. */
export const daysBetween = (a: Day, b: Day): number => Math.round((utcOf(b) - utcOf(a)) / DAY_MS);

/** 0 for Sunday to 6 for Saturday. */
export const weekdayOf = (day: Day): number => new Date(utcOf(day)).getUTCDay();

/** The Monday a week starts on: KOS's repeats count weeks from Monday (WKST=MO). */
export const weekStart = (day: Day): Day => addDays(day, -((weekdayOf(day) + 6) % 7));

export const monthStart = (day: Day): Day => `${day.slice(0, 7)}-01`;

/** The same day of a month `n` away, or that month's last when it has fewer days. */
export function addMonths(day: Day, n: number): Day {
  const [y, m, d] = day.split("-").map(Number);
  const first = new Date(Date.UTC(y!, m! - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return dayOfUtc(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d!, last)));
}

const formats = new Map<string, Intl.DateTimeFormat>();
function format(key: string, make: () => Intl.DateTimeFormat): Intl.DateTimeFormat {
  let f = formats.get(key);
  if (!f) {
    f = make();
    formats.set(key, f);
  }
  return f;
}

const zones = new Map<string, string>();
/** A zone the browser does not know reads as UTC rather than breaking the page. Asked once a zone: making a format is dear. */
function zoneOr(zone: string): string {
  let z = zones.get(zone);
  if (z === undefined) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: zone });
      z = zone;
    } catch {
      z = "UTC";
    }
    zones.set(zone, z);
  }
  return z;
}

/** Walls read lately, by zone and instant: a month of schedules asks for the same few times thousands of times. */
const walls = new Map<string, { day: Day; minutes: number }>();
const WALLS_KEPT = 20_000;

/** The owner's day and minute of the day at an instant. */
export function wallOf(ms: number, zone: string): { day: Day; minutes: number } {
  const key = `${zone}|${ms}`;
  const known = walls.get(key);
  if (known) return { ...known };
  const wall = readWall(ms, zone);
  if (walls.size >= WALLS_KEPT) walls.clear();
  walls.set(key, wall);
  return { ...wall };
}

function readWall(ms: number, zone: string): { day: Day; minutes: number } {
  const z = zoneOr(zone);
  const parts = format(`wall|${z}`, () =>
    new Intl.DateTimeFormat("en-US", { timeZone: z, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }),
  ).formatToParts(new Date(ms));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "0";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** The wall time as KOS takes it: "YYYY-MM-DDTHH:MM"; minute 1440 is the next day's midnight. */
export function wallText(day: Day, minutes: number): string {
  const extra = Math.floor(minutes / DAY_MINUTES);
  const rest = minutes - extra * DAY_MINUTES;
  return `${addDays(day, extra)}T${two(Math.floor(rest / 60))}:${two(rest % 60)}`;
}

/** The instant the owner's clock reads `minutes` into `day` (a time a spring change skips reads as the hour after). */
export function instantOf(day: Day, minutes: number, zone: string): number {
  return (sharedInstantOf(wallText(day, minutes), zoneOr(zone)) ?? 0) * 1000;
}

export const todayIn = (zone: string, now = Date.now()): Day => wallOf(now, zone).day;

/** A clock time on the owner's clock, in the reader's locale: "9:30 AM". */
export function clockOf(ms: number, zone: string): string {
  const z = zoneOr(zone);
  return format(`clock|${z}`, () => new Intl.DateTimeFormat(undefined, { timeZone: z, hour: "numeric", minute: "2-digit" })).format(new Date(ms));
}

/** A minute of the day as a clock time, for the grid's hours: "9 AM", "14:00". */
export function hourWords(hour: number): string {
  return format("hour", () => new Intl.DateTimeFormat(undefined, { timeZone: "UTC", hour: "numeric" })).format(new Date(Date.UTC(2000, 0, 1, hour)));
}

/** A day in words: "Thu 3 Dec", "Thursday 3 December 2026", "December 2026". */
export function dayWords(day: Day, style: "short" | "long" | "month" | "weekday" | "number" = "short"): string {
  const opts: Record<typeof style, Intl.DateTimeFormatOptions> = {
    short: { weekday: "short", day: "numeric", month: "short" },
    long: { weekday: "long", day: "numeric", month: "long", year: "numeric" },
    month: { month: "long", year: "numeric" },
    weekday: { weekday: "short" },
    number: { day: "numeric" },
  };
  return format(`day|${style}`, () => new Intl.DateTimeFormat(undefined, { timeZone: "UTC", ...opts[style] })).format(new Date(utcOf(day)));
}

/** How long before something a reminder goes: "At the start", "10 minutes before", "1 day before". */
export function reminderWords(minutes: number): string {
  if (minutes === 0) return "At the start";
  const unit = minutes % 10080 === 0 ? (["week", 10080] as const) : minutes % 1440 === 0 ? (["day", 1440] as const) : minutes % 60 === 0 ? (["hour", 60] as const) : (["minute", 1] as const);
  const n = minutes / unit[1];
  return `${n} ${unit[0]}${n === 1 ? "" : "s"} before`;
}
