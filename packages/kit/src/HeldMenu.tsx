import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from "react";

import { PHONE_WIDTH } from "./formfactor.js";
import { LONG_PRESS_MS, LONG_PRESS_SLOP, type RowProps } from "./List.js";
import { useSheetMode } from "./sheetDrag.js";
import { Menu, type MenuItem } from "./Menu.js";

/**
 * A finger's long press, one rule in every list (docs/design.md, Long
 * press): a tap opens the row, a long press opens that row's menu where the
 * finger is. The menu is the kit's `Menu`, its items the same handlers the
 * desk's hover buttons and ⋯ call: Open or the primary verb first, the row's
 * verbs, Select where the list has bulk verbs, then the destructive verb
 * last, in danger, after a rule (`heldItems` puts them in that order). A row
 * with no verbs has no menu and a long press does nothing.
 */

/** A held row's menu: what a screen reader calls it, and its items in the rule's order. */
export interface HeldMenuOf {
  label: string;
  /** A quiet line over the items: when a message was said. */
  head?: string;
  /** What a phone's sheet calls it, where `label` says more than its name; and its row's mark. */
  name?: string;
  mark?: ReactNode;
  items: readonly MenuItem[];
  /** Rows of its own after the items: a destructive verb that asks once (a confirm), each a `.kos-menu-row` with a menu role. */
  rows?: ReactNode;
}

/** What a page gives its rows and draws once. */
export interface HeldMenu {
  /** The row whose menu is open. */
  held: string | null;
  /** A `Row`'s `onHold`, and what any button of the page calls to open a row's menu at a point. */
  onHold: (id: string, at: { x: number; y: number }) => void;
  /** What a `Row` takes for its menu: the long press and whether it is open; nothing at all for a row with no verbs, which then has no long press, no More and is never lit. */
  row: (id: string) => Pick<RowProps, "onHold" | "held">;
  /**
   * For rows that are not the kit's `Row` (a tile, a rail's link, a setting):
   * spread on what holds them, each marked `data-hold-id`. A finger's long
   * press on one, or at a phone's width a right click, opens its menu; one
   * marked `data-hold-under` too has it under itself, not over what was held.
   * One marked `data-hold-hang` is a chat's words: the menu hangs from them,
   * by their "start" or their "end", or is at the finger where they are too
   * tall for that, and what they hold keeps its own presses (`OWN_PRESS`).
   */
  area: {
    onPointerDown: (e: ReactPointerEvent) => void;
    onPointerMove: (e: ReactPointerEvent) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
    onClickCapture: (e: ReactMouseEvent) => void;
    onContextMenu: (e: ReactMouseEvent) => void;
  };
  /** The menu, drawn once by the page. */
  menu: ReactElement;
  close: () => void;
}

/**
 * The rule's order from a row's verbs: `verbs` as given (Open first), then
 * Select, then `danger` after a rule. Nothing left out is drawn: a verb that
 * does not apply is passed as `false` or `undefined`.
 */
export function heldItems(verbs: readonly (MenuItem | false | null | undefined)[], last: { select?: (() => void) | undefined; danger?: readonly (MenuItem | false | null | undefined)[] } = {}): MenuItem[] {
  const kept = (list: readonly (MenuItem | false | null | undefined)[]): MenuItem[] => list.filter((item): item is MenuItem => Boolean(item));
  const out = kept(verbs);
  if (last.select) out.push({ label: "Select", act: last.select });
  kept(last.danger ?? []).forEach((item, i) => out.push({ ...item, danger: true, divided: i === 0 && out.length > 0 }));
  return out;
}

/** What in a chat's words is pressed for itself: a link, a picture, a file, code. */
const OWN_PRESS = ["a", "button", "input", "textarea", "select", "summary", "img", "video", "audio", "pre", "[role='button']", "[data-selecting]"].join();
/** Words over this much of the window are held at the finger: hung from their box, the menu would be far from it. */
const TALL = 0.5;
/** How far the ground under KOS's words, lit while they are held, reaches past them (kit.css): the menu stands clear of that, as of a bubble. */
const LIT = 7;

interface Held {
  id: string;
  at: { x: number; y: number };
  hang?: { over: DOMRect; align: "start" | "end" };
}

export function useHeldMenu(of: (id: string) => HeldMenuOf | undefined): HeldMenu {
  const [held, setHeld] = useState<Held | null>(null);
  const build = useRef(of);
  build.current = of;
  const shown = held ? of(held.id) : undefined;
  const some = (m: HeldMenuOf | undefined): m is HeldMenuOf => m !== undefined && (m.items.length > 0 || Boolean(m.rows));
  const open = some(shown);
  /** What had the focus when the menu opened (the row, or its More): the focus goes back there as the menu shuts. */
  const opener = useRef<HTMLElement | null>(null);
  const onHold = useCallback((id: string, at: Held["at"], hang?: Held["hang"]): void => {
    const m = build.current(id);
    if (m === undefined || (m.items.length === 0 && !m.rows)) return;
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    setHeld({ id, at, ...(hang ? { hang } : {}) });
  }, []);
  const close = useCallback(() => {
    setHeld(null);
    const back = opener.current;
    opener.current = null;
    // Only when the focus was the menu's to give: something that took it meanwhile (a sheet a verb opened) keeps it.
    const now = document.activeElement;
    if (back?.isConnected && (now === null || now === document.body || now.closest(".kos-menu") !== null)) back.focus({ preventScroll: true });
  }, []);
  // Its row gone (deleted, filtered away), the menu is over: it does not come back by itself if a row of that id returns.
  const gone = held !== null && !open;
  useEffect(() => {
    if (gone) setHeld(null);
  }, [gone]);

  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const fired = useRef(false);
  const touched = useRef(false);
  useEffect(() => () => window.clearTimeout(press.current?.timer), []);
  const stop = (): void => {
    window.clearTimeout(press.current?.timer);
    press.current = null;
  };
  const idAt = (target: EventTarget | null): string | undefined => {
    const row = target instanceof Element ? target.closest<HTMLElement>("[data-hold-id]") : null;
    if (!row || (row.dataset["holdHang"] !== undefined && row.dataset["holdWhole"] === undefined && row.contains((target as Element).closest(OWN_PRESS)))) return undefined;
    return row.dataset["holdId"];
  };
  const wordsAt = (target: EventTarget | null): HTMLElement | null => (target instanceof Element ? target.closest<HTMLElement>("[data-hold-hang]") : null);
  const hangOf = (target: EventTarget | null): Held["hang"] => {
    const row = wordsAt(target);
    if (!row) return undefined;
    const words = row.getBoundingClientRect();
    if (words.height > window.innerHeight * TALL) return undefined;
    if (row.dataset["holdHang"] === "end") return { over: words, align: "end" };
    return { over: new DOMRect(words.x, words.y - LIT, words.width, words.height + 2 * LIT), align: "start" };
  };
  const placeOf = (target: EventTarget | null, finger: { x: number; y: number }): { x: number; y: number } => {
    const box = target instanceof Element ? target.closest("[data-hold-id][data-hold-under]")?.getBoundingClientRect() : undefined;
    return box ? { x: box.left, y: box.bottom } : finger;
  };
  const area: HeldMenu["area"] = {
    onPointerDown: (e) => {
      fired.current = false;
      touched.current = e.pointerType === "touch";
      stop();
      const id = idAt(e.target);
      if (id === undefined || e.pointerType !== "touch") return;
      const at = { x: e.clientX, y: e.clientY };
      const place = placeOf(e.target, at);
      const timer = window.setTimeout(() => {
        press.current = null;
        fired.current = true;
        onHold(id, place, hangOf(e.target));
      }, LONG_PRESS_MS);
      press.current = { timer, ...at };
    },
    onPointerMove: (e) => {
      const at = press.current;
      if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > LONG_PRESS_SLOP) stop();
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    // The press that opened the menu ends on the row: its click opens nothing.
    onClickCapture: (e) => {
      if (!fired.current) return;
      fired.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    onContextMenu: (e) => {
      if (press.current || fired.current) return void e.preventDefault();
      const id = idAt(e.target);
      if (e.defaultPrevented || id === undefined || touched.current || wordsAt(e.target) || !window.matchMedia?.(PHONE_WIDTH).matches) return;
      if (!some(build.current(id))) return;
      e.preventDefault();
      onHold(id, placeOf(e.target, { x: e.clientX, y: e.clientY }));
    },
  };

  const menu = (
    <Menu open={open} onClose={close} label={shown?.label ?? "More"} {...(held ? { at: held.at } : {})} {...held?.hang} {...(shown?.head ? { head: shown.head } : {})} {...(shown ? { about: { name: shown.name ?? shown.label, ...(shown.head ? { note: shown.head } : {}), mark: shown.mark } } : {})} items={open ? [...shown.items] : []} className="kos-menu--held">
      {open ? shown.rows : null}
    </Menu>
  );
  const row: HeldMenu["row"] = (id) => (some(of(id)) ? { onHold, held: open && held?.id === id } : {});
  return { held: open && held ? held.id : null, onHold, row, area, menu, close };
}

/**
 * The way to a held menu without a finger, for a row that is not the kit's
 * `Row` (which draws its own): a button no finger meets, "More for <name>",
 * that opens the row's menu at the row. On a phone, where the row has no
 * buttons of its own, it is the next Tab stop after the row and the row
 * shows its ring (kit.css); on a desk a screen reader alone meets it.
 */
export function HoldMore({ id, name, menu }: { id: string; name: string; menu: Pick<HeldMenu, "onHold"> }): ReactElement {
  const phone = useSheetMode();
  return (
    <button
      type="button"
      className="hold-more sr-only"
      aria-haspopup="menu"
      aria-label={`More for ${name}`}
      tabIndex={phone ? 0 : -1}
      onClick={(e) => {
        const box = (e.currentTarget.closest("[data-hold-id]") ?? e.currentTarget).getBoundingClientRect();
        menu.onHold(id, { x: box.left + 16, y: box.bottom - 8 });
      }}
    />
  );
}
