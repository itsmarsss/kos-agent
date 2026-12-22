import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";

import { ChevronLeft, ChevronRight } from "./icons.js";
import { IconButton } from "./kit.js";

/**
 * A month of days to pick one from: the month's name between its arrows,
 * the weekdays (Monday first), and six weeks of days, the one picked raised
 * and today ringed: a date grid as the ARIA practices draw one (a grid of
 * rows, each day a gridcell holding its button, the picked one selected). Days are
 * "YYYY-MM-DD", read on no clock but the caller's, so a zone never moves
 * one: pass `today` in the owner's zone. The arrow keys move a day or a
 * week, Page Up and Page Down a month, Home and End to the week's ends, all
 * kept inside `min` and `max`; Enter or Space picks. One day is in the tab
 * order, a day that can be picked.
 */

const DAY_MS = 86_400_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const dateOf = (day: string): Date => new Date(`${day}T00:00:00Z`);
const dayOf = (d: Date): string => d.toISOString().slice(0, 10);
/** The browser's own day, for a picker given no today. */
const localToday = (): string => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const addDays = (day: string, n: number): string => dayOf(new Date(dateOf(day).getTime() + n * DAY_MS));
/** The same day of the month `n` months on, kept to that month's last day. */
export function addMonthsTo(day: string, n: number): string {
  const d = dateOf(day);
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return dayOf(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d.getUTCDate(), last))));
}
/** The Monday of a day's week. */
const mondayOf = (day: string): string => addDays(day, -((dateOf(day).getUTCDay() + 6) % 7));

/** The 42 days a month is drawn with: from the Monday on or before its first, six weeks. */
export function monthDays(month: string): string[] {
  const first = mondayOf(`${month}-01`);
  return Array.from({ length: 42 }, (_, i) => addDays(first, i));
}

const formats = new Map<string, Intl.DateTimeFormat>();
const fmt = (key: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
  let f = formats.get(key);
  if (!f) formats.set(key, (f = new Intl.DateTimeFormat(undefined, { timeZone: "UTC", ...opts })));
  return f;
};

export interface MonthPickerProps {
  /** The day picked, shown raised; its month is the one drawn first. */
  value: string;
  /** Today, ringed. */
  today?: string;
  /** The first and last days that can be picked. */
  min?: string;
  max?: string;
  onPick: (day: string) => void;
}

export function MonthPicker({ value, today, min, max, onPick }: MonthPickerProps): ReactElement {
  const inRange = (day: string): boolean => (!min || day >= min) && (!max || day <= max);
  const keep = (day: string): string => (min && day < min ? min : max && day > max ? max : day);
  /** Where the tab stop starts: the day picked, else today (the browser's own day without one), kept to the days that can be picked. */
  const start = keep(DAY_RE.test(value) ? value : (today ?? localToday()));
  const [focus, setFocus] = useState(start);
  const grid = useRef<HTMLDivElement>(null);
  /** The focus is on a day (moved there by a key), so a new month keeps it there. */
  const keyed = useRef(false);
  // A day picked from elsewhere (the page's arrows) brings the month and the tab stop to it, without taking the focus.
  useEffect(() => {
    keyed.current = false;
    setFocus(start);
  }, [start]);
  const month = focus.slice(0, 7);
  const days = monthDays(month);

  useEffect(() => {
    if (!keyed.current) return;
    grid.current?.querySelector<HTMLElement>(`[data-day="${focus}"]`)?.focus();
  }, [focus]);

  const move = (day: string): void => {
    keyed.current = true;
    setFocus(keep(day));
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>): void => {
    const steps: Record<string, () => string> = {
      ArrowLeft: () => addDays(focus, -1),
      ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      PageUp: () => addMonthsTo(focus, -1),
      PageDown: () => addMonthsTo(focus, 1),
      Home: () => mondayOf(focus),
      End: () => addDays(mondayOf(focus), 6),
    };
    const step = steps[e.key];
    if (!step || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    move(step());
  };
  const turn = (n: -1 | 1): void => {
    keyed.current = false;
    setFocus((f) => keep(addMonthsTo(f, n)));
  };
  const monthName = fmt("month", { month: "long", year: "numeric" }).format(dateOf(`${month}-01`));
  const prev = addMonthsTo(`${month}-01`, -1).slice(0, 7);
  const next = addMonthsTo(`${month}-01`, 1).slice(0, 7);

  return (
    <div className="month-picker">
      <div className="month-picker-head">
        <span className="month-picker-name" aria-live="polite">
          {monthName}
        </span>
        <IconButton tone="bare" label="Previous month" disabled={!!min && `${prev}-31` < min} onClick={() => turn(-1)}>
          <ChevronLeft title="" />
        </IconButton>
        <IconButton tone="bare" label="Next month" disabled={!!max && `${next}-01` > max} onClick={() => turn(1)}>
          <ChevronRight title="" />
        </IconButton>
      </div>
      <div ref={grid} className="month-picker-grid" role="grid" aria-label={monthName} onKeyDown={keys}>
        <div role="row" className="month-picker-row">
          {days.slice(0, 7).map((d) => (
            <span key={d} role="columnheader" className="month-picker-weekday" aria-label={fmt("weekday-long", { weekday: "long" }).format(dateOf(d))}>
              {fmt("weekday", { weekday: "narrow" }).format(dateOf(d))}
            </span>
          ))}
        </div>
        {[0, 1, 2, 3, 4, 5].map((w) => (
          <div key={w} role="row" className="month-picker-row">
            {days.slice(w * 7, w * 7 + 7).map((d) => (
              <div key={d} role="gridcell" className="month-picker-cell" aria-selected={d === value} aria-disabled={!inRange(d) || undefined}>
                <button
                  type="button"
                  data-day={d}
                  className={`month-picker-day${d.slice(0, 7) === month ? "" : " is-other"}`}
                  tabIndex={d === focus ? 0 : -1}
                  // In a details card, the focus opens on this day, so the arrows work at once.
                  data-autofocus={d === focus || undefined}
                  disabled={!inRange(d)}
                  aria-current={d === today ? "date" : undefined}
                  aria-label={fmt("label", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(dateOf(d))}
                  // A press on a day of the next month only picks it; the month turns by the keys or the arrows.
                  onFocus={() => d.slice(0, 7) === month && setFocus(d)}
                  onClick={() => onPick(d)}
                >
                  {Number(d.slice(8))}
                </button>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
