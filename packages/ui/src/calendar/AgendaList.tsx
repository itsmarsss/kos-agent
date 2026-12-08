import { useMemo, type ReactElement } from "react";
import { EmptyState, GroupHead, StatusPill } from "@kos/kit";

import type { CalendarItem } from "../api.js";
import { itemClass, SourceDot } from "./bits.js";
import { itemLabel, kindWords, runState, whenWords } from "./items.js";
import { itemsByDay } from "./layout.js";
import { ItemHover } from "./facts.js";
import { repeatSummary } from "./repeat.js";
import { foldWords, isFold } from "./runs.js";
import { dayWords, type Day } from "./time.js";

/**
 * The days as a list, each day that has something under its name: the
 * phone's calendar, and the desk's when a week of hours is too much. A row
 * is the time, the source's dot, the title over a line of what else it is.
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
        <section key={day} className="cal-agenda-day" aria-label={dayWords(day, "long")}>
          <GroupHead as="h2" title={day === today ? `Today, ${dayWords(day)}` : dayWords(day, "long")} count={byDay.get(day)!.length} />
          <ul className="cal-agenda-list">
            {byDay.get(day)!.map((item) => (
              <li key={item.id}>
                <ItemHover item={item} zone={zone}>
                  <button type="button" className={itemClass(item, "cal-row")} aria-label={itemLabel(item, zone)} onClick={() => onOpen(item)}>
                    <span className="cal-row-when">{whenWords(item, zone)}</span>
                    <SourceDot source={item.source} color={item.color} />
                    <span className="cal-row-words">
                      <span className="cal-item-title">{item.title}</span>
                      <RowDetail item={item} />
                    </span>
                  </button>
                </ItemHover>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The line under a row's title: a run's outcome, a task's list, an event's place. All of it plain text. */
function RowDetail({ item }: { item: CalendarItem }): ReactElement {
  const state = runState(item);
  const words = isFold(item)
    ? [foldWords(item)]
    : item.source === "task" ? [kindWords(item), item.list ?? ""] : item.source === "cron" ? [item.state === "scheduled" ? "Scheduled" : "", item.error ?? ""] : [item.cancelled ? "Cancelled" : "", item.recurrence ? repeatSummary(item.recurrence) : "", item.location ?? ""];
  const line = words.filter(Boolean).join(" · ");
  if (!state && !line) return <></>;
  return (
    <span className="cal-row-detail">
      {state && <StatusPill state={state} />}
      {line && <span className="cal-row-line">{line}</span>}
    </span>
  );
}
