import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { motionStill } from "./still.js";

/** How long the list takes to give way to its pane, and to take the room back: kit.css's `.list-aside`. */
export const SHIFT_MS = 180;
/** That and the few frames its start can be late by. */
const HELD_MS = SHIFT_MS + 50;

export interface PaneShift {
  /** On the list's frame, whose `has-pane` makes the pane's room. */
  root: RefObject<HTMLDivElement | null>;
  /** What the room holds: the open pane, or the last one while it leaves. */
  pane: ReactNode;
}

/**
 * The move between a list alone and a list with its pane beside it: the
 * pane's room opens at the right and the list gives way (kit.css), the last
 * pane staying until its room has shut. The row that opened it keeps its
 * place in the window while the rows over it change height, by scrolling the
 * page under it, until the owner scrolls or presses. Another row's pane moves nothing.
 */
export function usePaneShift(on: boolean, open: boolean, pane: ReactNode): PaneShift {
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<ReactNode>(null);
  const [held, setHeld] = useState(open);
  if (open) last.current = pane;

  const row = useRef<HTMLElement | null>(null);
  const was = useRef(open);
  useLayoutEffect(() => {
    if (open) row.current = root.current?.querySelector<HTMLElement>(".list-col [data-row-id].is-open") ?? null;
  });
  useLayoutEffect(() => {
    if (was.current === open) return;
    was.current = open;
    const frame = root.current;
    if (open) setHeld(true);
    else if (!on || motionStill()) setHeld(false);
    if (!on || !frame || !row.current?.isConnected) return;
    // Where the row was, before the list gave way.
    frame.classList.toggle("has-pane", !open);
    const { top, bottom } = row.current.getBoundingClientRect();
    frame.classList.toggle("has-pane", open);
    if (bottom <= 0 || top >= window.innerHeight) return;
    return keepInPlace(row.current, top, frame);
  }, [on, open]);
  useEffect(() => {
    if (open || !held) return;
    const timer = setTimeout(() => setHeld(false), HELD_MS);
    return () => clearTimeout(timer);
  }, [open, held]);

  return { root, pane: open ? pane : on && held ? last.current : null };
}

/**
 * Scroll the page so `row` stays `top` px down the window while the list
 * changes width. Any scroll it did not make, and any press, ends that. A key
 * that moves the focus to another row has that row kept in the window
 * instead, as the rows go on moving under it. Returns what stops it.
 */
function keepInPlace(row: HTMLElement, top: number, frame: HTMLElement): () => void {
  const until = performance.now() + (motionStill() ? 0 : HELD_MS);
  let next = 0;
  /** Where the page is by its own doing: anywhere else, something else scrolled it. */
  let at = window.scrollY;
  /** What had the focus as a key came, once one has: the row is let go of. */
  let before: { focus: Element | null } | undefined;
  const stop = (): void => {
    cancelAnimationFrame(next);
    frame.style.overflowAnchor = "";
    for (const kind of ["wheel", "touchmove", "pointerdown"]) window.removeEventListener(kind, stop, true);
    window.removeEventListener("keydown", onKey, true);
  };
  const onKey = (): void => {
    before = { focus: document.activeElement };
  };
  const hold = (): boolean => {
    // Pulled up only as far as a page grown shorter lets it be is no one's scroll.
    const short = window.scrollY < at && window.scrollY >= document.documentElement.scrollHeight - window.innerHeight - 1;
    if (Math.abs(window.scrollY - at) >= 1 && !short) return false;
    const off = row.getBoundingClientRect().top - top;
    if (Math.abs(off) >= 1) window.scrollBy({ top: off, behavior: "instant" });
    at = window.scrollY;
    return true;
  };
  const follow = (was: Element | null): void => {
    const now = document.activeElement;
    if (now !== was && now?.closest(".list-col [data-row-id]")) now.scrollIntoView({ block: "nearest", behavior: "instant" });
  };
  const step = (): void => {
    if (before) follow(before.focus);
    else if (!hold()) return stop();
    if (performance.now() < until) next = requestAnimationFrame(step);
    else stop();
  };
  // The browser's own hold is on the first row in the window, not on this one.
  frame.style.overflowAnchor = "none";
  // On the way down, so the press that opened the pane, still on its way up, is not taken for the next one.
  for (const kind of ["wheel", "touchmove", "pointerdown"]) window.addEventListener(kind, stop, { passive: true, capture: true });
  window.addEventListener("keydown", onKey, true);
  step();
  return stop;
}
