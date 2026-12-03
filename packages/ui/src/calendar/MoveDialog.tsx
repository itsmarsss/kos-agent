import { useEffect, type ReactElement } from "react";
import { SheetFoot } from "@kos/kit";

import type { CalendarItem, CalendarScope } from "../api.js";
import { Modal } from "../Modal.js";
import { timesWords } from "./drag.js";
import type { Times } from "./edit.js";
import { isRepeating } from "./items.js";
import { dayWords } from "./time.js";

/** A drag let go, waiting on the owner: the item, where it was, where it would go, and whether its length changed or it moved. */
export interface PendingMove {
  item: CalendarItem;
  mode: "move" | "resize";
  was: Times;
  now: Times;
}

/**
 * Every drag that changes something ends here, so a slip of the mouse moves
 * nothing: what moves, from and to, in words, and Move or Cancel. Enter
 * moves, Escape cancels and the block goes back. A repeating event asks
 * here which of it moves (this one or all of them), in the same dialog.
 */
export function MoveDialog({
  pending,
  zone,
  allowAll = true,
  onMove,
  onCancel,
}: {
  pending: PendingMove | null;
  zone: string;
  /** A repeating event's whole series may move by as much: false when its rule names a day it cannot say moved. */
  allowAll?: boolean;
  onMove: (scope?: CalendarScope) => void;
  onCancel: () => void;
}): ReactElement {
  const repeating = pending ? isRepeating(pending.item) : false;
  const verb = pending?.mode === "resize" ? "Change" : "Move";
  const moment = pending ? pending.item.end === null : false;
  // Enter is Move (or This one): the dialog's own keys, wherever the focus is in it.
  useEffect(() => {
    if (!pending) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Enter" || e.defaultPrevented || e.isComposing) return;
      // Enter on a focused control is that control's own: Cancel cancels, All of them moves them all.
      if (e.target instanceof Element && e.target.closest("button, input, select, textarea, a[href]")) return;
      e.preventDefault();
      onMove(repeating ? "this" : undefined);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, repeating, onMove]);
  return (
    <Modal
      open={pending !== null}
      size="sm"
      title={pending?.item.source === "task" ? "Move a task's due date" : `${verb} ${repeating ? "a repeating event" : "this"}`}
      onClose={onCancel}
      footer={
        <SheetFoot
          onCancel={onCancel}
          primary={
            repeating ? (
              <span className="cal-scope-acts">
                {/* The keys land on the answer a slip of the mouse wants least to lose: Enter moves this one. */}
                <button type="button" className="btn btn--primary" autoFocus onClick={() => onMove("this")}>
                  This one
                </button>
                {allowAll && (
                  <button type="button" className="btn" onClick={() => onMove("all")}>
                    All of them
                  </button>
                )}
              </span>
            ) : (
              <button type="button" className="btn btn--primary" autoFocus onClick={() => onMove()}>
                {verb}
              </button>
            )
          }
        />
      }
    >
      {pending && (
        <div className="cal-move">
          <p className="cal-move-title">{pending.item.title}</p>
          <p className="cal-move-times">
            <span className="cal-move-was">{timesWords(pending.was, zone, moment)}</span>
            <span className="cal-move-arrow" aria-label="to">
              →
            </span>
            <span className="cal-move-now">{timesWords(pending.now, zone, moment)}</span>
          </p>
          {repeating && pending.item.occurrence && (
            <p className="hint">
              {allowAll
                ? `It repeats. Move only the one on ${dayWords(pending.item.occurrence, "long")}, or every one in the series by as much?`
                : `It repeats on a day its rule names, which cannot move by this much: only the one on ${dayWords(pending.item.occurrence, "long")} moves.`}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
