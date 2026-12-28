import { addDays, DAY_MINUTES, daysBetween, instantOf, wallOf, wallText, type CalendarItem, type Day } from "@kos/shared/calendar";

import type { LocalEvent, LocalEventFields } from "../api.js";

/**
 * When a KOS event is, as the form and a drag hold it, and the fields a
 * change sends for it. One occurrence or a single event is sent as
 * instants, so its own zone reads them right; a whole series keeps its first
 * date, moved by as many days as the occurrence was, with the new clock
 * times. Pure, so the rules are tested apart from the form.
 */

export type EventKind = LocalEvent["kind"];

/** Days and minutes of the day on the owner's clock; for an all-day item `endDay` is its last day, not the day after. */
export interface Times {
  allDay: boolean;
  startDay: Day;
  startMin: number;
  endDay: Day;
  endMin: number;
}

/** An item's times on the owner's clock. A moment ends where it starts. */
export function timesOf(item: CalendarItem, zone: string): Times {
  if (item.allDay && item.date) {
    const last = addDays(item.endDate ?? addDays(item.date, 1), -1);
    return { allDay: true, startDay: item.date, startMin: 9 * 60, endDay: daysBetween(item.date, last) < 0 ? item.date : last, endMin: 10 * 60 };
  }
  const s = wallOf(Date.parse(item.start), zone);
  const end = item.end ? Date.parse(item.end) : Date.parse(item.start);
  const e = wallOf(end, zone);
  // An end at midnight is the day before's 24:00.
  const atMidnight = item.end !== null && e.minutes === 0 && e.day !== s.day;
  return { allDay: false, startDay: s.day, startMin: s.minutes, endDay: atMidnight ? addDays(e.day, -1) : e.day, endMin: atMidnight ? DAY_MINUTES : e.minutes };
}

export function sameTimes(a: Times, b: Times): boolean {
  if (a.allDay !== b.allDay || a.startDay !== b.startDay || a.endDay !== b.endDay) return false;
  return a.allDay || (a.startMin === b.startMin && a.endMin === b.endMin);
}

/** Minutes from the start to the end; negative when the end is before. */
export const lengthOf = (t: Times): number => daysBetween(t.startDay, t.endDay) * DAY_MINUTES + t.endMin - t.startMin;

/** The times after a drag: the whole item moved by `delta` minutes, or only its end. */
export function shifted(t: Times, mode: "move" | "resize", delta: number): Times {
  const at = (day: Day, minutes: number): { day: Day; minutes: number } => {
    const days = Math.floor(minutes / DAY_MINUTES);
    return { day: addDays(day, days), minutes: minutes - days * DAY_MINUTES };
  };
  const end = at(t.endDay, t.endMin + delta);
  // Moved to end on a midnight, it is that day's 24:00, not the next day's 0:00.
  const endAt = end.minutes === 0 ? { day: addDays(end.day, -1), minutes: DAY_MINUTES } : end;
  if (mode === "resize") return { ...t, endDay: endAt.day, endMin: endAt.minutes };
  const start = at(t.startDay, t.startMin + delta);
  return { ...t, startDay: start.day, startMin: start.minutes, endDay: endAt.day, endMin: endAt.minutes };
}

/** RFC 3339 in UTC, to the second, as KOS writes instants. */
export const isoOf = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** What a single event or one occurrence sends for its times. */
export function timesFields(t: Times, kind: EventKind, zone: string): LocalEventFields {
  if (t.allDay) return { date: t.startDay, endDate: kind === "event" ? addDays(t.endDay, 1) : addDays(t.startDay, 1) };
  return {
    start: isoOf(instantOf(t.startDay, t.startMin, zone)),
    end: kind === "event" ? isoOf(instantOf(t.endDay, t.endMin, zone)) : null,
  };
}

/**
 * What a whole series sends for its times, from an occurrence changed from
 * `was` to `now`: its first date moved by as many days as the occurrence
 * was, the clock times as `now` has them, on the series' own clock. A series
 * kept on another zone than the owner's is moved onto the owner's, since the
 * times were picked on the owner's clock, and its first day is read on the
 * owner's clock before it is moved.
 */
export function seriesFields(was: Times, now: Times, event: LocalEvent, kind: EventKind, zone: string): LocalEventFields {
  const first = addDays(firstDayOf(event, zone), daysBetween(was.startDay, now.startDay));
  if (now.allDay) {
    const span = daysBetween(now.startDay, now.endDay);
    return { date: first, endDate: addDays(first, kind === "event" ? span + 1 : 1) };
  }
  return {
    start: wallText(first, now.startMin),
    end: kind === "event" ? wallText(first, now.startMin + lengthOf(now)) : null,
    ...(event.tz !== zone ? { tz: zone } : {}),
  };
}

/**
 * A series' first day on the owner's clock, where the occurrence's move is
 * counted: a timed series kept on another zone is read there first (01:00 in
 * Paris is the day before in Toronto); an all-day one is its date anywhere.
 */
export function firstDayOf(event: LocalEvent, zone: string): Day {
  const day = event.start.slice(0, 10);
  const time = event.allDay ? null : minutesOf(event.start.slice(11, 16));
  if (time === null || event.tz === zone) return day;
  return wallOf(instantOf(day, time, event.tz), zone).day;
}

/** "09:30" for an input of type time. */
export const clockText = (minutes: number): string => wallText("2000-01-01", Math.min(minutes, DAY_MINUTES - 1)).slice(11);

/** Minutes of the day from an input of type time, or null when it is blank. */
export function minutesOf(text: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(text);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
