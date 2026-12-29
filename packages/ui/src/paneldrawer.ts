import { motionStill, springCurve, useFocusTrap, useRaise, useSheetDrag, useSheetMode } from "@kos/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";

import { useBackCloses } from "./backcloses.js";

/**
 * The chats page's third column, the project's or the blob's panel, as a
 * drawer over the chat where the page has no room for it.
 *
 * The width is the stylesheet's too: its container query on the page
 * (chats-room) folds the column at the same width.
 */
export const PANEL_ROOM = 880;

/**
 * The chat's least beside the panel, the grid's gaps included: what is left
 * at PANEL_ROOM once the list (240) and the panel at its narrowest (160)
 * are drawn. Dragged wider than this leaves, the panel stops; it squeezed
 * the chat to 350 px at 1440, its title on two lines and its box cut.
 */
export const CHAT_ROOM = 480;

/** The element's width as laid out, kept up as it resizes; 0 until it has been. */
export function useWidthOf(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  // Measured before the first paint, so a narrow window does not draw the panel at its kept width and then slide.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Its content box, as the observer reports it.
    const style = getComputedStyle(el);
    setWidth(el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) || 0);
    if (typeof ResizeObserver !== "function") return;
    const watch = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return width;
}

/** Whether the element is wider than the given width, kept up as it resizes; so until it has been laid out. */
export function useRoomFor(ref: RefObject<HTMLElement | null>, width: number): boolean {
  const room = useWidthOf(ref);
  return room === 0 || room > width;
}

/**
 * How wide the panel is drawn: as wide as the owner made it, while the chat
 * keeps CHAT_ROOM beside it and the list; never under the panel's least.
 * `room` is the page's width (0 before it is laid out: as wanted).
 */
export function panelWidthFor(wanted: number, room: number, list: number, least: number): number {
  if (room <= 0) return wanted;
  return Math.max(least, Math.min(wanted, Math.floor(room - list - CHAT_ROOM)));
}

/**
 * The panel's own element's state: slid shut it is inert, out of the tab
 * order and the reader's view (aria-hidden alone left Tab landing on its
 * buttons in a column no wider than its border); a drawer it is a modal,
 * until it is shut and on its way out.
 */
export function panelFrame(hidden: boolean, modal: boolean): { inert?: boolean; role?: "dialog"; "aria-modal"?: boolean } {
  return { ...(hidden ? { inert: true } : {}), ...(modal && !hidden ? { role: "dialog", "aria-modal": true } : {}) };
}

/**
 * The classes a panel adds while it is a drawer on a phone: the kit's sheet
 * from the foot, as every other drawer is there.
 */
export function usePanelSheet(modal: boolean): string {
  return useSheetMode() && modal ? " kos-sheet" : "";
}

export interface PanelDrawer {
  open: boolean;
  /** Drawn as a drawer: open, or on its way out. */
  drawn: boolean;
  toggle: () => void;
  close: () => void;
}

/**
 * The panel's travel as a drawer, the kit's (`fromSide`, `fromFoot`): in from
 * the page's side, or from a phone's foot, and back out, on the one spring;
 * turned round, it goes from where it is. Scripted, as the panel is the
 * column's own element and stays in the page: `drawn` holds it a drawer until
 * it is out. Asked to move less, it is there and gone at once.
 */
function useTravel(panel: RefObject<HTMLElement | null>, open: boolean, foot: boolean, fits: boolean): boolean {
  const [held, setHeld] = useState(open);
  if (open && !held) setHeld(true);
  const run = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const el = panel.current;
    const from = run.current && el ? getComputedStyle(el).transform : undefined;
    const rest = (): void => {
      run.current?.cancel();
      run.current = null;
    };
    if (!held) return rest();
    const gone = (): void => {
      setHeld(false);
      // Where a finger let go of it is not where it opens next.
      if (el) el.style.translate = el.style.transition = "";
    };
    if (!el || fits || motionStill() || typeof el.animate !== "function") {
      rest();
      return open ? undefined : gone();
    }
    const out = foot ? "translateY(100%)" : "translateX(100%)";
    const { easing, ms } = springCurve();
    rest();
    // Held at its end, so it is not back at rest for the frame before it is taken out.
    const going = el.animate([{ transform: from ?? (open ? out : "none") }, { transform: open ? "none" : out }], { duration: ms, easing: CSS.supports("animation-timing-function", "linear(0, 1)") ? easing : "ease-out", fill: "both" });
    run.current = going;
    going.onfinish = () => (open ? rest() : gone());
  }, [open, held, fits]);
  return held && !fits;
}

/**
 * The drawer's state, while the room is short: opened and shut by the
 * panel's toggle, shut by its backdrop or Escape, never remembered, and shut
 * once there is room again. Open, it is a modal (the panel draws it so): the
 * tab key stays in it, and shut, the focus goes back to the toggle. An
 * Escape a dialog over it already took, or one pressed while any sheet is
 * over it, is not the drawer's.
 */
export function usePanelDrawer(root: RefObject<HTMLElement | null>, fits: boolean): PanelDrawer {
  const [open, setOpen] = useState(false);
  // The panel is the column's own element, drawn by whoever shows it; it is found when asked for.
  const panel = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        return root.current?.querySelector<HTMLElement>(".project-panel") ?? null;
      },
    }),
    [root],
  );
  // Escape shuts it only while it is the sheet on top (layers.ts): a sheet over it, Quick Look too, has it first.
  useFocusTrap(panel, open, { start: panel, onEscape: () => setOpen(false) });
  useEffect(() => {
    if (fits) setOpen(false);
  }, [fits]);
  const close = (): void => setOpen(false);
  // On a phone a finger pulls it down to shut it, and Back shuts it and leaves the chat.
  const sheet = useSheetMode();
  useSheetDrag(panel, open && sheet, close);
  useBackCloses(open, close);
  const drawn = useTravel(panel, open, sheet, fits);
  useRaise(panel, open, drawn);
  return { open, drawn, toggle: () => setOpen((v) => !v), close };
}
