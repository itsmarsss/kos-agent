import { useEffect, useRef, type ReactElement, type RefObject } from "react";

import { ChevronDown, ChevronUp } from "./icons.js";
import { pointerMoved } from "./pointer.js";
import { motionStill } from "./still.js";

/** How deep the chevron's place at a menu's edge is, where no words show. */
const STRIP = 16;
/** A row's height where none is at the edge. */
const ROW = 30;
/** How much may be out of sight with nothing to see in it: the menu's edge and the air in a row round its words. */
const BLANK = 9;
/** How long the pointer rests on it before the rows move, and how long each takes. */
const REST_MS = 250;
const PACE_MS = 90;
const ROWS = "[role^='menuitem'], [role='option'], .kos-menu-row, .kos-menu-head, .box-menu-switch, .box-menu-link, .box-menu-rows > span";

const unit = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * How the row that goes past a menu's edge gives way there: every row before
 * it is whole and plain, it alone fades, by how much of it is out (`shown`,
 * in 0 to 1), and nothing past it shows. In px in from the edge, where the
 * row begins and ends, and how much of it shows at each. As KOS for Mac's
 * `RowFade`.
 */
export function rowFade(shown: number, row: number): { inner: number; outer: number; near: number; far: number } {
  const inner = STRIP + shown * row;
  return { inner, outer: inner - row, near: unit(2.5 * shown - 1), far: unit(2.5 * shown - 1.5) };
}

/**
 * The chevron at an edge of a menu that scrolls (`box`), there only while
 * there is more that way, over the row that fades. Pressed it goes on by what
 * shows; the pointer moved onto it and resting there goes on a row at a time. The first child
 * of what scrolls for `up`, the last for `down`. Not for the keyboard or a
 * screen reader, which have every row.
 */
export function MenuMore({ way, box }: { way: "up" | "down"; box: RefObject<HTMLElement | null> }): ReactElement {
  const at = useRef<HTMLSpanElement>(null);
  const row = useRef(ROW);
  const going = useRef<number | undefined>(undefined);
  const up = way === "up";
  useEffect(() => {
    const el = box.current;
    const sign = at.current;
    if (!el || !sign) return undefined;
    const mark = (): void => {
      const left = up ? el.scrollTop : el.scrollHeight - el.clientHeight - el.scrollTop;
      sign.hidden = left <= BLANK;
      if (sign.hidden) return;
      const seen = el.getBoundingClientRect();
      /** How far in from the edge a side of a row is. */
      const within = (y: number): number => (up ? y - seen.top - el.clientTop : seen.bottom - el.clientTop - y);
      let shown = 1;
      for (const one of el.querySelectorAll(ROWS)) {
        const r = one.getBoundingClientRect();
        const inner = within(up ? r.bottom : r.top);
        const outer = within(up ? r.top : r.bottom);
        if (inner <= STRIP || outer > STRIP || inner === outer) continue;
        row.current = inner - outer;
        shown = (inner - STRIP) / row.current;
        break;
      }
      const fade = rowFade(shown, row.current);
      for (const [name, value] of Object.entries({ inner: `${fade.inner}px`, reach: `${fade.outer < STRIP ? fade.inner : STRIP}px`, outer: `${fade.outer}px`, near: `${100 - fade.near * 100}%`, far: `${100 - fade.far * 100}%` })) sign.style.setProperty(`--${name}`, value);
    };
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(mark) : undefined;
    for (const one of [el, ...el.children]) sizes?.observe(one);
    return () => {
      el.removeEventListener("scroll", mark);
      sizes?.disconnect();
    };
  });
  const stop = (): void => {
    window.clearTimeout(going.current);
    going.current = undefined;
  };
  useEffect(() => stop, []);
  const go = (by: number, smooth: boolean): void => box.current?.scrollBy({ top: up ? -by : by, behavior: smooth && !motionStill() ? "smooth" : "auto" });
  const rest = (wait: number): void => {
    stop();
    going.current = window.setTimeout(() => {
      if (at.current?.hidden) return stop();
      go(row.current, false);
      rest(PACE_MS);
    }, wait);
  };
  return (
    <span ref={at} className="menu-more" data-way={way} aria-hidden="true" hidden>
      <button
        type="button"
        tabIndex={-1}
        // The keyboard stays on the row it is on.
        onPointerDown={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          const shows = (box.current?.clientHeight ?? 0) - 2 * STRIP;
          go(Math.max(row.current, (Math.floor(shows / row.current) - 1) * row.current), true);
        }}
        // Not for one that comes under a still pointer: the menu would run to its end by itself.
        onPointerMove={(e) => e.pointerType === "mouse" && going.current === undefined && pointerMoved() && rest(REST_MS)}
        onPointerLeave={stop}
      >
        {up ? <ChevronUp size={12} title="" /> : <ChevronDown size={12} title="" />}
      </button>
    </span>
  );
}
