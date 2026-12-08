import { stateOfRun, type State } from "@kos/shared";

import type { CalendarItem, CalendarScope, CalendarSource } from "../api.js";
import { daysOf } from "./layout.js";
import { foldWords, isFold } from "./runs.js";
import { addDays, clockOf, dayWords, daysBetween, todayIn, wallOf } from "./time.js";

/** The sources, in the order the legend shows them, each by the name the owner knows it by. */
export const SOURCES: readonly { id: CalendarSource; label: string; hint: string }[] = [
  { id: "local", label: "KOS", hint: "Events, deadlines and reminders you or KOS made" },
  { id: "google", label: "Google", hint: "Your Google Calendar, read only" },
  { id: "cron", label: "Runs", hint: "Each schedule's runs, to come and past" },
  { id: "task", label: "Tasks", hint: "Tasks with a due date" },
];

/** When an item is, on the owner's clock: "All day", "Thu 3 Dec to Sat 5 Dec", "9:00 AM to 10:00 AM", "9:00 AM". */
export function whenWords(item: CalendarItem, zone: string, withDay = false): string {
  const { first, last } = daysOf(item, zone);
  if (item.allDay) return first === last ? (withDay ? `${dayWords(first)}, all day` : "All day") : `${dayWords(first)} to ${dayWords(last)}`;
  const start = Date.parse(item.start);
  const lead = withDay ? `${dayWords(first)}, ` : "";
  const from = clockOf(start, zone);
  const end = item.end ? Date.parse(item.end) : start;
  const endDay = wallOf(end, zone).day;
  const sameDay = endDay === first || first === last;
  // A moment, or a span shorter than the clock reads (a run of 40 seconds), is one time: never "1:07 AM to 1:07 AM".
  if (end <= start || (sameDay && clockOf(end, zone) === from)) return `${lead}${from}`;
  return sameDay ? `${lead}${from} to ${clockOf(end, zone)}` : `${lead}${from} to ${dayWords(endDay)}, ${clockOf(end, zone)}`;
}

export type WorkKind = "blob" | "project" | "chat";

/** One whose work an item is, by kind and id, drawn as its mention. */
export interface Work {
  kind: WorkKind;
  id: string;
}

/** Whose work an item is, as mentions: its blob, its project, the chat that wrote it. */
export function itemWork(item: CalendarItem): Work[] {
  const work: Work[] = [];
  if (item.blob) work.push({ kind: "blob", id: item.blob });
  if (item.project) work.push({ kind: "project", id: item.project });
  if (item.chat) work.push({ kind: "chat", id: item.chat });
  return work;
}

/** Whether the title only names its blob's own schedule ("blob.watch"), which the blob's mention says on its own. */
export function namesItsBlob(item: CalendarItem): boolean {
  return !!item.blob && item.title === `blob.${item.blob}`;
}

/** An item's title in words: a blob's own schedule as "watch's schedule". */
export function titleWords(item: CalendarItem): string {
  return namesItsBlob(item) ? `${item.blob!}'s schedule` : item.title;
}

/** What a screen reader hears for an item on a grid: its title, when, and where it is from. */
export function itemLabel(item: CalendarItem, zone: string): string {
  if (isFold(item)) return `${titleWords(item)}, ${dayWords(item.date ?? wallOf(Date.parse(item.start), zone).day)}, ${foldWords(item)}`;
  const source = SOURCES.find((s) => s.id === item.source)?.label ?? item.source;
  const state = item.cancelled ? ", cancelled" : item.done ? ", done" : item.source === "cron" && item.state === "error" ? ", failed" : "";
  return `${titleWords(item)}, ${whenWords(item, zone, true)}, ${source} ${kindWords(item).toLowerCase()}${state}`;
}

/** What kind of thing an item is, in a word, for a sheet's line and a screen reader. */
export function kindWords(item: CalendarItem): string {
  switch (item.kind) {
    case "event":
      return "Event";
    case "deadline":
      return "Deadline";
    case "reminder":
      return "Reminder";
    case "run":
      return isFold(item) ? "A day of runs" : item.state === "scheduled" ? "Scheduled run" : "Run";
    case "task":
      return "Task";
  }
}

/** A past run's outcome as the kit's state pill draws it; none for one still to come. */
export function runState(item: CalendarItem): State | undefined {
  if (isFold(item)) return undefined;
  return item.source === "cron" && item.state && item.state !== "scheduled" ? stateOfRun(item.state) : undefined;
}

/**
 * Google's own link to the event, and only that: an https address on
 * www.google.com's /calendar/event with an `eid`. The server keeps no other
 * (docs/calendar.md); this checks again, since it is the one outside
 * address the page makes a link of.
 */
export function googleLink(item: CalendarItem): string | undefined {
  if (item.source !== "google" || !item.link) return undefined;
  try {
    const url = new URL(item.link);
    if (url.protocol !== "https:" || url.hostname !== "www.google.com" || url.pathname !== "/calendar/event" || !url.searchParams.get("eid") || url.username || url.password || url.port) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

/** Where an item that is not KOS's opens on the dashboard: a schedule by its number, a task's list. A past run opens its record instead. */
export function itemHref(item: CalendarItem): string | undefined {
  if (item.source === "cron" && item.jobId !== undefined) return `#/schedule/${item.jobId}`;
  if (item.source === "task" && item.list) return `#/project/${encodeURIComponent(item.list)}`;
  return undefined;
}

/** Whether a change to this item must say which occurrences it touches. */
export const isRepeating = (item: CalendarItem): boolean => item.source === "local" && Boolean(item.recurrence) && Boolean(item.occurrence);

/** The event a change goes to, and which of it: one occurrence, or the whole series. */
export function targetOf(item: CalendarItem, scope?: CalendarScope): { id: string; scope?: CalendarScope; occurrence?: string } {
  const id = item.eventId ?? item.id;
  if (!isRepeating(item) || !scope) return { id };
  return scope === "this" ? { id, scope, occurrence: item.occurrence! } : { id, scope };
}

// Reminders.

/** The offsets a reminder is picked from, in minutes before the start. */
export const REMINDER_CHOICES: readonly number[] = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];

// Home's strip.

export interface DayStrip {
  /** What is left of today, soonest first, at most `max`. */
  today: CalendarItem[];
  /** How many more of today there are than shown. */
  more: number;
  /** The first thing after today, within the range read. */
  next?: CalendarItem;
}

/**
 * Today's rest and what comes next, as Home shows them. Schedules' runs are
 * left out (a job every few minutes would be all of it), and done tasks and
 * cancelled events too, as the note KOS is told each turn leaves them out.
 */
export function dayStrip(items: readonly CalendarItem[], zone: string, now: number, max = 4): DayStrip {
  const today = todayIn(zone, now);
  const shown = items.filter((i) => i.source !== "cron" && !i.done && !i.cancelled);
  const left = shown.filter((i) => {
    const { first, last } = daysOf(i, zone);
    if (daysBetween(first, today) < 0 || daysBetween(today, last) < 0) return false;
    if (i.allDay) return true;
    return (i.end ? Date.parse(i.end) : Date.parse(i.start)) > now;
  });
  const tomorrow = addDays(today, 1);
  const next = shown.find((i) => daysBetween(tomorrow, daysOf(i, zone).first) >= 0);
  return { today: left.slice(0, max), more: Math.max(0, left.length - max), ...(next ? { next } : {}) };
}
