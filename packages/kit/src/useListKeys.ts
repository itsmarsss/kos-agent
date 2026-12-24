import { useEffect, useRef, type RefObject } from "react";

import { sheetOpen } from "./layers.js";

/**
 * The one keyboard model for a list (docs/components.md, Lists): j and k
 * (or the arrows) move, Shift with them chooses as it goes, Enter opens in
 * the pane, Space previews, x chooses and Shift+X extends, Cmd+A chooses
 * every row shown, Escape closes the pane and then clears the choice, e
 * edits, and a page's own verbs by their letter.
 *
 * A key counts only when nothing is being typed into, no modifier but Shift
 * is held, and no sheet is open over the page; one a page does not handle
 * is left alone. From the page itself (the focus on its body) j and k step
 * into the list. Moving puts the focus on the row, so the row is the one
 * tab stop and a screen reader hears it; Cmd+A counts only from the list or
 * the page's body with nothing selected, so it never takes a selection of
 * words from the rest of the page.
 */
export interface ListKeys {
  /** The rows as shown, in order. */
  ids: readonly string[];
  /** Where the keys are: the row moved to last. */
  current: string | null;
  setCurrent: (id: string) => void;
  /** The list's box, where the rows are found to focus. */
  list: RefObject<HTMLElement | null>;
  onOpen?: (id: string) => void;
  onPreview?: (id: string) => void;
  onChoose?: (id: string, extend: boolean) => void;
  /** Shift+j or k: choose from the last row chosen, or the row left, to the row moved to. */
  onExtend?: (to: string, from: string) => void;
  /** Cmd+A (Ctrl+A): every row shown. */
  onChooseAll?: () => void;
  /** Escape: says whether it shut or cleared something, so an unused Escape goes on to what is under it. */
  onEscape?: () => boolean;
  onEdit?: (id: string) => void;
  /** A page's own keys, by the lowercase letter ("o" opens the chat behind a row) or a named key ("Delete" forgets a claim). Once per press: a key held down acts once, never again on what the list shows next. */
  verbs?: Readonly<Record<string, (id: string) => void>>;
  /** Off while the list is not the page's (a phone showing the pane as the page). */
  enabled?: boolean;
  /**
   * Off where the page takes letters for itself (Files, where typing a
   * name goes to it): j, k, x, e and a verb by its letter stand down; the
   * arrows, Enter, Space, Escape, Cmd+A and verbs by a named key stay.
   */
  letters?: boolean;
}

/** Typing into something, or a control of its own that takes the key. */
function typing(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  return Boolean(el?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only'], [role='menu'], [role='listbox'], [role='dialog']"));
}

/** Enter and Space belong to a focused control other than a row: a button presses itself. */
function ownsActivation(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  if (!el || el === document.body) return false;
  if (el.closest("[data-row-main]")) return false;
  return Boolean(el.closest("button, a[href], [role='button'], [role='checkbox'], summary"));
}

/** In the list, or on the page's body with no words selected: where Cmd+A means the rows and not the page's text. */
function inList(target: EventTarget | null, list: HTMLElement | null): boolean {
  if (target instanceof Node && list?.contains(target)) return true;
  const nothingSelected = (window.getSelection()?.toString() ?? "") === "";
  return (target === document.body || target === document.documentElement) && nothingSelected;
}

export function useListKeys(keys: ListKeys): void {
  const latest = useRef(keys);
  latest.current = keys;

  useEffect(() => {
    const focusRow = (id: string): void => {
      const box = latest.current.list.current;
      const item = [...(box?.querySelectorAll<HTMLElement>("[data-row-id]") ?? [])].find((el) => el.dataset.rowId === id);
      const row = item?.querySelector<HTMLElement>("[data-row-main]");
      if (!row) return;
      // Marked as moved to by a key, so it shows the ring even when the last press was the pointer's; the mark goes with the focus.
      // One blur listener a mark: a row the keys stay on (j at the list's end) is not given another.
      if (!("keyed" in row.dataset)) {
        row.dataset.keyed = "";
        row.addEventListener("blur", () => delete row.dataset.keyed, { once: true });
      }
      row.focus({ preventScroll: true });
      row.scrollIntoView?.({ block: "nearest" });
    };

    const onKey = (e: KeyboardEvent): void => {
      const k = latest.current;
      if (k.enabled === false || e.defaultPrevented || e.altKey || e.isComposing) return;
      if (typing(e.target) || sheetOpen()) return;
      if (e.metaKey || e.ctrlKey) {
        if (!e.shiftKey && e.key.toLowerCase() === "a" && k.onChooseAll && k.ids.length > 0 && inList(e.target, k.list.current)) {
          e.preventDefault();
          k.onChooseAll();
        }
        return;
      }
      const at = k.current !== null ? k.ids.indexOf(k.current) : -1;
      const here = at >= 0 ? k.ids[at]! : null;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k.letters === false && key.length === 1 && key !== " ") return;

      const move = (by: number): void => {
        if (k.ids.length === 0) return;
        const next = at < 0 ? (by > 0 ? 0 : k.ids.length - 1) : Math.min(k.ids.length - 1, Math.max(0, at + by));
        const id = k.ids[next]!;
        if (e.shiftKey && k.onExtend) k.onExtend(id, here ?? id);
        k.setCurrent(id);
        focusRow(id);
      };
      const act = (fn: ((id: string) => void) | undefined): boolean => {
        if (!fn || here === null) return false;
        fn(here);
        return true;
      };

      let handled = false;
      if (key === "j" || key === "ArrowDown") {
        move(1);
        handled = k.ids.length > 0;
      } else if (key === "k" || key === "ArrowUp") {
        move(-1);
        handled = k.ids.length > 0;
      } else if (key === "Enter") {
        handled = !ownsActivation(e.target) && act(k.onOpen);
      } else if (key === " ") {
        handled = !ownsActivation(e.target) && act(k.onPreview);
      } else if (key === "x") {
        handled = here !== null && k.onChoose !== undefined && (k.onChoose(here, e.shiftKey), true);
      } else if (key === "Escape") {
        handled = k.onEscape?.() ?? false;
      } else if (key === "e" && !e.shiftKey) {
        handled = act(k.onEdit);
      } else if (!e.shiftKey && k.verbs && Object.hasOwn(k.verbs, key)) {
        // Held down, a verb is not pressed again: the row it acted on may be gone, and the next not read.
        handled = e.repeat || act(k.verbs[key]);
      }
      if (handled) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
