import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { EmptyState, type HeldMenu, Row, RowGroup, StatusPill, itemClass, SourceDot } from "@kos/kit";
import { slugWords, type State } from "@kos/shared";
import { agendaEntries, clockOf, daysOf, dayWords, foldWords, isFold, itemsByDay, namesItsBlob, type AgendaEntry, type CalendarItem, type Day } from "@kos/shared/calendar";

import { ItemTitle } from "./bits.js";
import { itemLabel, kindWords, runError, runState, sourceWords, whenWords } from "./items.js";
import { ItemHover } from "./facts.js";
import { repeatSummary } from "./repeat.js";

/**
 * The days as a list, each day that has something under its name: the
 * phone's calendar, and the desk's when a week of hours is too much. Each
 * item is the list kit's Row: when it starts as the lead, the title (its
 * hover card on the whole row), and a faint line of where it is from, how long, and
 * where, all of it plain text; a run's outcome at the trail.
 *
 * Light with many schedules: a schedule's runs on a day are one row, a
 * day's runs past the first few fold into one (shared/src/calendar/agenda.ts), and the days
 * come a few at a time as the list nears its end, so a month of seventy
 * schedules is a few hundred nodes, not tens of thousands. A row is drawn
 * again only when what it shows changed.
 *
 * On a phone (`held`) a row says less: a blob's work is its name in words,
 * how long rather than from when to when (its lead says when), and a day's
 * head is short; a long press opens its menu.
 */

/** Rows drawn before the list waits for the owner to near its end, and how many more each time. */
const ROWS_AT_ONCE = 30;

export function AgendaList({
  days,
  items,
  zone,
  today,
  loading,
  onOpen,
  held,
}: {
  days: readonly Day[];
  items: readonly CalendarItem[];
  zone: string;
  today: Day;
  loading: boolean;
  onOpen: (item: CalendarItem) => void;
  /** A phone: its rows' long press, by the item's id. */
  held?: Pick<HeldMenu, "held" | "onHold">;
}): ReactElement {
  const byDay = useMemo(() => itemsByDay(items, days, zone), [items, days, zone]);
  const shown = useMemo(() => days.filter((d) => (byDay.get(d)?.length ?? 0) > 0).map((day) => ({ day, count: byDay.get(day)!.length, entries: agendaEntries(byDay.get(day)!, day) })), [days, byDay]);
  /** The days drawn so far, from the list's first: more as its end nears. */
  const [drawn, setDrawn] = useState({ from: days[0], rows: ROWS_AT_ONCE });
  const budget = drawn.from === days[0] ? drawn.rows : ROWS_AT_ONCE;
  const more = (): void => setDrawn({ from: days[0], rows: budget + ROWS_AT_ONCE });
  let rows = 0;
  const upTo = shown.findIndex((d) => (rows += d.entries.length) > budget);
  const visible = upTo < 0 ? shown : shown.slice(0, Math.max(1, upTo + 1));
  const end = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const hasMore = visible.length < shown.length;
  // Near the list's end, in whatever box scrolls it (the page, or a pane), the next days are drawn.
  useEffect(() => {
    const el = end.current;
    if (!hasMore || !el || typeof IntersectionObserver === "undefined") return undefined;
    const seen = new IntersectionObserver((at) => at.some((e) => e.isIntersecting) && setDrawn({ from: days[0], rows: budget + ROWS_AT_ONCE }), { root: scrollerOf(el), rootMargin: "800px 0px" });
    seen.observe(el);
    return () => seen.disconnect();
  }, [hasMore, budget, days]);
  /** Later days pressed: the focus goes to the first row it drew, not to the page as the button goes. */
  const nextRow = useRef<string | null>(null);
  const later = (): void => {
    nextRow.current = shown[visible.length]?.entries[0]?.key ?? null;
    more();
  };
  useEffect(() => {
    if (!nextRow.current) return;
    focusRow(list.current, nextRow.current);
    nextRow.current = null;
  });
  /** Days whose folded runs the owner opened. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const open = useRef(onOpen);
  open.current = onOpen;
  const press = useCallback((item: CalendarItem) => open.current(item), []);
  const unfold = useCallback((key: string, first: string | undefined) => {
    setOpened((was) => new Set(was).add(key));
    // The fold's row goes: the focus goes to the first row it held.
    if (first) requestAnimationFrame(() => focusRow(list.current, first));
  }, []);

  const holds = (entry: AgendaEntry): Pick<AgendaRowProps, "onHold" | "held"> => (held && entry.kind !== "more" ? { onHold: held.onHold, held: held.held === firstOf(entry).id } : held ? { held: false } : {});

  if (loading && shown.length === 0) return <EmptyState loading variant="inline" />;
  if (shown.length === 0) return <EmptyState variant="inline">Nothing on these days.</EmptyState>;
  return (
    <div ref={list} className="cal-agenda">
      {visible.map(({ day, count, entries }) => (
        <RowGroup key={day} title={day === today ? `Today, ${dayWords(day)}` : dayWords(day, held ? "short" : "long")} count={count} label={dayWords(day, "long")}>
          {entries.flatMap((entry) =>
            entry.kind === "more" && opened.has(entry.key)
              ? entry.entries.map((e) => <AgendaRow key={e.key} entry={e} day={day} zone={zone} onOpen={press} onUnfold={unfold} {...holds(e)} />)
              : [<AgendaRow key={entry.key} entry={entry} day={day} zone={zone} onOpen={press} onUnfold={unfold} {...holds(entry)} />],
          )}
        </RowGroup>
      ))}
      {hasMore && (
        <div ref={end} className="cal-agenda-end">
          <button type="button" className="btn btn--sm" onClick={later}>
            Later days
          </button>
        </div>
      )}
    </div>
  );
}

/** The box an element scrolls in: its nearest ancestor that scrolls, or none for the window. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if ((overflowY === "auto" || overflowY === "scroll") && at.scrollHeight > at.clientHeight) return at;
  }
  return null;
}

/** A row of the list by its id, found among the list's own rows (an id may hold any character). */
function focusRow(list: HTMLElement | null, id: string): void {
  const row = [...(list?.querySelectorAll<HTMLElement>("[data-row-id]") ?? [])].find((el) => el.dataset.rowId === id);
  row?.querySelector<HTMLElement>("[data-row-main]")?.focus();
}

interface AgendaRowProps {
  entry: AgendaEntry;
  day: Day;
  zone: string;
  onOpen: (item: CalendarItem) => void;
  onUnfold: (key: string, first: string | undefined) => void;
  /** On a phone, whether its menu is open; absent at a desk. */
  held?: boolean;
  onHold?: HeldMenu["onHold"];
}

/** The item a row stands for: a day's runs of one schedule are its first's. */
const firstOf = (entry: Exclude<AgendaEntry, { kind: "more" }>): CalendarItem => (entry.kind === "item" ? entry.item : entry.items[0]!);

/** One row of the list: an item, a schedule's runs that day, or the day's other runs folded. */
const AgendaRow = memo(function AgendaRow({ entry, day, zone, onOpen, onUnfold, held, onHold }: AgendaRowProps): ReactElement {
  if (entry.kind === "more") {
    const runs = entry.entries.reduce((n, e) => n + (e.kind === "runs" ? e.items.length : 1), 0);
    const words = `${runs} more ${runs === 1 ? "run" : "runs"}`;
    return (
      <Row
        id={entry.key}
        className="cal-agenda-row cal-agenda-row--more"
        label={`${words} of ${entry.entries.length} ${entry.entries.length === 1 ? "schedule" : "schedules"}: show them`}
        bareLead
        lead={<span className="cal-agenda-when" />}
        title={words}
        meta={[`${entry.entries.length} ${entry.entries.length === 1 ? "schedule" : "schedules"}`]}
        onOpen={() => onUnfold(entry.key, entry.entries[0]?.key)}
      />
    );
  }
  const item = firstOf(entry);
  const phone = held !== undefined;
  const state = entry.kind === "item" ? runState(item) : worstState(entry.items);
  return (
    <Row
      id={entry.key}
      className={itemClass(item, "cal-agenda-row")}
      label={entry.kind === "item" ? itemLabel(item, zone) : `${itemLabel(item, zone)}, ${entry.items.length} runs that day`}
      bareLead
      lead={<span className="cal-agenda-when">{startWords(item, day, zone)}</span>}
      title={
        <>
          <span className="cal-agenda-title">
            {phone && item.blob ? (namesItsBlob(item) ? slugWords(item.blob) : item.title) : <ItemTitle item={item} />}
          </span>
          {/* The card's anchor: the whole row under the pointer, inside its button so a press is the row's and keyboard focus on the row opens it. */}
          <ItemHover item={item} zone={zone}>
            <span className="cal-agenda-hover" aria-hidden="true" />
          </ItemHover>
        </>
      }
      meta={entry.kind === "item" ? metaOf(item, zone, phone) : runsMeta(entry.items, day, zone)}
      {...(state ? { status: <StatusPill state={state} /> } : {})}
      {...(onHold ? { onHold: (_: string, at: { x: number; y: number }) => onHold(item.id, at), held: held ?? false } : {})}
      onOpen={() => onOpen(item)}
    />
  );
}, sameRow);

/** A row is drawn again only when its entry holds other items (a poll that changed nothing keeps every item as it was). */
function sameRow(a: AgendaRowProps, b: AgendaRowProps): boolean {
  return a.day === b.day && a.zone === b.zone && a.onOpen === b.onOpen && a.onUnfold === b.onUnfold && a.held === b.held && sameEntry(a.entry, b.entry);
}
function sameEntry(a: AgendaEntry, b: AgendaEntry): boolean {
  if (a.kind !== b.kind || a.key !== b.key) return false;
  if (a.kind === "item") return a.item === (b as typeof a).item;
  const [x, y] = a.kind === "runs" ? [a.items, (b as typeof a).items] : [a.entries, (b as typeof a).entries];
  return x.length === y.length && x.every((v, i) => (a.kind === "runs" ? v === y[i] : sameEntry(v as AgendaEntry, y[i] as AgendaEntry)));
}

/** The worst of a schedule's runs that day, as its row's one state. */
function worstState(items: readonly CalendarItem[]): State | undefined {
  const states = items.map(runState).filter((s): s is State => s !== undefined);
  const rank = (s: State): number => (["failed", "partial", "running"] as State[]).indexOf(s);
  return states.sort((x, y) => (rank(x) < 0 ? 99 : rank(x)) - (rank(y) < 0 ? 99 : rank(y)))[0];
}

/** A schedule's runs that day: where from, and how many from when to when. */
function runsMeta(items: readonly CalendarItem[], day: Day, zone: string): ReactNode[] {
  const first = startWords(items[0]!, day, zone);
  const last = clockOf(Date.parse(items[items.length - 1]!.start), zone);
  return [
    <span key="from" className="cal-agenda-from">
      <SourceDot source="cron" />
      {sourceWords(items[0]!)}
    </span>,
    `${items.length} runs, ${first} to ${last}`,
  ];
}

/** The lead: when it starts on this day; on a later day of a timed one, when it ends there ("Until 1:00 AM"); All day for one that fills the day. */
function startWords(item: CalendarItem, day: Day, zone: string): string {
  if (item.allDay || isFold(item)) return "All day";
  const { first, last } = daysOf(item, zone);
  if (first === day) return clockOf(Date.parse(item.start), zone);
  return last === day && item.end ? `Until ${clockOf(Date.parse(item.end), zone)}` : "All day";
}

/** Whether it lasts, rather than being a moment or one day: its span is worth a line. */
function lasts(item: CalendarItem, zone: string): boolean {
  const { first, last } = daysOf(item, zone);
  if (item.allDay) return first !== last;
  if (!item.end) return false;
  const start = Date.parse(item.start);
  const end = Date.parse(item.end);
  return end > start && (first !== last || clockOf(end, zone) !== clockOf(start, zone));
}

/** How long, in the fewest words: "30 min", "1 h", "1 h 30 min"; over more than a day its days are said. */
function lengthWords(item: CalendarItem, zone: string): string {
  const { first, last } = daysOf(item, zone);
  const minutes = item.end ? Math.round((Date.parse(item.end) - Date.parse(item.start)) / 60_000) : 0;
  if (item.allDay || first !== last || minutes < 1) return whenWords(item, zone);
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(" ");
}

/** The line under the title: where it is from (its dot), how long, then a run's error, a task's list, an event's repeat and place. */
function metaOf(item: CalendarItem, zone: string, phone: boolean): ReactNode[] {
  const from = (
    <span className="cal-agenda-from">
      <SourceDot source={item.source} color={item.color} />
      {sourceWords(item)}
    </span>
  );
  const span = lasts(item, zone) ? (phone ? lengthWords(item, zone) : whenWords(item, zone)) : "";
  const words = isFold(item)
    ? [foldWords(item)]
    : item.source === "task"
      ? [kindWords(item), item.list ?? ""]
      : item.source === "cron"
        ? [item.state === "scheduled" ? "Scheduled" : "", phone && item.blob && !namesItsBlob(item) ? slugWords(item.blob) : "", runError(item) ?? ""]
        : [item.cancelled ? "Cancelled" : "", item.kind !== "event" ? kindWords(item) : "", item.recurrence ? repeatSummary(item.recurrence) : "", item.location ?? ""];
  return [from, span, ...words].filter((w) => w !== "");
}
