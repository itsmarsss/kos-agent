import { ChevronLeft, ChevronRight, Collapse, ease, EmptyState, ExternalIcon, IconButton, itemClass, pageMove, spring, WeekStrip } from "@kos/kit";
import { addDays, agendaEntries, clampDay, clockOf, daysBetween, daysOf, dayWords, foldWords, isFold, itemsByDay, shownRuns, titleWords, todayIn, weekStart, type AgendaEntry, type CalendarAccountStatus, type CalendarFeed, type CalendarItem, type Day } from "@kos/shared/calendar";
import { m } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { ask } from "./pages.js";
import type { KosState } from "./worker.js";

/**
 * The calendar in the side panel, over the chat: a week, and what is on from
 * the day picked in it, as KOS's own feed says (docs/calendar.md). It is read
 * and nothing more: making and changing are the dashboard's, a press away.
 * Titles and places may be anyone's words, and are drawn as plain text.
 */

/** The days listed from the one picked. */
const DAYS = 14;
/** How often an open calendar is read again. */
const AGAIN_MS = 5 * 60_000;
/** How soon after an answer that was not whole, twice as long each time it still is not. */
const SOON_MS = 20_000;
/** How long a week stays picked before it is asked for: one gone past is not. */
const PICKED_MS = 300;

/** What KOS answered, and the days it was asked for. */
interface Read {
  from: Day;
  to: Day;
  feed: CalendarFeed;
}
/** Each KOS's last answer, shown at once when its calendar is opened again. */
const last = new Map<string, Read>();
/** Only these KOS's are kept: an unpaired one's events go with it. */
export function keepCalendars(ids: readonly string[]): void {
  for (const id of last.keys()) if (!ids.includes(id)) last.delete(id);
}

/** What there is to say of an account whose days may not be as listed; nothing of one just read. */
function standing(a: CalendarAccountStatus): string {
  if (a.signIn) return "Sign in again";
  if (!a.ok) return "Not connected";
  if (a.fetchedAt === null) return "Not read yet";
  return a.stale ? "May be out of date" : "";
}
/** Whether that is the owner's to put right, with the accounts in KOS's Settings. */
const theirs = (a: CalendarAccountStatus): boolean => a.signIn === true || !a.ok;
/** Whether KOS has read an account's days, however long ago: none listed of one it has not does not mean there are none. */
const wasRead = (a: CalendarAccountStatus): boolean => a.ok && a.fetchedAt !== null;

/** What is going on under the calendar that Stop ends: a session in this Chrome, or a microphone left open. */
export interface AtWork {
  words: string;
  stop: () => void;
}

export function Calendar({ kos, online, waiting, atWork, back }: { kos: KosState; online: boolean; waiting: boolean; atWork: AtWork | undefined; back: () => void }): ReactElement {
  const [read, setRead] = useState(() => last.get(kos.id));
  const [failed, setFailed] = useState("");
  const [tries, setTries] = useState(0);
  /** The day the list starts on, once one was picked; today until then. */
  const [picked, setPicked] = useState<Day>();
  const zone = read?.feed.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = todayIn(zone);
  const at = picked ?? today;
  const from = weekStart(at);
  const to = addDays(at, DAYS);
  const top = useRef<HTMLButtonElement>(null);
  useEffect(() => top.current?.focus({ preventScroll: true }), []);

  /** The days last asked for, and how many answers since were not whole. */
  const asked = useRef({ from, to, short: 0 });
  useEffect(() => {
    if (!online) return;
    let dropped = false;
    let again: ReturnType<typeof setTimeout>;
    const moved = asked.current.from !== from || asked.current.to !== to;
    if (moved) asked.current = { from, to, short: 0 };
    // Nothing is asked for a panel nobody sees: shown again, it asks at once (below).
    const soon = (): void => void (again = setTimeout(() => document.visibilityState === "visible" && setTries((n) => n + 1), Math.min(AGAIN_MS, SOON_MS * 2 ** asked.current.short++)));
    const read = (): void =>
      void ask<CalendarFeed>({ type: "calendar", id: kos.id, from, to }).then(
        (feed) => {
          if (dropped) return;
          last.set(kos.id, { from, to, feed });
          setRead({ from, to, feed });
          setFailed("");
          if (Object.values(feed.accounts ?? {}).some((a) => standing(a) && !a.signIn)) soon();
          else asked.current.short = 0;
        },
        (err: unknown) => {
          if (dropped) return;
          setFailed(err instanceof Error ? err.message : String(err));
          soon();
        },
      );
    const wait = setTimeout(read, moved ? PICKED_MS : 0);
    return () => ((dropped = true), clearTimeout(wait), clearTimeout(again));
  }, [kos.id, online, from, to, tries]);
  useEffect(() => {
    const again = (): void => void (document.visibilityState === "visible" && setTries((n) => n + 1));
    const timer = setInterval(again, AGAIN_MS);
    document.addEventListener("visibilitychange", again);
    return () => (clearInterval(timer), document.removeEventListener("visibilitychange", again));
  }, []);

  const covered = read !== undefined && read.from <= from && read.to >= to;
  const { busy, days } = useMemo(() => {
    const all = Array.from({ length: daysBetween(from, to) }, (_, i) => addDays(from, i));
    const byDay = itemsByDay(shownRuns(read?.feed.items ?? []), all, zone);
    const on = all.filter((d) => byDay.get(d)!.length > 0);
    return { busy: new Set(on), days: on.filter((d) => d >= at).map((day) => ({ day, entries: agendaEntries(byDay.get(day)!, day) })) };
  }, [read, from, to, at, zone]);
  const accounts = Object.values(read?.feed.accounts ?? {});
  const go = (day: Day): void => setPicked(clampDay(day));
  const why = !online ? "KOS is not connected." : failed;

  return (
    <m.section className="cal-pane" aria-label="Calendar" variants={pageMove} custom={1} initial="out" animate="in" exit="out" transition={spring} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), back())}>
      <header className="cal-pane-head">
        <IconButton ref={top} label="Back to the chat" onClick={back}>
          <ChevronLeft size={18} title="" />
        </IconButton>
        <h1>Calendar</h1>
        <span className="cal-pane-host">{kos.host}</span>
        <a className="icon-btn" href={`${kos.url}/#/calendar?view=agenda&date=${at}`} target="_blank" rel="noreferrer" aria-label="Open the calendar in KOS" title="Open the calendar in KOS">
          <ExternalIcon size={16} />
        </a>
      </header>
      <div className="cal-pane-week">
        <div className="cal-pane-bar">
          <h2>{dayWords(at, "month")}</h2>
          <button type="button" className="btn btn--sm" disabled={at === today} onClick={() => setPicked(undefined)}>
            Today
          </button>
          <IconButton label="The week before" onClick={() => go(addDays(at, -7))}>
            <ChevronLeft size={16} title="" />
          </IconButton>
          <IconButton label="The week after" onClick={() => go(addDays(at, 7))}>
            <ChevronRight size={16} title="" />
          </IconButton>
        </div>
        <WeekStrip at={at} today={today} {...(covered ? { busy } : {})} onPick={go} />
      </div>
      <div className="cal-pane-list">
        {why && (
          <div className="cal-pane-note" role="status">
            <p>{why}</p>
            {online && (
              <button type="button" className="btn btn--sm" onClick={() => setTries((n) => n + 1)}>
                Try again
              </button>
            )}
          </div>
        )}
        {covered &&
          accounts.map((a, i) =>
            standing(a) ? (
              <p key={i} className="cal-pane-note cal-pane-account" role="status">
                <span>{a.label} ·</span>
                {theirs(a) ? (
                  <a className="link" href={`${kos.url}/#/settings/connections/accounts`} target="_blank" rel="noreferrer">
                    {standing(a)}
                  </a>
                ) : (
                  standing(a)
                )}
              </p>
            ) : null,
          )}
        {!covered && !why && <EmptyState loading variant="inline" />}
        {covered && days.length === 0 && accounts.every(wasRead) && <EmptyState variant="inline">Nothing on these days.</EmptyState>}
        {(covered || why) && (
          <m.div key={at} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={ease}>
            {days.map(({ day, entries }) => (
              <DayList key={day} day={day} today={today} entries={entries} zone={zone} />
            ))}
          </m.div>
        )}
      </div>
      {waiting && (
        <button type="button" className="cal-pane-waiting" onClick={back}>
          KOS is waiting on you
          <ChevronRight size={14} title="" />
        </button>
      )}
      <Collapse open={atWork !== undefined}>
        <div className="cal-pane-work" role="status">
          <span>{atWork?.words}</span>
          <button type="button" className="btn btn--sm btn--danger" onClick={() => atWork?.stop()}>
            Stop
          </button>
        </div>
      </Collapse>
    </m.section>
  );
}

/** One day and what is on it: the day by its name while it is near, its date after. */
function DayList({ day, today, entries, zone }: { day: Day; today: Day; entries: AgendaEntry[]; zone: string }): ReactElement {
  /** The day's folded runs, opened. */
  const [opened, setOpened] = useState(false);
  const near = day === today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : undefined;
  return (
    <section className="cal-pane-day" data-today={day === today || undefined}>
      <h3 aria-label={dayWords(day, "long")}>
        {near ?? dayWords(day)}
        {near && <span>{dayWords(day)}</span>}
      </h3>
      <ul>
        {entries.flatMap((entry) => {
          if (entry.kind !== "more") return [<Item key={entry.key} entry={entry} day={day} zone={zone} />];
          if (opened) return entry.entries.map((e) => <Item key={e.key} entry={e} day={day} zone={zone} />);
          return [
            <li key={entry.key} className="cal-pane-more">
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setOpened(true)}>
                {entry.entries.length} more {entry.entries.length === 1 ? "schedule" : "schedules"}
              </button>
            </li>,
          ];
        })}
      </ul>
    </section>
  );
}

function Item({ entry, day, zone }: { entry: AgendaEntry; day: Day; zone: string }): ReactElement | null {
  if (entry.kind === "more") return null;
  const items = entry.kind === "runs" ? entry.items : [entry.item];
  const item = items[0]!;
  const { start, end } = times(item, day, zone);
  return (
    <li className={itemClass(item)}>
      <span className="cal-pane-when">
        {start}
        {end && <span>{end}</span>}
      </span>
      <span className="cal-pane-what">
        <span className="cal-item-title">{titleWords(item)}</span>
        <span className="cal-pane-meta">{about(item, items.length)}</span>
      </span>
    </li>
  );
}

/** When it starts and ends on a day: the end alone on the last of several, All day on one it fills. */
function times(item: CalendarItem, day: Day, zone: string): { start: string; end?: string } {
  if (item.allDay || isFold(item)) return { start: "All day" };
  const { first, last: until } = daysOf(item, zone);
  const starts = clockOf(Date.parse(item.start), zone);
  // A run is a moment, whatever it took.
  const ends = item.end && item.kind !== "run" ? clockOf(Date.parse(item.end), zone) : starts;
  if (first === until) return ends === starts ? { start: starts } : { start: starts, end: ends };
  if (day === first) return { start: starts };
  return { start: day === until ? `Until ${ends}` : "All day" };
}

/** Where it is from, how it repeats or went, and where it is. */
function about(item: CalendarItem, runs: number): string {
  const from = item.source === "task" ? "Task" : item.source === "cron" ? "Schedule" : (item.accountLabel ?? { local: "KOS", google: "Google", microsoft: "Outlook" }[item.source]);
  const went = isFold(item) ? foldWords(item) : runs > 1 ? `${runs} runs` : item.source !== "cron" ? "" : ({ error: "failed", interrupted: "failed", partial: "partly done", running: "running" } as Partial<Record<string, string>>)[item.state ?? ""];
  return [from, item.cancelled && "cancelled", item.done && "done", went, item.source === "local" && item.recurrence && "repeats", item.location].filter(Boolean).join(" · ");
}
