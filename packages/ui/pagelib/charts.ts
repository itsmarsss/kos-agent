// The charts library a page names, as a global: a page has no build step and no imports.
// Each chart is drawn again when its box changes width, so its text stays at its size on a
// phone instead of shrinking with a viewBox drawn for another width.
import { bar, line, pie, type Series } from "./chartdraw.js";

type Draw = (el: Element, data: Series) => void;

/** A width change smaller than this is a scrollbar coming or going, not a new layout. */
const REDRAW_PX = 4;

const drawn = new WeakMap<Element, { draw: Draw; data: Series; width: number }>();
const watch =
  typeof ResizeObserver === "function"
    ? new ResizeObserver((entries) => {
        for (const e of entries) {
          const was = drawn.get(e.target);
          const width = Math.round(e.contentRect.width);
          if (!was || Math.abs(width - was.width) <= REDRAW_PX) continue;
          was.width = width;
          // After this frame's layout, so the redraw never feeds back into the observer's own pass.
          requestAnimationFrame(() => was.draw(e.target, was.data));
        }
      })
    : undefined;

const kept =
  (draw: Draw): Draw =>
  (el, data) => {
    draw(el, data);
    drawn.set(el, { draw, data, width: Math.round(el.getBoundingClientRect().width) });
    watch?.observe(el);
  };

Object.assign(window, { KosCharts: { bar: kept(bar), line: kept(line), pie: kept(pie) } });
