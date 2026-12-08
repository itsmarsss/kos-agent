import { CalendarFetchError, cleanTitle, type EventsFetch, type ParsedEvent, safeUrl } from "./fetch.js";
import { formatDate, isoInstant, parseDate, parseInstant, startOfDate } from "./zone.js";

/**
 * A Google account's calendar, read through its pinned and jailed
 * workspace-mcp server (google/connection.ts), read-only: only `get_events`
 * is called, with the account's pinned address. The cache, staleness and
 * refresh are every account's alike (accounts.ts); this is how Google is
 * asked and how its answer is read.
 */

/** The one tool called. */
export const GOOGLE_EVENTS_TOOL = "get_events";
/** Events per page, and pages per fetch: 2,500 events at most per calendar per fetch. */
const PAGE_SIZE = 250;
const PAGES_MAX = 10;

export interface ParsedPage {
  events: ParsedEvent[];
  /** The count the server said it returned. */
  said?: number;
  /**
   * The page cannot be trusted: it has more event lines than the server
   * said it returned (a title with line breaks forged some), or an id twice.
   * Nothing of it is kept.
   */
  suspect: boolean;
  next?: { token: string; timeMin: string };
}

/**
 * One basic line of get_events (workspace-mcp 2.7.0):
 * - "<summary>" (Starts: <b>, Ends: <b>)[ Status: cancelled][ Meeting: <url>] ID: <id> | Link: <url>
 * where <b> is an ISO date or date-time, optionally followed by " [evidence]".
 * The summary is matched greedily, so a summary that imitates the suffix
 * cannot move where the real one is read: the server's own suffix is last.
 */
const LINE = /^- "(.*)" \(Starts: (\S+)(?: \[[^\]\n]*\])?, Ends: (\S+)(?: \[[^\]\n]*\])?\)( Status: cancelled)?(?: Meeting: (\S+))? ID: (\S+) \| Link: (\S+)$/;
const EVENT_ID = /^[A-Za-z0-9_@.-]{1,1024}$/;
/** The address Google gives every event; any other is not shown. */
const GOOGLE_LINK = /^https:\/\/www\.google\.com\/calendar\/event\?eid=[A-Za-z0-9_-]+(?:&[A-Za-z0-9_=-]+)*$/;
/** A boundary as an instant, or a date for an all-day one. */
function boundary(raw: string, timeZone: string): { at: number; date?: string } | undefined {
  const date = parseDate(raw);
  if (date) return { at: startOfDate(date, timeZone), date: formatDate(date) };
  const at = parseInstant(raw);
  return at === undefined ? undefined : { at };
}

/**
 * Read get_events' text. Lines that do not parse are skipped. A title with
 * line breaks could put whole lines of its own in the answer, one naming a
 * real event's id with another time or link, so the page is suspect when it
 * has more event lines than the server said it returned, and every copy of
 * an id seen twice is dropped.
 */
export function parseEventsText(text: string, timeZone: string): ParsedPage {
  const parsed: ParsedEvent[] = [];
  const count = new Map<string, number>();
  let lines = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith('- "')) lines += 1;
    const m = LINE.exec(line.trimEnd());
    if (!m) continue;
    const [, summary, rawStart, rawEnd, cancelled, meeting, eventId, link] = m;
    count.set(eventId!, (count.get(eventId!) ?? 0) + 1);
    if (!EVENT_ID.test(eventId!)) continue;
    const start = boundary(rawStart!, timeZone);
    const end = boundary(rawEnd!, timeZone);
    if (!start || !end) continue;
    const allDay = start.date !== undefined && end.date !== undefined;
    parsed.push({
      eventId: eventId!,
      title: cleanTitle(summary ?? ""),
      startMs: start.at,
      endMs: Math.max(end.at, start.at),
      allDay,
      ...(allDay ? { startDate: start.date!, endDate: end.date! } : {}),
      cancelled: cancelled !== undefined,
      ...(safeUrl(meeting) ? { meeting: safeUrl(meeting)! } : {}),
      ...(GOOGLE_LINK.test(link!) ? { link: link! } : {}),
    });
  }
  const twice = [...count.values()].some((n) => n > 1);
  const events = parsed.filter((e) => count.get(e.eventId) === 1);
  const saidText = /^Successfully retrieved (\d+) events?/m.exec(text)?.[1];
  const said = saidText === undefined ? undefined : Number(saidText);
  // The server writes its footer once, after the end of the last event line: one anywhere else, or twice, is a title's.
  const lastEventAt = [...text.matchAll(/ \| Link: \S+$/gm)].at(-1)?.index ?? -1;
  const footer = (pattern: RegExp): { value?: string; count: number; early: boolean } => {
    const found = [...text.matchAll(pattern)];
    const last = found.at(-1);
    return { ...(last?.[1] ? { value: last[1] } : {}), count: found.length, early: found.some((m) => m.index < lastEventAt) };
  };
  const tokenLine = footer(/^Next page token: (\S+)$/gm);
  const timeLine = footer(/^Pagination time_min: (\S+)$/gm);
  const suspect = twice || lines !== (said ?? 0) || tokenLine.count > 1 || timeLine.count > 1 || tokenLine.early || timeLine.early;
  const token = tokenLine.value;
  const timeMin = timeLine.value;
  return { events, ...(said !== undefined ? { said } : {}), suspect, ...(token && timeMin ? { next: { token, timeMin } } : {}) };
}

/** Whether the server answered with events or with none, rather than a sign-in prompt or an error in words. */
function readable(text: string): boolean {
  return /^(Successfully retrieved \d+ events?|No events (found|on this page))/m.test(text);
}

/**
 * Every event of a range, page by page. A next page is followed only when
 * the page was full: a title cannot ask for one. Past PAGES_MAX pages the
 * fetch covers only up to the last event read, so nothing beyond it is
 * marked fetched or deleted.
 */
export const fetchGoogleEvents: EventsFetch = async (call, { address, calendarId, range, timeZone, report }) => {
  const all: ParsedEvent[] = [];
  let page: { token: string; timeMin: string } | undefined;
  for (let n = 0; n < PAGES_MAX; n++) {
    const text = await call(GOOGLE_EVENTS_TOOL, {
      user_google_email: address,
      calendar_id: calendarId,
      time_min: page?.timeMin ?? isoInstant(range.from),
      time_max: isoInstant(range.to),
      max_results: PAGE_SIZE,
      single_events: true,
      detailed: false,
      ...(page ? { page_token: page.token } : {}),
    });
    if (!readable(text)) throw new CalendarFetchError("Google answered something other than a list of events (signed out, or an error)");
    const parsed = parseEventsText(text, timeZone);
    if (parsed.suspect) {
      report?.(`google calendar: ${parsed.said ?? 0} events said, more event lines than that or an id twice; the page is not kept`);
      throw new CalendarFetchError("Google's answer for this range did not read cleanly (an event's title has line breaks); the cache is kept as it was");
    }
    all.push(...parsed.events);
    const full = parsed.said === PAGE_SIZE || (parsed.said === undefined && /^No events on this page/m.test(text));
    if (!parsed.next || !full) return { events: all, to: range.to };
    page = parsed.next;
  }
  const last = Math.max(range.from, ...all.map((e) => e.startMs));
  return { events: all.filter((e) => e.startMs < last), to: last };
};
