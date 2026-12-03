import type { CalendarItem } from "../api.js";
import { isoOf, type Times } from "./edit.js";
import { addDays, clockOf, DAY_MINUTES, daysBetween, dayWords, instantOf, wallText, type Day } from "./time.js";

/**
 * The arithmetic of dragging on the calendar, apart from the page so it is
 * tested on its own: what may be dragged, the range a sweep over empty time
 * makes, the block a plain press makes, a task's new due, and a move said
 * in words for the dialog that confirms it.
 */

/** Every drag and sweep snaps to a quarter hour. */
export const SNAP = 15;
/** What a press on empty time makes, as Google Calendar does: an hour from the half hour pressed. */
export const CLICK_MINUTES = 60;

/** A KOS event moves and grows; a task's due moves; Google's events and schedules' runs are changed where they live. */
export function canDrag(item: CalendarItem): boolean {
  return (item.source === "local" && item.editable) || (item.source === "task" && !item.done);
}

/** Only a KOS event with a length grows by its foot. */
export const canResize = (item: CalendarItem): boolean => item.source === "local" && item.editable && item.end !== null && !item.allDay;

/** A sweep down a day from where it was pressed to where the pointer is, in quarter hours, at least one. */
export function sweepRange(pressed: number, now: number): { from: number; to: number } {
  const snap = (m: number): number => Math.max(0, Math.min(DAY_MINUTES, Math.round(m / SNAP) * SNAP));
  const a = Math.min(Math.floor(pressed / SNAP) * SNAP, DAY_MINUTES - SNAP);
  const b = snap(now);
  if (b > a) return { from: a, to: Math.max(b, a + SNAP) };
  // Swept upward: from where the pointer is to the end of the quarter pressed.
  return { from: Math.min(b, a), to: a + SNAP };
}

/** A press on empty time: an hour from the half hour pressed, kept inside the day. */
export function clickRange(pressed: number): { from: number; to: number } {
  const from = Math.min(Math.floor(pressed / 30) * 30, DAY_MINUTES - CLICK_MINUTES);
  return { from, to: from + CLICK_MINUTES };
}

/** Days swept across, in order, for an all-day event: the first and the last. */
export function daySpan(a: Day, b: Day): { first: Day; last: Day } {
  return daysBetween(a, b) >= 0 ? { first: a, last: b } : { first: b, last: a };
}

/** A task's due after a move, as tasks.set_due takes it: its date, or its date and time on the owner's clock. */
export function dueOf(t: Times): string {
  return t.allDay ? t.startDay : wallText(t.startDay, t.startMin);
}

/** An item drawn where a move puts it, before KOS has it: its instants shifted, an all-day one's dates. */
export function movedItem(item: CalendarItem, was: Times, now: Times, zone: string): CalendarItem {
  if (item.allDay && item.date) {
    const endDate = addDays(item.endDate ?? addDays(item.date, 1), daysBetween(was.endDay, now.endDay));
    return { ...item, date: now.startDay, endDate, start: isoOf(instantOf(now.startDay, 0, zone)), end: isoOf(instantOf(endDate, 0, zone)) };
  }
  return { ...item, start: isoOf(instantOf(now.startDay, now.startMin, zone)), end: item.end === null ? null : isoOf(instantOf(now.endDay, now.endMin, zone)) };
}

/** When something is, in words for the move dialog: "Thu, Dec 3", "Thu, Dec 3 to Sat, Dec 5", "Thu, Dec 3, 9:30 AM to 9:45 AM". */
export function timesWords(t: Times, zone: string, moment: boolean): string {
  if (t.allDay) return t.startDay === t.endDay ? dayWords(t.startDay) : `${dayWords(t.startDay)} to ${dayWords(t.endDay)}`;
  const clock = (day: Day, min: number): string => clockOf(instantOf(day, min, zone), zone);
  const start = `${dayWords(t.startDay)}, ${clock(t.startDay, t.startMin)}`;
  if (moment) return start;
  return t.endDay === t.startDay ? `${start} to ${clock(t.endDay, t.endMin)}` : `${start} to ${dayWords(t.endDay)}, ${clock(t.endDay, t.endMin)}`;
}
