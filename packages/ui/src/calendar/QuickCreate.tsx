import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, m } from "motion/react";
import { ease, float, useDismiss, Leaves } from "@kos/kit";

import { timesWords } from "./drag.js";
import type { Times } from "./edit.js";

/** Where a new event was swept out or pressed, and the box drawn for it, which the popover sits beside. */
export interface QuickDraft {
  times: Times;
  at: { left: number; top: number; right: number; bottom: number };
}

const WIDTH = 300;
const EDGE = 8;
const GAP = 10;

/** Beside the new block: to its right where there is room, else its left, else under it; always inside the window. */
function placeBeside(at: QuickDraft["at"], height: number): { left: number; top: number } {
  const room = window.innerWidth;
  let left = at.right + GAP;
  if (left + WIDTH > room - EDGE) left = at.left - GAP - WIDTH;
  let top = at.top;
  if (left < EDGE) {
    left = Math.min(Math.max(EDGE, at.left), room - WIDTH - EDGE);
    top = at.bottom + GAP;
  }
  return { left: Math.max(EDGE, left), top: Math.max(EDGE, Math.min(top, window.innerHeight - height - EDGE)) };
}

/**
 * A new event in a few words, as Google Calendar asks: a title over the
 * times swept out, Enter or Save to make it a KOS event with the default
 * reminder, More options for the whole form with both carried over.
 * Escape or a press away drops it and the block it was drawn with.
 */
export function QuickCreate({ draft, zone, busy, error, onSave, onMore, onCancel }: { draft: QuickDraft | null; zone: string; busy: boolean; error: string | null; onSave: (title: string) => void; onMore: (title: string) => void; onCancel: () => void }): ReactElement {
  const [title, setTitle] = useState("");
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useDismiss(draft !== null, onCancel, { inside: [box], escape: "dialog", scroll: false });
  useLayoutEffect(() => {
    setTitle("");
    if (!draft) {
      setSpot(null);
      return;
    }
    setSpot(placeBeside(draft.at, box.current?.getBoundingClientRect().height ?? 150));
  }, [draft]);
  // Once placed (it is hidden until then, and a hidden field takes no focus), the title is where the keys go.
  useEffect(() => {
    if (spot) field.current?.focus({ preventScroll: true });
  }, [spot]);
  const save = (): void => {
    if (title.trim() && !busy) onSave(title.trim());
  };
  return createPortal(
    <AnimatePresence>
      {draft && (
        <Leaves>
          <m.div ref={box} className="cal-quick" role="dialog" aria-label="New event" variants={float} initial="hidden" animate="show" exit="hidden" transition={ease} style={spot ? { left: spot.left, top: spot.top, width: WIDTH } : { left: 0, top: 0, width: WIDTH, visibility: "hidden" }}>
            <input
              ref={field}
              className="kos-input cal-quick-title"
              placeholder="Add a title"
              aria-label="Title"
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  save();
                }
              }}
            />
            <p className="cal-quick-when">{timesWords(draft.times, zone, false)}</p>
            {error && (
              <p className="cal-sheet-error" role="alert">
                {error}
              </p>
            )}
            <div className="cal-quick-acts">
              <button type="button" className="btn btn--sm" onClick={() => onMore(title.trim())}>
                More options
              </button>
              <button type="button" className="btn btn--sm btn--primary" disabled={!title.trim() || busy} onClick={save}>
                Save
              </button>
            </div>
          </m.div>
        </Leaves>
      )}
    </AnimatePresence>,
    document.body,
  );
}
