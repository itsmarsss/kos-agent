import { ChipBar, EmptyState, GrowMore, StatusDot, useGrowing, useOverlayScroll, useRowMoves, type ListChoice } from "@kos/kit";
import { useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";

import { listedChats, needsOwner, type ListedChat } from "./phonelist.js";
import type { ChatShow } from "./routes.js";
import { useKeptScroll } from "./scrollmemory.js";
import { useUnderFinger } from "./underfinger.js";

/**
 * The chats on a phone: one list of one-line rows, the chips over it cutting
 * it to a kind, scrolling under them. A row moves to its new place only while
 * no finger is on the list. The page of archived chats is the same list with
 * no chips.
 */
export function PhoneChatList({ rows, show, onShow, query, onClear, loading, held, place, openId, row, empty }: {
  rows: readonly ListedChat[];
  show: ChatShow;
  /** The chips; none, and the list has no kinds. */
  onShow?: (show: ChatShow) => void;
  query: string;
  onClear: () => void;
  loading: boolean;
  /** A row's menu is open. */
  held: boolean;
  /** What its scroll and how far it had grown are kept by. */
  place: string;
  /** The chat open now, whose row is always drawn. */
  openId?: string | undefined;
  row: (of: ListedChat) => ReactElement;
  /** What it says with nothing in it. */
  empty: ReactNode;
}): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const scroll = useOverlayScroll(box);
  const col = useRef<HTMLDivElement>(null);
  const { shown: list, touch } = useUnderFinger(onShow ? listedChats(rows, show, query) : rows, `${show} ${query}`, held);
  const { shown, more } = useGrowing(`${place}:${show}`, list.length, { reach: openId ? list.findIndex((r) => r.chat?.id === openId) : -1 });
  useKeptScroll(box, place);
  useRowMoves(col, { order: true });
  // Another kind of row is another list, from its top.
  const was = useRef(show);
  useLayoutEffect(() => {
    if (was.current === show) return;
    was.current = show;
    if (box.current) box.current.scrollTop = 0;
  }, [show]);
  const asks = rows.some((r) => r.kind === "schedule" && (r.unread === true || needsOwner(r)));
  const kinds: ListChoice<ChatShow>["options"] = [
    ["all", "All"],
    ["projects", "Projects"],
    ["chats", "Chats"],
    ["schedules", asks ? <>Schedules <StatusDot state="unread" label="unread" /></> : "Schedules"],
  ];
  return (
    <>
      {onShow && <ChipBar options={kinds} value={show} onChange={onShow} label="Kind" />}
      <div className="chats-scroll" ref={scroll} {...touch}>
        <div className="phone-chats" ref={col}>
          {loading ? (
            <EmptyState loading itemHeight={52} />
          ) : list.length === 0 ? (
            query ? <EmptyState variant="inline" query={{ noun: "chats", onClear }} /> : <EmptyState variant="inline">{empty}</EmptyState>
          ) : (
            <ul className="list-rows">
              {list.slice(0, shown).map(row)}
              {more && <GrowMore onMore={more} />}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}
