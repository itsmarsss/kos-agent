import { useEffect, useRef, type RefObject } from "react";

import { arrivalCount, keepPlace, keptPlace, onArrive } from "./navhistory.js";

/**
 * Back to a page puts you where you were on it.
 *
 * The browser restores the window's scroll on Back itself, but only into a
 * page already as tall as it was: a page that reads its data again on the way
 * back (the Inbox) is a loading line at that moment, the scroll is clamped to
 * 0, and the place is lost. Each entry's last position is kept (navhistory.ts),
 * and on Back or Forward it is put back as the page grows into it, for as long
 * as the page takes to load or until a finger, wheel or key moves it. A link
 * to the same page is a new entry and lands at its top.
 */

/** How long, in ms, a page has to grow tall enough to be put back where it was. */
export const RESTORE_MS = 2000;

/** The events by which the reader moves the page themselves, ending a restore. */
const TAKEN = ["touchstart", "wheel", "keydown", "pointerdown"] as const;

/** What scrolls: the window, or an element. */
interface Scroller {
  get: () => number;
  set: (y: number) => void;
}

/**
 * Scrolls to `y` each frame until it gets there, `RESTORE_MS` pass, or the
 * reader takes over on `on`; `ended` is told once, however it ends. Returns
 * what stops it.
 */
export function restoreTo(scroller: Scroller, y: number, on: EventTarget, win: Window = window, ended?: () => void): () => void {
  const deadline = win.performance.now() + RESTORE_MS;
  let frame = 0;
  let live = true;
  const stop = (): void => {
    if (!live) return;
    live = false;
    win.cancelAnimationFrame(frame);
    for (const type of TAKEN) on.removeEventListener(type, stop);
    ended?.();
  };
  const step = (): void => {
    scroller.set(y);
    if (Math.abs(scroller.get() - y) < 2 || win.performance.now() > deadline) {
      stop();
      return;
    }
    frame = win.requestAnimationFrame(step);
  };
  for (const type of TAKEN) on.addEventListener(type, stop, { passive: true });
  frame = win.requestAnimationFrame(step);
  return stop;
}

/**
 * A place in a scroller by what is there, not by how far down: the child at
 * its top, known by its words and its count from the end, and how far it
 * sits above the top. Pictures loading and messages arriving move every
 * offset, and an offset put back then lands on other words; the child does
 * not move.
 */
export interface Place {
  /** The child's first words, to find it again wherever it now stands. */
  words: string;
  fromEnd: number;
  offset: number;
}

const wordsOf = (el: Element): string => (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 120);

/** The child a place names: by its words, the nearest to where it stood, else by where it stood. */
function childAt(el: HTMLElement, place: Place): Element | undefined {
  const children = [...el.children];
  const was = children.length - 1 - place.fromEnd;
  let best: Element | undefined;
  let gap = Infinity;
  if (place.words) {
    children.forEach((child, i) => {
      if (Math.abs(i - was) < gap && wordsOf(child) === place.words) {
        best = child;
        gap = Math.abs(i - was);
      }
    });
  }
  return best ?? children[was];
}

/** The place `el` is scrolled to: the first child still showing at its top. */
export function placeIn(el: HTMLElement): Place | undefined {
  const top = el.getBoundingClientRect().top;
  const children = [...el.children];
  for (let i = 0; i < children.length; i++) {
    const box = children[i]!.getBoundingClientRect();
    if (box.bottom > top + 1) return { words: wordsOf(children[i]!), fromEnd: children.length - 1 - i, offset: Math.round(top - box.top) };
  }
  return undefined;
}

/** How long, in ms, the scroller has to hold still for its layout to count as settled. */
const SETTLED_MS = 400;

/**
 * Brings `place` back and holds it there while the scroller fills in under
 * it (a thread read again, its pictures loading), until its height has held
 * still a while, `RESTORE_MS` pass, or the reader takes over. A child no
 * longer there (it was in messages not shown now) ends it. Returns what stops it.
 */
export function holdPlace(el: HTMLElement, place: Place, ended?: () => void, win: Window = window): () => void {
  const deadline = win.performance.now() + RESTORE_MS;
  let frame = 0;
  let live = true;
  let height = -1;
  let still = win.performance.now();
  const stop = (): void => {
    if (!live) return;
    live = false;
    win.cancelAnimationFrame(frame);
    for (const type of TAKEN) el.removeEventListener(type, stop);
    ended?.();
  };
  const step = (): void => {
    const now = win.performance.now();
    const child = childAt(el, place);
    if (child) {
      const drift = child.getBoundingClientRect().top - el.getBoundingClientRect().top + place.offset;
      if (Math.abs(drift) > 1) el.scrollTop += drift;
    }
    if (el.scrollHeight !== height) {
      height = el.scrollHeight;
      still = now;
    }
    if (!child || now > deadline || now - still > SETTLED_MS) {
      stop();
      return;
    }
    frame = win.requestAnimationFrame(step);
  };
  for (const type of TAKEN) el.addEventListener(type, stop, { passive: true });
  frame = win.requestAnimationFrame(step);
  return stop;
}

/** The window's own scroll, kept per entry. */
export function keepScroll(win: Window = window): () => void {
  let restoring: (() => void) | null = null;
  const stop = (): void => {
    restoring?.();
    restoring = null;
  };
  const onScroll = (): void => {
    // A restore's own scrolls, and the clamp as the old page goes, are not the reader's.
    if (restoring === null) keepPlace("page", win.scrollY);
  };
  const leave = onArrive(() => {
    stop();
    const y = keptPlace("page");
    if (!y) return;
    restoring = restoreTo({ get: () => win.scrollY, set: (to) => win.scrollTo(0, to) }, y, win, win, () => {
      restoring = null;
    });
  });
  win.addEventListener("scroll", onScroll, { passive: true });
  return () => {
    stop();
    leave();
    win.removeEventListener("scroll", onScroll);
  };
}

/**
 * An element's scroll (a rail, a list in a pane), kept per entry under
 * `key` and put back on Back or Forward, as the window's is.
 */
export function useKeptScroll(ref: RefObject<HTMLElement | null>, key: string): void {
  const putBack = useRef(-1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let restoring: (() => void) | null = null;
    const y = putBack.current === arrivalCount() ? undefined : keptPlace(key);
    putBack.current = arrivalCount();
    if (y) restoring = restoreTo({ get: () => el.scrollTop, set: (to) => (el.scrollTop = to) }, y, el);
    const onScroll = (): void => keepPlace(key, el.scrollTop);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      restoring?.();
      el.removeEventListener("scroll", onScroll);
    };
  }, [ref, key]);
}
