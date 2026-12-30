import { isValidElement, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";

import { curveFor } from "./PagePush.js";
import { motionStill } from "./still.js";

/**
 * How a list changes, for every page on the kit's layout (docs/design.md,
 * Motion): a row settled fades where it stood while those under it close up,
 * one that arrives comes in on the 8 px rise, and a list that became another
 * (a filter, a first read) fades in as one. Nothing here is asked of a page.
 * The rows are where they belong at once and only drawn on their way, so a
 * key or a press is never held up. Reduced motion is the cut.
 */

const FADE_MS = 140;
const RISE = [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }];
/** The whole of a thing changing: from most of the way, never from nothing. */
const CHANGED = [{ opacity: 0.4 }, { opacity: 1 }];
/** More rows than this coming and going is another list, not a row settled. */
const FEW = 6;
/** Longer lists are not measured at every change. */
const MOST = 200;

interface Drawn {
  col: HTMLElement;
  width: number;
  rows: Map<string, Placed>;
}

/** A row, where it rests, and how wide its list is (on a phone past the column, to the window's edges). */
interface Placed {
  el: HTMLElement;
  top: number;
  wide: number;
}

/** Where a row rests in its column, whatever is moving it now. */
function topIn(col: HTMLElement, row: HTMLElement): number {
  let top = 0;
  let el: Element | null = row;
  while (el instanceof HTMLElement && el !== col && col.contains(el)) {
    top += el.offsetTop;
    el = el.offsetParent;
  }
  return el === col ? top : top - col.offsetTop;
}

function read(col: HTMLElement): Drawn | null {
  const rows = [...col.querySelectorAll<HTMLElement>(".list-row[data-row-id]")];
  return rows.length > MOST ? null : { col, width: col.offsetWidth, rows: new Map(rows.map((el) => [el.dataset.rowId!, { el, top: topIn(col, el), wide: el.parentElement?.offsetWidth ?? col.offsetWidth }])) };
}

/** A row that has left, drawn where it stood for the moment it fades: no one's to press, find or hear. */
function fadeAway(col: HTMLElement, { el, top, wide }: Placed): void {
  const list = document.createElement("ul");
  list.className = "list-rows list-rows--leaving";
  list.inert = true;
  list.setAttribute("aria-hidden", "true");
  Object.assign(list.style, { top: `${top}px`, width: `${wide}px` });
  const row = el.cloneNode(true) as HTMLElement;
  for (const each of [row, ...row.querySelectorAll("[data-row-id], [data-row-main], [id]")]) for (const name of ["data-row-id", "data-row-main", "id"]) each.removeAttribute(name);
  list.append(row);
  col.append(list);
  const done = (): void => list.remove();
  list.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: "ease-out", fill: "forwards" }).finished.then(done, done);
}

/**
 * `order` is for a list whose rows change places among themselves (the
 * phone's chats, by what needs the owner and the newest): they move to them.
 */
export function useRowMoves(col: RefObject<HTMLElement | null>, { order = false }: { order?: boolean } = {}): void {
  const was = useRef<Drawn | null>(null);
  // After every draw of the layout: what a row's list does not say, its place does.
  useLayoutEffect(() => {
    const now = col.current && read(col.current);
    const before = was.current;
    was.current = now;
    // A list drawn anew (back from a row's page) or at another width has not changed: it is only somewhere else.
    if (!now || !before || before.col !== now.col || before.width !== now.width) return;
    const gone = [...before.rows].filter(([id]) => !now.rows.has(id));
    const came = [...now.rows].filter(([id]) => !before.rows.has(id));
    const ids = [...now.rows.keys()];
    const moved = order && [...before.rows.keys()].filter((id) => now.rows.has(id)).join("\n") !== ids.filter((id) => before.rows.has(id)).join("\n");
    if ((gone.length === 0 && came.length === 0 && !moved) || typeof now.col.animate !== "function" || motionStill()) return;
    // The next stretch of a long list, under the rows there were: nothing on screen changed.
    if (gone.length === 0 && !moved && came.length > FEW && ids.slice(-came.length).every((id) => !before.rows.has(id))) return;
    if (gone.length + came.length > FEW || came.length === now.rows.size) {
      now.col.animate(CHANGED, { duration: FADE_MS, easing: "ease-out" });
      return;
    }
    const { easing, ms } = curveFor(0);
    for (const [id, { el, top }] of now.rows) {
      const from = before.rows.get(id)?.top;
      if (from === undefined) el.animate(RISE, { duration: FADE_MS, easing: "ease-out" });
      else if (from !== top) el.animate([{ transform: `translateY(${from - top}px)` }, { transform: "none" }], { duration: ms, easing });
    }
    for (const [, row] of gone) fadeAway(now.col, row);
  });
}

/** A pane that goes on to the next row while it is open: what it shows now comes in on the rise, so one ask is never taken for the last. */
export function usePaneMoves(root: RefObject<HTMLElement | null>, pane: ReactNode): void {
  const key = isValidElement(pane) ? pane.key : null;
  const was = useRef(key);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = key;
    if (before === null || key === null || before === key || motionStill()) return;
    root.current?.querySelector<HTMLElement>(".list-pane")?.animate?.([{ opacity: 0.4, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: FADE_MS, easing: "ease-out" });
  }, [root, key]);
}
