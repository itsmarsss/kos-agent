import { NOTHING_NEW, outlookEventUrl, stateOfRun, type State } from "@kos/shared";
import { addDays, clockOf, daysBetween, daysOf, dayWords, foldWords, isFold, todayIn, wallOf, titleWords, type AccountProvider, type CalendarFeed, type CalendarItem, type CalendarSource, type Day } from "@kos/shared/calendar";

import type { CalendarScope } from "../api.js";

/** The sources, each by the name the owner knows it by. An account's own label names its events (`sourceWords`). */
export const SOURCES: readonly { id: CalendarSource; label: string; hint?: string }[] = [
  { id: "local", label: "KOS" },
  { id: "google", label: "Google", hint: "Read only" },
  { id: "microsoft", label: "Outlook", hint: "Read only" },
  { id: "cron", label: "Runs" },
  { id: "task", label: "Tasks" },
];

/** Each provider's calendar by the name the owner knows it by. */
export const PROVIDER_CALENDAR: Record<AccountProvider, string> = { google: "Google Calendar", microsoft: "Outlook calendar" };

/** One toggle of the legend: a source of KOS's own, or one connected account in its colour. */
export interface LegendEntry {
  /** A source's id, or the account's (`acc_...`). */
  key: string;
  source: CalendarSource;
  label: string;
  /** What cannot be told from its name. */
  hint?: string;
  color?: string;
}

/** What the legend toggles, in order: KOS, each account the feed names, Runs, Tasks. */
export function legendOf(feed: Pick<CalendarFeed, "accounts"> | null): LegendEntry[] {
  const own = (id: CalendarSource): LegendEntry => {
    const s = SOURCES.find((x) => x.id === id)!;
    return { key: id, source: id, label: s.label, ...(s.hint ? { hint: s.hint } : {}) };
  };
  const accounts = Object.entries(feed?.accounts ?? {}).map(([id, a]): LegendEntry => ({ key: id, source: a.provider, label: a.label, hint: "Read only", color: a.color }));
  return [own("local"), ...accounts, own("cron"), own("task")];
}

/** Whether an item is left out by the legend: its source, or its account, toggled off. */
export const isHidden = (item: CalendarItem, hidden: ReadonlySet<string>): boolean => hidden.has(item.source) || (item.account !== undefined && hidden.has(item.account));

/** Where an item is from, for a line and a screen reader: "KOS", "School, Outlook calendar". */
export function sourceWords(item: CalendarItem): string {
  if (item.source === "google" || item.source === "microsoft") return item.accountLabel ? `${item.accountLabel}, ${PROVIDER_CALENDAR[item.source]}` : PROVIDER_CALENDAR[item.source];
  return SOURCES.find((s) => s.id === item.source)?.label ?? item.source;
}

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

/** When it starts, as a phone's row ends: the clock, and for another day (`withDay`) its weekday before it, or its date a week on, where the weekday would read as today's. */
export function startWords(item: CalendarItem, zone: string, today: Day, withDay = false): string {
  const { first } = daysOf(item, zone);
  const day = withDay ? dayWords(first, daysBetween(today, first) < 7 ? "weekday" : "short") : "";
  return [day, item.allDay ? (withDay ? "" : "All day") : clockOf(Date.parse(item.start), zone)].filter(Boolean).join(" ");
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

/** What a screen reader hears for an item on a grid: its title, when, and where it is from. */
export function itemLabel(item: CalendarItem, zone: string): string {
  if (isFold(item)) return `${titleWords(item)}, ${dayWords(item.date ?? wallOf(Date.parse(item.start), zone).day)}, ${foldWords(item)}`;
  const source = sourceWords(item);
  const state = item.cancelled ? ", cancelled" : item.done ? ", done" : item.source === "cron" && item.state === "error" ? ", failed" : "";
  return `${titleWords(item)}, ${whenWords(item, zone, true)}, ${kindWords(item).toLowerCase()} from ${source}${state}`;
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
  return item.source === "cron" && item.state && item.state !== "scheduled" ? stateOfRun(item.state, item.error) : undefined;
}

/** Why a run went as it did, its own record's words first; none for one that had nothing new, which its outcome says. */
export function runError(item: CalendarItem, run?: { error?: string }): string | undefined {
  const error = run?.error ?? item.error;
  return error === NOTHING_NEW ? undefined : error;
}

/**
 * Google's own link to the event, and only that: an https address on
 * www.google.com's /calendar/event with an `eid`. The server keeps no other
 * (docs/calendar.md); this checks again, since it is an outside address the
 * page makes a link of.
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

/** An account's event on its provider's own page, checked to be that: Google Calendar's, or Outlook on the web's. */
export function accountLink(item: CalendarItem): { href: string; words: string } | undefined {
  if (item.source === "google") {
    const href = googleLink(item);
    return href ? { href, words: "Open in Google Calendar" } : undefined;
  }
  if (item.source === "microsoft") {
    const href = outlookEventUrl(item.link);
    return href ? { href, words: "Open in Outlook" } : undefined;
  }
  return undefined;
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
