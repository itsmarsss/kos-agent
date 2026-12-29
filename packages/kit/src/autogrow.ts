import { useEffect, type RefObject } from "react";

/** How many lines a composer grows to before it scrolls: the dashboard's, and every surface's. */
export const COMPOSER_ROWS = 12;

/**
 * Grow a textarea with what is typed, up to a ceiling, then scroll inside it.
 * The composer of the dashboard's chat and of KOS for Chrome's side panel.
 *
 * A fixed three-row box means a long message is written through a slot, and a
 * one-word message reserves three rows of a thread that could have used them.
 * The box must take its height from this (`flex: none` in a column), not
 * from its row count. A `max-height` on the box is a ceiling too, so a
 * short window caps it lower and it scrolls there.
 */
export function useAutoGrow(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  maxRows = COMPOSER_ROWS,
  /**
   * What the box is drawn for (the chat): sized again when it comes, since
   * a box drawn after the first render was never sized while empty, and its
   * first line then grew it by less than a line.
   */
  drawnFor?: unknown,
): void {
  const size = (): void => {
    const el = ref.current;
    if (!el) return;
    // Reset first: without it the box can only ever get taller. What holds it keeps its height meanwhile, or all round
    // it is laid out for a box of one line: a short thread over it then has nothing to scroll, and is put at its top.
    const holder = el.parentElement!;
    const { height, boxSizing } = holder.style;
    Object.assign(holder.style, { height: `${holder.getBoundingClientRect().height}px`, boxSizing: "border-box" });
    el.style.height = "auto";
    const style = getComputedStyle(el);
    const line = parseFloat(style.lineHeight || "20") || 20;
    // A border-box's height holds its border too, or one line is drawn a little short of a line.
    const edge = style.boxSizing === "border-box" ? (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0) : 0;
    const pad = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0) + edge;
    const grown = grownHeight(el.scrollHeight, line, pad, maxRows);
    // A sheet's own ceiling (a short window's 40vh) holds too: past it the box scrolls rather than clipping unseen.
    const ceiling = parseFloat(style.maxHeight);
    const clamped = Number.isFinite(ceiling) && grown.height > ceiling;
    el.style.height = `${clamped ? ceiling : grown.height}px`;
    el.style.overflowY = grown.scrolls || clamped ? "auto" : "hidden";
    Object.assign(holder.style, { height, boxSizing });
  };
  useEffect(size, [ref, value, maxRows, drawnFor]);
  // A window turned or resized wraps the words anew and may lower the ceiling: a box left as it was would clip its last lines unseen.
  useEffect(() => {
    window.addEventListener("resize", size);
    return () => window.removeEventListener("resize", size);
  }, [ref, maxRows]);
}

/**
 * A box's height for what it holds, a whole number of its lines and never
 * more than `maxRows` of them. The content's own height, taken as it came,
 * grew the box by a line and a bit, then a line less a bit, as the
 * fractions of a line height rounded one way and the other.
 */
export function grownHeight(contentHeight: number, line: number, pad: number, maxRows: number): { height: number; scrolls: boolean } {
  const rows = Math.max(1, Math.round((contentHeight - pad) / line));
  return { height: Math.min(rows, maxRows) * line + pad, scrolls: rows > maxRows };
}
