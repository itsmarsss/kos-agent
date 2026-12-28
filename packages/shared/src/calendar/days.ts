import { addDays, daysBetween, wallOf, type Day } from "./time.js";

/** What layout reads of an item. */
export interface Dated {
  /** A schedule's run is on the day it started, however long it took. */
  kind?: string;
  start: string;
  end: string | null;
  allDay: boolean;
  date?: string;
  endDate?: string;
}

/**
 * An end in the first minute of a later day closes the day before rather
 * than making a piece of its own. One on the start's own day never does: a
 * run from 00:00:00 to 00:00:40 is a moment at midnight, not the whole day.
 */
export function endsAtMidnight(startDay: Day, end: { day: Day; minutes: number }): boolean {
  return end.minutes === 0 && daysBetween(startDay, end.day) > 0;
}

/** The days an item is on among those shown, for the month and the list: an all-day item each day it covers, a timed one each day it touches. */
export function daysOf<T extends Dated>(item: T, zone: string): { first: Day; last: Day } {
  if (item.allDay && item.date) return { first: item.date, last: addDays(item.endDate ?? addDays(item.date, 1), -1) };
  const startMs = Date.parse(item.start);
  const endMs = item.end && item.kind !== "run" ? Date.parse(item.end) : startMs;
  const first = wallOf(startMs, zone).day;
  const e = wallOf(endMs, zone);
  const last = endsAtMidnight(first, e) ? addDays(e.day, -1) : e.day;
  return { first, last: daysBetween(first, last) < 0 ? first : last };
}

/** Items by each day shown, in the feed's order. */
export function itemsByDay<T extends Dated>(items: readonly T[], days: readonly Day[], zone: string): Map<Day, T[]> {
  const byDay = new Map<Day, T[]>(days.map((d) => [d, []]));
  // Each item's first day and start read once: a month of many schedules is thousands of items, each sorted against many.
  const firsts = new Map<T, Day>();
  const starts = new Map<T, number>();
  for (const item of items) {
    const { first, last } = daysOf(item, zone);
    firsts.set(item, first);
    starts.set(item, Date.parse(item.start));
    for (const day of days) if (daysBetween(first, day) >= 0 && daysBetween(day, last) >= 0) byDay.get(day)!.push(item);
  }
  // On each day, what lasts all day first, then what goes on from the day before, then by the clock.
  const rank = (item: T, day: Day): number => (item.allDay ? 0 : firsts.get(item) !== day ? 1 : 2);
  for (const [day, list] of byDay) list.sort((a, b) => rank(a, day) - rank(b, day) || starts.get(a)! - starts.get(b)!);
  return byDay;
}
