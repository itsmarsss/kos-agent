import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";

import { PHONE_WIDTH } from "./formfactor.js";
import { followTop } from "./topstrip.js";

/**
 * A sheet from the foot of a phone's window (docs/design.md, Touch): it
 * rises from the bottom edge, shows a grabber, and a finger pulling it down
 * moves it with the finger; let go far enough, or with a flick, and it
 * shuts, else it settles back. Recall, comments, Quick Look and a phone's
 * drawers are all one of these; `.kos-sheet` in kit.css draws it.
 */

/** How far, in px, a finger travels before the move is read as a pull or as a scroll. */
const SLOP = 6;
/** The least pull, in px, that shuts a sheet however slowly it was made: a third of a tall sheet, never less than this on a short one. */
const FLOOR = 80;
/** A flick, in px per ms: down this fast shuts it from any distance past the slop. */
const FLICK = 0.5;
/** How long a sheet let go of short of shutting takes to settle back: the one ease. */
const SETTLE = "translate 180ms cubic-bezier(0.32, 0.72, 0, 1)";

/** Whether letting go of a sheet `height` tall, pulled `pulled` px down at `speed` px/ms, shuts it. */
export function shutsOnRelease(pulled: number, speed: number, height: number): boolean {
  if (pulled <= SLOP) return false;
  return pulled >= Math.max(FLOOR, height / 3) || speed >= FLICK;
}

const EDITABLE = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";
/** A filter typed, not a change to keep. */
const SEARCH = "input[type='search'], [role='searchbox']";

/** Says a control in a sheet changed what it holds, as a native field's own input and change events do: inside a form, the sheet then keeps it from a pull (`dragToShut`). */
export function markChanged(control: Element | null): void {
  control?.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Every box from `from` up to `top` that scrolls up and down and has more than it shows. */
function scrollersOf(from: Element | null, top: HTMLElement, win: Window): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (let el = from; el && el !== top.parentElement; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue;
    const y = win.getComputedStyle(el).overflowY;
    if ((y === "auto" || y === "scroll") && el.scrollHeight > el.clientHeight + 1) found.push(el);
  }
  return found;
}

/** Puts a pulled sheet, and what dims the page under it, back where they rest: at once, or on the ease. */
function settleSheet(sheet: HTMLElement, shade: HTMLElement | null | undefined, now: boolean): void {
  sheet.style.transition = now ? "none" : SETTLE;
  sheet.style.translate = "";
  if (shade) shade.style.filter = "";
  if (now) sheet.style.transition = "";
}

/** How long, in ms, a sheet let go of to shut may still be held before its close is taken as refused: a shut sheet lets go of the pull at once. */
const REFUSED_MS = 300;

/**
 * Lets a finger pull `sheet` down: from anywhere on it while every scroller
 * under the finger is at its top, never from a field. The sheet follows the finger
 * by its `translate` (free of the transform a sheet's own animation writes);
 * `onShut` runs as it is let go far or fast enough, and the sheet's owner
 * stops the pull as it shuts (the returned stop); one still pulling a
 * moment on was not shut, and is put back. Once it has been changed, a
 * pull never shuts it: a change goes only by its ×. Changed is an edit to
 * a draft: any input or change inside a form of it but a search's (a field
 * typed into, a box ticked, a select's pick, and a control of the kit's
 * own, chips, a switch, a place, the dashboard's Select, saying so with
 * `markChanged`). A choice of how to look outside a form (Quick Look's
 * File or Raw, a period, a status saved as it is picked) is no draft and
 * leaves the pull alone. A draft kept another way marks itself
 * `data-changed`; a form whose close asks before a change is lost
 * (`data-asks`) takes the pull as it takes its ×. What dims the
 * page under it (`dim`) lightens as it goes down.
 */
export function dragToShut(sheet: HTMLElement, onShut: () => void, dim?: () => HTMLElement | null, win: Window = window): () => void {
  let from: { x: number; y: number; scrollers: HTMLElement[] } | null = null;
  let pulling = false;
  let last = { y: 0, t: 0 };
  let speed = 0;
  let pulled = 0;
  let stopped = false;
  let typed = false;
  const keeps = (): boolean => sheet.querySelector("[data-asks]") === null && (typed || sheet.querySelector("[data-changed]") !== null);
  const still = (): boolean => typeof win.matchMedia === "function" && win.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const down = (e: TouchEvent): void => {
    const t = e.touches[0];
    const target = e.target instanceof Element ? e.target : null;
    from = e.touches.length === 1 && t && !target?.closest(EDITABLE) ? { x: t.clientX, y: t.clientY, scrollers: scrollersOf(target, sheet, win) } : null;
    pulling = false;
    pulled = 0;
    speed = 0;
  };
  const move = (e: TouchEvent): void => {
    const t = e.touches[0];
    if (!from || !t) return;
    const dx = t.clientX - from.x;
    const dy = t.clientY - from.y;
    if (!pulling) {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
      // Down, more than across, with nothing above to scroll back to in any scroller under the finger: a pull. Anything else is the content's.
      if (dy <= 0 || Math.abs(dx) > Math.abs(dy) || from.scrollers.some((el) => el.scrollTop > 0)) {
        from = null;
        return;
      }
      pulling = true;
      last = { y: t.clientY, t: e.timeStamp };
      sheet.style.transition = "none";
    }
    if (e.cancelable) e.preventDefault();
    const dt = e.timeStamp - last.t;
    if (dt > 0) speed = (t.clientY - last.y) / dt;
    last = { y: t.clientY, t: e.timeStamp };
    pulled = Math.max(0, dy);
    sheet.style.translate = `0 ${pulled}px`;
    // A filter, not its opacity: the dim's own fade in and out stays its animation's.
    const shade = dim?.();
    followTop(shade ?? sheet);
    if (shade) shade.style.filter = `opacity(${Math.max(0, 1 - pulled / Math.max(1, sheet.offsetHeight))})`;
  };
  const up = (): void => {
    const was = pulling;
    from = null;
    pulling = false;
    if (!was) return;
    if (!keeps() && shutsOnRelease(pulled, speed, sheet.offsetHeight)) {
      onShut();
      // A sheet whose close was refused (still held here a moment on) goes back; one on its way out is left to go from where the finger let it.
      win.setTimeout(() => {
        if (!stopped) settle(still());
      }, REFUSED_MS);
      return;
    }
    settle(still());
  };
  const settle = (now: boolean): void => {
    settleSheet(sheet, dim?.(), now);
  };
  const wrote = (e: Event): void => {
    if (e.target instanceof Element && e.target.closest("form") && !e.target.matches(SEARCH)) typed = true;
  };
  const settled = (e: TransitionEvent): void => {
    if (e.target === sheet && e.propertyName === "translate") sheet.style.transition = "";
  };

  sheet.addEventListener("touchstart", down, { passive: true });
  // Not passive: a pull holds the page and the sheet's own scroller still.
  sheet.addEventListener("touchmove", move, { passive: false });
  sheet.addEventListener("touchend", up);
  sheet.addEventListener("touchcancel", up);
  sheet.addEventListener("transitionend", settled);
  sheet.addEventListener("input", wrote);
  sheet.addEventListener("change", wrote);
  return () => {
    stopped = true;
    sheet.removeEventListener("touchstart", down);
    sheet.removeEventListener("touchmove", move);
    sheet.removeEventListener("touchend", up);
    sheet.removeEventListener("touchcancel", up);
    sheet.removeEventListener("transitionend", settled);
    sheet.removeEventListener("input", wrote);
    sheet.removeEventListener("change", wrote);
  };
}

/** A finger pulls the sheet in `ref` down to shut it, while `active`; what dims the page under it (`dim`) lightens with it. */
export function useSheetDrag(ref: RefObject<HTMLElement | null>, active: boolean, onShut: () => void, dim?: RefObject<HTMLElement | null>): void {
  const latest = useRef(onShut);
  latest.current = onShut;
  useEffect(() => {
    const el = ref.current;
    if (!active || !el) return undefined;
    // Pulled shut and opened again before it had gone: back from where the finger let it, to rest.
    if (el.style.translate) settleSheet(el, dim?.current, false);
    return dragToShut(el, () => latest.current(), dim ? () => dim.current : undefined);
  }, [active, ref]);
}

/** One listener per query, shared by everything that reads it: a list of a hundred rows asks the window once. */
const watched = new Map<string, { mq: MediaQueryList; heard: Set<() => void> }>();
let asked: typeof window.matchMedia | undefined;
function watch(query: string, heard: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => undefined;
  // A window whose matchMedia was replaced (a test's) is asked afresh.
  if (asked !== window.matchMedia) {
    watched.clear();
    asked = window.matchMedia;
  }
  let entry = watched.get(query);
  if (!entry) {
    const made = { mq: window.matchMedia(query), heard: new Set<() => void>() };
    made.mq.addEventListener?.("change", () => made.heard.forEach((tell) => tell()));
    watched.set(query, made);
    entry = made;
  }
  const { heard: all } = entry;
  all.add(heard);
  return () => void all.delete(heard);
}

/** Whether a sheet comes from the foot here: the window is a phone's, kept as it turns. */
export function useSheetMode(query: string = PHONE_WIDTH): boolean {
  const read = (): boolean => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches;
  return useSyncExternalStore(
    (heard) => watch(query, heard),
    read,
    () => false,
  );
}
