import type { ReactElement } from "react";
import { Mention } from "@kos/kit";
import { namesItsBlob, type CalendarItem } from "@kos/shared/calendar";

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
