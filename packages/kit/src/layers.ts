import { useInsertionEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { moveInto } from "./moveInto.js";
import { lockScroll } from "./scrollLock.js";

/**
 * The sheets open over the page: a dialog over a drawer, a confirm over the
 * dialog. Only the top one keeps the tab key and hears Escape, so one Escape
 * shuts one sheet and a trap underneath never pulls the focus back out of
 * the one on top. On top is the one opened last, unless it holds another
 * (a sheet drawn inside one, mounted with it, opens first as React runs its
 * effects child first).
 *
 * While any is open the page behind holds still (`lockScroll`): every sheet
 * opens a layer, so none can forget to.
 */
interface Open {
  id: symbol;
  box: () => HTMLElement | null;
}

const open: Open[] = [];

export interface Layer {
  /** This one is the sheet on top. */
  top: () => boolean;
  /** It has shut: the one under it is on top again. */
  close: () => void;
}

export function openLayer(box: () => HTMLElement | null): Layer {
  const me: Open = { id: Symbol("sheet"), box };
  open.push(me);
  const release = typeof window === "undefined" ? () => undefined : lockScroll();
  const holds = (outer: Open, inner: Open): boolean => {
    const a = outer.box();
    const b = inner.box();
    return Boolean(a && b && a !== b && a.contains(b));
  };
  return {
    top: () => {
      const at = open.indexOf(me);
      return open.every((other, i) => other === me || (!holds(me, other) && (i < at || holds(other, me))));
    },
    close: () => {
      const at = open.indexOf(me);
      if (at >= 0) open.splice(at, 1);
      release();
    },
  };
}

/** Some sheet is open: a page's own keys (a list's arrows, its letters) leave the keys to it. */
export function sheetOpen(): boolean {
  return open.length > 0;
}

/** The lowest layer over the page: what floats beside it (KOS's browser) is under, toasts and menus over all of them. */
const LOWEST = 60;
/** What is over the page now, the one opened last at the end. */
const over: HTMLElement[] = [];
const order = (): void => over.forEach((el, i) => el.style.setProperty("--over", String(LOWEST + i)));

/**
 * What opened last lies on top, whatever it was opened from: `el` is given
 * the next place over the page as `--over`, which its own stylesheet rule
 * draws it at (`z-index: var(--over, 60)`), until what is returned is called.
 */
function raise(el: HTMLElement): () => void {
  over.push(el);
  order();
  return () => {
    over.splice(over.indexOf(el), 1);
    el.style.removeProperty("--over");
    order();
  };
}

/**
 * Raises what opens over the page each time it does (`here`), and lets its
 * place go once it is no longer `drawn`: on its way out it stays where it
 * was, under what opened since. `Leaves` does it for all that comes and goes
 * in one; what is a drawer only at times (a project's panel, the menu, an
 * artifact's comments) does it itself.
 */
export function useRaise(ref: RefObject<HTMLElement | null>, here: boolean, drawn = here): void {
  const lower = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    if (!here || !ref.current) return;
    lower.current?.();
    lower.current = raise(ref.current);
  }, [here, ref]);
  useLayoutEffect(() => {
    if (!drawn) return undefined;
    return () => {
      lower.current?.();
      lower.current = undefined;
    };
  }, [drawn]);
}

/** An element that shows nothing put inside it. */
const HOLDS_NONE = "iframe, video, img, canvas";
/** Where a layer opening now is drawn: `at`, the body, or a box of its own in `full`, what has the whole screen. */
const hostNow = (): { at: HTMLElement; full?: HTMLElement } => {
  const full = document.fullscreenElement;
  if (!(full instanceof HTMLElement) || full.matches(HOLDS_NONE)) return { at: document.body };
  const at = document.createElement("div");
  at.className = "kos-over-host";
  return { at, full };
};

/**
 * Where a layer is drawn (`createPortal`): the body, or in what had the whole
 * screen as it opened, since nothing outside that is seen. Kept until it
 * opens again; one still open as full screen is left moves to the body with
 * what is typed in it, where nothing of the page's lies over it.
 */
export function useOverHost(open: boolean): HTMLElement {
  const [held, setHeld] = useState(() => ({ open, ...hostNow() }));
  let now = held;
  if (held.open !== open) setHeld((now = open ? { open, ...hostNow() } : { ...held, open }));
  const { at, full } = held;
  // Ahead of the layout effects of what is drawn in it, which take the focus.
  useInsertionEffect(() => {
    if (!full) return undefined;
    full.append(at);
    const left = (): void => {
      if (!document.fullscreenElement?.contains(at)) moveInto(document.body, at);
    };
    document.addEventListener("fullscreenchange", left);
    return () => {
      document.removeEventListener("fullscreenchange", left);
      at.remove();
    };
  }, [at, full]);
  return now.at;
}
