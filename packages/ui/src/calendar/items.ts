import { stateOfRun, type State } from "@kos/shared";

import type { CalendarItem, CalendarScope, CalendarSource } from "../api.js";
import { daysOf } from "./layout.js";
import { foldWords, isFold } from "./runs.js";
import { addDays, clockOf, dayWords, daysBetween, todayIn, wallOf, weekdayOf, type Day } from "./time.js";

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

/** What a screen reader hears for an item on a grid: its title, when, and where it is from. */
export function itemLabel(item: CalendarItem, zone: string): string {
  if (isFold(item)) return `${item.title}, ${dayWords(item.date ?? wallOf(Date.parse(item.start), zone).day)}, ${foldWords(item)}`;
  const source = SOURCES.find((s) => s.id === item.source)?.label ?? item.source;
  const state = item.cancelled ? ", cancelled" : item.done ? ", done" : item.source === "cron" && item.state === "error" ? ", failed" : "";
  return `${item.title}, ${whenWords(item, zone, true)}, ${source} ${kindWords(item).toLowerCase()}${state}`;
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

// Repeats: the few rules a person picks from, and any other kept as it is.

export type RepeatPreset = "none" | "daily" | "weekdays" | "weekly" | "monthly" | "yearly" | "custom";

const BYDAY = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** A rule's repeat apart from its end (`UNTIL`, `COUNT`). */
export interface RepeatRule {
  base: string;
  until?: Day;
  count?: number;
}

export function splitRule(rule: string | null | undefined): RepeatRule | null {
  if (!rule) return null;
  const parts = rule.split(";").filter(Boolean);
  const out: RepeatRule = { base: "" };
  const kept: string[] = [];
  for (const part of parts) {
    const [key, value = ""] = part.split("=");
    if (key === "UNTIL" && /^\d{8}/.test(value)) out.until = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
    else if (key === "COUNT" && /^\d+$/.test(value)) out.count = Number(value);
    else kept.push(part);
  }
  out.base = kept.join(";");
  return out;
}

export function joinRule(rule: RepeatRule): string {
  return [rule.base, ...(rule.until ? [`UNTIL=${rule.until.replaceAll("-", "")}`] : []), ...(rule.count ? [`COUNT=${rule.count}`] : [])].join(";");
}

/** The base rule a preset means for an event starting on `day`. */
export function presetRule(preset: Exclude<RepeatPreset, "none" | "custom">, day: Day): string {
  switch (preset) {
    case "daily":
      return "FREQ=DAILY";
    case "weekdays":
      return "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
    case "weekly":
      return `FREQ=WEEKLY;BYDAY=${BYDAY[weekdayOf(day)]}`;
    case "monthly":
      return `FREQ=MONTHLY;BYMONTHDAY=${Number(day.slice(8, 10))}`;
    case "yearly":
      return "FREQ=YEARLY";
  }
}

/** Which preset a base rule is, for an event starting on `day`; one no preset makes is custom. */
export function presetOf(base: string | undefined, day: Day): RepeatPreset {
  if (!base) return "none";
  const plain = (["daily", "weekdays", "weekly", "monthly", "yearly"] as const).find((p) => presetRule(p, day) === base);
  if (plain) return plain;
  // A weekly or yearly rule with no day named repeats on the start's own.
  if (base === "FREQ=WEEKLY") return "weekly";
  if (base === "FREQ=MONTHLY") return "monthly";
  return "custom";
}

/** The presets offered for a start day, each in words that say which day. */
export function presetOptions(day: Day): { value: RepeatPreset; label: string }[] {
  const weekday = WEEKDAY_NAMES[weekdayOf(day)]!;
  return [
    { value: "none", label: "Does not repeat" },
    { value: "daily", label: "Every day" },
    { value: "weekdays", label: "Every weekday, Monday to Friday" },
    { value: "weekly", label: `Every week on ${weekday}` },
    { value: "monthly", label: `Every month on the ${ordinal(Number(day.slice(8, 10)))}` },
    { value: "yearly", label: "Every year" },
  ];
}

function ordinal(n: number): string {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${tail}`;
}

/** A rule in a few words, for a sheet and the list: "Repeats every week on Monday". */
export function repeatWords(rule: string | undefined): string {
  const split = splitRule(rule);
  if (!split) return "";
  const fields = new Map(split.base.split(";").map((p) => p.split("=") as [string, string]));
  const freq = fields.get("FREQ");
  const every = Number(fields.get("INTERVAL") ?? 1);
  const unit = freq === "DAILY" ? "day" : freq === "WEEKLY" ? "week" : freq === "MONTHLY" ? "month" : freq === "YEARLY" ? "year" : null;
  if (!unit) return "Repeats";
  const days = fields.get("BYDAY");
  const named = days && /^(MO|TU|WE|TH|FR|SA|SU)(,(MO|TU|WE|TH|FR|SA|SU))*$/.test(days) ? days.split(",").map((d) => WEEKDAY_NAMES[BYDAY.indexOf(d as (typeof BYDAY)[number])]) : null;
  let words = every > 1 ? `Repeats every ${every} ${unit}s` : `Repeats every ${unit}`;
  if (days === "MO,TU,WE,TH,FR") words = "Repeats every weekday";
  else if (named) words += ` on ${named.join(", ")}`;
  if (split.until) words += `, until ${split.until}`;
  if (split.count) words += `, ${split.count} times`;
  return words;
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
