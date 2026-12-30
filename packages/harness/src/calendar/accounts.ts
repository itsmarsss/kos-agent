import { withoutQueries } from "../secrets/scrub.js";
import type { Db } from "../store/db.js";
import { CalendarFetchError, CalendarSignInError, type EventsFetch, type ParsedEvent } from "./fetch.js";
import { fetchGoogleEvents } from "./google.js";
import { DEFAULT_CALENDAR, fetchMicrosoftEvents } from "./microsoft.js";
import type { CalendarItem, Range, ReadOptions, SourceResult, SourceStatus } from "./types.js";
import { addDays, DAY_MS, dateAt, isoInstant, startOfDate } from "./zone.js";

/**
 * The owner's connected accounts' calendars: one source per account
 * (Google or Microsoft, personal or work or school), each with its own
 * cache, staleness and refresh, read through the account's own pinned and
 * jailed server outside any turn (connections/). What each answers is
 * cached here, keyed by account, so the calendar still shows an account's
 * events, marked stale, while its provider or server is down. A window
 * around today is refreshed on a timer; anything else is fetched when first
 * asked for and kept.
 *
 * Every title, link and meeting address is someone else's words: anyone
 * can send the owner an invite. Items are marked external, so reading them
 * taints the turn, the per-turn note leaves their titles out, and a
 * reminder posts them only escaped in a fixed template.
 *
 * An account that is no longer connected with its calendar on (removed,
 * switched off, signed out, its calendar switched off) keeps nothing here.
 */

/** The longest a fetch may take before the cache is shown instead. */
export const FETCH_TIMEOUT_MS = 20_000;
/** How soon a failed refresh is tried again, doubling with each failure up to the most. */
const RETRY_MS = 60_000;
const BACKOFF_MAX_MS = 30 * 60_000;
/** The longest range fetched at once. */
const FETCH_DAYS_MAX = 400;
/** How often the refresh loop looks for an account whose window is due. */
const TICK_MS = 30_000;

/** A connected account whose calendar is read, as the connections layer gives it. */
export interface CalendarAccount {
  id: string;
  provider: "google" | "microsoft";
  address: string;
  label: string;
  color: string;
}

export interface AccountsHost {
  /** Accounts connected and on with their calendar switched on. */
  live: () => CalendarAccount[];
  /** The account an older KOS's single Google sign-in became: its cache rows are adopted. */
  legacy: () => string | null;
  /** Accounts whose cache is kept though not read now (off, signed out); undefined while the record cannot be read, when nothing is deleted. */
  kept: () => string[] | undefined;
  /** Whether an account's server is up right now. */
  connected: (id: string) => boolean;
  /** Call a tool of an account's server, outside any turn. */
  call: (id: string, tool: string, args: Record<string, unknown>) => Promise<string>;
  /** Whether an answer of an account's server, or its error, asks the owner to sign in again. */
  signedOut: (id: string, text: string) => boolean;
  /** An account's server answered that its sign-in lapsed (true), or read fine after it had (false). */
  lapsed: (id: string, lapsed: boolean) => void;
}

/** How the window around today is kept, every account alike (the settings' `google` block, named before there were others). */
export interface Timing {
  refreshMinutes: number;
  pastDays: number;
  futureDays: number;
}

const FETCHERS: Record<CalendarAccount["provider"], EventsFetch> = { google: fetchGoogleEvents, microsoft: fetchMicrosoftEvents };

/** An account's status in the feed: its source's, and who it is. */
export interface AccountSourceStatus extends SourceStatus {
  provider: CalendarAccount["provider"];
  label: string;
  color: string;
}

interface EventRow {
  account_id: string;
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
  from_ms: number;
  to_ms: number;
  fetched_at: number;
}

function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CalendarFetchError(`${what} took longer than ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const PROVIDER_NAMES: Record<CalendarAccount["provider"], string> = { google: "Google", microsoft: "Microsoft" };

/** "Google (School)", or just "Google" for an account labelled with its provider's name. */
export function accountName(account: Pick<CalendarAccount, "provider" | "label">): string {
  const provider = PROVIDER_NAMES[account.provider];
  const label = account.label.trim();
  return !label || label.toLowerCase() === provider.toLowerCase() ? provider : `${provider} (${label})`;
}

export interface AccountCalendarDeps {
  db: Db;
  /** The account as it is now; undefined once it is no longer read. */
  account: () => CalendarAccount | undefined;
  connected: () => boolean;
  call: (tool: string, args: Record<string, unknown>) => Promise<string>;
  /** Whether an answer of the server, or its error, asks the owner to sign in again. */
  signedOut: (text: string) => boolean;
  lapsed?: (lapsed: boolean) => void;
  fetch: EventsFetch;
  calendars: () => string[];
  timing: () => Timing;
  timezone: () => string;
  now?: () => number;
  report?: (message: string) => void;
}

/** One account's calendar: its cache, its freshness, its refresh. */
export class AccountCalendar {
  readonly id: string;
  private readonly now: () => number;
  /** A read went through since KOS started. */
  private readOnce = false;
  private lastError: { at: number; message: string; signIn: boolean } | undefined;
  private readonly inFlight = new Map<string, { work: Promise<void>; started: number }>();
  private failures = 0;
  private retryAt = 0;
  /** When the window was last refreshed whole, or tried and failed. */
  private windowAt = 0;

  constructor(
    id: string,
    private readonly deps: AccountCalendarDeps,
  ) {
    this.id = id;
    this.now = deps.now ?? Date.now;
  }

  private name(): string {
    const account = this.deps.account();
    return account ? accountName(account) : "this account";
  }

  /** The server's call, its sign-in prompt (an answer or an error) raised as the lapse it is. */
  private async call(tool: string, args: Record<string, unknown>): Promise<string> {
    let text: string;
    try {
      text = await this.deps.call(tool, args);
    } catch (err) {
      if (this.deps.signedOut(err instanceof Error ? err.message : String(err))) throw this.signInError();
      throw err;
    }
    if (this.deps.signedOut(text)) throw this.signInError();
    return text;
  }

  private signInError(): CalendarSignInError {
    return new CalendarSignInError(`${this.name()} needs you to sign in again`);
  }

  /** The window the timer keeps fresh: from `pastDays` before today to `futureDays` after. */
  window(): Range {
    const { pastDays, futureDays } = this.deps.timing();
    const zone = this.deps.timezone();
    const today = dateAt(this.now(), zone);
    return { from: startOfDate(addDays(today, -pastDays), zone), to: startOfDate(addDays(today, futureDays + 1), zone) };
  }

  /** Whether the window is due a refresh: its interval passed since the last, or its retry since a failure. */
  due(): boolean {
    const every = Math.max(1, this.deps.timing().refreshMinutes) * 60_000;
    const wait = this.lastError ? Math.min(every, Math.max(RETRY_MS, this.retryAt - this.windowAt)) : every;
    return this.now() - this.windowAt >= wait;
  }

  async refreshWindow(): Promise<void> {
    this.windowAt = this.now();
    await this.refresh(this.window());
  }

  /**
   * Fetch a range into the cache. Throws when it could not; the cache is
   * kept as it was. After a failure the next try waits, a minute doubling
   * to half an hour, unless forced (the owner's refresh); a read still out
   * to a server that has not answered is never joined by another.
   */
  async refresh(range: Range, options: { force?: boolean } = {}): Promise<void> {
    const account = this.deps.account();
    if (!account) throw new Error(`${this.name()} is not connected`);
    if (!options.force && this.lastError && this.now() < this.retryAt) throw new Error(this.lastError.message);
    const clipped = { from: range.from, to: Math.min(range.to, range.from + FETCH_DAYS_MAX * DAY_MS) };
    try {
      // A server down backs off as any failure does: a minute, doubling.
      if (!this.deps.connected()) throw new CalendarFetchError(`${this.name()}'s server is not running`);
      await Promise.all(this.deps.calendars().map((id) => this.refreshOne(account.address, id, clipped)));
      // Only a lapse the calendar heard of itself, or one kept from before a restart, ends with its read: another tool may still be refused.
      if (!this.readOnce || this.lastError?.signIn) this.deps.lapsed?.(false);
      this.readOnce = true;
      this.lastError = undefined;
      this.failures = 0;
      this.retryAt = 0;
    } catch (err) {
      // The server's own words go to the log; what the owner and the model are told is KOS's.
      const raw = err instanceof Error ? err.message : String(err);
      const message = err instanceof CalendarFetchError ? raw : `${this.name()}'s calendar answered with an error`;
      const signIn = err instanceof CalendarSignInError;
      this.failures += 1;
      this.retryAt = this.now() + Math.min(BACKOFF_MAX_MS, RETRY_MS * 2 ** (this.failures - 1));
      this.lastError = { at: this.now(), message, signIn };
      if (signIn) this.deps.lapsed?.(true);
      // Never the prompt's sign-in address: it names the app's client id and the owner's address.
      this.deps.report?.(`calendar ${this.id}: ${signIn ? "the server asks to sign in again" : withoutQueries(raw)}`);
      throw new Error(message);
    }
  }

  private refreshOne(address: string, calendarId: string, range: Range): Promise<void> {
    const key = `${calendarId}|${range.from}|${range.to}`;
    const now = this.now();
    const what = `reading ${this.name()}'s calendar`;
    if ([...this.inFlight.values()].some((r) => now - r.started > FETCH_TIMEOUT_MS)) {
      return Promise.reject(new CalendarFetchError(`${this.name()}'s calendar has not answered an earlier read yet`));
    }
    const running = this.inFlight.get(key);
    if (running) return withTimeout(running.work, FETCH_TIMEOUT_MS, what);
    const work = this.deps
      .fetch((tool, args) => this.call(tool, args), { address, calendarId, range, timeZone: this.deps.timezone(), ...(this.deps.report ? { report: this.deps.report } : {}) })
      .then(({ events, to }) => this.store(calendarId, { from: range.from, to }, events));
    // Held until the server answers, not until the wait gives up: a hung server gets no second call stacked on it.
    this.inFlight.set(key, { work, started: now });
    void work.catch(() => undefined).finally(() => this.inFlight.delete(key));
    return withTimeout(work, FETCH_TIMEOUT_MS, what);
  }

  /** Replace what the cache holds of a calendar in a range with what was fetched, and note the range as fetched. */
  private store(calendarId: string, range: Range, events: ParsedEvent[]): void {
    if (range.to <= range.from || !this.deps.account()) return;
    const at = this.now();
    const { db } = this.deps;
    const id = this.id;
    db.transaction(() => {
      db.prepare(`DELETE FROM calendar_account_events WHERE account_id = ? AND calendar_id = ? AND start_ms < ? AND (end_ms > ? OR start_ms >= ?)`).run(id, calendarId, range.to, range.from, range.from);
      const insert = db.prepare(
        `INSERT OR REPLACE INTO calendar_account_events (account_id, calendar_id, event_id, title, start_ms, end_ms, all_day, start_date, end_date, cancelled, meeting, link, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const e of events) insert.run(id, calendarId, e.eventId, e.title, e.startMs, e.endMs, e.allDay ? 1 : 0, e.startDate ?? null, e.endDate ?? null, e.cancelled ? 1 : 0, e.meeting ?? null, e.link ?? null, at);
      // A fetched range replaces older ones it holds whole; long-past ranges go.
      db.prepare(`DELETE FROM calendar_account_spans WHERE account_id = ? AND calendar_id = ? AND from_ms >= ? AND to_ms <= ?`).run(id, calendarId, range.from, range.to);
      db.prepare(`INSERT INTO calendar_account_spans (account_id, calendar_id, from_ms, to_ms, fetched_at) VALUES (?, ?, ?, ?, ?)`).run(id, calendarId, range.from, range.to, at);
      const old = at - FETCH_DAYS_MAX * DAY_MS;
      db.prepare(`DELETE FROM calendar_account_spans WHERE account_id = ? AND to_ms < ?`).run(id, old);
      db.prepare(`DELETE FROM calendar_account_events WHERE account_id = ? AND end_ms < ?`).run(id, old);
    })();
  }

  /** When the range was last fetched whole for every calendar, as the oldest of those times; undefined when some of it never was. */
  fetchedAt(range: Range): number | undefined {
    let oldest: number | undefined;
    for (const calendarId of this.deps.calendars()) {
      const spans = this.deps.db.prepare(`SELECT from_ms, to_ms, fetched_at FROM calendar_account_spans WHERE account_id = ? AND calendar_id = ? AND to_ms > ? AND from_ms < ?`).all(this.id, calendarId, range.from, range.to) as SpanRow[];
      const at = coveredSince(spans, range);
      if (at === undefined) return undefined;
      oldest = oldest === undefined ? at : Math.min(oldest, at);
    }
    return oldest;
  }

  async read(range: Range, options: ReadOptions = {}): Promise<SourceResult> {
    if (!this.deps.account()) return { items: [], status: { ok: false, error: `${this.name()} is not connected` } };
    const maxAge = 2 * Math.max(1, this.deps.timing().refreshMinutes) * 60_000;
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
      ...(stale && this.lastError?.signIn ? { signIn: true } : {}),
    };
    return { items: this.cached(range), status };
  }

  /** What the cache holds that meets the range, as feed items. */
  cached(range: Range): CalendarItem[] {
    const account = this.deps.account();
    const calendars = this.deps.calendars();
    if (!account || !calendars.length) return [];
    const rows = this.deps.db
      .prepare(
        `SELECT * FROM calendar_account_events WHERE account_id = ? AND calendar_id IN (${calendars.map(() => "?").join(", ")}) AND start_ms < ? AND (end_ms > ? OR (end_ms = start_ms AND start_ms >= ?)) ORDER BY start_ms`,
      )
      .all(this.id, ...calendars, range.to, range.from, range.from) as EventRow[];
    return rows.map((row) => accountItem(account, row));
  }

  /** Forget the last failure: the account's rows went with it. */
  reset(): void {
    this.lastError = undefined;
    this.failures = 0;
    this.retryAt = 0;
    this.windowAt = 0;
  }
}

export interface AccountCalendarsDeps {
  db: Db;
  host: AccountsHost;
  timing: () => Timing;
  /** An account's calendar ids, by its own settings or its provider's default. */
  calendars: (account: CalendarAccount, legacy: string | null) => string[];
  timezone: () => string;
  now?: () => number;
  report?: (message: string) => void;
}

/** The default calendars of an account with none set: the owner's own. */
export function defaultCalendars(provider: CalendarAccount["provider"]): string[] {
  return provider === "google" ? ["primary"] : [DEFAULT_CALENDAR];
}

/** Every connected account's calendar, kept in step with the accounts. */
export class AccountCalendars {
  private readonly sources = new Map<string, AccountCalendar>();
  private timer: NodeJS.Timeout | undefined;
  private loop: object | undefined;
  private adopted = false;

  constructor(private readonly deps: AccountCalendarsDeps) {}

  /**
   * The accounts read now, each with its source. An account no longer read
   * keeps nothing here; rows an older KOS cached for its single Google
   * account are the migrated account's.
   */
  sync(): { account: CalendarAccount; source: AccountCalendar }[] {
    const { db, host } = this.deps;
    const live = host.live();
    const legacy = host.legacy();
    if (!this.adopted && legacy) {
      db.transaction(() => {
        db.prepare(`UPDATE OR REPLACE calendar_account_events SET account_id = ? WHERE account_id = ''`).run(legacy);
        db.prepare(`UPDATE calendar_account_spans SET account_id = ? WHERE account_id = ''`).run(legacy);
        // Reminders already sent keep their keys under the ids items now have (google:<calendar>/... became google:<account>/<calendar>/...).
        db.prepare(`UPDATE OR IGNORE calendar_reminders_sent SET key = 'google:' || ? || '/' || substr(key, 8) WHERE key LIKE 'google:%' AND key NOT LIKE 'google:acc\\_%' ESCAPE '\\'`).run(legacy);
      })();
      this.adopted = true;
    }
    const ids = live.map((a) => a.id);
    // Not read now: its source goes, its rows stay until it is removed or its calendar switched off.
    for (const id of [...this.sources.keys()]) if (!ids.includes(id)) this.sources.delete(id);
    const kept = host.kept();
    if (kept) {
      const stray = (db.prepare(`SELECT DISTINCT account_id FROM calendar_account_spans UNION SELECT DISTINCT account_id FROM calendar_account_events`).all() as { account_id: string }[])
        .map((r) => r.account_id)
        .filter((id) => !kept.includes(id) && !(id === "" && !this.adopted));
      for (const id of stray) this.forget(id);
    }
    return live.map((account) => {
      let source = this.sources.get(account.id);
      if (!source) {
        source = new AccountCalendar(account.id, {
          db,
          account: () => host.live().find((a) => a.id === account.id),
          connected: () => host.connected(account.id),
          call: (tool, args) => host.call(account.id, tool, args),
          signedOut: (text) => host.signedOut(account.id, text),
          lapsed: (lapsed) => host.lapsed(account.id, lapsed),
          fetch: FETCHERS[account.provider],
          calendars: () => {
            const now = host.live().find((a) => a.id === account.id);
            return now ? this.deps.calendars(now, host.legacy()) : [];
          },
          timing: this.deps.timing,
          timezone: this.deps.timezone,
          ...(this.deps.now ? { now: this.deps.now } : {}),
          ...(this.deps.report ? { report: this.deps.report } : {}),
        });
        this.sources.set(account.id, source);
      }
      return { account, source };
    });
  }

  /** Keep each account's window fresh, on the settings' interval; a failed refresh is tried again after its backoff. */
  start(): void {
    this.stop();
    const loop = {};
    this.loop = loop;
    const tick = (): void => {
      if (this.loop !== loop) return;
      const due = this.sync().filter(({ source }) => source.due());
      void Promise.allSettled(due.map(({ source }) => source.refreshWindow())).finally(() => {
        if (this.loop !== loop) return;
        this.timer = setTimeout(tick, TICK_MS);
        this.timer.unref?.();
      });
    };
    this.timer = setTimeout(tick, 5_000);
    this.timer.unref?.();
  }

  stop(): void {
    this.loop = undefined;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** The account an older KOS's single Google sign-in became, if any. */
  legacy(): string | null {
    return this.deps.host.legacy();
  }

  /** The window the timer keeps fresh, every account alike. */
  window(): Range {
    const { pastDays, futureDays } = this.deps.timing();
    const zone = this.deps.timezone();
    const today = dateAt((this.deps.now ?? Date.now)(), zone);
    return { from: startOfDate(addDays(today, -pastDays), zone), to: startOfDate(addDays(today, futureDays + 1), zone) };
  }

  /** Fetch a range for every account read (the owner's refresh); each one's failure is its status's, never the others'. */
  async refresh(range: Range, options: { force?: boolean } = {}): Promise<void> {
    await Promise.allSettled(this.sync().map(({ source }) => source.refresh(range, options)));
  }

  /** Every account read, over one range: its items, and its status by account. */
  async read(range: Range, options: ReadOptions & { providers?: readonly CalendarAccount["provider"][] } = {}): Promise<{ items: CalendarItem[]; accounts: Record<string, AccountSourceStatus> }> {
    const wanted = this.sync().filter(({ account }) => !options.providers || options.providers.includes(account.provider));
    const read = await Promise.all(
      wanted.map(async ({ account, source }): Promise<[CalendarAccount, SourceResult]> => {
        try {
          return [account, await source.read(range, options)];
        } catch (err) {
          return [account, { items: [], status: { ok: false, error: err instanceof Error ? err.message : String(err) } }];
        }
      }),
    );
    return {
      items: read.flatMap(([, result]) => result.items),
      accounts: Object.fromEntries(read.map(([account, result]) => [account.id, { ...result.status, provider: account.provider, label: account.label, color: account.color }])),
    };
  }

  /** Forget everything fetched for an account: removed, switched off, or its calendars changed. */
  forget(id: string): void {
    this.sources.get(id)?.reset();
    this.sources.delete(id);
    this.deps.db.prepare(`DELETE FROM calendar_account_events WHERE account_id = ?`).run(id);
    this.deps.db.prepare(`DELETE FROM calendar_account_spans WHERE account_id = ?`).run(id);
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

function accountItem(account: CalendarAccount, row: EventRow): CalendarItem {
  const allDay = row.all_day === 1 && row.start_date !== null && row.end_date !== null;
  return {
    id: `${account.provider}:${account.id}/${row.calendar_id}/${row.event_id}`,
    source: account.provider,
    kind: "event",
    title: row.title,
    start: isoInstant(row.start_ms),
    end: isoInstant(row.end_ms),
    allDay,
    ...(allDay ? { date: row.start_date!, endDate: row.end_date! } : {}),
    trust: "external",
    editable: false,
    account: account.id,
    accountLabel: account.label,
    color: account.color,
    calendarId: row.calendar_id,
    ...(row.link ? { link: row.link } : {}),
    ...(row.meeting ? { meeting: row.meeting } : {}),
    ...(row.cancelled ? { cancelled: true } : {}),
  };
}
