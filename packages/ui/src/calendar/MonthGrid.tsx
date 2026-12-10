import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";

import type { CalendarItem } from "../api.js";
import { itemClass, ItemTitle, SourceDot } from "./bits.js";
import { itemLabel } from "./items.js";
import { itemsByDay } from "./layout.js";
import { ItemHover } from "./facts.js";
import { foldCount, isFold } from "./runs.js";
import { canDrag, daySpan } from "./drag.js";
import { clockOf, DAY_MINUTES, daysBetween, dayWords, wallOf, type Day } from "./time.js";

/** How far a press may wander and still be a press. */
const SLOP_PX = 4;

/** The day under the pointer, by the cell it is over. */
function dayAt(x: number, y: number): Day | null {
  return document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-day]")?.dataset["day"] ?? null;
}

/** A sweep across days, from the day pressed to the day the pointer is over. */
interface Sweep {
  from: Day;
  to: Day;
  x0: number;
  y0: number;
  moved: boolean;
}

/** An item carried from its day to the day the pointer is over. */
interface Carry extends Sweep {
  item: CalendarItem;
}

/** How many items a day's cell lists before "+3 more". */
const SHOWN = 3;

/**
 * A month as weeks of days, Monday first: each day's first few items (all
 * day ones first, as the feed orders them), a count of the rest that opens
 * the day. A press on a blank part of a day, or a sweep across days, draws
 * a new all-day event there (`onCreate`); a KOS event or a task dragged to
 * another day asks to move there (`onMove`). On a phone the titles give way
 * to the sources' dots.
 */
export function MonthGrid({
  days,
  month,
  items,
  zone,
  today,
  onOpen,
  onDay,
  onCreate,
  onMove,
  ghost = null,
}: {
  days: readonly Day[];
  /** "YYYY-MM" of the month shown; the days around it are drawn quieter. */
  month: string;
  items: readonly CalendarItem[];
  zone: string;
  today: Day;
  onOpen: (item: CalendarItem) => void;
  onDay: (day: Day) => void;
  /** Days swept (or one pressed) for a new all-day event, the first day's cell at `at`. */
  onCreate: (first: Day, last: Day, at: { left: number; top: number; right: number; bottom: number }) => void;
  /** An item dragged to another day: moved by `delta` minutes (whole days). */
  onMove: (item: CalendarItem, delta: number) => void;
  /** The days of a new event while its popover is open. */
  ghost?: { first: Day; last: Day } | null;
}): ReactElement {
  const byDay = useMemo(() => itemsByDay(items, days, zone), [items, days, zone]);
  const [sweep, setSweep] = useState<Sweep | null>(null);
  const [carry, setCarry] = useState<Carry | null>(null);
  // A press that ended a drag is not also a click that opens the item.
  const dragged = useRef(false);
  const far = (e: ReactPointerEvent, x0: number, y0: number): boolean => Math.abs(e.clientX - x0) >= SLOP_PX || Math.abs(e.clientY - y0) >= SLOP_PX;
  // Each is ended where it is let go, so a move React has not drawn yet when the release comes is not lost.
  const sweptTo = (s: Sweep, e: ReactPointerEvent): Sweep => ({ ...s, to: dayAt(e.clientX, e.clientY) ?? s.to, moved: s.moved || far(e, s.x0, s.y0) });
  const carriedTo = (c: Carry, e: ReactPointerEvent): Carry => (c.moved || far(e, c.x0, c.y0) ? { ...c, to: dayAt(e.clientX, e.clientY) ?? c.to, moved: true } : c);
  const shown = sweep ? daySpan(sweep.from, sweep.to) : ghost;
  const within = (day: Day): boolean => !!shown && daysBetween(shown.first, day) >= 0 && daysBetween(day, shown.last) >= 0;
  const cellAt = (day: Day): DOMRect | undefined => document.querySelector(`.cal-month-cell[data-day="${day}"]`)?.getBoundingClientRect();
  return (
    <div className="cal-month">
      <div className="cal-month-head" aria-hidden="true">
        {days.slice(0, 7).map((d) => (
          <span key={d}>{dayWords(d, "weekday")}</span>
        ))}
      </div>
      <div className="cal-month-grid">
        {days.map((day) => {
          const list = byDay.get(day) ?? [];
          const more = list.length - SHOWN;
          return (
            <div
              key={day}
              data-day={day}
              className={`cal-month-cell${day.startsWith(month) ? "" : " is-outside"}${day === today ? " is-today" : ""}${within(day) ? " is-swept" : ""}${carry?.moved && carry.to === day ? " is-drop" : ""}`}
              role="group"
              aria-label={`${dayWords(day, "long")}${list.length ? `, ${list.length} ${list.length === 1 ? "item" : "items"}` : ""}`}
              onPointerDown={(e) => {
                if (e.target !== e.currentTarget || e.button !== 0 || e.pointerType === "touch") return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                setSweep({ from: day, to: day, x0: e.clientX, y0: e.clientY, moved: false });
              }}
              onPointerMove={(e) => {
                if (sweep) setSweep(sweptTo(sweep, e));
              }}
              onPointerUp={(e) => {
                if (!sweep) return;
                const swept = sweptTo(sweep, e);
                const { first, last } = daySpan(swept.from, swept.to);
                setSweep(null);
                const box = cellAt(first);
                if (box) onCreate(first, last, box);
              }}
              onPointerCancel={() => setSweep(null)}
              onClick={(e) => {
                // A touch has no sweep: a tap on a blank part of a day is the press.
                if (e.target !== e.currentTarget || (e.nativeEvent as PointerEvent).pointerType !== "touch") return;
                onCreate(day, day, e.currentTarget.getBoundingClientRect());
              }}
            >
              <button type="button" className="cal-month-day" onClick={() => onDay(day)} aria-label={`Open ${dayWords(day, "long")}`}>
                {dayWords(day, "number")}
              </button>
              <ul className="cal-month-items">
                {list.slice(0, SHOWN).map((item) => (
                  <li key={item.id}>
                    <ItemHover item={item} zone={zone}>
                      <button
                      type="button"
                      className={`${itemClass(item, "cal-chip")}${canDrag(item) ? " is-editable" : ""}${carry?.moved && carry.item.id === item.id ? " is-dragging" : ""}`}
                      aria-label={itemLabel(item, zone)}
                      onPointerDown={(e) => {
                        if (e.button !== 0 || !canDrag(item) || e.pointerType === "touch") return;
                        e.currentTarget.setPointerCapture(e.pointerId);
                        setCarry({ item, from: day, to: day, x0: e.clientX, y0: e.clientY, moved: false });
                      }}
                      onPointerMove={(e) => {
                        if (carry) setCarry(carriedTo(carry, e));
                      }}
                      onPointerUp={(e) => {
                        const c = carry && carriedTo(carry, e);
                        setCarry(null);
                        if (!c?.moved) return;
                        dragged.current = true;
                        const shift = daysBetween(c.from, c.to);
                        if (shift !== 0) onMove(c.item, shift * DAY_MINUTES);
                      }}
                      onPointerCancel={() => setCarry(null)}
                      onClick={() => {
                        if (dragged.current) {
                          dragged.current = false;
                          return;
                        }
                        onOpen(item);
                      }}
                    >
                        <SourceDot source={item.source} color={item.color} />
                        {!item.allDay && wallOf(Date.parse(item.start), zone).day === day && <span className="cal-chip-when">{clockOf(Date.parse(item.start), zone)}</span>}
                        <ItemTitle item={item} />
                        {isFold(item) && <span className="cal-count">{foldCount(item)}</span>}
                      </button>
                    </ItemHover>
                  </li>
                ))}
              </ul>
              {more > 0 && (
                <button type="button" className="cal-more" onClick={() => onDay(day)} aria-label={`${more} more on ${dayWords(day, "long")}`}>
                  +{more}
                  <span className="cal-more-word"> more</span>
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
