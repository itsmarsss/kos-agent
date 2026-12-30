import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from "react";

import { CloseIcon } from "./icons.js";
import { IconButton } from "./kit.js";

/**
 * The head and foot every sheet has, a drawer from the side and a dialog in
 * the middle alike: the title (and a line under it) with an × to close at the
 * right; the actions at the foot, right-aligned, Cancel a secondary button
 * and the one thing the sheet is for last, in the accent. Something that
 * destroys sits apart at the far left, so it is never the button under the
 * hand that reached for Save.
 */
export interface SheetHeadProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** The thing's own mark before its title: a blob's face. */
  lead?: ReactNode;
  /** Beside the ×: its ⋯. */
  actions?: ReactNode;
  onClose: () => void;
  id?: string;
}

export function SheetHead({ title, subtitle, lead, actions, onClose, id }: SheetHeadProps): ReactElement {
  return (
    <header className="sheet-head">
      {lead && <span className="sheet-lead">{lead}</span>}
      <div className="sheet-titles">
        <h2 className="sheet-title" id={id}>
          {title}
        </h2>
        {subtitle && <p className="sheet-sub">{subtitle}</p>}
      </div>
      {actions}
      <IconButton label="Close" onClick={onClose}>
        <CloseIcon title="" />
      </IconButton>
    </header>
  );
}

export interface SheetFootProps {
  /** The sheet's one action: a primary button, a submit for its form, last. */
  primary?: ReactNode;
  /** Closes the sheet without doing anything; absent, there is no Cancel (a sheet that only shows). */
  onCancel?: () => void;
  /** What Cancel says when it is not Cancel: Close, on a sheet with nothing to save. */
  cancelLabel?: string;
  /** Something that destroys (Delete, Wipe), set apart at the far left. */
  danger?: ReactNode;
  /** A quiet word before the buttons: where it goes, why it cannot yet. */
  note?: ReactNode;
  /**
   * Why the primary is off, while it is: shown as the note, and tied to the
   * button, so a held Create says what it waits for ("Give it a name first.")
   * rather than sitting grey.
   */
  held?: string;
  /** What the primary lets KOS do, said and tied to it the same way. */
  allows?: string;
  /**
   * Drawn at the end of the sheet's body by a form that keeps its own state
   * (a blob's file, a schedule): the same foot, stuck to the bottom
   * of the body as it scrolls, edge to edge as the sheet's own foot is.
   */
  inline?: boolean;
}

export function SheetFoot({ primary, onCancel, cancelLabel = "Cancel", danger, note, held, allows, inline = false }: SheetFootProps): ReactElement {
  const saidId = useId();
  const said = held ?? allows;
  const action = said && isValidElement<{ "aria-describedby"?: string }>(primary) ? cloneElement(primary, { "aria-describedby": saidId }) : primary;
  return (
    <footer className={inline ? "sheet-foot sheet-foot--inline" : "sheet-foot"}>
      {danger && <span className="sheet-foot-danger">{danger}</span>}
      <span className="sheet-foot-note" {...(said ? { id: saidId } : {})}>
        {said ?? note}
      </span>
      {onCancel && (
        <button type="button" className="btn" onClick={onCancel}>
          {cancelLabel}
        </button>
      )}
      {action}
    </footer>
  );
}
