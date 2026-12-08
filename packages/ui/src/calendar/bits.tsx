import type { ReactElement } from "react";
import { Mention } from "@kos/kit";

import { ACCOUNT_COLORS, type AccountColor, type CalendarItem, type CalendarSource } from "../api.js";
import { namesItsBlob } from "./items.js";

/**
 * The small marks every view draws an item with: its colour as a dot, and
 * the classes that colour and mark a block (cancelled, done, a run that
 * failed, a run still to come). A connected account's event takes the
 * account's own colour, a source's otherwise. One place, so a school
 * account's event is the same green in the week, the month, the list and
 * on Home.
 */

/** An account's colour as KOS names it, or none for anything else the feed says. */
export function toneOf(color: string | undefined): AccountColor | undefined {
  return ACCOUNT_COLORS.find((c) => c === color);
}

const toneClass = (color: string | undefined): string => {
  const tone = toneOf(color);
  return tone ? ` cal-tone--${tone}` : "";
};

export function SourceDot({ source, color }: { source: CalendarSource; color?: string | undefined }): ReactElement {
  return <span className={`cal-dot cal-dot--${source}${toneClass(color)}`} aria-hidden="true" />;
}

export function itemClass(item: CalendarItem, base = "cal-item"): string {
  const marks = [
    `${base}--${item.source}`,
    toneClass(item.color).trim(),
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
