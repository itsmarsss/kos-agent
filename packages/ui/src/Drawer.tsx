import { Fragment, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, m } from "motion/react";

import { ease, fromFoot, fromSide, Leaves, SheetHead, spring, useFocusTrap, useSheetDrag, useSheetMode, useTopGround, useOverHost } from "@kos/kit";

import { useBackCloses } from "./backcloses.js";

/** The dim over the page: a fade in and out, on its own layer. */
const DIM = { hidden: { opacity: 0 }, show: { opacity: 1 } };

/**
 * A panel that slides in from the right.
 *
 * The house style for anything with more than a field or two in it: a build
 * log, a project, a schedule, a run. A centred dialog covers the list you
 * opened it from, and going from one row to the next means closing and
 * reopening; a drawer leaves the list in place beside it.
 *
 * Modals are kept for the small, blocking questions -- rename this, are you
 * sure -- where covering the page for a moment is the point. Both have the
 * one head (an × to close), the one foot (`SheetFoot`) and the one focus:
 * it goes in as the sheet opens, the tab key stays inside, Escape shuts it
 * and the focus goes back to what opened it (`useFocusTrap`). Back shuts it
 * and leaves the page where it was (`useBackCloses`), unless the address
 * opened it (`backCloses={false}`): then the address's own entry is what
 * Back leaves, and its close goes through the address.
 *
 * It is always drawn by its caller and opened with `open`, never drawn only
 * while there is something to show: shut, it travels back out with the title
 * and the content it last had, whatever its caller has cleared by then.
 *
 * On a phone it is a sheet from the foot (`.kos-sheet`): it rises, and a
 * finger pulls it down to shut it. Under a finger its first field waits for
 * a tap rather than raising the keyboard over half of it.
 */
export function Drawer({
  open,
  title,
  subtitle,
  lead,
  actions,
  onClose,
  children,
  footer,
  wide,
  className,
  backCloses = true,
}: {
  open: boolean;
  title: string;
  /** A line under the title: what this is, or which one of them. */
  subtitle?: ReactNode;
  /** The thing's own mark before its title: a blob's face. */
  lead?: ReactNode;
  /** Beside the ×: its ⋯. */
  actions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** Its `SheetFoot`, pinned to the bottom so the actions do not scroll away. */
  footer?: ReactNode;
  /** For content that needs the room, like a form beside its explanation. */
  wide?: boolean;
  /** A class of its own on the panel, for what its content lays out. */
  className?: string;
  /** Whether it makes an entry of its own for Back to shut; false for one the address opens, whose entry is already there. */
  backCloses?: boolean;
}): ReactElement {
  const box = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLDivElement>(null);
  const sheet = useSheetMode();
  const boxTop = useTopGround(box);
  const dimTop = useTopGround(dim);
  // Opened again while it was still on its way out, it starts afresh rather than with what was typed before.
  const [round, setRound] = useState({ open, n: 0 });
  if (round.open !== open) setRound({ open, n: open ? round.n + 1 : round.n });
  useFocusTrap(box, open, { start: body, onEscape: onClose, fieldsWait: true });
  useBackCloses(open && backCloses, onClose);
  useSheetDrag(box, open && sheet, onClose, dim);

  const host = useOverHost(open);
  return createPortal(
    <AnimatePresence>
      {open && (
        <Leaves>
          {/* The frame holds the dim and the sheet side by side: a pull fades the dim alone, never the sheet over it. */}
          <m.div className="drawer-backdrop" data-phone="" initial="hidden" animate="show" exit="hidden" onClick={onClose}>
            <m.div ref={dimTop} className="drawer-dim" aria-hidden="true" variants={DIM} transition={ease} />
            <m.aside
              ref={boxTop}
              className={["drawer", wide && "drawer--wide", sheet && "kos-sheet", className].filter(Boolean).join(" ")}
              role="dialog"
              aria-modal="true"
              aria-label={title}
              variants={sheet ? fromFoot : fromSide}
              initial="hidden"
              animate="show"
              exit="hidden"
              transition={spring}
              onClick={(e) => e.stopPropagation()}
            >
              <SheetHead title={title} subtitle={subtitle} lead={lead} actions={actions} onClose={onClose} />
              <div className="drawer-body" ref={body}>
                <Fragment key={round.n}>{children}</Fragment>
              </div>
              {footer}
            </m.aside>
          </m.div>
        </Leaves>
      )}
    </AnimatePresence>,
    host,
  );
}
