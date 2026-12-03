import type { ReactElement } from "react";

import type { CalendarItem, CalendarSource } from "../api.js";

/**
 * The small marks every view draws an item with: its source's colour as a
 * dot, and the classes that colour and mark a block (cancelled, done, a run
 * that failed, a run still to come). One place, so a Google event is the
 * same green in the week, the month, the list and on Home.
 */

export function SourceDot({ source }: { source: CalendarSource }): ReactElement {
  return <span className={`cal-dot cal-dot--${source}`} aria-hidden="true" />;
}

export function itemClass(item: CalendarItem, base = "cal-item"): string {
  const marks = [
    `${base}--${item.source}`,
    item.cancelled ? "is-cancelled" : "",
    item.done ? "is-done" : "",
    item.source === "cron" && (item.state === "error" || item.state === "interrupted") ? "is-failed" : "",
    item.source === "cron" && item.state === "scheduled" ? "is-upcoming" : "",
  ].filter(Boolean);
  return `${base} ${marks.join(" ")}`;
}
