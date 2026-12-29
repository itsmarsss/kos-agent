import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { EASE } from "@kos/shared";
import { AnimatePresence, m, useIsPresent } from "motion/react";

import { CheckIcon, ChevronLeft } from "./icons.js";
import { IconButton } from "./kit.js";
import { MenuMore } from "./MenuMore.js";
import { Leaves } from "./Leaves.js";
import { useBackCloses } from "./backcloses.js";
import { openLayer, useOverHost } from "./layers.js";
import { ease, float, fromFoot, spring } from "./motion.js";
import { openedByKeys } from "./useFocusTrap.js";
import { useSheetDrag, useSheetMode } from "./sheetDrag.js";
import { motionStill } from "./still.js";
import { useTopGround } from "./topstrip.js";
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

/** What a sheet's menu is about, over its rows: the thing's name, a line under it, and its mark where its row has one. */
export interface MenuAbout {
  name: string;
  note?: string;
  mark?: ReactNode;
  /** It came in another's place in the sheet (the message box's mode, from its Add): the way back to that. */
  onBack?: () => void;
}

/** A surface no wider than a phone that is a desk's all the same (KOS for Chrome's panel): its menus stay cards. */
export const DeskMenus = createContext(false);

/** Whether a menu is a sheet from the foot here. */
export function useMenuSheets(): boolean {
  const desk = useContext(DeskMenus);
  return useSheetMode() && !desk;
}

/** The sheet a menu's rows are in, and how tall it last was. */
interface SheetBox {
  box: RefObject<HTMLDivElement | null>;
  tall: { now: number; going?: Animation | undefined };
}
const InSheet = createContext<SheetBox | null>(null);
const Shut = createContext<() => void>(() => undefined);

/** Shuts the menu a row of its own is in, as a choice does; nothing outside one. */
export function useMenuShut(): () => void {
  return useContext(Shut);
}

/** Takes a sheet from the height it had to the one what it holds now gives it, on the ease. Asked as it is drawn again, by whatever in it changed. */
function sizeSheet({ box, tall }: SheetBox): void {
  const el = box.current;
  if (!el) return;
  const from = tall.going?.playState === "running" ? el.offsetHeight : tall.now;
  tall.going?.cancel();
  tall.going = undefined;
  tall.now = el.offsetHeight;
  if (!from || from === tall.now || motionStill()) return;
  const going = el.animate?.([{ height: `${from}px` }, { height: `${tall.now}px` }], { duration: EASE.duration * 1000, easing: `cubic-bezier(${EASE.curve.join()})` });
  if (!going) return;
  tall.going = going;
  // What is out of sight only while it moves is not more to scroll to.
  el.dataset["sizing"] = "";
  const done = (): void => {
    if (tall.going === going || !tall.going) delete el.dataset["sizing"];
  };
  going.onfinish = done;
  going.oncancel = done;
}

/**
 * For a row that asks once: the menu's sheet to ask in, in place of the
 * rows, so no second one comes over it; null on a desk, where it asks beside
 * its row.
 */
export function useMenuSheet(): HTMLElement | null {
  const sheet = useContext(InSheet);
  useLayoutEffect(() => {
    if (sheet) sizeSheet(sheet);
  });
  return sheet?.box.current ?? null;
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
  /** What it stands clear of, over or under the whole of it and at its edge, where the anchor is one control of a larger thing. */
  clear?: RefObject<HTMLElement | null>;
  /** Or a point (a right click, a selected row): the menu's corner goes there. */
  at?: { x: number; y: number };
  /** With a point, the box that was pressed there: the menu hangs from that as it stood, and a press on it shuts the menu as one anywhere else does. */
  over?: DOMRect;
  side?: MenuSide;
  /** Which edges line up: the anchor's start with the menu's, or its end with the menu's. */
  align?: "start" | "end";
  /** A quiet line over the rows: what they are about. A screen reader has it from `label`. */
  head?: string;
  /** What it is about, where it is a sheet and hangs from nothing: `head` or `label` without it. */
  about?: MenuAbout;
  /** A card on a phone too: one row at the button a pointer pressed. */
  card?: boolean;
  items?: MenuItem[];
  /** Before the rows: what it says, where it is opened to be read (`role` dialog). */
  lead?: ReactNode;
  /** `dialog` where it is opened to be read, its rows, if any, what to do about it. */
  role?: "menu" | "dialog";
  /** Rows of its own (a confirm), after the items; each a `.kos-menu-row` with a menu role. */
  children?: ReactNode;
  className?: string;
}

/**
 * The pointers that are down, each by its id and kind. A menu opened at a
 * point while one is (a finger's long press, which draws it under the
 * finger) takes no choice until every one of those presses has ended: the
 * finger's lift would press whatever row lay under it, and a second finger's
 * tap while the first holds is not a choice either.
 */
const down = new Map<number, string>();
/** How many pointer events the window has heard: a click with none since a menu opened came from no pointer (a screen reader's, a script's). */
let heard = 0;
if (typeof window !== "undefined") {
  window.addEventListener(
    "pointerdown",
    (e) => {
      heard += 1;
      // A first pointer of its kind coming down means none of that kind was: a lift the window never heard (a native menu took it) is forgotten here.
      if (e.isPrimary) for (const [id, kind] of down) if (kind === e.pointerType) down.delete(id);
      down.set(e.pointerId, e.pointerType);
    },
    true,
  );
  for (const lift of ["pointerup", "pointercancel"])
    window.addEventListener(
      lift,
      (e) => {
        heard += 1;
        down.delete((e as PointerEvent).pointerId);
      },
      true,
    );
  // Nor is one the page left mid-press.
  window.addEventListener("blur", () => down.clear());
}

/** How long after the opening finger lifts the focus is put back in the menu: past the lift's own click and the focus it moves. */
const LIFT_MS = 150;
const GAP = 6;
const MARGIN = 8;
const ROWS = "[role^='menuitem']:not(:disabled), [role='dialog'] .kos-menu-row:not(:disabled), [role='switch'], .kos-menu-list a[href]";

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
  // From its other edge where it would leave the window by this one, and has the room.
  const byEnd = align === "end" ? anchor.right - box.width >= MARGIN || anchor.left + box.width > room.width - MARGIN : anchor.left + box.width > room.width - MARGIN && anchor.right - box.width >= MARGIN;
  const left = byEnd ? anchor.right - box.width : anchor.left;
  return { left: clamp(left, box.width, room.width), top: clamp(top, box.height, room.height), origin: `${down ? "top" : "bottom"} ${byEnd ? "right" : "left"}` };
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
 * it, Tab shuts it and goes on. A press away, a scroll that moves what it
 * hangs by (any, at a point) or a resize shuts it.
 * Taller than the window, it is as tall as the window and scrolls (`MenuMore`).
 *
 * On a phone it is a sheet from the foot instead, its rows flush under the
 * name of what it is about; a press on the dimmed page, a pull down and Back
 * shut it too.
 */
export function Menu({ open, onClose, label, anchor, clear, at, over, side = "below", align = "end", head, about, card = false, items = [], lead, role = "menu", children, className }: MenuProps): ReactElement {
  const host = useOverHost(open);
  return createPortal(
    <AnimatePresence>
      {open && (
        <Leaves back={false}>
          <MenuBox onClose={onClose} label={label} anchor={anchor} clear={clear} at={at} over={over} side={side} align={align} head={head} about={about} card={card} items={items} lead={lead} role={role} className={className}>
            {children}
          </MenuBox>
        </Leaves>
      )}
    </AnimatePresence>,
    host,
  );
}

function MenuBox({ onClose, label, anchor, clear, at, over, side, align, head, about, card, items, lead, role, children, className }: Required<Pick<MenuProps, "onClose" | "label" | "side" | "align" | "card" | "items" | "role">> & Pick<MenuProps, "lead" | "anchor" | "clear" | "at" | "over" | "head" | "about" | "children" | "className">): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLDivElement>(null);
  const dimTop = useTopGround(dim);
  const sheet = useMenuSheets() && !card;
  const { name, note, mark, onBack } = about ?? { name: head ?? label };
  const [sized] = useState<SheetBox>(() => ({ box, tall: { now: 0 } }));
  useLayoutEffect(() => {
    if (sheet) sizeSheet(sized);
  });
  const [spot, setSpot] = useState<{ left: number; top: number; origin: string } | null>(null);
  /** The presses down as it opened at a point: the long press that drew it under a finger, and any finger beside it. */
  const openers = useRef<Set<number>>(new Set(at !== undefined ? down.keys() : []));
  const held = (): boolean => [...openers.current].some((id) => down.has(id));
  /** Whether the press now on the menu may choose: one begun on it with no opening press still down. */
  const armed = useRef(false);
  const heardAtOpen = useRef(heard);
  /** Until a click of its own: the next of a run of clicks (`detail`) is still the one on what opened it. */
  const unclicked = useRef(true);
  /** Still open: a menu that has been shut is drawn a moment longer as it leaves, and takes no focus then. */
  const here = useIsPresent();
  const present = useRef(here);
  present.current = here;
  useEffect(() => {
    if (openers.current.size === 0) return;
    // The opening lift moves the focus to the row the finger was on: once it is over the menu has it again, for a keyboard's
    // arrows and Escape. Once, for that lift alone: a later lift is a tap that chooses or shuts, and the focus is then the
    // choice's (a field a verb opened) or the opener's.
    let timer: number | undefined;
    const stop = (): void => {
      window.removeEventListener("pointerup", lift, true);
      window.removeEventListener("pointercancel", lift, true);
    };
    function lift(): void {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (held()) return;
        stop();
        if (present.current && box.current && !box.current.contains(document.activeElement)) (sheet ? box.current : box.current.querySelector<HTMLElement>(ROWS))?.focus({ preventScroll: true });
      }, LIFT_MS);
    }
    window.addEventListener("pointerup", lift, true);
    window.addEventListener("pointercancel", lift, true);
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, []);
  useDismiss(here && !sheet, onClose, { inside: [box, ...(anchor ? [anchor] : [])], by: anchor, escape: false });
  const shut = (back: boolean): void => {
    onClose();
    // To what opened it, unless closing it gave the focus a place of its own.
    if (back && (box.current?.contains(document.activeElement) || document.activeElement === document.body)) anchor?.current?.focus({ preventScroll: true });
  };
  useSheetDrag(box, here && sheet, () => shut(true), dim);
  const leave = useBackCloses(here && sheet, () => shut(true), { hangs: true });
  // The page behind holds still, and a sheet under this one leaves it the keys.
  useEffect(() => (here && sheet ? openLayer(() => box.current).close : undefined), [here, sheet]);
  // Measured and placed before the first paint, then the focus goes in.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || sheet) return;
    const by = anchor?.current?.getBoundingClientRect() ?? null;
    const off = clear?.current?.getBoundingClientRect();
    setSpot(menuPlace({ width: el.offsetWidth, height: el.offsetHeight }, over ?? (by && (off ?? by)), at, side, align));
  }, [at?.x, at?.y, sheet]);
  // Once placed (hidden until then, and a hidden row takes no focus), the focus goes to its first row; again when it is opened anew before it had gone.
  const placed = sheet || spot !== null;
  useLayoutEffect(() => {
    // A sheet a finger opened has it itself, no row lit as if it were chosen: the arrows go in from there.
    if (!placed || !here) return;
    if (sheet && list.current) list.current.scrollTop = 0;
    ((sheet && !openedByKeys()) || role === "dialog" ? box.current : box.current?.querySelector<HTMLElement>(ROWS))?.focus({ preventScroll: true });
  }, [placed, here, sheet && name]);
  const ticks = items.some((item) => item.checked !== undefined);

  const keys = (e: KeyboardEvent<HTMLDivElement>): void => {
    // A question one of its rows asks has its own keys.
    if (e.target instanceof Element && e.target.closest("[role='alertdialog']")) return;
    const stops = [...(box.current?.querySelectorAll<HTMLElement>(ROWS) ?? [])];
    const now = stops.indexOf(document.activeElement as HTMLElement);
    const go = (i: number): void => {
      // Only to be read: the arrows scroll it.
      if (stops.length === 0) return;
      e.preventDefault();
      stops[(i + stops.length) % stops.length]?.focus();
    };
    if (e.key === "ArrowDown") go(now + 1);
    else if (e.key === "ArrowUp") go(now < 0 ? -1 : now - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(-1);
    else if (e.key === "Escape") {
      // Its own Escape, never the sheet's it is drawn over.
      e.preventDefault();
      e.stopPropagation();
      if (sheet && onBack) onBack();
      else shut(true);
    } else if (e.key === "Tab") {
      if (role === "dialog" && !e.shiftKey && now < stops.length - 1) go(now + 1);
      else if (role === "dialog" && e.shiftKey) {
        e.preventDefault();
        shut(true);
      } else shut(false);
    }
  };

  const presses = {
    onPointerDownCapture: (e: ReactPointerEvent): void => {
      // A pointer pressing the menu has ended whatever press of its own opened it (a mouse's right button, then its left). A first
      // pointer of its kind doing so means no finger is down beside it, and a press of another kind still counted as down is a lift
      // the window never heard: neither is waited for.
      if (e.isPrimary) openers.current.clear();
      else openers.current.delete(e.pointerId);
      armed.current = !held();
    },
    onClickCapture: (e: MouseEvent): void => {
      // A key's click (no detail) chooses. A pointer's chooses only as the end of a press begun on the menu with no opening press still
      // down: the opening finger's own lift, and a second finger's tap while the first holds, are swallowed here and go no further,
      // never through to the row under the menu.
      if (e.detail === 0) return;
      // Nor is the second click of two on what opened it, however slow, where the menu came over that.
      if (e.detail > 1 && unclicked.current) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      unclicked.current = false;
      // So does one that no pointer made (assistive tech that clicks with a detail): nothing has been pressed or lifted since it opened,
      // and the click names no pointer. One that does is a lift that came between the press opening the menu and its being drawn.
      if (heard === heardAtOpen.current && !(e.nativeEvent as PointerEvent).pointerType) return;
      const mine = armed.current;
      armed.current = false;
      if (mine) return;
      e.preventDefault();
      e.stopPropagation();
    },
    onContextMenu: (e: MouseEvent): void => e.preventDefault(),
  };
  const rows = (
    <>
      {lead}
      {items.map((item, i) => (
        <button
          key={item.id ?? (items.filter((other) => other.label === item.label).length > 1 ? `${i}:${item.label}` : item.label)}
          type="button"
          role={role === "dialog" ? undefined : item.checked === undefined ? "menuitem" : item.toggle ? "menuitemcheckbox" : "menuitemradio"}
          aria-checked={item.checked}
          tabIndex={-1}
          className={["kos-menu-row", item.danger && "is-danger", item.divided && "is-divided"].filter(Boolean).join(" ")}
          disabled={item.disabled}
          onClick={() => {
            // A layer ticked on or off keeps the menu open, so the next can be ticked too.
            if (!item.toggle) {
              leave();
              onClose();
            }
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
      <Shut.Provider value={() => shut(true)}>{children}</Shut.Provider>
    </>
  );
  if (sheet) {
    return (
      <div className="kos-menu-over kos-pop" {...presses}>
        <m.div ref={dimTop} className="kos-menu-dim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={ease} onClick={() => shut(true)} />
        <m.div ref={box} className="kos-menu kos-menu--sheet kos-sheet" role={role} aria-modal={role === "dialog" || undefined} aria-label={label} tabIndex={-1} variants={fromFoot} initial="hidden" animate="show" exit="hidden" transition={spring} onKeyDown={keys}>
          <div className="kos-menu-about">
            {onBack ? (
              <IconButton className="kos-menu-back" label="Back" onClick={onBack}>
                <ChevronLeft size={18} title="" />
              </IconButton>
            ) : (
              mark && (
                <span className="kos-menu-mark" aria-hidden="true">
                  {mark}
                </span>
              )
            )}
            <div aria-hidden="true">
              <p>{name}</p>
              {note && <small>{note}</small>}
            </div>
          </div>
          <div ref={list} className="kos-menu-list">
            <MenuMore way="up" box={list} />
            <InSheet.Provider value={sized}>{rows}</InSheet.Provider>
            <MenuMore way="down" box={list} />
          </div>
        </m.div>
      </div>
    );
  }
  return (
    <m.div
      ref={box}
      className={["kos-menu", "kos-pop", className].filter(Boolean).join(" ")}
      role={role}
      aria-label={label}
      tabIndex={role === "dialog" ? -1 : undefined}
      style={spot ? { left: spot.left, top: spot.top, transformOrigin: spot.origin } : { left: 0, top: 0, visibility: "hidden" }}
      variants={float}
      initial="hidden"
      animate="show"
      exit="hidden"
      transition={ease}
      onKeyDown={keys}
      {...presses}
    >
      <MenuMore way="up" box={box} />
      {head && (
        <p className="kos-menu-head" aria-hidden="true">
          {head}
        </p>
      )}
      {rows}
      <MenuMore way="down" box={box} />
    </m.div>
  );
}

/** What a menu's thing is, under its verbs: quiet lines that press nothing (when a chat began, when it was last used). */
export function MenuFacts({ about, facts }: { about?: string | undefined; facts: readonly { label: string; value: ReactNode }[] }): ReactElement {
  return (
    <div className="kos-menu-facts" role="note">
      {about && <p>{about}</p>}
      {facts.map((f) => (
        <p key={f.label}>
          {f.label} {f.value}
        </p>
      ))}
    </div>
  );
}
