import type { ReactElement } from "react";
import { Mention } from "@kos/kit";

import type { CalendarItem, CalendarSource } from "../api.js";
import { namesItsBlob } from "./items.js";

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

/**
 * An item's title on a block, a row or a chip, which is itself a control:
 * its blob's mention first when it is a blob's work (its face and name, as
 * a message's @ mention is drawn), and the title after it unless the title
 * only names that blob's schedule ("blob.watch"), which the mention says.
 */
export function ItemTitle({ item }: { item: CalendarItem }): ReactElement {
  if (!item.blob) return <span className="cal-item-title">{item.title}</span>;
  return (
    <span className="cal-item-head">
      <Mention kind="blob" id={item.blob} plain />
      {!namesItsBlob(item) && <span className="cal-item-title">{item.title}</span>}
    </span>
  );
}
