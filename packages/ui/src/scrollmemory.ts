import { useEffect, useRef, type RefObject } from "react";

import { arrivalCount, keepPagePlace, keepPlace, keptPlace, onArrive, onEntry, overPage } from "./navhistory.js";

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
 * A place in a scroller by what is there, not by how far down: the row at its
 * top and how far the top is past that row's start. Pictures loading and
 * messages arriving move every offset, and an offset put back then lands on
 * other words; the row does not move.
 *
 * A row is known by its anchor (`data-anchor`, a mark the scroller draws at
 * each row's start with an id that does not change: a thread's message by its
 * place in the transcript), so a picture or a step with no words is known as
 * well as a message. A scroller with no anchors has its children for rows,
 * known by their first words.
 */
export interface Place {
  anchor?: string;
  words?: string;
  offset: number;
}

const ANCHOR = "[data-anchor]";

const wordsOf = (el: Element): string => (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 120);

/** The scroller's row marks, in order: its anchors, else its children. */
function marksOf(el: HTMLElement): { marks: Element[]; anchored: boolean } {
  const anchors = [...el.querySelectorAll(ANCHOR)];
  return anchors.length > 0 ? { marks: anchors, anchored: true } : { marks: [...el.children], anchored: false };
}

/**
 * The place `el` is scrolled to: the last row starting at or above its top,
 * found by halving (a long thread is read on every scroll).
 */
export function placeIn(el: HTMLElement): Place | undefined {
  const top = el.getBoundingClientRect().top;
  const { marks, anchored } = marksOf(el);
  if (marks.length === 0) return undefined;
  // A child shows at the top while its end is below it; an anchor marks where its row starts.
  const past = (m: Element): boolean => (anchored ? m.getBoundingClientRect().top <= top + 1 : m.getBoundingClientRect().bottom <= top + 1);
  let lo = 0;
  let hi = marks.length - 1;
  let found = anchored ? 0 : marks.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (anchored ? past(marks[mid]!) : !past(marks[mid]!)) {
      found = mid;
      if (anchored) lo = mid + 1;
      else hi = mid - 1;
    } else if (anchored) hi = mid - 1;
    else lo = mid + 1;
  }
  const mark = marks[found]!;
  const offset = Math.round(top - mark.getBoundingClientRect().top);
  return anchored ? { anchor: (mark as HTMLElement).dataset["anchor"] ?? "", offset } : { words: wordsOf(mark), offset };
}

/** The row a place names, if it is drawn yet. */
function markFor(el: HTMLElement, place: Place): Element | undefined {
  if (place.anchor !== undefined) return [...el.querySelectorAll<HTMLElement>(ANCHOR)].find((m) => m.dataset["anchor"] === place.anchor);
  return place.words ? [...el.children].find((c) => wordsOf(c) === place.words) : undefined;
}

/** How long, in ms, the scroller has to hold still for its layout to count as settled. */
const SETTLED_MS = 400;

/**
 * Brings `place` back and holds it there while the scroller fills in under
 * it (a thread read again, its pictures loading), until the row is there and
 * the height has held still a while, `RESTORE_MS` pass, or the reader takes
 * over. A row not drawn yet is waited for (the thread mounts empty and reads
 * its messages after); one still missing once something has loaded and the
 * height has settled is not coming, and the restore ends where it is.
 * Returns what stops it.
 */
export function holdPlace(el: HTMLElement, place: Place, ended?: () => void, win: Window = window): () => void {
  const deadline = win.performance.now() + RESTORE_MS;
  let frame = 0;
  let live = true;
  const first = el.scrollHeight;
  let height = first;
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
    const mark = markFor(el, place);
    if (mark) {
      const drift = mark.getBoundingClientRect().top - el.getBoundingClientRect().top + place.offset;
      if (Math.abs(drift) > 1) el.scrollTop += drift;
    }
    if (el.scrollHeight !== height) {
      height = el.scrollHeight;
      still = now;
    }
    const settled = now - still > SETTLED_MS;
    const loaded = height !== first;
    if (now > deadline || (settled && (mark !== undefined || loaded))) {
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
    if (y === undefined) return;
    restoring = restoreTo({ get: () => win.scrollY, set: (to) => win.scrollTo(0, to) }, y, win, win, () => {
      restoring = null;
    });
  });
  // As something opens over the page and as it shuts, where the page is, its top too: a link in it leaves from there.
  const over = onEntry((still) => {
    if (!still || restoring !== null) return;
    if (overPage()) keepPagePlace("page", win.scrollY);
    else keepPlace("page", win.scrollY);
  });
  win.addEventListener("scroll", onScroll, { passive: true });
  return () => {
    stop();
    leave();
    over();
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
