import { useMemo, type ReactElement, type ReactNode } from "react";
import { EmptyState, Row, RowGroup, StatusPill } from "@kos/kit";

import type { CalendarItem } from "../api.js";
import { itemClass, ItemTitle, SourceDot } from "./bits.js";
import { itemLabel, kindWords, runState, sourceWords, whenWords } from "./items.js";
import { daysOf, itemsByDay } from "./layout.js";
import { ItemHover } from "./facts.js";
import { repeatSummary } from "./repeat.js";
import { foldWords, isFold } from "./runs.js";
import { clockOf, dayWords, type Day } from "./time.js";

/**
 * The days as a list, each day that has something under its name: the
 * phone's calendar, and the desk's when a week of hours is too much. Each
 * item is the list kit's Row: when it starts as the lead, the title (its
 * hover card on it), and a faint line of where it is from, how long, and
 * where, all of it plain text; a run's outcome at the trail.
 */
export function AgendaList({
  days,
  items,
  zone,
  today,
  loading,
  onOpen,
}: {
  days: readonly Day[];
  items: readonly CalendarItem[];
  zone: string;
  today: Day;
  loading: boolean;
  onOpen: (item: CalendarItem) => void;
}): ReactElement {
  const byDay = useMemo(() => itemsByDay(items, days, zone), [items, days, zone]);
  const shown = days.filter((d) => (byDay.get(d)?.length ?? 0) > 0);
  if (loading && shown.length === 0) return <EmptyState loading variant="inline" />;
  if (shown.length === 0) return <EmptyState variant="inline">Nothing on these days.</EmptyState>;
  return (
    <div className="cal-agenda">
      {shown.map((day) => (
        <RowGroup key={day} title={day === today ? `Today, ${dayWords(day)}` : dayWords(day, "long")} count={byDay.get(day)!.length} label={dayWords(day, "long")}>
          {byDay.get(day)!.map((item) => {
            const state = runState(item);
            return (
              <Row
                key={item.id}
                id={item.id}
                className={itemClass(item, "cal-agenda-row")}
                label={itemLabel(item, zone)}
                bareLead
                lead={<span className="cal-agenda-when">{startWords(item, day, zone)}</span>}
                title={
                  <ItemHover item={item} zone={zone}>
                    <span className="cal-agenda-title">
                      <ItemTitle item={item} />
                    </span>
                  </ItemHover>
                }
                meta={metaOf(item, zone)}
                {...(state ? { status: <StatusPill state={state} /> } : {})}
                onOpen={() => onOpen(item)}
              />
            );
          })}
        </RowGroup>
      ))}
    </div>
  );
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

/** The line under the title: where it is from (its dot), how long, then a run's error, a task's list, an event's repeat and place. */
function metaOf(item: CalendarItem, zone: string): ReactNode[] {
  const from = (
    <span className="cal-agenda-from">
      <SourceDot source={item.source} color={item.color} />
      {sourceWords(item)}
    </span>
  );
  const span = lasts(item, zone) ? whenWords(item, zone) : "";
  const words = isFold(item)
    ? [foldWords(item)]
    : item.source === "task"
      ? [kindWords(item), item.list ?? ""]
      : item.source === "cron"
        ? [item.state === "scheduled" ? "Scheduled" : "", item.error ?? ""]
        : [item.cancelled ? "Cancelled" : "", item.kind !== "event" ? kindWords(item) : "", item.recurrence ? repeatSummary(item.recurrence) : "", item.location ?? ""];
  return [from, span, ...words].filter((w) => w !== "");
}
