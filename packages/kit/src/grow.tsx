import { useEffect, useRef, useState, type ReactElement } from "react";

/**
 * A long list drawn a stretch at a time.
 *
 * Hundreds of rows drawn at once cost every later draw of the page they
 * are on, though a screen shows twenty. The list draws its first `step`
 * rows and the next stretch as its end comes near the screen (`GrowMore`,
 * put after the last row drawn). `reach` is a row that must be drawn (the
 * one chosen). How far a list had grown is kept by its `name` for the
 * tab's life, so coming back to it lands where it was.
 */
const grown = new Map<string, number>();

export function useGrowing(name: string, total: number, { step = 60, reach = -1 }: { step?: number; reach?: number } = {}): { shown: number; more: (() => void) | undefined } {
  const [count, setCount] = useState(() => grown.get(name) ?? step);
  const needed = reach >= count ? Math.ceil((reach + 1) / step) * step : count;
  const shown = Math.min(total, needed);
  useEffect(() => void grown.set(name, needed), [name, needed]);
  return { shown, more: shown < total ? () => setCount(needed + step) : undefined };
}

/** The end of the rows drawn so far: as it nears the screen, the next stretch is asked for. Nothing to see or to read. */
export function GrowMore({ onMore, as: Tag = "li" }: { onMore: () => void; as?: "li" | "div" }): ReactElement {
  const mark = useRef<HTMLLIElement & HTMLDivElement>(null);
  const latest = useRef(onMore);
  latest.current = onMore;
  useEffect(() => {
    const el = mark.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver((seen) => seen.some((s) => s.isIntersecting) && latest.current(), { rootMargin: "600px 0px" });
    watch.observe(el);
    return () => watch.disconnect();
  });
  return <Tag ref={mark} className="grow-more" aria-hidden="true" />;
}
