import { useEffect, useRef, type RefObject } from "react";

/**
 * Says which ends of a row that scrolls sideways have more past it, as
 * `data-more` ("start", "end" or both) on the row, so its edge fades there
 * (kit.css): on a phone the last tabs or chips sat off screen with
 * nothing to say they were there.
 *
 * The ref goes on the row itself, or on a wrapper with `selector` naming
 * the row inside it, for a kit piece that takes no ref of its own. A box
 * that scrolls down instead (`axis` "y") is marked `data-more-y`, and its
 * content is watched too, since it can grow under a box of a fixed height.
 */
/** `ready` is for an element drawn only once something has loaded: the row is looked for again when it turns true. */
export function useEdgeFade<T extends HTMLElement>(selector?: string, axis: "x" | "y" = "x", ready = true): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = selector ? ref.current?.querySelector<HTMLElement>(selector) : ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const attr = axis === "x" ? "more" : "moreY";
    const mark = (): void => {
      const [at, seen, whole] = axis === "x" ? [el.scrollLeft, el.clientWidth, el.scrollWidth] : [el.scrollTop, el.clientHeight, el.scrollHeight];
      const ends = [at > 1 ? "start" : "", at + seen < whole - 1 ? "end" : ""].filter(Boolean).join(" ");
      if (ends) el.dataset[attr] = ends;
      else delete el.dataset[attr];
    };
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    // The box keeps its size while what is in it grows (a face loading, a section arriving): watch the items too.
    const seen = new ResizeObserver(mark);
    const watch = (): void => {
      seen.disconnect();
      seen.observe(el);
      for (const item of el.children) seen.observe(item);
    };
    watch();
    const items = new MutationObserver(watch);
    items.observe(el, { childList: true });
    return () => {
      el.removeEventListener("scroll", mark);
      seen.disconnect();
      items.disconnect();
    };
  }, [selector, axis, ready]);
  return ref;
}

/**
 * Scroll a row that scrolls sideways so its chosen item is in sight, by the
 * row alone (the page does not move): on a phone a tab chosen past the edge,
 * by a link or a search, was chosen out of sight.
 */
export function showChosen(row: HTMLElement | null, selector: string): void {
  const on = row?.querySelector<HTMLElement>(selector);
  if (!row || !on || row.scrollWidth <= row.clientWidth) return;
  const left = on.offsetLeft - row.offsetLeft;
  // A row that runs under the window's edges has its gutter there, which is where it fades.
  const gutter = parseFloat(getComputedStyle(row).paddingInlineEnd) || 0;
  if (left >= row.scrollLeft + gutter && left + on.offsetWidth <= row.scrollLeft + row.clientWidth - gutter) return;
  row.scrollLeft = Math.max(0, left - (row.clientWidth - on.offsetWidth) / 2);
}
