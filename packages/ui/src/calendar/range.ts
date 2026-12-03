import { addDays, addMonths, daysBetween, isDay, monthStart, weekStart, type Day } from "./time.js";

/** How the calendar is laid out: a day or a week as a time grid, a month as a grid of days, or a list. */
export type CalView = "day" | "week" | "month" | "agenda";

export const VIEWS: readonly CalView[] = ["day", "week", "month", "agenda"];

/** How far the list reaches from the day it starts on. */
export const AGENDA_DAYS = 30;

/** Narrower than this, the calendar opens as the list: seven columns of hours do not fit a phone. */
export const NARROW_PX = 640;

export interface ViewRange {
  /** The first day shown and the day after the last, the feed's `from` and `to`. */
  from: Day;
  to: Day;
  /** Every day shown, in order. */
  days: Day[];
}

/** The days a view shows around the day it is anchored on. A month is whole weeks, Monday first. */
export function rangeOf(view: CalView, anchor: Day): ViewRange {
  let from: Day;
  let to: Day;
  switch (view) {
    case "day":
      from = anchor;
      to = addDays(anchor, 1);
      break;
    case "week":
      from = weekStart(anchor);
      to = addDays(from, 7);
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

/** The anchor one step back (-1) or on (1): a day, a week, a month, or the list's length. */
export function stepAnchor(view: CalView, anchor: Day, dir: -1 | 1): Day {
  switch (view) {
    case "day":
      return addDays(anchor, dir);
    case "week":
      return addDays(anchor, 7 * dir);
    case "month":
      return addMonths(anchor, dir);
    case "agenda":
      return addDays(anchor, AGENDA_DAYS * dir);
  }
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
export function titleOf(view: CalView, anchor: Day): string {
  const range = rangeOf(view, anchor);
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

/** The view and day an address asks for (`#/calendar?view=week&date=2026-12-03`), each only when it is one. */
export function readPlace(hash: string): { view?: CalView; date?: Day } {
  const at = hash.indexOf("?");
  if (at < 0) return {};
  const q = new URLSearchParams(hash.slice(at + 1));
  const view = q.get("view");
  const date = q.get("date");
  return {
    ...(view && (VIEWS as readonly string[]).includes(view) ? { view: view as CalView } : {}),
    ...(date && isDay(date) ? { date } : {}),
  };
}

/** The address for a view on a day. */
export function placeHref(view: CalView, date: Day): string {
  return `#/calendar?view=${view}&date=${date}`;
}
