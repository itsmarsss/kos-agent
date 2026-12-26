import type { Calendar } from "./feed.js";
import type { AccountSourceStatus } from "./accounts.js";
import { type CalendarItem, fromAccount, type Reach, type SourceStatus } from "./types.js";
import { addDays, dateAt, startOfDate, wallAt } from "./zone.js";
import { outsideName } from "../kernel/appvoice.js";

/**
 * The owner's day, told to each of their turns on both engines, beside the
 * clock: today's items not yet over and the next few after, from the cache
 * alone (a turn never waits on a connected account), in a few lines.
 *
 * Text someone else wrote never enters it. An account event's title, an
 * event a turn wrote after reading outside text, a task a guest or such a
 * turn wrote: each is shown by its time and where it is from, with its
 * words left out. Fencing them instead would put outside text in every
 * turn, which would then have to be tainted, and every turn of the owner's
 * would lose Auto and its saved yeses whenever an invite sat on the
 * calendar. The titles are one calendar.range call away, which fences and
 * taints as any account read does.
 */

/** Items of today shown at most, and items after today. */
const TODAY_MAX = 12;
const NEXT_MAX = 5;
/** How far ahead "next" looks. */
const AHEAD_DAYS = 7;
const TITLE_MAX = 80;

function clock(at: number, zone: string): string {
  const w = wallAt(at, zone);
  return `${String(w.hour).padStart(2, "0")}:${String(w.minute).padStart(2, "0")}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function day(at: number, zone: string): string {
  const d = dateAt(at, zone);
  const weekday = WEEKDAYS[new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay()];
  return `${weekday} ${d.day} ${MONTHS[d.month - 1]}`;
}

/** What an item is called in the note: its title when the owner's, else where it is from. */
function label(item: CalendarItem): string {
  const what = item.kind === "deadline" ? "Deadline: " : item.kind === "reminder" ? "Reminder: " : item.kind === "task" ? "Due: " : "";
  if (item.trust === "external") {
    const from = fromAccount(item) ? `an event on ${item.source === "google" ? "Google" : "Microsoft"} "${item.accountLabel ?? item.account}"` : item.source === "task" ? `a task in ${item.list}` : item.by === undefined ? "an event written after reading outside text" : "an event";
    const by = item.by === undefined ? "" : ` made by ${outsideName(item.by)}`;
    return `${what}${from}${by} (title not shown)`;
  }
  const title = Array.from(item.title).length > TITLE_MAX ? `${Array.from(item.title).slice(0, TITLE_MAX - 1).join("")}…` : item.title;
  return `${what}${title}`;
}

/** The id KOS acts on it by, for what it can change. */
function handle(item: CalendarItem): string {
  if (item.source === "local") return ` · ${item.id}`;
  if (item.source === "task") return ` · task ${item.list}/${item.taskId}`;
  return "";
}

function when(item: CalendarItem, zone: string, withDay: boolean): string {
  const start = Date.parse(item.start);
  const prefix = withDay ? `${day(start, zone)} ` : "";
  if (item.allDay) return `${withDay ? `${day(start, zone)}, ` : ""}all day`;
  if (!item.end) return `${prefix}${clock(start, zone)}`;
  return `${prefix}${clock(start, zone)}-${clock(Date.parse(item.end), zone)}`;
}

/** A line for an account shown from a stale cache; none for one that is fresh or failed. */
function staleLine(status: AccountSourceStatus, now: number, zone: string): string | undefined {
  if (!status.ok || !status.stale) return undefined;
  const at = status.fetchedAt ? Date.parse(status.fetchedAt) : undefined;
  const asOf = at === undefined ? "never fetched" : `as of ${day(at, zone)} ${clock(at, zone)}`;
  return `${status.provider === "google" ? "Google" : "Microsoft"} "${status.label}" shown from the cache, ${asOf}${status.error ? ` (it could not be refreshed: ${status.error.slice(0, 120)})` : ""}.`;
}

function withheld(sources: Partial<Record<string, SourceStatus>>): boolean {
  return sources.google?.withheld === true || sources.microsoft?.withheld === true;
}

/** The note, or undefined when there is nothing to say. Never throws into a turn. */
export async function scheduleNote(calendar: Calendar, options: { now: number; accounts: boolean; reach?: Reach }): Promise<string | undefined> {
  try {
    if (!calendar.active || !calendar.settings().note) return undefined;
    const zone = calendar.timezone();
    const { now } = options;
    const today = dateAt(now, zone);
    const from = startOfDate(today, zone);
    const tomorrow = startOfDate(addDays(today, 1), zone);
    const to = startOfDate(addDays(today, 1 + AHEAD_DAYS), zone);
    const feed = await calendar.read({ range: { from, to }, sources: ["local", "google", "microsoft", "task"], cachedOnly: true, accounts: options.accounts, ...(options.reach ? { reach: options.reach } : {}) });
    const shown = feed.items.filter((i) => !i.cancelled && !i.done);
    const over = (i: CalendarItem): boolean => (i.end ? Date.parse(i.end) <= now : !i.allDay && Date.parse(i.start) < now);
    const todays = shown.filter((i) => Date.parse(i.start) < tomorrow && !over(i));
    const next = shown.filter((i) => Date.parse(i.start) >= tomorrow).slice(0, NEXT_MAX);
    const lines: string[] = [];
    if (todays.length) {
      lines.push(`Today, ${day(now, zone)}:`);
      for (const item of todays.slice(0, TODAY_MAX)) lines.push(`- ${when(item, zone, false)} ${label(item)}${handle(item)}`);
      if (todays.length > TODAY_MAX) lines.push(`- and ${todays.length - TODAY_MAX} more today`);
    } else {
      lines.push(next.length ? `Nothing left on the calendar today, ${day(now, zone)}.` : `Nothing on the calendar today, ${day(now, zone)}, or in the next ${AHEAD_DAYS} days.`);
    }
    if (next.length) {
      lines.push("Next:");
      for (const item of next) lines.push(`- ${when(item, zone, true)} ${label(item)}${handle(item)}`);
    }
    if (withheld(feed.sources)) lines.push("Connected calendars are not read in this chat, so their events are not shown.");
    for (const status of Object.values(feed.accounts)) {
      const line = staleLine(status, now, zone);
      if (line) lines.push(line);
    }
    if (shown.some((i) => i.trust === "external")) lines.push("Titles not shown are outside text: calendar.range reads them, fenced, when the owner asks about them.");
    return ["## Schedule", ...lines].join("\n");
  } catch {
    return undefined;
  }
}
