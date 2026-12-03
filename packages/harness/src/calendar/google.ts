import type { Db } from "../store/db.js";
import type { CalendarItem, CalendarSource, Range, ReadOptions, SourceResult, SourceStatus } from "./types.js";
import { addDays, DAY_MS, dateAt, formatDate, isoInstant, parseDate, parseInstant, startOfDate } from "./zone.js";

/**
 * The owner's Google Calendar, read through KOS's pinned and jailed
 * workspace-mcp server (google/), read-only: only `get_events` is called,
 * with the owner's pinned address. What it answers is cached here, so the
 * calendar still shows the owner's events, marked stale, while Google or
 * its server is down. A window around today is refreshed on a timer;
 * anything else is fetched when first asked for and kept.
 *
 * Every title, link and meeting address is someone else's words: anyone
 * can send the owner an invite. Items are marked external, so reading them
 * taints the turn, the per-turn note leaves their titles out, and a
 * reminder posts them only escaped in a fixed template.
 *
 * Read-only by design. A writable Google calendar is a WritableSource
 * beside LocalCalendar, added when the owner grants the write scope.
 */

/** The one tool called: a read the risk table knows (google/risk.ts). */
export const GOOGLE_EVENTS_TOOL = "get_events";
/** Events per page, and pages per fetch: 2,500 events at most per calendar per fetch. */
const PAGE_SIZE = 250;
const PAGES_MAX = 10;
/** The longest a fetch may take before the cache is shown instead. */
export const FETCH_TIMEOUT_MS = 20_000;
/** How soon a failed refresh is tried again, doubling with each failure up to the most. */
const RETRY_MS = 60_000;
const BACKOFF_MAX_MS = 30 * 60_000;
/** The longest range fetched at once. */
const FETCH_DAYS_MAX = 400;

export interface GoogleSettingsView {
  /** Calendar ids to read; "primary" is the owner's own. */
  calendars: string[];
  /** How often the window around today is refreshed. */
  refreshMinutes: number;
  pastDays: number;
  futureDays: number;
}

export interface GoogleDeps {
  db: Db;
  /** Call a tool of KOS's Google server, outside any turn (McpModule.call). */
  call: (tool: string, args: Record<string, unknown>) => Promise<string>;
  /** The owner's pinned address; undefined when Google is not signed in or is switched off. */
  email: () => string | undefined;
  /** Whether Google's server is up right now. */
  connected: () => boolean;
  settings: () => GoogleSettingsView;
  timezone: () => string;
  now?: () => number;
  report?: (message: string) => void;
}

/** One event as the server listed it. */
export interface ParsedEvent {
  eventId: string;
  title: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  startDate?: string;
  endDate?: string;
  cancelled: boolean;
  meeting?: string;
  link?: string;
}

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
/** Control, format and line-separator characters: never kept in a title. */
const UNPRINTED = /[\p{Cc}\p{Cf}\u2028\u2029]+/gu;

/** An https address, or nothing: a meeting link is an invite's author's to choose. */
function safeUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password && raw.length <= 500 ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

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
      title: (summary ?? "").replace(UNPRINTED, " ").replace(/\s+/g, " ").trim().slice(0, 300) || "(no title)",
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

interface EventRow {
  calendar_id: string;
  event_id: string;
  title: string;
  start_ms: number;
  end_ms: number;
  all_day: number;
  start_date: string | null;
  end_date: string | null;
  cancelled: number;
  meeting: string | null;
  link: string | null;
  fetched_at: number;
}

interface SpanRow {
  calendar_id: string;
  from_ms: number;
  to_ms: number;
  fetched_at: number;
}

/** A failure KOS words itself, safe to show the owner and the model; any other is the server's and is only logged. */
class CalendarFetchError extends Error {}

function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CalendarFetchError(`${what} took longer than ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export class GoogleCalendar implements CalendarSource {
  readonly id = "google" as const;
  private readonly now: () => number;
  private lastError: { at: number; message: string } | undefined;
  private readonly inFlight = new Map<string, { work: Promise<void>; started: number }>();
  private failures = 0;
  private retryAt = 0;
  private timer: NodeJS.Timeout | undefined;
  /** The running refresh loop; a stopped or restarted one schedules nothing more. */
  private loop: object | undefined;

  constructor(private readonly deps: GoogleDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** Keep the window around today fresh, on the settings' interval; a failed refresh (the server still starting) is tried again in a minute. */
  start(): void {
    this.stop();
    const loop = {};
    this.loop = loop;
    const next = (ms: number): void => {
      if (this.loop !== loop) return;
      this.timer = setTimeout(tick, ms);
      this.timer.unref?.();
    };
    const tick = (): void => {
      const every = Math.max(1, this.deps.settings().refreshMinutes) * 60_000;
      void this.refreshWindow().then(
        () => next(every),
        () => next(Math.min(every, RETRY_MS)),
      );
    };
    next(5_000);
  }

  stop(): void {
    this.loop = undefined;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** The window the timer keeps fresh: from `pastDays` before today to `futureDays` after. */
  window(): Range {
    const { pastDays, futureDays } = this.deps.settings();
    const zone = this.deps.timezone();
    const today = dateAt(this.now(), zone);
    return { from: startOfDate(addDays(today, -pastDays), zone), to: startOfDate(addDays(today, futureDays + 1), zone) };
  }

  refreshWindow(): Promise<void> {
    return this.refresh(this.window());
  }

  /**
   * Fetch a range from Google into the cache. Throws when it could not; the
   * cache is kept as it was. After a failure the next try waits, a minute
   * doubling to half an hour, unless forced (the owner's refresh); a read
   * still out to a server that has not answered is never joined by another.
   */
  async refresh(range: Range, options: { force?: boolean } = {}): Promise<void> {
    const email = this.deps.email();
    if (!email) throw new Error("Google is not signed in");
    if (!this.deps.connected()) {
      const error = new CalendarFetchError("Google's server is not running");
      this.lastError = { at: this.now(), message: error.message };
      throw error;
    }
    if (!options.force && this.lastError && this.now() < this.retryAt) throw new Error(this.lastError.message);
    const clipped = { from: range.from, to: Math.min(range.to, range.from + FETCH_DAYS_MAX * DAY_MS) };
    const calendars = this.deps.settings().calendars;
    try {
      await Promise.all(calendars.map((id) => this.refreshOne(email, id, clipped)));
      this.lastError = undefined;
      this.failures = 0;
      this.retryAt = 0;
    } catch (err) {
      // The server's own words go to the log; what the owner and the model are told is KOS's.
      const raw = err instanceof Error ? err.message : String(err);
      const message = err instanceof CalendarFetchError ? raw : "Google Calendar answered with an error";
      this.failures += 1;
      this.retryAt = this.now() + Math.min(BACKOFF_MAX_MS, RETRY_MS * 2 ** (this.failures - 1));
      this.lastError = { at: this.now(), message };
      this.deps.report?.(`google calendar: ${raw}`);
      throw new Error(message);
    }
  }

  private refreshOne(email: string, calendarId: string, range: Range): Promise<void> {
    const key = `${calendarId}|${range.from}|${range.to}`;
    const now = this.now();
    if ([...this.inFlight.values()].some((r) => now - r.started > FETCH_TIMEOUT_MS)) {
      return Promise.reject(new CalendarFetchError("Google Calendar has not answered an earlier read yet"));
    }
    const running = this.inFlight.get(key);
    if (running) return withTimeout(running.work, FETCH_TIMEOUT_MS, "reading Google Calendar");
    const work = this.fetch(email, calendarId, range).then(({ events, to }) => this.store(calendarId, { from: range.from, to }, events));
    // Held until the server answers, not until the wait gives up: a hung server gets no second call stacked on it.
    this.inFlight.set(key, { work, started: now });
    void work.catch(() => undefined).finally(() => this.inFlight.delete(key));
    return withTimeout(work, FETCH_TIMEOUT_MS, "reading Google Calendar");
  }

  /**
   * Every event of a range, page by page. A next page is followed only when
   * the page was full: a title cannot ask for one. Past PAGES_MAX pages the
   * fetch covers only up to the last event read, so nothing beyond it is
   * marked fetched or deleted.
   */
  private async fetch(email: string, calendarId: string, range: Range): Promise<{ events: ParsedEvent[]; to: number }> {
    const zone = this.deps.timezone();
    const all: ParsedEvent[] = [];
    let page: { token: string; timeMin: string } | undefined;
    for (let n = 0; n < PAGES_MAX; n++) {
      const text = await this.deps.call(GOOGLE_EVENTS_TOOL, {
        user_google_email: email,
        calendar_id: calendarId,
        time_min: page?.timeMin ?? isoInstant(range.from),
        time_max: isoInstant(range.to),
        max_results: PAGE_SIZE,
        single_events: true,
        detailed: false,
        ...(page ? { page_token: page.token } : {}),
      });
      if (!readable(text)) throw new CalendarFetchError("Google answered something other than a list of events (signed out, or an error)");
      const parsed = parseEventsText(text, zone);
      if (parsed.suspect) {
        this.deps.report?.(`google calendar: ${parsed.said ?? 0} events said, more event lines than that or an id twice; the page is not kept`);
        throw new CalendarFetchError("Google's answer for this range did not read cleanly (an event's title has line breaks); the cache is kept as it was");
      }
      all.push(...parsed.events);
      const full = parsed.said === PAGE_SIZE || (parsed.said === undefined && /^No events on this page/m.test(text));
      if (!parsed.next || !full) return { events: all, to: range.to };
      page = parsed.next;
    }
    const last = Math.max(range.from, ...all.map((e) => e.startMs));
    return { events: all.filter((e) => e.startMs < last), to: last };
  }

  /** Replace what the cache holds of a calendar in a range with what was fetched, and note the range as fetched. */
  private store(calendarId: string, range: Range, events: ParsedEvent[]): void {
    if (range.to <= range.from) return;
    const at = this.now();
    const { db } = this.deps;
    db.transaction(() => {
      db.prepare(`DELETE FROM calendar_google_events WHERE calendar_id = ? AND start_ms < ? AND (end_ms > ? OR start_ms >= ?)`).run(calendarId, range.to, range.from, range.from);
      const insert = db.prepare(
        `INSERT OR REPLACE INTO calendar_google_events (calendar_id, event_id, title, start_ms, end_ms, all_day, start_date, end_date, cancelled, meeting, link, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const e of events) insert.run(calendarId, e.eventId, e.title, e.startMs, e.endMs, e.allDay ? 1 : 0, e.startDate ?? null, e.endDate ?? null, e.cancelled ? 1 : 0, e.meeting ?? null, e.link ?? null, at);
      // A fetched range replaces older ones it holds whole; long-past ranges go.
      db.prepare(`DELETE FROM calendar_google_spans WHERE calendar_id = ? AND from_ms >= ? AND to_ms <= ?`).run(calendarId, range.from, range.to);
      db.prepare(`INSERT INTO calendar_google_spans (calendar_id, from_ms, to_ms, fetched_at) VALUES (?, ?, ?, ?)`).run(calendarId, range.from, range.to, at);
      const old = at - FETCH_DAYS_MAX * DAY_MS;
      db.prepare(`DELETE FROM calendar_google_spans WHERE to_ms < ?`).run(old);
      db.prepare(`DELETE FROM calendar_google_events WHERE end_ms < ?`).run(old);
    })();
  }

  /** Forget everything fetched: Google was disconnected or switched off. */
  forget(): void {
    this.lastError = undefined;
    if (!this.deps.db.prepare(`SELECT 1 FROM calendar_google_spans LIMIT 1`).get() && !this.deps.db.prepare(`SELECT 1 FROM calendar_google_events LIMIT 1`).get()) return;
    this.deps.db.exec(`DELETE FROM calendar_google_events; DELETE FROM calendar_google_spans;`);
  }

  /** When the range was last fetched whole for every calendar, as the oldest of those times; undefined when some of it never was. */
  fetchedAt(range: Range): number | undefined {
    let oldest: number | undefined;
    for (const calendarId of this.deps.settings().calendars) {
      const spans = this.deps.db.prepare(`SELECT * FROM calendar_google_spans WHERE calendar_id = ? AND to_ms > ? AND from_ms < ? ORDER BY fetched_at DESC`).all(calendarId, range.from, range.to) as SpanRow[];
      const at = coveredSince(spans, range);
      if (at === undefined) return undefined;
      oldest = oldest === undefined ? at : Math.min(oldest, at);
    }
    return oldest;
  }

  async read(range: Range, options: ReadOptions = {}): Promise<SourceResult> {
    if (!this.deps.email()) {
      // Signed out or switched off: nothing of the account is kept or shown.
      this.forget();
      return { items: [], status: { ok: false, error: "Google is not connected" } };
    }
    const maxAge = 2 * Math.max(1, this.deps.settings().refreshMinutes) * 60_000;
    let fetched = this.fetchedAt(range);
    let error: string | undefined;
    if (!options.cachedOnly && (fetched === undefined || this.now() - fetched > maxAge)) {
      try {
        await this.refresh(range);
        fetched = this.fetchedAt(range);
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
    }
    // A refresh that failed after the range was last read whole (the window's own, on its timer) makes it stale too.
    const failedSince = this.lastError !== undefined && (fetched === undefined || this.lastError.at >= fetched);
    const stale = fetched === undefined || this.now() - fetched > maxAge || error !== undefined || failedSince;
    const status: SourceStatus = {
      ok: true,
      stale,
      fetchedAt: fetched === undefined ? null : isoInstant(fetched),
      ...(error ? { error } : this.lastError && stale ? { error: this.lastError.message } : {}),
    };
    return { items: this.cached(range), status };
  }

  /** What the cache holds that meets the range, as feed items. */
  cached(range: Range): CalendarItem[] {
    const calendars = this.deps.settings().calendars;
    if (!calendars.length) return [];
    const rows = this.deps.db
      .prepare(
        `SELECT * FROM calendar_google_events WHERE calendar_id IN (${calendars.map(() => "?").join(", ")}) AND start_ms < ? AND (end_ms > ? OR (end_ms = start_ms AND start_ms >= ?)) ORDER BY start_ms`,
      )
      .all(...calendars, range.to, range.from, range.from) as EventRow[];
    return rows.map((row) => googleItem(row));
  }
}

/**
 * How fresh the cache is over a range: at each point the newest fetch that
 * covered it, and over the range the oldest of those. Undefined when some
 * of the range was never fetched.
 */
export function coveredSince(spans: readonly { from_ms: number; to_ms: number; fetched_at: number }[], range: Range): number | undefined {
  if (range.from >= range.to) return undefined;
  const cuts = [...new Set([range.from, range.to, ...spans.flatMap((s) => [s.from_ms, s.to_ms]).filter((t) => t > range.from && t < range.to)])].sort((a, b) => a - b);
  let oldest: number | undefined;
  for (let i = 0; i + 1 < cuts.length; i++) {
    const at = cuts[i]!;
    let best: number | undefined;
    for (const s of spans) if (s.from_ms <= at && s.to_ms >= cuts[i + 1]!) best = best === undefined ? s.fetched_at : Math.max(best, s.fetched_at);
    if (best === undefined) return undefined;
    oldest = oldest === undefined ? best : Math.min(oldest, best);
  }
  return oldest;
}

function googleItem(row: EventRow): CalendarItem {
  const allDay = row.all_day === 1 && row.start_date !== null && row.end_date !== null;
  return {
    id: `google:${row.calendar_id}/${row.event_id}`,
    source: "google",
    kind: "event",
    title: row.title,
    start: isoInstant(row.start_ms),
    end: isoInstant(row.end_ms),
    allDay,
    ...(allDay ? { date: row.start_date!, endDate: row.end_date! } : {}),
    trust: "external",
    editable: false,
    calendarId: row.calendar_id,
    ...(row.link ? { link: row.link } : {}),
    ...(row.meeting ? { meeting: row.meeting } : {}),
    ...(row.cancelled ? { cancelled: true } : {}),
  };
}
