import { useInsertionEffect, useLayoutEffect, useRef, type ReactElement, type ReactNode, type SyntheticEvent } from "react";
import { useIsPresent } from "motion/react";

import { useRaise } from "./layers.js";
import { followTop } from "./topstrip.js";
import { openerOf, restoreFocus } from "./useFocusTrap.js";

/**
 * What comes and goes over the page, the one child of its `AnimatePresence`
 * (docs/design.md, Motion). Shut, it is drawn a moment longer as it leaves,
 * and takes nothing by then: no press, no key, no focus, so a second press
 * on Send, or an Enter after Escape, does nothing twice and what is under it
 * has the page at once.
 *
 * The focus goes back to what opened it first, as `inert` would only drop
 * it; `back={false}` for a menu, which gives it to its own anchor, or leaves
 * it where the choice put it. `here` is for what holds its own last content
 * and has no `AnimatePresence` (a list's pane). `part` is for a part of what
 * is open already (a sheet's row, its foot), which is no layer of its own.
 */
export function Leaves({ children, back = true, here: told, part = false }: { children: ReactNode; back?: boolean; here?: boolean; part?: boolean }): ReactElement {
  const present = useIsPresent();
  const here = told ?? present;
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  // Over all that is open; on its way out it keeps its place.
  useRaise(box, here && !part, !part);
  // Opened again before it had gone: let go before what is in it asks for the focus, which its own layout effects do ahead of this one's.
  useInsertionEffect(() => {
    if (here) box.current?.removeAttribute("inert");
  }, [here]);
  useLayoutEffect(() => {
    const el = box.current!;
    // It comes and fades, or goes: the strip at the top with it.
    if (!part) followTop(el);
    if (here) {
      opener.current = openerOf(el);
      return;
    }
    if (back && el.contains(document.activeElement)) restoreFocus(opener.current);
    el.setAttribute("inert", "");
  }, [here]);
  // A script's click and an event already under way are not stopped by `inert`.
  const stop = here
    ? undefined
    : (e: SyntheticEvent): void => {
        e.preventDefault();
        e.stopPropagation();
      };
  return (
    <div ref={box} className="kos-leaves" data-leaving={here ? undefined : ""} onClickCapture={stop} onPointerDownCapture={stop} onPointerMoveCapture={stop} onPointerUpCapture={stop} onKeyDownCapture={stop} onKeyUpCapture={stop} onSubmitCapture={stop}>
      {children}
    </div>
  );
}
