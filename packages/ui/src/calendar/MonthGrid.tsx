import { useMemo, type ReactElement } from "react";

import type { CalendarItem } from "../api.js";
import { itemClass, SourceDot } from "./bits.js";
import { itemLabel } from "./items.js";
import { itemsByDay } from "./layout.js";
import { ItemHover } from "./facts.js";
import { foldCount, isFold } from "./runs.js";
import { clockOf, dayWords, wallOf, type Day } from "./time.js";

/** How many items a day's cell lists before "+3 more". */
const SHOWN = 3;

/**
 * A month as weeks of days, Monday first: each day's first few items (all
 * day ones first, as the feed orders them), a count of the rest that opens
 * the day, and a press on a blank part of a day to put an event on it. On
 * a phone the titles give way to the sources' dots.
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
}: {
  days: readonly Day[];
  /** "YYYY-MM" of the month shown; the days around it are drawn quieter. */
  month: string;
  items: readonly CalendarItem[];
  zone: string;
  today: Day;
  onOpen: (item: CalendarItem) => void;
  onDay: (day: Day) => void;
  onCreate: (day: Day) => void;
}): ReactElement {
  const byDay = useMemo(() => itemsByDay(items, days, zone), [items, days, zone]);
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
              className={`cal-month-cell${day.startsWith(month) ? "" : " is-outside"}${day === today ? " is-today" : ""}`}
              role="group"
              aria-label={`${dayWords(day, "long")}${list.length ? `, ${list.length} ${list.length === 1 ? "item" : "items"}` : ""}`}
              onClick={(e) => {
                if (e.target === e.currentTarget) onCreate(day);
              }}
            >
              <button type="button" className="cal-month-day" onClick={() => onDay(day)} aria-label={`Open ${dayWords(day, "long")}`}>
                {dayWords(day, "number")}
              </button>
              <ul className="cal-month-items">
                {list.slice(0, SHOWN).map((item) => (
                  <li key={item.id}>
                    <ItemHover item={item} zone={zone}>
                      <button type="button" className={itemClass(item, "cal-chip")} aria-label={itemLabel(item, zone)} onClick={() => onOpen(item)}>
                        <SourceDot source={item.source} />
                        {!item.allDay && wallOf(Date.parse(item.start), zone).day === day && <span className="cal-chip-when">{clockOf(Date.parse(item.start), zone)}</span>}
                        <span className="cal-item-title">{item.title}</span>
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
