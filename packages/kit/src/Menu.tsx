import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, m } from "motion/react";

import { CheckIcon } from "./icons.js";
import { ease, float } from "./motion.js";
import { useDismiss } from "./useDismiss.js";

/** One thing a menu does. */
export interface MenuItem {
  /** What the menu knows the row by, where two rows may share a label (two accounts both called Google). */
  id?: string;
  label: string;
  act: () => void;
  danger?: boolean;
  /** A rule above it: the start of another group. */
  divided?: boolean;
  disabled?: boolean;
  /** The keys that do the same, said at the right. */
  keys?: string;
  /** A line under the label saying what it does, for an item whose name does not say it alone. */
  hint?: string;
  /** One of a set of choices (the view, the sort): ticked when it is the one in force. */
  checked?: boolean;
  /** With `checked`, on or off on its own (a layer shown) rather than one of a set. */
  toggle?: boolean;
}

/** Which side of what opened it a menu hangs from, and which of its edges lines up with it. */
export type MenuSide = "below" | "above" | "right";

export interface MenuProps {
  open: boolean;
  onClose: () => void;
  /** What a screen reader calls it. */
  label: string;
  /** The button that opened it: the menu hangs from it, and the focus goes back to it on Escape. */
  anchor?: RefObject<HTMLElement | null>;
  /** Or a point (a right click, a selected row): the menu's corner goes there. */
  at?: { x: number; y: number };
  side?: MenuSide;
  /** Which edges line up: the anchor's start with the menu's, or its end with the menu's. */
  align?: "start" | "end";
  items?: MenuItem[];
  /** Rows of its own (a confirm), after the items; each a `.kos-menu-row` with a menu role. */
  children?: ReactNode;
  className?: string;
}

/**
 * The pointers that are down, each by its id. A menu opened at a point while
 * one is (a finger's long press, which draws it under the finger) takes no
 * press until every press has ended: the finger's lift would press whatever
 * row lay under it, and a second finger's lift is not the first's.
 */
const down = new Set<number>();
/** How many presses have begun: a menu opened under one knows a later click for its own by a press begun since. */
let presses = 0;
if (typeof window !== "undefined") {
  window.addEventListener(
    "pointerdown",
    (e) => {
      down.add(e.pointerId);
      presses += 1;
    },
    true,
  );
  for (const lift of ["pointerup", "pointercancel"]) window.addEventListener(lift, (e) => void down.delete((e as PointerEvent).pointerId), true);
  // A lift the window never heard (the page left mid-press) is not waited for.
  window.addEventListener("blur", () => down.clear());
}

/** How long after the last finger lifts a menu opened under it takes a press: past the lift's own click. */
const LIFT_MS = 150;
const GAP = 6;
const MARGIN = 8;
const ROWS = "[role^='menuitem']:not(:disabled)";

/** Where the menu's box goes: against its side of the anchor, flipped when there is no room, kept inside the window. */
export function menuPlace(box: { width: number; height: number }, anchor: DOMRect | null, at: { x: number; y: number } | undefined, side: MenuSide, align: "start" | "end"): { left: number; top: number; origin: string } {
  const room = { width: window.innerWidth, height: window.innerHeight };
  const clamp = (v: number, size: number, max: number): number => Math.max(MARGIN, Math.min(v, max - size - MARGIN));
  if (!anchor) {
    const x = at?.x ?? 0;
    const y = at?.y ?? 0;
    const up = y + box.height > room.height - MARGIN && y - box.height >= MARGIN;
    return { left: clamp(x, box.width, room.width), top: clamp(up ? y - box.height : y, box.height, room.height), origin: up ? "bottom left" : "top left" };
  }
  if (side === "right") {
    const fits = anchor.right + GAP + box.width <= room.width - MARGIN;
    const left = fits ? anchor.right + GAP : anchor.left - GAP - box.width;
    const top = align === "end" ? anchor.bottom - box.height : anchor.top;
    return { left: clamp(left, box.width, room.width), top: clamp(top, box.height, room.height), origin: `${align === "end" ? "bottom" : "top"} ${fits ? "left" : "right"}` };
  }
  const below = room.height - anchor.bottom - GAP - MARGIN;
  const above = anchor.top - GAP - MARGIN;
  const down = side === "below" ? box.height <= below || below >= above : box.height > above && below > above;
  const top = down ? anchor.bottom + GAP : anchor.top - GAP - box.height;
  const left = align === "end" ? anchor.right - box.width : anchor.left;
  return { left: clamp(left, box.width, room.width), top: clamp(top, box.height, room.height), origin: `${down ? "top" : "bottom"} ${align === "end" ? "right" : "left"}` };
}

/**
 * The one menu: what a ⋯, a More or a right click opens. Drawn at the body,
 * fixed and kept inside the window, so a list that clips its overflow never
 * cuts it off; placed before it is first painted, so it fades in where and
 * as big as it will be (a fade and a scale from 0.98, from the corner it
 * hangs by). One geometry (docs/design.md, Menu): `panel`, a `line-strong`
 * border, radius 10 and 3 px in, rows of 7.
 *
 * Its keys: the focus goes to the first row as it opens, the arrows, Home and
 * End walk the rows, Escape shuts it and gives the focus back to what opened
 * it, Tab shuts it and goes on. A press away, a scroll or a resize shuts it.
 */
export function Menu({ open, onClose, label, anchor, at, side = "below", align = "end", items = [], children, className }: MenuProps): ReactElement {
  return createPortal(
    <AnimatePresence>
      {open && (
        <MenuBox onClose={onClose} label={label} anchor={anchor} at={at} side={side} align={align} items={items} className={className}>
          {children}
        </MenuBox>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function MenuBox({ onClose, label, anchor, at, side, align, items, children, className }: Required<Pick<MenuProps, "onClose" | "label" | "side" | "align" | "items">> & Pick<MenuProps, "anchor" | "at" | "children" | "className">): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<{ left: number; top: number; origin: string } | null>(null);
  const [waiting, setWaiting] = useState(() => at !== undefined && down.size > 0);
  /** The presses begun by the time a menu opened under one: that press's own click, whenever it comes, is not a choice. */
  const under = useRef(at !== undefined && down.size > 0 ? presses : -1);
  useEffect(() => {
    if (!waiting) return;
    // After the lift's own click has gone where it was going, and only once no press is left. The click comes a task or more after
    // the lift, in no fixed order with a timer of 0: LIFT_MS is longer than that and shorter than any finger's next tap.
    let timer: number | undefined;
    const lift = (): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => down.size === 0 && setWaiting(false), LIFT_MS);
    };
    // A finger that lifted between the menu's first draw and this listener is not waited for.
    lift();
    window.addEventListener("pointerup", lift, true);
    window.addEventListener("pointercancel", lift, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerup", lift, true);
      window.removeEventListener("pointercancel", lift, true);
    };
  }, [waiting]);
  useDismiss(true, onClose, { inside: [box, ...(anchor ? [anchor] : [])], escape: false });
  // Measured and placed before the first paint, then the focus goes in.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setSpot(menuPlace({ width: el.offsetWidth, height: el.offsetHeight }, anchor?.current?.getBoundingClientRect() ?? null, at, side, align));
  }, [at?.x, at?.y]);
  // Once placed (hidden until then, and a hidden row takes no focus), the focus goes to its first row.
  const placed = spot !== null;
  useLayoutEffect(() => {
    if (placed) box.current?.querySelector<HTMLElement>(ROWS)?.focus({ preventScroll: true });
  }, [placed]);
  const ticks = items.some((item) => item.checked !== undefined);

  const shut = (back: boolean): void => {
    onClose();
    if (back) anchor?.current?.focus();
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>): void => {
    const rows = [...(box.current?.querySelectorAll<HTMLElement>(ROWS) ?? [])];
    const now = rows.indexOf(document.activeElement as HTMLElement);
    const go = (i: number): void => {
      e.preventDefault();
      rows[(i + rows.length) % rows.length]?.focus();
    };
    if (e.key === "ArrowDown") go(now + 1);
    else if (e.key === "ArrowUp") go(now < 0 ? -1 : now - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(-1);
    else if (e.key === "Escape") {
      // Its own Escape, never the sheet's it is drawn over.
      e.preventDefault();
      e.stopPropagation();
      shut(true);
    } else if (e.key === "Tab") shut(false);
  };

  return (
    <m.div
      ref={box}
      className={["kos-menu", "kos-pop", waiting && "is-waiting", className].filter(Boolean).join(" ")}
      role="menu"
      aria-label={label}
      style={spot ? { left: spot.left, top: spot.top, transformOrigin: spot.origin } : { left: 0, top: 0, visibility: "hidden" }}
      variants={float}
      initial="hidden"
      animate="show"
      exit="hidden"
      transition={ease}
      onKeyDown={keys}
      onClickCapture={(e) => {
        // A pointer's click with no press of its own since the menu opened is the lift of the press that opened it (a key's click has no detail).
        if (e.detail === 0 || under.current !== presses) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item, i) => (
        <button
          key={item.id ?? (items.filter((other) => other.label === item.label).length > 1 ? `${i}:${item.label}` : item.label)}
          type="button"
          role={item.checked === undefined ? "menuitem" : item.toggle ? "menuitemcheckbox" : "menuitemradio"}
          aria-checked={item.checked}
          tabIndex={-1}
          className={["kos-menu-row", item.danger && "is-danger", item.divided && "is-divided"].filter(Boolean).join(" ")}
          disabled={item.disabled}
          onClick={() => {
            // A layer ticked on or off keeps the menu open, so the next can be ticked too.
            if (!item.toggle) onClose();
            item.act();
          }}
        >
          {ticks && <span className="kos-menu-tick">{item.checked && <CheckIcon size={13} title="" />}</span>}
          {item.hint ? (
            <span className="kos-menu-label kos-menu-label--hint">
              <span>{item.label}</span>
              <small className="kos-menu-hint">{item.hint}</small>
            </span>
          ) : (
            <span className="kos-menu-label">{item.label}</span>
          )}
          {item.keys && <kbd className="kos-menu-keys">{item.keys}</kbd>}
        </button>
      ))}
      {children}
    </m.div>
  );
}
