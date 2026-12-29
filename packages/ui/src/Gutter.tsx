import { useEffect, useRef, useState, type ReactElement } from "react";

/**
 * A drag handle between two columns.
 *
 * It sits in the gap and reports a new width for the column it belongs to
 * as the pointer moves; the page sets the width and remembers it. Arrow
 * keys move it too, folding a column at its narrowest and opening one that
 * is shut, and a double-click puts it back to its default, open.
 */
export interface GutterProps {
  /** What is being resized, for the screen reader. */
  label: string;
  value: number;
  min: number;
  max: number;
  fallback: number;
  /**
   * Which way the column grows. A column on the left of the handle grows as
   * the handle moves right; one on the right grows as it moves left.
   */
  grows: "right" | "left";
  /** Every move, while dragging or by a key. */
  onChange: (width: number) => void;
  /** Once, when a drag that moved it ends, a double-click resets it, or the keys that moved it are done: the handle left, or QUIET_MS gone by. */
  onDone: (width: number) => void;
  /** Once, where nothing was settled: a press that did not move, a drag let go folded or taken away, a key that folded or opened it. The column is as wide as it was before. */
  onLeave: () => void;
  /**
   * Dragged a little past the narrowest the column goes: the owner is
   * pushing it away, so it folds shut rather than sticking at its minimum.
   * The drag goes on, so dragging back out unfolds it again.
   */
  onCollapse?: () => void;
  onExpand?: () => void;
  /**
   * The column is shut. The handle then sits at the edge it folded to, and
   * a drag from there grows the column from nothing: once it is pulled out
   * past the minimum it opens, at the width under the pointer.
   */
  collapsed?: boolean;
  className?: string;
}

const STEP = 16;
/** Between two arrow keys of one resize. Settled at each, what the new width moves elsewhere (a pane that goes over its list, and takes the focus) would end it. */
const QUIET_MS = 1000;
/**
 * How far past the minimum the pointer goes before the column folds. Well
 * past it: the column stops shrinking at its minimum, and the fold comes
 * only when the hand is clearly pushing it into the wall.
 */
const SNAP = 60;
/** And how far back before it unfolds, so a hand resting on the line does not flap it. */
const UNSNAP = 12;

export function Gutter({ label, value, min, max, fallback, grows, onChange, onDone, onLeave, onCollapse, onExpand, collapsed = false, className }: GutterProps): ReactElement {
  const [active, setActive] = useState(false);
  /** Where the drag began: the pointer, the width it moves from, and whether the column was shut. */
  const start = useRef<{ x: number; width: number; shut: boolean; moved: boolean } | null>(null);
  /** Folded right now, by this drag or from before it. */
  const folded = useRef(false);
  /** The width the keys have moved it to, still to be settled. */
  const keyed = useRef<{ timer: ReturnType<typeof setTimeout>; settle: () => void } | null>(null);
  const settleKeys = (): void => {
    const last = keyed.current;
    if (!last) return;
    clearTimeout(last.timer);
    keyed.current = null;
    last.settle();
  };
  useEffect(() => settleKeys, []);
  const clamp = (w: number): number => Math.min(max, Math.max(min, Math.round(w)));
  const sign = grows === "right" ? 1 : -1;

  return (
    <button
      type="button"
      className={`resize-handle ${active ? "is-active" : ""} ${className ?? ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label}`}
      aria-valuenow={collapsed ? min : value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuetext={collapsed ? "Folded" : `${Math.round(value)} pixels`}
      title="Drag to resize. Double-click to reset."
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        settleKeys();
        // Shut, the column grows from nothing.
        start.current = { x: e.clientX, width: collapsed ? 0 : value, shut: collapsed, moved: false };
        folded.current = collapsed;
        setActive(true);
      }}
      onPointerMove={(e) => {
        if (!start.current || (!start.current.moved && e.clientX === start.current.x)) return;
        start.current.moved = true;
        const raw = start.current.width + sign * (e.clientX - start.current.x);
        if (onCollapse && onExpand) {
          if (!folded.current && raw < min - SNAP) {
            folded.current = true;
            onCollapse();
            return;
          }
          if (folded.current) {
            if (raw < min - UNSNAP) return;
            folded.current = false;
            onExpand();
          }
        }
        onChange(clamp(raw));
      }}
      onPointerUp={(e) => {
        if (!start.current) return;
        const { x, width, moved } = start.current;
        start.current = null;
        setActive(false);
        if (moved && !folded.current) onDone(clamp(width + sign * (e.clientX - x)));
        else onLeave();
      }}
      // Cancelled, or the pointer taken from it with no release: the drag is over, and what it did undone, a fold too.
      onLostPointerCapture={() => {
        if (!start.current) return;
        const { shut } = start.current;
        start.current = null;
        setActive(false);
        if (folded.current !== shut) (shut ? onCollapse : onExpand)?.();
        onLeave();
      }}
      onDoubleClick={() => {
        if (collapsed) onExpand?.();
        onDone(fallback);
      }}
      onKeyDown={(e) => {
        const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (dir === 0) return;
        e.preventDefault();
        const grown = sign * dir * STEP;
        // Shut, it opens at the width it had; at its narrowest, one more folds it.
        const turn = collapsed ? (grown > 0 ? onExpand : undefined) : grown < 0 && value <= min ? onCollapse : undefined;
        if (turn) {
          settleKeys();
          turn();
          onLeave();
          return;
        }
        if (collapsed) return;
        const width = clamp(value + grown);
        // At its widest a key moves nothing, so it keeps nothing: the width kept may be one this window has no room for.
        if (width === value) return keyed.current ? undefined : onLeave();
        clearTimeout(keyed.current?.timer);
        keyed.current = { timer: setTimeout(settleKeys, QUIET_MS), settle: () => onDone(width) };
        onChange(width);
      }}
      onBlur={settleKeys}
    />
  );
}
