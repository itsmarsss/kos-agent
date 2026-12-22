import { useEffect, useRef, useState, type RefObject } from "react";

/**
 * A sheet from the foot of a phone's window (docs/design.md, Touch): it
 * rises from the bottom edge, shows a grabber, and a finger pulling it down
 * moves it with the finger; let go far enough, or with a flick, and it
 * shuts, else it settles back. Recall, comments, Quick Look and a phone's
 * drawers are all one of these; `.kos-sheet` in kit.css draws it.
 */

/** The width a sheet comes from the foot under: a phone's (the dashboard's 640 px density). */
const SHEET_QUERY = "(max-width: 640px)";

/** How far, in px, a finger travels before the move is read as a pull or as a scroll. */
const SLOP = 6;
/** The pull, in px, that shuts a sheet however slowly it was made; less on a short sheet. */
const PULL = 120;
/** A flick, in px per ms: down this fast shuts it from any distance past the slop. */
const FLICK = 0.5;
/** How long a sheet let go of short of shutting takes to settle back: the one ease. */
const SETTLE = "translate 180ms cubic-bezier(0.32, 0.72, 0, 1)";

/** Whether letting go of a sheet `height` tall, pulled `pulled` px down at `speed` px/ms, shuts it. */
export function shutsOnRelease(pulled: number, speed: number, height: number): boolean {
  if (pulled <= SLOP) return false;
  return pulled >= Math.min(PULL, height / 3) || speed >= FLICK;
}

const EDITABLE = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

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

/** Frames a sheet let go of to shut holds still before it is taken to have stayed: its exit moves it every frame. */
const STAYED_FRAMES = 6;

/**
 * Lets a finger pull `sheet` down: from anywhere on it while every scroller
 * under the finger is at its top, never from a field. The sheet follows the finger
 * by its `translate` (free of the transform a sheet's own animation writes);
 * `onShut` runs as it is let go far or fast enough. Returns what stops it.
 */
export function dragToShut(sheet: HTMLElement, onShut: () => void, win: Window = window): () => void {
  let from: { x: number; y: number; scrollers: HTMLElement[] } | null = null;
  let pulling = false;
  let last = { y: 0, t: 0 };
  let speed = 0;
  let pulled = 0;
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
  };
  const up = (): void => {
    const was = pulling;
    from = null;
    pulling = false;
    if (!was) return;
    if (shutsOnRelease(pulled, speed, sheet.offsetHeight)) {
      onShut();
      putBackIfStayed();
      return;
    }
    settle(still());
  };
  /**
   * A sheet that stays (its close was refused, or it hides rather than goes)
   * is put back once it holds still; one on its way out is left to go from
   * where the finger let it, never snapped back for a frame first.
   */
  const putBackIfStayed = (): void => {
    let at = Number.NaN;
    let steady = 0;
    const look = (): void => {
      if (!sheet.isConnected) return;
      const top = sheet.getBoundingClientRect().top;
      steady = top === at ? steady + 1 : 0;
      at = top;
      if (steady >= STAYED_FRAMES) settle(true);
      else win.requestAnimationFrame(look);
    };
    win.requestAnimationFrame(look);
  };
  const settle = (now: boolean): void => {
    sheet.style.transition = now ? "none" : SETTLE;
    sheet.style.translate = "";
    if (now) sheet.style.transition = "";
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
  return () => {
    sheet.removeEventListener("touchstart", down);
    sheet.removeEventListener("touchmove", move);
    sheet.removeEventListener("touchend", up);
    sheet.removeEventListener("touchcancel", up);
    sheet.removeEventListener("transitionend", settled);
  };
}

/** A finger pulls the sheet in `ref` down to shut it, while `active`. */
export function useSheetDrag(ref: RefObject<HTMLElement | null>, active: boolean, onShut: () => void): void {
  const latest = useRef(onShut);
  latest.current = onShut;
  useEffect(() => {
    const el = ref.current;
    if (!active || !el) return undefined;
    return dragToShut(el, () => latest.current());
  }, [active, ref]);
}

/** Whether a sheet comes from the foot here: the window is a phone's, kept as it turns. */
export function useSheetMode(query: string = SHEET_QUERY): boolean {
  const read = (): boolean => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches;
  const [on, setOn] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const mq = window.matchMedia(query);
    const change = (): void => setOn(mq.matches);
    change();
    mq.addEventListener?.("change", change);
    return () => mq.removeEventListener?.("change", change);
  }, [query]);
  return on;
}
