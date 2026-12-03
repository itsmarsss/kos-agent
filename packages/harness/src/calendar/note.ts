import type { Calendar } from "./feed.js";
import type { CalendarItem, Reach, SourceStatus } from "./types.js";
import { addDays, dateAt, startOfDate, wallAt } from "./zone.js";

/**
 * The owner's day, told to each of their turns on both engines, beside the
 * clock: today's items not yet over and the next few after, from the cache
 * alone (a turn never waits on Google), in a few lines.
 *
 * Text someone else wrote never enters it. A Google event's title, an
 * event a turn wrote after reading outside text, a task a guest or such a
 * turn wrote: each is shown by its time and where it is from, with its
 * words left out. Fencing them instead would put outside text in every
 * turn, which would then have to be tainted, and every turn of the owner's
 * would lose Auto and its saved yeses whenever an invite sat on the
 * calendar. The titles are one calendar.range call away, which fences and
 * taints as any Google read does.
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
    const from = item.source === "google" ? "an event on Google Calendar" : item.source === "task" ? `a task in ${item.list}` : "an event written after reading outside text";
    return `${what}${from} (title not shown)`;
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

function googleLine(status: SourceStatus | undefined, now: number, zone: string): string | undefined {
  if (!status || status.withheld) return status?.withheld ? "Google Calendar is not read in this chat, so its events are not shown." : undefined;
  if (!status.ok) return undefined;
  if (!status.stale) return undefined;
  const at = status.fetchedAt ? Date.parse(status.fetchedAt) : undefined;
  const asOf = at === undefined ? "never fetched" : `as of ${day(at, zone)} ${clock(at, zone)}`;
  return `Google Calendar shown from the cache, ${asOf}${status.error ? ` (it could not be refreshed: ${status.error.slice(0, 120)})` : ""}.`;
}

/** The note, or undefined when there is nothing to say. Never throws into a turn. */
export async function scheduleNote(calendar: Calendar, options: { now: number; google: boolean; reach?: Reach }): Promise<string | undefined> {
  try {
    if (!calendar.active || !calendar.settings().note) return undefined;
    const zone = calendar.timezone();
    const { now } = options;
    const today = dateAt(now, zone);
    const from = startOfDate(today, zone);
    const tomorrow = startOfDate(addDays(today, 1), zone);
    const to = startOfDate(addDays(today, 1 + AHEAD_DAYS), zone);
    const feed = await calendar.read({ range: { from, to }, sources: ["local", "google", "task"], cachedOnly: true, google: options.google, ...(options.reach ? { reach: options.reach } : {}) });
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
    const google = googleLine(feed.sources.google, now, zone);
    if (google) lines.push(google);
    if (shown.some((i) => i.trust === "external")) lines.push("Titles not shown are outside text: calendar.range reads them, fenced, when the owner asks about them.");
    return ["## Schedule", ...lines].join("\n");
  } catch {
    return undefined;
  }
}
