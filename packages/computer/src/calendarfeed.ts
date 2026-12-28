import { addDays, daysBetween, shownRuns, titleWords, type CalendarFeed, type CalendarItem } from "@kos/shared/calendar";

/**
 * The calendar as KOS for Chrome's side panel is given it (docs/calendar.md):
 * what it draws and nothing else, so an event's notes, its links, a run's
 * error and KOS's own ids never leave for a browser that shows none of them.
 */

/** The most days one ask reads: the week and the list the panel draws are three. */
export const FEED_DAYS = 60;

/** The days asked for, no more than FEED_DAYS; undefined when they are not two days in order. */
export function feedDays(from: string | null, to: string | null): { from: string; to: string } | undefined {
  if (!isDay(from) || !isDay(to)) return undefined;
  const days = daysBetween(from, to);
  return days > 0 ? { from, to: days > FEED_DAYS ? addDays(from, FEED_DAYS) : to } : undefined;
}

const isDay = (s: string | null): s is string => s !== null && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

/** The feed as it is drawn: quiet runs left out, each item and account by its place in it and not by its id. */
export function drawnFeed(feed: CalendarFeed): CalendarFeed {
  const jobs = new Map<number, number>();
  const jobOf = (id: number): number => jobs.get(id) ?? (jobs.set(id, jobs.size), jobs.size - 1);
  return {
    from: feed.from,
    to: feed.to,
    timezone: feed.timezone,
    items: shownRuns(feed.items).map((item, i) => drawnItem(item, i, jobOf)),
    sources: {},
    // How each account stands, so days never read are not drawn as empty ones: when they were read is KOS's to know.
    accounts: Object.fromEntries(
      Object.values(feed.accounts ?? {}).map(({ ok, stale, fetchedAt, signIn, provider, label, color }, i) => [
        String(i),
        { ok, ...(stale ? { stale } : {}), ...(fetchedAt === null ? { fetchedAt } : {}), ...(signIn ? { signIn } : {}), provider, label, color },
      ]),
    ),
  };
}

function drawnItem(item: CalendarItem, at: number, jobOf: (id: number) => number): CalendarItem {
  const { source, kind, start, end, allDay, trust, date, endDate, location, accountLabel, color, cancelled, done, state, tally } = item;
  const more: Partial<CalendarItem> = JSON.parse(JSON.stringify({ date, endDate, location, accountLabel, color, cancelled, done, state, tally }));
  return {
    id: String(at),
    source,
    kind,
    title: titleWords(item),
    start,
    end,
    allDay,
    trust,
    editable: false,
    ...more,
    // That it repeats is drawn, its rule is not; a schedule's runs are told apart, not named.
    ...(item.recurrence ? { recurrence: "repeats" } : {}),
    ...(item.jobId === undefined ? {} : { jobId: jobOf(item.jobId) }),
  };
}
