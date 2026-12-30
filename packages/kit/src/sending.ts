import { useReducedMotionConfig } from "motion/react";
import { useLayoutEffect, useRef, type RefObject } from "react";

import { EDITABLE, isFinger, passFocus } from "./useFocusTrap.js";

/**
 * A form while it is sent, and after (docs/components.md, Rows first). On
 * its way its fields take nothing, as what is typed then would go with the
 * sheet. Back and refused, what is at fault comes into view, wherever the
 * sheet is scrolled to: a `Field` with an error, or a row of `ValueRows`
 * with a problem, which opens. The one place this is done, so no form does
 * it for itself. `presses` counts the presses to send it: one the form
 * itself refused, sending nothing, brings its fault into view as well.
 */
export function useSending(form: RefObject<HTMLFormElement | null>, sending: boolean, presses = 0): void {
  const still = useReducedMotionConfig() === true;
  const was = useRef(sending);
  const at = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (was.current === sending) return;
    was.current = sending;
    const el = form.current;
    if (sending) {
      at.current = document.activeElement;
      el?.setAttribute("inert", "");
      return;
    }
    el?.removeAttribute("inert");
    // A field in an inert form, or a button off meanwhile, was let go of.
    if (document.activeElement === document.body && at.current instanceof HTMLElement) passFocus(at.current);
    if (el) showFault(el, still);
  }, [form, sending, still]);
  const pressed = useRef(presses);
  useLayoutEffect(() => {
    if (pressed.current === presses) return;
    pressed.current = presses;
    if (!sending && form.current) showFault(form.current, still);
  }, [form, presses, sending, still]);
}

function showFault(form: HTMLElement, still: boolean): void {
  const fault = form.querySelector<HTMLElement>("[data-fault]");
  if (!fault) return;
  const head = fault.querySelector<HTMLElement>(":scope > button.value-row-head");
  const shut = head?.getAttribute("aria-expanded") === "false";
  if (!isFinger()) passFocus(shut ? head : (fault.querySelector<HTMLElement>(EDITABLE) ?? fault.querySelector<HTMLElement>("button")));
  // Its row comes into view again once it is as tall as it gets.
  if (shut) head?.click();
  bringIn(fault, still);
}

/** All of a part of a sheet in view, or its top where it is taller than the room. */
export function bringIn(part: HTMLElement | null, still: boolean): void {
  const room = part?.closest<HTMLElement>(".drawer-body, .modal-body, .list-pane-body");
  if (!part || !room) return;
  const at = part.getBoundingClientRect();
  const view = room.getBoundingClientRect();
  const by = Math.min(at.top - view.top, Math.max(0, at.bottom - view.bottom));
  if (Math.abs(by) > 1) room.scrollBy({ top: by, behavior: still ? "auto" : "smooth" });
}
