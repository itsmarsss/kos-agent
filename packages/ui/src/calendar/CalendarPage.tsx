import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { ChevronLeft, ChevronRight, Chips, ColumnsIcon, DetailsCard, EmptyState, FilterBar, heldItems, IconButton, ListIcon, MonthPicker, PageBar, RetryIcon, sheetOpen, StatusChip, toast, useDetailsClose, useHeldMenu, useWindowMode, When, WeekStrip, SourceDot, type ListToggles } from "@kos/kit";
import { errorWords } from "@kos/shared";
import { FIRST_DAY, LAST_DAY, daysBetween, shownRuns, todayIn, wallOf, type CalendarAccountStatus, type CalendarFeed, type CalendarItem, type Day } from "@kos/shared/calendar";

import { api, HttpError, type CalendarScope, type LocalEventFields } from "../api.js";
import { ConfirmRow } from "../kit.js";
import { goTo } from "../navhistory.js";
import { isLooseKey } from "../shortcuts.js";
import { AgendaList } from "./AgendaList.js";
import { noteCalendarOn } from "./enabled.js";
import { seriesFields, sameTimes, shifted, timesFields, timesOf, type Times } from "./edit.js";
import { EventSheet, plainFields, type Draft, type EventSheetOpen } from "./EventSheet.js";
import { accountLink, isHidden, isRepeating, itemHref, legendOf, SOURCES, targetOf } from "./items.js";
import { shiftRule } from "./repeat.js";
import { ItemSheet } from "./ItemSheet.js";
import { MonthGrid } from "./MonthGrid.js";
import { MoveDialog, type PendingMove } from "./MoveDialog.js";
import { QuickCreate, type QuickDraft } from "./QuickCreate.js";
import { dueOf, movedItem } from "./drag.js";
import { isNarrow, SMALL_PX, useNarrow } from "./narrow.js";
import { rangeOf, readPlace, shortTitleOf, stepAnchor, titleOf, VIEWS, type CalView } from "./range.js";
import { ScopeDialog, type ScopeAct } from "./ScopeDialog.js";
import { TimeGrid, type Change } from "./TimeGrid.js";

/**
 * Everything dated in KOS on one calendar: KOS's own events, deadlines and
 * reminders, each connected account's calendars (read only), schedules' runs to
 * come and past with how each went, and tasks with a due date
 * (docs/calendar.md). A day or a week as hours, a month, or a list; the
 * owner's own zone whatever the browser's. KOS's own events are made,
 * changed, dragged and deleted here; the rest open where they live.
 */

const VIEW_WORDS: Record<CalView, string> = { day: "Day", week: "Week", month: "Month", agenda: "List" };
/** How often the shown range is read again from KOS's cache while the page is looked at. */
const POLL_MS = 60_000;
const HIDDEN_KEY = "kos.calendar.hidden";
const EVERY_RUN_KEY = "kos.calendar.everyRun";
const FALLBACK_REMINDERS = [10];

/** The owner's zone as last read, so a page opened again starts on their day before the first answer. */
let knownZone: string | null = null;
const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** A legend's key as kept: a source of KOS's own, or a connected account's id. */
const isLegendKey = (s: unknown): s is string => typeof s === "string" && (SOURCES.some((x) => x.id === s) || /^acc_[0-9a-f]{10}$/.test(s));

function readHidden(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(raw) ? raw.filter(isLegendKey) : []);
  } catch {
    return new Set();
  }
}

function readEveryRun(): boolean {
  try {
    return localStorage.getItem(EVERY_RUN_KEY) === "1";
  } catch {
    return false;
  }
}

/** A view's name on its chip: on a phone the week is three days and says so. */
const viewWords = (view: CalView, narrow: boolean): string => (view === "week" && narrow ? "3 days" : VIEW_WORDS[view]);
/** What an arrow steps by, for its name: a phone's list a week, as its week strip shows. */
const stepWords = (view: CalView, narrow: boolean): string => (view === "agenda" && narrow ? "week" : viewWords(view, narrow).toLowerCase());
/** The filter row's toggle for past runs that went well, beside the layers. */
const DONE_RUNS = "done-runs";

/** The title's card: a month to go to any day in, shut once one is picked. */
function MonthJump({ at, today, onPick }: { at: Day; today: Day; onPick: (day: Day) => void }): ReactElement {
  const close = useDetailsClose();
  return (
    <MonthPicker
      value={at}
      today={today}
      min={FIRST_DAY}
      max={LAST_DAY}
      onPick={(day) => {
        onPick(day);
        close();
      }}
    />
  );
}

export function CalendarPage({ onOpenRun }: { onOpenRun: (runId: number) => void }): ReactElement {
  const initial = useMemo(() => readPlace(window.location.hash), []);
  const [view, setView] = useState<CalView>(initial.view ?? (isNarrow() ? "agenda" : "week"));
  /** The day the view is on; null follows today. */
  const [anchor, setAnchor] = useState<Day | null>(initial.date ?? null);
  const [zone, setZone] = useState(() => knownZone ?? browserZone());
  const [now, setNow] = useState(() => Date.now());
  const today = todayIn(zone, now);
  const at = anchor ?? today;
  const narrow = useNarrow();
  const small = useNarrow(SMALL_PX);
  const between = useWindowMode() === "sheet";
  const range = useMemo(() => rangeOf(view, at, narrow), [view, at, narrow]);
  const [feed, setFeed] = useState<CalendarFeed | null>(null);
  const [loading, setLoading] = useState(true);
  const [off, setOff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  const [hidden, setHidden] = useState<Set<string>>(readHidden);
  /** Past runs that went well too; off, they are left out (shared/src/calendar/runs.ts). */
  const [everyRun, setEveryRun] = useState(readEveryRun);
  const [defaults, setDefaults] = useState<number[]>(FALLBACK_REMINDERS);
  const [editing, setEditing] = useState<EventSheetOpen | null>(null);
  const [viewing, setViewing] = useState<CalendarItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ item: CalendarItem; act: ScopeAct; go: (scope: CalendarScope) => void } | null>(null);
  /** A drag let go, drawn where it would go until the owner says Move or Cancel. */
  const [pending, setPending] = useState<PendingMove | null>(null);
  /** A new event swept out or pressed on, its title asked beside its block. */
  const [quick, setQuick] = useState<QuickDraft | null>(null);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  /** On a phone, the layers' row under the bar, asked for from its menu. */
  const [layersShown, setLayersShown] = useState(false);
  /** Read just now: Read again rests a moment, so a few presses are not a few reads of every account. */
  const [resting, setResting] = useState(false);
  const shown = useRef(range);
  shown.current = range;

  // The address says which view and day, so it can be kept and sent; the day only once one is picked.
  useEffect(() => {
    const href = `#/calendar?view=${view}${anchor ? `&date=${anchor}` : ""}`;
    if (window.location.hash !== href && window.location.hash.startsWith("#/calendar")) history.replaceState(null, "", href);
  }, [view, anchor]);
  // A link to another day while the page is open (Home's strip, a chat) moves it there.
  useEffect(() => {
    const onHash = (): void => {
      const place = readPlace(window.location.hash);
      if (place.view) setView(place.view);
      if (place.date) setAnchor(place.date);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  // The now line and "today" move with the clock.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden]));
      localStorage.setItem(EVERY_RUN_KEY, everyRun ? "1" : "0");
    } catch {
      // Remembered for this visit only.
    }
  }, [hidden, everyRun]);
  useEffect(() => {
    void api
      .calendarSettings()
      .then((s) => setDefaults(s.defaultReminders))
      .catch(() => undefined);
  }, []);

  /** An answer for the range it was asked for, dropped when the page has moved on since. */
  const apply = useCallback((f: CalendarFeed, asked: string): void => {
    if (asked !== keyOf(shown.current)) return;
    knownZone = f.timezone;
    setZone(f.timezone);
    setFeed((was) => steady(was, f));
    setOff(false);
    setError(null);
    noteCalendarOn(true);
  }, []);
  const failed = useCallback((err: unknown): void => {
    if (err instanceof DOMException && err.name === "AbortError") return;
    if (err instanceof HttpError && err.status === 409) {
      setOff(true);
      noteCalendarOn(false);
      return;
    }
    setError(errorWords(err instanceof Error ? err.message : String(err)));
  }, []);

  // The range from KOS's cache at once, then again once the accounts have been read for it (at most 20 s).
  useEffect(() => {
    const ctrl = new AbortController();
    const asked = keyOf(range);
    setLoading(true);
    void api
      .calendar({ from: range.from, to: range.to, cached: true }, ctrl.signal)
      .then((f) => apply(f, asked), failed)
      .then(() => (ctrl.signal.aborted ? undefined : api.calendar({ from: range.from, to: range.to }, ctrl.signal).then((f) => apply(f, asked), failed)))
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [range.from, range.to, reads, apply, failed]);
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "hidden") return;
      const r = shown.current;
      void api.calendar({ from: r.from, to: r.to, cached: true }).then((f) => apply(f, keyOf(r)), () => undefined);
    }, POLL_MS);
    return () => clearInterval(t);
  }, [apply]);
  const reload = (): void => setReads((n) => n + 1);

  const items = useMemo(() => {
    const shown = shownRuns((feed?.items ?? []).filter((i) => !isHidden(i, hidden)), { everyRun });
    return pending ? shown.map((i) => (i.id === pending.item.id ? movedItem(i, pending.was, pending.now, zone) : i)) : shown;
  }, [feed, hidden, everyRun, pending, zone]);

  const go = (view: CalView, day: Day | null): void => {
    setView(view);
    setAnchor(day === today ? null : day);
  };
  const step = (dir: -1 | 1): void => go(view, stepAnchor(view, at, dir, narrow));
  const openItem = (item: CalendarItem): void => {
    setSheetError(null);
    if (item.editable) setEditing({ item });
    else setViewing(item);
  };
  const create = (times: Times): void => {
    setSheetError(null);
    setEditing({ at: times });
  };

  /** Where New event starts: the next half hour today, nine on another day. */
  const newAt = (): Times => {
    const start = at === today ? Math.min(23 * 60, Math.ceil(wallOf(now, zone).minutes / 30) * 30) : 9 * 60;
    return { allDay: false, startDay: at, startMin: start, endDay: at, endMin: start + 60 };
  };

  /** Asks which occurrences first when the item repeats; `act` runs with the answer, or with none for a single event. */
  const withScope = (item: CalendarItem, kind: ScopeAct, act: (scope?: CalendarScope) => Promise<void>): void => {
    if (!isRepeating(item)) {
      void act();
      return;
    }
    setAsk({
      item,
      act: kind,
      go: (scope) => {
        setAsk(null);
        void act(scope);
      },
    });
  };
  const timesFor = async (item: CalendarItem, scope: CalendarScope | undefined, was: Times, now: Times, kind: Draft["kind"]): Promise<LocalEventFields> => {
    if (scope !== "all") return timesFields(now, kind, zone);
    const { event } = await api.calendarEvent(item.eventId ?? item.id);
    return seriesFields(was, now, event, kind, zone);
  };

  const save = (draft: Draft, was: Draft | null): void => {
    const run = async (send: () => Promise<unknown>, said: string): Promise<void> => {
      setSaving(true);
      setSheetError(null);
      try {
        await send();
        setEditing(null);
        toast.success(said);
        reload();
      } catch (err) {
        setSheetError(errorWords(err instanceof Error ? err.message : String(err)));
      } finally {
        setSaving(false);
      }
    };
    if (!editing || !("item" in editing) || !was) {
      void run(() => api.calendarCreate({ ...plainFields(draft, null), ...timesFields(draft.times, draft.kind, zone) }), `Added “${draft.title.trim()}”`);
      return;
    }
    const item = editing.item;
    const plain = plainFields(draft, was);
    const timesMoved = !sameTimes(draft.times, was.times) || draft.kind !== was.kind;
    const act = (scope?: CalendarScope): Promise<void> =>
      run(async () => {
        const fields = { ...plain, ...(timesMoved ? await timesFor(item, scope, was.times, draft.times, draft.kind) : {}) };
        const target = targetOf(item, scope);
        return api.calendarUpdate(target.id, fields, { ...(target.scope ? { scope: target.scope } : {}), ...(target.occurrence ? { occurrence: target.occurrence } : {}) });
      }, `Saved “${draft.title.trim()}”`);
    // A new rule is the series': there is no "this one" of how it repeats.
    if ("recurrence" in plain && isRepeating(item)) void act("all");
    else withScope(item, "change", act);
  };

  const remove = (item: CalendarItem): void => {
    withScope(item, "delete", async (scope) => {
      setSaving(true);
      try {
        const target = targetOf(item, scope);
        await api.calendarRemove(target.id, { ...(target.scope ? { scope: target.scope } : {}), ...(target.occurrence ? { occurrence: target.occurrence } : {}) });
        setEditing(null);
        toast.success(`Deleted “${item.title}”`);
        reload();
      } catch (err) {
        // Asked from a row's long press, no sheet is open to say it in.
        const words = errorWords(err instanceof Error ? err.message : String(err));
        if (editing) setSheetError(words);
        else toast.error(words);
      } finally {
        setSaving(false);
      }
    });
  };

  /** What a long press on a phone's list row offers: what its sheet does, a KOS event's Delete last. */
  const held = useHeldMenu((id) => {
    const item = items.find((i) => i.id === id);
    if (!item) return undefined;
    const { runId } = item;
    const href = itemHref(item);
    const link = accountLink(item);
    return {
      label: item.title,
      items: heldItems(
        [
          { label: "Open", act: () => openItem(item) },
          runId !== undefined && { label: "Open run", act: () => onOpenRun(runId) },
          href !== undefined && { label: item.source === "task" ? "Open list" : "Open schedule", act: () => goTo(href) },
          link && { label: link.words, act: () => void window.open(link.href, "_blank", "noopener,noreferrer") },
        ],
        // One of a repeating event's asks which in its own dialog.
        { danger: [item.editable && isRepeating(item) && { label: "Delete…", act: () => remove(item) }] },
      ),
      rows: item.editable && !isRepeating(item) ? <ConfirmRow label="Delete" text={`Delete “${item.title}” from the calendar?`} confirmLabel="Delete" onConfirm={() => remove(item)} /> : null,
    };
  });

  /** A drag let go: drawn where it would go, and asked about first (MoveDialog). */
  const change = (item: CalendarItem, mode: Change, delta: number): void => {
    const was = timesOf(item, zone);
    setPending({ item, mode, was, now: shifted(was, mode, delta) });
  };
  /** A repeating event's rule if all of it moves as the pending drag would, or null when its rule cannot say that. */
  const seriesRule = pending && isRepeating(pending.item) && pending.item.recurrence ? shiftRule(pending.item.recurrence, daysBetween(pending.was.startDay, pending.now.startDay)) : undefined;

  /** The owner said Move: sent to KOS (a task's due, or a KOS event for the occurrences asked), drawn there meanwhile. */
  const confirmMove = (scope?: CalendarScope): void => {
    const p = pending;
    if (!p) return;
    const rule = seriesRule;
    setPending(null);
    const { item, mode, was, now } = p;
    // Drawn where it was let go while KOS is asked; the next read puts every occurrence right.
    setFeed((f) => f && { ...f, items: f.items.map((i) => (i.id === item.id ? movedItem(i, was, now, zone) : i)) });
    void (async () => {
      try {
        if (item.source === "task") await api.calendarTaskDue(item.id, dueOf(now));
        else {
          const kind = item.kind === "deadline" || item.kind === "reminder" ? item.kind : "event";
          const fields = await timesFor(item, scope, was, now, kind);
          // All of a series moved by days: the weekdays, month days and date its rule names move with it.
          if (scope === "all" && rule && rule !== item.recurrence) fields.recurrence = rule;
          const target = targetOf(item, scope);
          await api.calendarUpdate(target.id, fields, { ...(target.scope ? { scope: target.scope } : {}), ...(target.occurrence ? { occurrence: target.occurrence } : {}) });
        }
        toast.success(`${mode === "move" ? "Moved" : "Changed"} “${item.title}”`);
      } catch (err) {
        toast.error(err);
      }
      reload();
    })();
  };

  /** A quick create's title saved: a KOS event at the times swept, with the default reminder. */
  const quickSave = (title: string): void => {
    const q = quick;
    if (!q) return;
    setSaving(true);
    setQuickError(null);
    void api
      .calendarCreate({ title, ...timesFields(q.times, "event", zone) })
      .then(() => {
        setQuick(null);
        toast.success(`Added “${title}”`);
        reload();
      })
      .catch((err: unknown) => setQuickError(errorWords(err instanceof Error ? err.message : String(err))))
      .finally(() => setSaving(false));
  };
  const openQuick = (draft: QuickDraft): void => {
    setQuickError(null);
    setQuick(draft);
  };

  const refreshAccounts = (): void => {
    setRefreshing(true);
    void api
      .calendarRefresh({ from: range.from, to: range.to })
      .then(() => reload())
      .catch((err: unknown) => toast.error(err))
      .finally(() => {
        setRefreshing(false);
        setResting(true);
      });
  };
  useEffect(() => {
    if (!resting) return undefined;
    const t = setTimeout(() => setResting(false), REFRESH_REST_MS);
    return () => clearTimeout(t);
  }, [resting]);

  // The page's keys, as a calendar's usually are: t today, j and k on and back, d w m a the views, c a new event.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // Not while typing (an IME's too), nor inside a dialog or a menu (the title's month, an account's card): their keys are theirs.
      if (e.defaultPrevented || e.isComposing || !isLooseKey(e) || sheetOpen() || e.shiftKey) return;
      if (e.target instanceof Element && e.target.closest('[role="dialog"], [role="menu"]')) return;
      const views: Record<string, CalView> = { d: "day", w: "week", m: "month", a: "agenda" };
      const k = e.key.toLowerCase();
      if (k === "t") go(view, today);
      else if (k === "j" || k === "n") step(1);
      else if (k === "k" || k === "p") step(-1);
      else if (views[k]) setView(views[k]);
      else if (k === "c") create(newAt());
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (off) {
    return (
      <section className="cal-page">
        <PageBar title="Calendar" />
        <EmptyState
          title="The calendar is switched off"
          action={
            <a className="btn btn--sm" href="#/settings/extensions/modules">
              Switch it on
            </a>
          }
        />
      </section>
    );
  }

  const toggle = (key: string): void =>
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const legend = legendOf(feed);
  const notice = accountNotice(feed);
  /** An account's state a phone says in the page. */
  const told = notice?.kind === "trouble" || notice?.kind === "withheld";
  const layerToggles: ListToggles = {
    label: "What is shown",
    onToggle: (key) => (key === DONE_RUNS ? setEveryRun((v) => !v) : toggle(key)),
    options: [
      ...legend.map((s) => ({
        id: s.key,
        on: !hidden.has(s.key),
        ...(s.hint ? { title: s.hint } : {}),
        label: (
          <>
            <SourceDot source={s.source} color={s.color} />
            {capped(s.label)}
          </>
        ),
      })),
      { id: DONE_RUNS, label: "Done runs", on: everyRun, disabled: hidden.has("cron"), title: "Past runs that went well; failed ones are always shown" },
    ],
  };
  /** The other of a phone's two views, one tap away in its bar: the list and three days. */
  const phoneOther: CalView = view === "agenda" ? "week" : "agenda";

  return (
    <section className="cal-page" data-view={view}>
      <PageBar
        className="cal-bar-head"
        // Below a wide desk the bar keeps the span whole: Calendar is the sidebar's, so its crumb goes.
        {...(between ? {} : { crumbs: [{ label: "Calendar", href: "#/calendar" }] })}
        // The smallest phones have no room for three days' span: the first says it.
        title={narrow ? shortTitleOf(small && view === "week" ? "day" : view, at, narrow) : titleOf(view, at, narrow)}
        // The span's title opens a month to go to any day in.
        details={{ children: <MonthJump at={at} today={today} onPick={(day) => go(view, day)} /> }}
        beside={
          <>
            <span className="sr-only" aria-live="polite">
              {titleOf(view, at, narrow)}
            </span>
            {!narrow && (
              <button type="button" className="btn btn--sm page-bar-wide" onClick={() => go(view, today)} disabled={at === today && anchor === null}>
                Today
              </button>
            )}
            <IconButton label={`Previous ${stepWords(view, narrow)}`} onClick={() => step(-1)} disabled={stepAnchor(view, at, -1, narrow) === at}>
              <ChevronLeft title="" />
            </IconButton>
            <IconButton label={`Next ${stepWords(view, narrow)}`} onClick={() => step(1)} disabled={stepAnchor(view, at, 1, narrow) === at}>
              <ChevronRight title="" />
            </IconButton>
          </>
        }
        // A narrow bar has room for the span or Today, not both: Today, the views and New event join the menu there; a phone's has the layers too.
        menu={[
          { label: "Today", act: () => go(view, today), narrow: !narrow, disabled: at === today && anchor === null },
          ...VIEWS.map((v, i) => ({ label: viewWords(v, narrow), act: () => setView(v), checked: v === view, narrow: !narrow, divided: i === 0 })),
          ...(narrow
            ? [
                { label: layersShown ? "Hide the layers" : "Show the layers", act: () => setLayersShown((v) => !v), divided: true },
                ...(notice?.kind === "fine" || notice?.kind === "trouble" ? [{ label: "Read your accounts again", act: refreshAccounts, disabled: refreshing || resting, divided: true }] : []),
                ...(notice?.kind === "none" ? [{ label: "Connect a calendar", act: () => goTo("#/settings/connections/accounts"), divided: true }] : []),
              ]
            : []),
          { label: "New event", act: () => create(newAt()), narrow: !narrow, divided: true },
        ]}
        actions={
          narrow ? (
            <IconButton className="cal-view-switch" label={`Show ${viewWords(phoneOther, narrow).toLowerCase()}`} onClick={() => setView(phoneOther)}>
              {phoneOther === "agenda" ? <ListIcon /> : <ColumnsIcon />}
            </IconButton>
          ) : (
            <span className="page-bar-wide">
              <Chips label="View" small options={VIEWS.map((v) => [v, viewWords(v, narrow)] as const)} selected={view} onChoose={(v) => setView(v)} />
            </span>
          )
        }
        primary={
          !narrow && (
            <button type="button" className="btn btn--primary btn--sm page-bar-wide" onClick={() => create(newAt())}>
              New event
            </button>
          )
        }
      />
      {/* A phone keeps the layers, and connecting a first account, behind the bar's menu: its row under the bar is the layers once asked for, or an account that asks for the owner. */}
      {(!narrow || layersShown || told) && (
        <FilterBar
          {...(!narrow || layersShown ? { toggles: layerToggles } : {})}
          {...(notice && (!narrow || told) ? { tail: <AccountState notice={notice} refreshing={refreshing} resting={resting} onRefresh={refreshAccounts} /> } : {})}
        />
      )}
      {error && (
        <p className="ops-alert ops-alert--err" role="alert">
          {error}
        </p>
      )}
      <SourceTrouble feed={feed} />
      {narrow && view === "agenda" && <WeekStrip at={at} today={today} onPick={(day) => go(view, day)} />}
      <div className={`cal-view cal-view--${view}${loading ? " is-loading" : ""}`} aria-busy={loading}>
        {(view === "day" || view === "week") && (
          <TimeGrid
            days={range.days}
            items={items}
            zone={zone}
            now={now}
            onOpen={openItem}
            onCreate={(day, from, to, at) => openQuick({ times: { allDay: false, startDay: day, startMin: from, endDay: day, endMin: to }, at })}
            ghost={quick && !quick.times.allDay ? { day: quick.times.startDay, from: quick.times.startMin, to: quick.times.endMin } : null}
            onDay={(day) => go("day", day)}
            onChange={change}
          />
        )}
        {view === "month" && (
          <MonthGrid
            days={range.days}
            month={at.slice(0, 7)}
            items={items}
            zone={zone}
            today={today}
            onOpen={openItem}
            onDay={(day) => go("day", day)}
            onCreate={(first, last, at) => openQuick({ times: { allDay: true, startDay: first, startMin: 9 * 60, endDay: last, endMin: 10 * 60 }, at })}
            onMove={(item, delta) => change(item, "move", delta)}
            ghost={quick?.times.allDay ? { first: quick.times.startDay, last: quick.times.endDay } : null}
          />
        )}
        {view === "agenda" && <AgendaList days={range.days} items={items} zone={zone} today={today} loading={loading && !feed} onOpen={openItem} {...(narrow ? { held } : {})} />}
        {held.menu}
      </div>
      <EventSheet open={editing} zone={zone} defaults={defaults} busy={saving} error={sheetError} onClose={() => setEditing(null)} onSave={save} onDelete={() => editing && "item" in editing && remove(editing.item)} />
      <ItemSheet
        item={viewing}
        zone={zone}
        onClose={() => setViewing(null)}
        onOpenRun={(runId) => {
          setViewing(null);
          onOpenRun(runId);
        }}
      />
      <MoveDialog pending={pending} zone={zone} allowAll={seriesRule !== null} onMove={confirmMove} onCancel={() => setPending(null)} />
      <QuickCreate
        draft={quick}
        zone={zone}
        busy={saving}
        error={quickError}
        onSave={quickSave}
        onMore={(title) => {
          const q = quick;
          setQuick(null);
          if (q) {
            setSheetError(null);
            setEditing({ at: q.times, ...(title ? { title } : {}) });
          }
        }}
        onCancel={() => setQuick(null)}
      />
      <ScopeDialog item={ask?.item ?? null} act={ask?.act ?? "change"} onChoose={(scope) => ask?.go(scope)} onCancel={() => setAsk(null)} />
    </section>
  );
}

const keyOf = (range: { from: Day; to: Day }): string => `${range.from}/${range.to}`;

/**
 * A feed read again, keeping each item that did not change as the same
 * object, and the whole feed when nothing did: a poll every minute then
 * draws nothing again (the list's rows are drawn again only for items that
 * changed).
 */
export function steady(was: CalendarFeed | null, next: CalendarFeed): CalendarFeed {
  if (!was) return next;
  const old = new Map(was.items.map((i) => [i.id, i]));
  let same = was.items.length === next.items.length;
  const items = next.items.map((item, at) => {
    const before = old.get(item.id);
    if (before && JSON.stringify(before) === JSON.stringify(item)) {
      if (was.items[at] !== before) same = false;
      return before;
    }
    same = false;
    return item;
  });
  const { items: _w, ...wasRest } = was;
  const { items: _n, ...nextRest } = next;
  if (same && JSON.stringify(wasRest) === JSON.stringify(nextRest)) return was;
  return { ...next, items };
}

/** How the connected accounts' calendars stand, as the filter row says it: none to read, withheld from this chat, one or more that need a look, or all read. */
export type AccountNotice =
  | { kind: "withheld" }
  | { kind: "none" }
  | { kind: "trouble"; accounts: [string, CalendarAccountStatus][]; fine: [string, CalendarAccountStatus][] }
  | { kind: "fine"; accounts: [string, CalendarAccountStatus][]; oldest: number | null };

export function accountNotice(feed: CalendarFeed | null): AccountNotice | null {
  if (!feed) return null;
  const accounts = Object.entries(feed.accounts ?? {});
  const summed = [feed.sources.google, feed.sources.microsoft].filter((s) => s !== undefined);
  if (summed.length === 0 && accounts.length === 0) return null;
  if (summed.some((s) => s.withheld)) return { kind: "withheld" };
  if (accounts.length === 0) return { kind: "none" };
  const fine = accounts.filter(([, a]) => a.ok && !a.stale);
  if (fine.length < accounts.length) return { kind: "trouble", accounts: accounts.filter(([, a]) => !a.ok || a.stale), fine };
  const oldest = fine.map(([, a]) => (a.fetchedAt ? Date.parse(a.fetchedAt) : null)).reduce<number | null>((m, t) => (t === null ? m : m === null ? t : Math.min(m, t)), null);
  return { kind: "fine", accounts, oldest };
}

/** An account's name on the chip, cut so a long label cannot push the row past the window. */
const LABEL_CAP = 32;
/** How long Read again rests after a read. */
const REFRESH_REST_MS = 10_000;
/** A provider's error, cut where it would fill the card. */
const ERROR_CAP = 200;
const capped = (words: string, cap = LABEL_CAP): string => (words.length > cap ? `${words.slice(0, cap - 1).trimEnd()}…` : words);

/** What one account in trouble asks, in a chip's few words: "School needs a sign-in". */
function troubleWords(a: CalendarAccountStatus): string {
  if (a.signIn) return `${capped(accountWords(a))} needs a sign-in`;
  return a.ok ? `${capped(a.label)} may be out of date` : `${capped(a.label)} could not be read`;
}

/**
 * The accounts at the filter row's tail. None connected is a warn chip and
 * where to connect one; withheld from this chat, a quiet line; all read, when
 * and Read again; one or more in trouble, a warn chip naming the account
 * (or how many) that opens a card with each one's state, why, and Read
 * again. Every word of it is text: an account's label and error are the
 * owner's and the provider's, never a link or markup, and never a token.
 */
export function AccountState({ notice, refreshing, resting, onRefresh }: { notice: AccountNotice; refreshing: boolean; resting: boolean; onRefresh: () => void }): ReactElement {
  const chip = useRef<HTMLButtonElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  const tail = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const trouble = notice.kind === "trouble";
  // Read again set the accounts right while their card was open: the card goes with the chip, and the focus that was in it comes to Read again (or the row's tail).
  useEffect(() => {
    if (trouble || !open) return;
    setOpen(false);
    const active = document.activeElement;
    if (!active || active === document.body) (again.current ?? tail.current)?.focus();
  }, [trouble, open]);
  // On a phone the row goes once the accounts are read: focus left in the card goes back to the page's title.
  const wasOpen = useRef(false);
  wasOpen.current = open;
  useEffect(
    () => () => {
      if (!wasOpen.current) return;
      requestAnimationFrame(() => {
        // Only while the calendar is still the page: going elsewhere takes the focus with it.
        if (document.activeElement === document.body && document.querySelector(".cal-page")) document.querySelector<HTMLElement>(".cal-page .page-bar-title-btn")?.focus();
      });
    },
    [],
  );
  /** Reading, or resting after a read: said and refused, but still focusable, so the focus can land on it. */
  const held = refreshing || resting;
  const readNow = (): void => {
    if (!held) onRefresh();
  };
  const readAgain = (
    <IconButton ref={again} label={refreshing ? "Reading your accounts" : "Read your accounts again"} title={resting ? "Read just now" : undefined} onClick={readNow} aria-disabled={held}>
      <RetryIcon size={14} title="" />
    </IconButton>
  );
  switch (notice.kind) {
    case "withheld":
      return <span ref={tail} tabIndex={-1} className="cal-accounts">Your accounts' calendars are left out here.</span>;
    case "none":
      return (
        <span ref={tail} tabIndex={-1} className="cal-accounts">
          <StatusChip tone="warn" word="No account calendar" quiet />
          <a className="link" href="#/settings/connections/accounts">
            Connect one
          </a>
        </span>
      );
    case "fine":
      return (
        <span ref={tail} tabIndex={-1} className="cal-accounts">
          {notice.oldest ? (
            <span>
              Read <When at={notice.oldest} />
            </span>
          ) : (
            "Connected"
          )}
          {readAgain}
        </span>
      );
    case "trouble": {
      const [first] = notice.accounts;
      const word = notice.accounts.length === 1 && first ? troubleWords(first[1]) : `${notice.accounts.length} accounts need a look`;
      return (
        <span className="cal-accounts">
          <StatusChip ref={chip} tone="warn" word={word} onOpen={() => setOpen((v) => !v)} />
          <DetailsCard
            open={open}
            onClose={() => setOpen(false)}
            anchor={chip}
            title="Your accounts' calendars"
            details={{
              children: (
                <div className="cal-accounts-card">
                  <ul className="cal-accounts-lines">
                    {notice.accounts.map(([id, a]) => (
                      <li key={id}>
                        <AccountTrouble account={a} />
                      </li>
                    ))}
                    {notice.fine.map(([id, a]) => (
                      <li key={id}>
                        <AccountFine account={a} />
                      </li>
                    ))}
                  </ul>
                  <button type="button" className="btn btn--sm" onClick={readNow} aria-disabled={held} title={resting ? "Read just now" : undefined}>
                    {refreshing ? "Reading your accounts" : "Read your accounts again"}
                  </button>
                </div>
              ),
            }}
          />
        </span>
      );
    }
  }
}

/** One account read fine, and when. */
function AccountFine({ account: a }: { account: CalendarAccountStatus }): ReactElement {
  const read = a.fetchedAt ? Date.parse(a.fetchedAt) : null;
  return (
    <span className="cal-account">
      <SourceDot source={a.provider} color={a.color} />
      <span className="cal-account-words">
        {capped(a.label)} {read ? <>read <When at={read} /></> : "connected"}
      </span>
    </span>
  );
}

/** One account that may be out of date, could not be read, or needs signing in again, with why and when it was last read. */
function AccountTrouble({ account: a }: { account: CalendarAccountStatus }): ReactElement {
  const read = a.fetchedAt ? Date.parse(a.fetchedAt) : null;
  if (a.signIn) {
    return (
      <span className="cal-account cal-account--off">
        <SourceDot source={a.provider} color={a.color} />
        <span className="cal-account-words">
          {capped(accountWords(a))} needs you to sign in again.
          {read ? (
            <>
              {" "}
              Last read <When at={read} />.
            </>
          ) : null}{" "}
          <a className="link" href="#/settings/connections/accounts">
            Sign in again
          </a>
        </span>
      </span>
    );
  }
  return (
    <span className={`cal-account cal-account--${a.ok ? "stale" : "off"}`}>
      <SourceDot source={a.provider} color={a.color} />
      <span className="cal-account-words">
        {a.ok ? `${capped(a.label)} may be out of date` : `${capped(a.label)} could not be read`}
        {a.error ? `: ${capped(a.error, ERROR_CAP)}` : ""}
        {read ? (
          <>
            . Read <When at={read} />
          </>
        ) : null}
      </span>
    </span>
  );
}

const PROVIDER_NAMES: Record<CalendarAccountStatus["provider"], string> = { google: "Google", microsoft: "Microsoft" };

/** "Google (School)", or just "Google" for an account labelled with its provider's name. */
export function accountWords(a: Pick<CalendarAccountStatus, "provider" | "label">): string {
  const provider = PROVIDER_NAMES[a.provider];
  const label = a.label.trim();
  return !label || label.toLowerCase() === provider.toLowerCase() ? provider : `${provider} (${label})`;
}

/**
 * A source other than the accounts that could not answer, said in KOS's words, so
 * a missing run is not read as none. A schedule counted only so far says so
 * on its own day ("1440+ runs"), not here.
 */
function SourceTrouble({ feed }: { feed: CalendarFeed | null }): ReactElement | null {
  if (!feed) return null;
  const down = SOURCES.filter((s) => s.id !== "google" && s.id !== "microsoft" && feed.sources[s.id] && !feed.sources[s.id]!.ok);
  if (down.length === 0) return null;
  return (
    <p className="cal-trouble" role="status">
      {down.map((s) => `${s.label} could not be read: ${feed.sources[s.id]!.error ?? "no reason given"}.`).join(" ")}
    </p>
  );
}
