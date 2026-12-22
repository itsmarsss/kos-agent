import { sheetOpen } from "@kos/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactElement, type ReactNode } from "react";

import type { Series } from "../pagelib/chartdraw.js";

/** A width change smaller than this is a scrollbar coming or going, not a new layout. */
const REDRAW_PX = 4;

/**
 * A chart drawn by the artifacts' own chartdraw, so the dashboard's charts
 * are an artifact's: the same slots, grid, ticks and marks (`.chart-draw` in
 * styles.css). Drawn again when its box changes width, so its words stay at
 * their size rather than shrinking with a viewBox drawn for another width.
 *
 * With `card`, a column says what it holds in a small card beside it: under
 * the pointer, or on a tap (a second tap, a tap away or Escape puts it
 * away), so a finger reads what a pointer does.
 *
 * The drawing and its card are a picture (`aria-hidden`): what it says is
 * given beside it in words a screen reader reads (a table, a summary).
 */
export function Chart({ draw, data, className, card }: { draw: (el: Element, data: Series) => void; data: Series; className?: string; card?: (i: number) => ReactNode }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ i: number; x: number; right: boolean } | null>(null);
  const drawn = useMemo(() => (card ? { ...data, hits: true } : data), [data, card]);

  useLayoutEffect(() => {
    const el = plot.current;
    if (!el) return;
    draw(el, drawn);
    setAt(null);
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
            frame = requestAnimationFrame(() => {
              draw(el, drawn);
              setAt(null);
            });
          })
        : undefined;
    watch?.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      watch?.disconnect();
    };
  }, [draw, drawn]);

  // Open on a tap: a tap away puts it away, and so does Escape, unless a field or a sheet has it.
  useEffect(() => {
    if (!at) return;
    const away = (e: Event): void => {
      if (!box.current?.contains(e.target as Node)) setAt(null);
    };
    const key = (e: KeyboardEvent): void => {
      const el = e.target instanceof Element ? e.target : null;
      if (e.key !== "Escape" || e.defaultPrevented || sheetOpen() || el?.closest("input, textarea, select, [contenteditable], [role='dialog']")) return;
      setAt(null);
    };
    document.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", key);
    };
  }, [at]);

  const pick = (e: PointerEvent<HTMLDivElement>, tap: boolean): void => {
    const hit = e.target instanceof Element ? e.target.closest(".hit") : null;
    const frame = box.current?.getBoundingClientRect();
    if (!hit || !frame) {
      if (!tap) setAt(null);
      return;
    }
    const i = Number(hit.getAttribute("data-i"));
    const r = hit.getBoundingClientRect();
    const x = r.left + r.width / 2 - frame.left;
    setAt((was) => (tap && was?.i === i ? null : { i, x, right: x < frame.width / 2 }));
  };

  return (
    <div
      ref={box}
      className={`chart-draw${className ? ` ${className}` : ""}`}
      aria-hidden="true"
      {...(card
        ? {
            onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
              if (e.pointerType === "mouse") pick(e, false);
            },
            onPointerLeave: (e: PointerEvent<HTMLDivElement>) => {
              if (e.pointerType === "mouse") setAt(null);
            },
            onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
              if (e.pointerType !== "mouse") pick(e, true);
            },
          }
        : {})}
    >
      <div ref={plot} />
      {card && at && (
        <div className="chart-card" style={at.right ? { left: at.x + 12 } : { right: `calc(100% - ${at.x - 12}px)` }}>
          {card(at.i)}
        </div>
      )}
    </div>
  );
}
