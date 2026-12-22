import { addDays, addMonths, daysBetween, isDay, monthStart, weekStart, type Day } from "./time.js";

/** How the calendar is laid out: a day or a week as a time grid, a month as a grid of days, or a list. */
export type CalView = "day" | "week" | "month" | "agenda";

export const VIEWS: readonly CalView[] = ["day", "week", "month", "agenda"];

/** How far the list reaches from the day it starts on. */
export const AGENDA_DAYS = 30;

/** Narrower than this, the calendar opens as the list: seven columns of hours do not fit a phone. */
export const NARROW_PX = 640;

/** On a phone the week is this many days from the day it is on, as Google Calendar's is: seven columns cannot be read there. */
export const NARROW_WEEK_DAYS = 3;

/**
 * The days the calendar can be on: KOS takes dates and instants in the years
 * 1900 to 2200, so a view's days are kept inside them, the latest a month
 * before the end so the month's last week and the list's 30 days still fit.
 */
export const FIRST_DAY: Day = "1900-01-01";
export const LAST_DAY: Day = "2200-11-30";

/** A day kept to the ones the calendar can be on. */
export const clampDay = (day: Day): Day => (day < FIRST_DAY ? FIRST_DAY : day > LAST_DAY ? LAST_DAY : day);

export interface ViewRange {
  /** The first day shown and the day after the last, the feed's `from` and `to`. */
  from: Day;
  to: Day;
  /** Every day shown, in order. */
  days: Day[];
}

/** The days a view shows around the day it is anchored on. A month is whole weeks, Monday first; a `narrow` week is three days from the anchor. */
export function rangeOf(view: CalView, anchor: Day, narrow = false): ViewRange {
  let from: Day;
  let to: Day;
  switch (view) {
    case "day":
      from = anchor;
      to = addDays(anchor, 1);
      break;
    case "week":
      from = narrow ? anchor : weekStart(anchor);
      to = addDays(from, narrow ? NARROW_WEEK_DAYS : 7);
      break;
    case "month": {
      const first = monthStart(anchor);
      from = weekStart(first);
      to = addDays(weekStart(addDays(addMonths(first, 1), -1)), 7);
      break;
    }
    case "agenda":
      from = anchor;
      to = addDays(anchor, AGENDA_DAYS);
      break;
  }
  const days = Array.from({ length: daysBetween(from, to) }, (_, i) => addDays(from, i));
  return { from, to, days };
}

/** The anchor one step back (-1) or on (1): a day, a week, a month, or the list's length; a phone's list a week, as its week strip does. */
export function stepAnchor(view: CalView, anchor: Day, dir: -1 | 1, narrow = false): Day {
  const step = { day: () => addDays(anchor, dir), week: () => addDays(anchor, (narrow ? NARROW_WEEK_DAYS : 7) * dir), month: () => addMonths(anchor, dir), agenda: () => addDays(anchor, (narrow ? 7 : AGENDA_DAYS) * dir) };
  return clampDay(step[view]());
}

const formats = new Map<string, Intl.DateTimeFormat>();
function fmt(key: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let f = formats.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(undefined, { timeZone: "UTC", ...opts });
    formats.set(key, f);
  }
  return f;
}
const dateOf = (day: Day): Date => new Date(`${day}T00:00:00Z`);

/** What the head says is shown: "Thursday, December 3, 2026", "Nov 30 – Dec 6, 2026", "December 2026". */
export function titleOf(view: CalView, anchor: Day, narrow = false): string {
  const range = rangeOf(view, anchor, narrow);
  switch (view) {
    case "day":
      return fmt("day", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(dateOf(anchor));
    case "month":
      return fmt("month", { month: "long", year: "numeric" }).format(dateOf(anchor));
    case "week":
    case "agenda":
      return fmt("span", { day: "numeric", month: "short", year: "numeric" }).formatRange(dateOf(range.from), dateOf(addDays(range.to, -1)));
  }
}

/** A range's words without its years, and without what joined each year to its day ("Dec 16, 2026" is "Dec 16", "2026年12月16日" is "12月16日"). */
function withoutYears(parts: Intl.DateTimeRangeFormatPart[]): string {
  const drop = new Set<number>();
  parts.forEach((p, i) => {
    if (p.type !== "year") return;
    drop.add(i);
    const before = parts[i - 1];
    const after = parts[i + 1];
    if (before?.type === "literal" && before.source === p.source) drop.add(i - 1);
    else if (after?.type === "literal" && after.source === p.source) drop.add(i + 1);
  });
  return parts.filter((_, i) => !drop.has(i)).map((p) => p.value).join("");
}

/** The span in the fewest words, for a phone's bar: "Dec 16", "Dec 14 – 20", "Dec 2026"; a phone's list its month, its week strip saying the days. */
export function shortTitleOf(view: CalView, anchor: Day, narrow = false): string {
  const range = rangeOf(view, anchor, narrow);
  switch (view === "agenda" && narrow ? "month" : view) {
    case "day":
      return fmt("short-day", { day: "numeric", month: "short" }).format(dateOf(anchor));
    case "month":
      return fmt("short-month", { month: "short", year: "numeric" }).format(dateOf(anchor));
    case "week":
    case "agenda": {
      const last = addDays(range.to, -1);
      const span = fmt("short-span", { day: "numeric", month: "short" });
      // Across a new year a range puts both years back in ("Dec 16, 2026 – Jan 14, 2027"), past a phone's bar: the locale's range, its years left out.
      if (range.from.slice(0, 4) !== last.slice(0, 4)) return withoutYears(span.formatRangeToParts(dateOf(range.from), dateOf(last)));
      return span.formatRange(dateOf(range.from), dateOf(last));
    }
  }
}

/** The view and day an address asks for (`#/calendar?view=week&date=2026-12-03`), each only when it is one. */
export function readPlace(hash: string): { view?: CalView; date?: Day } {
  const at = hash.indexOf("?");
  if (at < 0) return {};
  const q = new URLSearchParams(hash.slice(at + 1));
  const view = q.get("view");
  const date = q.get("date");
  return {
    ...(view && (VIEWS as readonly string[]).includes(view) ? { view: view as CalView } : {}),
    ...(date && isDay(date) ? { date: clampDay(date) } : {}),
  };
}

/** The address for a view on a day. */
export function placeHref(view: CalView, date: Day): string {
  return `#/calendar?view=${view}&date=${date}`;
}
