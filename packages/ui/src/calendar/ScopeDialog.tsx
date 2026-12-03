import type { ReactElement } from "react";
import { SheetFoot } from "@kos/kit";

import type { CalendarItem, CalendarScope } from "../api.js";
import { Modal } from "../Modal.js";
import { dayWords } from "./time.js";

/** What is being done to a repeating event, so the dialog says it in its words. */
export type ScopeAct = "change" | "move" | "delete";

const TITLES: Record<ScopeAct, string> = {
  change: "Change a repeating event",
  move: "Move a repeating event",
  delete: "Delete a repeating event",
};

/**
 * Which of a repeating event a change touches: this one, or every one.
 * Asked every time, before anything is sent; Cancel sends nothing. This one
 * moves the occurrence out of the series as an event of its own (a delete
 * skips its date); all changes or removes the whole series.
 */
export function ScopeDialog({ item, act, onChoose, onCancel }: { item: CalendarItem | null; act: ScopeAct; onChoose: (scope: CalendarScope) => void; onCancel: () => void }): ReactElement {
  const day = item?.occurrence ? dayWords(item.occurrence, "long") : "";
  const danger = act === "delete";
  return (
    <Modal
      open={item !== null}
      size="sm"
      title={TITLES[act]}
      onClose={onCancel}
      footer={
        <SheetFoot
          onCancel={onCancel}
          primary={
            <span className="cal-scope-acts">
              <button type="button" className={danger ? "btn btn--danger" : "btn"} onClick={() => onChoose("this")}>
                {danger ? "Delete this one" : "This one"}
              </button>
              <button type="button" className={danger ? "btn btn--danger" : "btn btn--primary"} onClick={() => onChoose("all")}>
                {danger ? "Delete all" : "All of them"}
              </button>
            </span>
          }
        />
      }
    >
      <p className="cal-scope-text">
        “<span className="cal-scope-title">{item?.title}</span>” repeats. {danger ? "Delete" : act === "move" ? "Move" : "Change"} only the one on {day}, or every one in the series?
      </p>
    </Modal>
  );
}
