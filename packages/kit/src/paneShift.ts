import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { motionStill } from "./still.js";

/** How long the list takes to give way to its pane, and to take the room back: kit.css's `.list-aside`. */
export const SHIFT_MS = 180;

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
 * page under it, until the owner scrolls. Another row's pane moves nothing.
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
    const timer = setTimeout(() => setHeld(false), SHIFT_MS);
    return () => clearTimeout(timer);
  }, [open, held]);

  return { root, pane: open ? pane : on && held ? last.current : null };
}

/** Scroll the page so `row` stays `top` px down the window while the list changes width. Returns what stops it. */
function keepInPlace(row: HTMLElement, top: number, frame: HTMLElement): () => void {
  const until = performance.now() + (motionStill() ? 0 : SHIFT_MS + 50);
  let next = 0;
  const stop = (): void => {
    cancelAnimationFrame(next);
    frame.style.overflowAnchor = "";
    window.removeEventListener("wheel", stop);
    window.removeEventListener("touchmove", stop);
  };
  const step = (): void => {
    const off = row.getBoundingClientRect().top - top;
    if (Math.abs(off) >= 1) window.scrollBy({ top: off, behavior: "instant" });
    if (performance.now() < until) next = requestAnimationFrame(step);
    else stop();
  };
  // The browser's own hold is on the first row in the window, not on this one.
  frame.style.overflowAnchor = "none";
  window.addEventListener("wheel", stop, { passive: true });
  window.addEventListener("touchmove", stop, { passive: true });
  step();
  return stop;
}
