import { CalendarFetchError, cleanTitle, type EventsFetch, type ParsedEvent, safeUrl } from "./fetch.js";
import { formatDate, isoInstant, parseDate, startOfDate } from "./zone.js";

/**
 * A Microsoft account's calendar (Outlook, personal or work or school),
 * read through its pinned and jailed ms-365-mcp-server
 * (connections/microsoft.ts), read-only: only the calendar view is asked
 * for, of the default calendar or one named. Graph answers JSON, times in
 * UTC (KOS sends no time-zone preference), so nothing an invite's author
 * wrote can pass for a field: every field is read by name and checked.
 */

/** The owner's default calendar, as KOS names it in the settings. */
export const DEFAULT_CALENDAR = "default";
export const MS_VIEW_TOOL = "get-calendar-view";
export const MS_CALENDAR_VIEW_TOOL = "get-specific-calendar-view";
/** Events asked for at once; a view with more is covered only up to the last one read. */
const TOP = 1000;
const SELECT = "id,subject,start,end,isAllDay,isCancelled,webLink,onlineMeeting";
/** Graph ids: base64url with `=`, `-` and `_`; nothing else is kept. */
const GRAPH_ID = /^[A-Za-z0-9_=+\/-]{1,1024}$/;
/** Outlook's own addresses for an event; any other is not shown. */
const OUTLOOK_LINK = /^https:\/\/outlook\.(live|office|office365)\.com\/[^\s]*$/;
/** Graph's date-time, as UTC: "2026-12-08T15:00:00.0000000". */
const GRAPH_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(\.\d+)?$/;

interface GraphTime {
  dateTime?: unknown;
  timeZone?: unknown;
}

/** A Graph date-time in UTC as an instant; undefined for anything else (another zone, a bad shape). */
function utc(value: unknown): { at: number; date: string } | undefined {
  const t = value as GraphTime | undefined;
  if (!t || typeof t.dateTime !== "string" || (t.timeZone !== undefined && t.timeZone !== "UTC")) return undefined;
  const m = GRAPH_TIME.exec(t.dateTime);
  if (!m) return undefined;
  const at = Date.parse(`${m[1]}T${m[2]}Z`);
  return Number.isFinite(at) ? { at, date: m[1]! } : undefined;
}

/** One calendar view's JSON as events: what does not read is skipped, an id twice is dropped. */
export function parseCalendarView(text: string, timeZone: string): { events: ParsedEvent[]; more: boolean } {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new CalendarFetchError("Microsoft answered something other than a list of events (signed out, or an error)");
  }
  const value = body && typeof body === "object" ? (body as Record<string, unknown>).value : undefined;
  if (!Array.isArray(value)) throw new CalendarFetchError("Microsoft answered something other than a list of events (signed out, or an error)");
  const parsed: ParsedEvent[] = [];
  const seen = new Map<string, number>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const e = raw as Record<string, unknown>;
    if (typeof e.id !== "string" || !GRAPH_ID.test(e.id)) continue;
    seen.set(e.id, (seen.get(e.id) ?? 0) + 1);
    const start = utc(e.start);
    const end = utc(e.end);
    if (!start || !end) continue;
    const allDay = e.isAllDay === true;
    const startDate = allDay ? parseDate(start.date) : undefined;
    const endDate = allDay ? parseDate(end.date) : undefined;
    if (allDay && (!startDate || !endDate)) continue;
    const meeting = safeUrl(typeof (e.onlineMeeting as { joinUrl?: unknown } | null)?.joinUrl === "string" ? ((e.onlineMeeting as { joinUrl: string }).joinUrl) : undefined);
    const link = typeof e.webLink === "string" && e.webLink.length <= 2000 && OUTLOOK_LINK.test(e.webLink) ? e.webLink : undefined;
    const startMs = allDay ? startOfDate(startDate!, timeZone) : start.at;
    const endMs = allDay ? startOfDate(endDate!, timeZone) : end.at;
    parsed.push({
      eventId: e.id,
      title: cleanTitle(typeof e.subject === "string" ? e.subject : ""),
      startMs,
      endMs: Math.max(endMs, startMs),
      allDay,
      ...(allDay ? { startDate: formatDate(startDate!), endDate: formatDate(endDate!) } : {}),
      cancelled: e.isCancelled === true,
      ...(meeting ? { meeting } : {}),
      ...(link ? { link } : {}),
    });
  }
  const more = typeof (body as Record<string, unknown>)["@odata.nextLink"] === "string";
  return { events: parsed.filter((e) => seen.get(e.eventId) === 1), more };
}

/**
 * Every event of a range in one view. Graph lists a view by start; when it
 * has more than one answer holds, the fetch covers only up to the last
 * start read, so nothing beyond it is marked fetched or deleted.
 */
export const fetchMicrosoftEvents: EventsFetch = async (call, { calendarId, range, timeZone }) => {
  const args: Record<string, unknown> = { startDateTime: isoInstant(range.from), endDateTime: isoInstant(range.to), $top: TOP, $select: SELECT, $orderby: "start/dateTime" };
  const text = calendarId === DEFAULT_CALENDAR ? await call(MS_VIEW_TOOL, args) : await call(MS_CALENDAR_VIEW_TOOL, { ...args, calendarId });
  const { events, more } = parseCalendarView(text, timeZone);
  if (!more) return { events, to: range.to };
  const last = Math.max(range.from, ...events.map((e) => e.startMs));
  return { events: events.filter((e) => e.startMs < last), to: last };
};
