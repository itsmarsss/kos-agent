import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Marks a setting's row (`data-beside`) whose words are one line that fits
 * beside its control. On a phone (kit.css) such a line stands with its name,
 * the control centred on the two; a longer one runs the row's whole width
 * under the control.
 */
export function useLineBeside(): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  const mark = useCallback(() => {
    const row = ref.current;
    const line = row?.querySelector<HTMLElement>(":scope > .setting-text > .setting-desc");
    const control = row?.querySelector<HTMLElement>(":scope > .setting-ctl");
    if (!row || !line || !control) return void row?.removeAttribute("data-beside");
    const words = document.createRange();
    words.selectNodeContents(line);
    const style = getComputedStyle(row);
    const room = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - parseFloat(style.columnGap) - control.offsetWidth;
    // A pixel to spare, as the row's width is rounded. The same answer whichever way it is drawn now: words on two lines are wider than the place beside the control in both.
    const oneLine = line.offsetHeight < 1.5 * parseFloat(getComputedStyle(line).lineHeight);
    row.toggleAttribute("data-beside", oneLine && words.getBoundingClientRect().width + 1 <= room);
  }, []);
  // The words can change with no box changing its size, so on every render too.
  useLayoutEffect(() => {
    if (typeof ResizeObserver !== "undefined") mark();
  });
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined" || !ref.current) return undefined;
    const watch = new ResizeObserver(mark);
    watch.observe(ref.current);
    const control = ref.current.querySelector(":scope > .setting-ctl");
    if (control) watch.observe(control);
    return () => watch.disconnect();
  }, [mark]);
  return ref;
}
