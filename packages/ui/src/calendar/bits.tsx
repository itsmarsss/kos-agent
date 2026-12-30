import type { ReactElement } from "react";
import { Mention, MentionNames, useSheetMode } from "@kos/kit";
import { slugWords } from "@kos/shared";
import { namesItsBlob, type CalendarItem } from "@kos/shared/calendar";

/** A blob by its name in words, as a phone's list calls it. */
const inWords = (_kind: string, id: string): string => slugWords(id);

/**
 * An item's title on a block, a row or a chip, which is itself a control:
 * its blob's mention first when it is a blob's work (its face and name, as
 * a message's @ mention is drawn), and the title after it unless the title
 * only names that blob's schedule ("blob.watch"), which the mention says. A phone's
 * mention is the blob's name in words.
 */
export function ItemTitle({ item }: { item: CalendarItem }): ReactElement {
  const phone = useSheetMode();
  if (!item.blob) return <span className="cal-item-title">{item.title}</span>;
  const mention = <Mention kind="blob" id={item.blob} plain />;
  return (
    <span className="cal-item-head">
      {phone ? <MentionNames resolve={inWords}>{mention}</MentionNames> : mention}
      {!namesItsBlob(item) && <span className="cal-item-title">{item.title}</span>}
    </span>
  );
}
