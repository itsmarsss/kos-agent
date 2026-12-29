import { useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, m } from "motion/react";

import { ease, useDismiss, useFocusTrap, useMenuSheet, Leaves } from "@kos/kit";

import { useBackCloses } from "./backcloses.js";
import { offOwnLayer } from "./navhistory.js";

/**
 * The small parts every page is built from, so they are built the same way.
 *
 * Before this, each page grew its own: five label styles, three kinds of
 * section head, chips in four shapes, and an empty state per page. Moving
 * between pages read as moving between applications. These are the one
 * version of each: docs/ui.md says when to use which, and
 * docs/components.md where each app keeps it.
 */

/**
 * A setting in a list: its words, which open on a click, and its control at
 * the right. For a list of things with a switch each: as stacked fields,
 * every item was a name, then a checkbox on a line of its own, then its
 * description, and four of them read as twelve lines.
 */
/**
 * `note` is a line under the hint that a click does not have to open: where
 * the thing stands now (a device's build). `after` goes under the words,
 * outside the press that opens them, for what is selected or pressed on its
 * own (a command to copy).
 */
export function FieldRow({ label, hint, note, after, badge, meta, className, children }: { label: string; hint?: ReactNode; note?: ReactNode; after?: ReactNode; badge?: ReactNode; meta?: ReactNode; className?: string; children: ReactNode }): ReactElement {
  // A row's words open on click: a skill's description can run to a
  // paragraph of triggers, and fourteen of those is a wall.
  const [open, setOpen] = useState(false);
  return (
    <div className={`set-field set-field--row${open ? " is-open" : ""}${className ? ` ${className}` : ""}`} data-field={label}>
      <button type="button" className="set-field-text" onClick={() => setOpen((v) => !v)} title={open ? "Less" : "More"}>
        <div className="set-label">
          <span>{label}</span>
          {badge}
        </div>
        {hint && <p className="set-hint">{hint}</p>}
        {note && <p className="set-hint set-hint--open">{note}</p>}
        {open && meta}
      </button>
      <div className="set-field-control">{children}</div>
      {after && <div className="set-field-after">{after}</div>}
    </div>
  );
}

/**
 * A command for the owner to run in Terminal: selectable, with Copy beside it that says Copied for a moment, at one width.
 * `what` names it for Copy's label when it is something else to copy whole (a meeting's address); `shown` draws it
 * otherwise than whole (a sign-in code large, an address cut to fit); `actions` go before Copy (an address's Open).
 */
export function CommandLine({ command, what = "the command", shown, actions, className }: { command: string; what?: string; shown?: ReactNode; actions?: ReactNode; className?: string }): ReactElement {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    void navigator.clipboard.writeText(command).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    });
  };
  return (
    <div className={`command-line${className ? ` ${className}` : ""}`}>
      {shown ?? <code>{command}</code>}
      {actions}
      <button type="button" className="btn btn--sm command-copy" onClick={copy} aria-label={copied ? "Copied" : `Copy ${what}`}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/**
 * A small window fixed beside the thing that opened it: a colour picker, a
 * confirmation. Fixed to the viewport, so no card, drawer or modal clips
 * it, and placed below the anchor or above it when there is no room.
 */
export function useAnchoredPop(
  size: { width: number; height: number },
  /** What to measure, when the wrap has no box of its own (a menu renders it as `display: contents`). */
  anchor?: React.RefObject<HTMLElement | null>,
): {
  at: { top: number; left: number } | null;
  open: boolean;
  toggle: () => void;
  close: () => void;
  wrap: React.RefObject<HTMLDivElement | null>;
  pop: React.RefObject<HTMLDivElement | null>;
} {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  /** Over its button, where it went for want of room under it: the line it ends on, so its drawn height keeps it off the button. */
  const over = useRef<number | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const open = at !== null;
  const close = (): void => setAt(null);
  const toggle = (): void => {
    if (at) {
      setAt(null);
      return;
    }
    const box = (anchor?.current ?? wrap.current)?.getBoundingClientRect();
    if (!box) return;
    const below = box.bottom + 6 + size.height <= window.innerHeight;
    over.current = below ? null : box.top - 6;
    setAt({
      top: below ? box.bottom + 6 : Math.max(8, box.top - 6 - size.height),
      left: Math.min(box.left, Math.max(8, window.innerWidth - size.width - 8)),
    });
  };
  // Placed by the size it was guessed at; drawn, by the size it is: never past the window's edges.
  useLayoutEffect(() => {
    const box = at && pop.current?.getBoundingClientRect();
    if (!at || !box) return;
    const left = Math.max(8, Math.min(at.left, window.innerWidth - box.width - 8));
    const top = Math.max(8, Math.min(over.current === null ? at.top : over.current - box.height, window.innerHeight - box.height - 8));
    if (left !== at.left || top !== at.top) setAt({ top, left });
  }, [at]);
  // It closes on a press outside it, on Escape, or when the page moves under it.
  useDismiss(open, close, { inside: [pop, wrap], by: anchor ?? wrap });
  return { at, open, toggle, close, wrap, pop };
}

export interface ConfirmButtonProps {
  /** The button as it sits in the page. */
  label: string;
  /** The line in the window: what goes, and that it cannot be undone. */
  text: string;
  /** The button in the window; the label again when absent. */
  confirmLabel?: string;
  onConfirm: () => void;
  className?: string;
  disabled?: boolean;
  title?: string;
  /** "menuitem" when the button is one item of a menu. */
  role?: string;
  /** A symbol in place of the label, which then names the button: a row's quiet delete. */
  icon?: ReactNode;
  /** -1 for a button reached by the arrow keys from its row rather than by Tab. */
  tabIndex?: number;
}

/**
 * A destructive verb as the last row of a menu (a ⋯, a held row's): in
 * danger after a rule, asking once before it acts, as every delete does.
 */
export function ConfirmRow({ label, text, confirmLabel, onConfirm, disabled, onDone }: Pick<ConfirmButtonProps, "label" | "text" | "confirmLabel" | "onConfirm" | "disabled"> & { onDone: () => void }): ReactElement {
  // Confirmed, the menu shuts with it (`onDone`, its page's close): a row still listed while its delete is on its way must not take a second one.
  const confirmed = (): void => {
    onDone();
    onConfirm();
  };
  return <ConfirmButton role="menuitem" className="kos-menu-row is-danger is-divided" label={label} text={text} {...(confirmLabel !== undefined ? { confirmLabel } : {})} {...(disabled ? { disabled } : {})} onConfirm={confirmed} />;
}

/**
 * Something that cannot be undone asks once, right where it was pressed:
 * a small window beside the button with one line and the choice. Not a
 * dialog in the middle of the page, and not a button that changes its
 * words on the first press. Every delete on the site uses this.
 */
export function ConfirmButton({ label, text, confirmLabel, onConfirm, className = "btn btn--sm btn--danger", disabled = false, title, role, icon, tabIndex }: ConfirmButtonProps): ReactElement {
  // Measured from the button: inside a menu the wrap is `display: contents`
  // and has no box, which put the window at the top left of the page.
  const button = useRef<HTMLButtonElement>(null);
  const { at, open, toggle, close, wrap, pop } = useAnchoredPop({ width: 280, height: 96 }, button);
  const textId = useId();
  /** On a phone, a menu's row asks in the menu's own sheet, in place of its rows. */
  const sheet = useMenuSheet(at !== null);
  // A modal choice while it is up: the keys stay in it, and go back to the button as it shuts.
  useFocusTrap(pop, at !== null, { onEscape: close });
  // Over a drawer, one Back takes the question away and leaves the drawer.
  useBackCloses(at !== null, close);
  return (
    <div className="confirm-wrap" ref={wrap}>
      <button ref={button} type="button" role={role} className={className} disabled={disabled} title={title ?? (icon ? label : undefined)} aria-label={icon ? label : undefined} aria-expanded={open} tabIndex={tabIndex} onClick={toggle}>
        {icon ?? label}
      </button>
      {createPortal(
        <AnimatePresence>
          {at && (
            <Leaves>
              <m.div
                className={sheet ? "confirm-pop" : "kos-pop confirm-pop"}
                ref={pop}
                role="alertdialog"
                aria-modal="true"
                aria-label={label}
                aria-describedby={textId}
                {...(sheet ? { initial: { opacity: 0 }, animate: { opacity: 1 } } : { style: { top: at.top, left: at.left }, initial: { opacity: 0, scale: 0.96, y: -4 }, animate: { opacity: 1, scale: 1, y: 0 }, exit: { opacity: 0, scale: 0.97, y: -3 } })}
                transition={ease}
              >
                <p className="confirm-text" id={textId}>
                  {text}
                </p>
                {/* Cancel first and with the focus, what it confirms last in danger: one stray Enter never destroys. */}
                <div className="confirm-acts">
                  <button type="button" className="btn btn--sm btn--ghost" autoFocus onClick={close}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm btn--danger"
                    onClick={() => {
                      close();
                      // Once its own Back entry is gone (the drawer under it keeps its own): a confirm that leaves starts from the entry under the question's.
                      offOwnLayer(onConfirm);
                    }}
                  >
                    {confirmLabel ?? label}
                  </button>
                </div>
              </m.div>
            </Leaves>
          )}
        </AnimatePresence>,
        sheet ?? document.body,
      )}
    </div>
  );
}
