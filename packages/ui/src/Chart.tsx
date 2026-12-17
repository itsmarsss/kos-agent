import { useLayoutEffect, useRef, type ReactElement } from "react";

import type { Series } from "../pagelib/chartdraw.js";

/** A width change smaller than this is a scrollbar coming or going, not a new layout. */
const REDRAW_PX = 4;

/**
 * A chart drawn by the artifacts' own chartdraw, so the dashboard's charts
 * are an artifact's: the same slots, grid, ticks and marks (kit.css's
 * .kos-chart). Drawn again when its box changes width, so its words stay at
 * their size rather than shrinking with a viewBox drawn for another width.
 *
 * The drawing is a picture: `aria-hidden`, with what it says given beside it
 * in words a screen reader reads (a table, a summary).
 */
export function Chart({ draw, data, className }: { draw: (el: Element, data: Series) => void; data: Series; className?: string }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    draw(el, data);
    let width = Math.round(el.getBoundingClientRect().width);
    let frame = 0;
    const watch =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(([entry]) => {
            const now = Math.round(entry?.contentRect.width ?? width);
            if (Math.abs(now - width) <= REDRAW_PX) return;
            width = now;
            // After this frame's layout, so the redraw never feeds back into the observer's own pass.
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => draw(el, data));
          })
        : undefined;
    watch?.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      watch?.disconnect();
    };
  }, [draw, data]);
  return <div ref={box} className={className} aria-hidden="true" />;
}
