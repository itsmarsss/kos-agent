import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { sheetOpen } from "./layers.js";
import { springCurve } from "./springCurve.js";
import { motionStill } from "./still.js";
import { EDITABLE } from "./useFocusTrap.js";

/**
 * A row's page on a phone, pushed over its list and taken back off it, as a
 * phone's own pages move (docs/design.md, Motion).
 *
 * The page comes in from the right from the frame after the tap, over the
 * list, which moves a little to the left under it; Back takes it out to the
 * right, the list where it was. A finger from the window's left edge pulls
 * the page with it, and lets go to shut it or to put it back. At rest the
 * page is the window's (it scrolls as the window, the list not mounted): it
 * floats over the list only while it moves. Reduced motion is the cut.
 *
 * - `list`: the list, nothing over it.
 * - `in`, `out`: the page moving over the list.
 * - `page`: the page alone.
 * - `drag`: the page under a finger, the list under it.
 */
export type PushStage = "list" | "in" | "page" | "out" | "drag";

/** How near the window's left edge, in px, a finger comes down to pull the page (the drawer's edge). */
export const PULL_EDGE = 24;
/** How far a finger goes across before it is pulling the page, not tapping or scrolling. */
export const PULL_START = 10;
/** Let go past this share of the width, or faster than this (px a ms), and the page goes over: a row's page shuts, a sub-page turns. */
export const TURN_SHARE = 0.35;
export const FLICK_SPEED = 0.45;
/** How far the list sits to the left under a page fully in, as a share of the width. */
const UNDER_SHIFT = 0.25;
/** A pull the browser took for its own Back (iOS Safari's edge swipe): the shut that follows within this is not animated again. */
const TAKEN_MS = 1000;

/**
 * When the browser last drew a Back or Forward of its own (iOS Safari's edge
 * swipe, `PopStateEvent.hasUAVisualTransition`): the page that step shuts
 * has already slid away under the finger, so it is not slid again.
 */
let movedAt = 0;
/** The page has been moved off already, by the browser or under a finger: what its going brings within TAKEN_MS is a cut. */
export function pageMoved(): void {
  movedAt = Date.now();
}
export const movedAlready = (): boolean => Date.now() - movedAt < TAKEN_MS;
if (typeof window !== "undefined") {
  window.addEventListener(
    "popstate",
    (e) => {
      if ((e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition) pageMoved();
    },
    { capture: true },
  );
}

/** What a page tells the layout it is in: how it shuts, for a pull to shut it. */
export const PagePushContext = createContext<RefObject<(() => void) | null> | null>(null);

const overAt = (at: number): string => `translate3d(${Math.round(at * window.innerWidth * 10) / 10}px, 0, 0)`;
const underAt = (at: number): string => `translate3d(${Math.round(-(1 - at) * UNDER_SHIFT * window.innerWidth * 10) / 10}px, 0, 0)`;

/** Where the page stands: 0 in, 1 out at the right. */
export function place(over: HTMLElement | null, under: HTMLElement | null, at: number): void {
  if (over) over.style.transform = overAt(at);
  if (under) under.style.transform = underAt(at);
}

/** How far across a moving page is now, in widths, from what is drawn: for a row's page 0 in, 1 out. */
export function drawnAt(over: HTMLElement): number {
  const shown = getComputedStyle(over).transform;
  if (!shown || shown === "none" || typeof DOMMatrixReadOnly === "undefined") return 0;
  return new DOMMatrixReadOnly(shown).m41 / window.innerWidth;
}

/** The spring as an easing where the browser has `linear()`, else the one ease at its 180 ms doubled for the distance. */
export function curveFor(velocity: number): { easing: string; ms: number } {
  if (typeof CSS !== "undefined" && CSS.supports("animation-timing-function", "linear(0, 1)")) return springCurve(velocity);
  return { easing: "cubic-bezier(0.32, 0.72, 0, 1)", ms: 360 };
}

/** The page and what is under it sent from `from` to `to` on the spring, at `velocity` in ways a second; undefined where nothing is to move. */
export function slide(over: HTMLElement | null, under: HTMLElement | null, from: number, to: 0 | 1, velocity: number): Animation[] | undefined {
  if (Math.abs(to - from) < 0.001 || !over || typeof over.animate !== "function" || motionStill()) return undefined;
  const { easing, ms } = curveFor(Math.max(0, velocity));
  const timing: KeyframeAnimationOptions = { duration: ms, easing, fill: "forwards" };
  const runs = [over.animate([{ transform: overAt(from) }, { transform: overAt(to) }], timing)];
  if (under) runs.push(under.animate([{ transform: underAt(from) }, { transform: underAt(to) }], timing));
  return runs;
}

/** One pull from the left edge, told as it goes: where it stands is in widths across, 0 as it lay. */
export interface Pull {
  /** Asked as a finger comes down at the edge: whether there is a page here for it to pull. */
  ready: () => boolean;
  /** Asked where it is not: whether the edge is this page's all the same (one is on its way), and the touch nobody's. */
  holds?: () => boolean;
  start: () => void;
  move: (at: number) => void;
  /** Let go: whether far or fast enough to go over, and the finger's speed in widths a second. */
  end: (over: boolean, speed: number) => void;
  /** The browser took the touch, mid-pull or before it. */
  taken: (pulling: boolean) => void;
}

/**
 * The finger's part of a page pulled off to the right, a row's page over its
 * list or a whole page over the one before: from the left edge, across more
 * than down, never with a sheet up. The touch is kept from the menu drawer,
 * which opens from the same edge where there is nothing to pull.
 */
export function watchPull(el: HTMLElement, pull: Pull): () => void {
  let start: { x: number; y: number } | null = null;
  let pulling = false;
  let at = 0;
  let speed = 0;
  let last = { x: 0, t: 0 };
  const down = (e: TouchEvent): void => {
    const t = e.touches[0];
    if (e.touches.length !== 1 || !t || t.clientX > PULL_EDGE || sheetOpen()) return;
    if (!pull.ready()) {
      if (pull.holds?.()) e.stopPropagation();
      return;
    }
    start = { x: t.clientX, y: t.clientY };
    last = { x: t.clientX, t: e.timeStamp };
    e.stopPropagation();
    // Only a touch from the edge is listened to as it moves, and held from scrolling once it pulls: any other scrolls freely.
    el.addEventListener("touchmove", move, { passive: false });
  };
  const done = (): void => {
    start = null;
    pulling = false;
    el.removeEventListener("touchmove", move);
  };
  const move = (e: TouchEvent): void => {
    const t = e.touches[0];
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (!pulling) {
      if (Math.abs(dy) > PULL_START && Math.abs(dy) >= Math.abs(dx)) start = null;
      else if (dx > PULL_START && dx > 1.5 * Math.abs(dy)) {
        pulling = true;
        pull.start();
      }
      if (!pulling) return;
    }
    e.preventDefault();
    speed = (t.clientX - last.x) / Math.max(1, e.timeStamp - last.t);
    last = { x: t.clientX, t: e.timeStamp };
    at = Math.min(1, Math.max(0, (dx - PULL_START) / window.innerWidth));
    pull.move(at);
  };
  const up = (): void => {
    const was = pulling;
    done();
    if (was) pull.end(at > TURN_SHARE || speed > FLICK_SPEED, (speed * 1000) / window.innerWidth);
  };
  const cancel = (): void => {
    const had = start !== null;
    const was = pulling;
    done();
    if (had) pull.taken(was);
  };
  el.addEventListener("touchstart", down, { passive: true });
  el.addEventListener("touchend", up, { passive: true });
  el.addEventListener("touchcancel", cancel, { passive: true });
  return () => {
    el.removeEventListener("touchstart", down);
    done();
    el.removeEventListener("touchend", up);
    el.removeEventListener("touchcancel", cancel);
  };
}

/** The floating page drawn where the page at rest is: the layout's box in the document. */
function frame(root: HTMLElement | null, over: HTMLElement | null): void {
  if (!root || !over) return;
  const box = root.getBoundingClientRect();
  // Inside the layout's own gutters: it runs to the window's edges so a pull from either starts on it.
  const cs = getComputedStyle(root);
  const left = parseFloat(cs.paddingLeft) || 0;
  const right = parseFloat(cs.paddingRight) || 0;
  over.style.setProperty("--over-top", `${box.top + window.scrollY}px`);
  over.style.setProperty("--over-left", `${box.left + left}px`);
  over.style.setProperty("--over-width", `${box.width - left - right}px`);
}

/** Lets go of the field with the focus in a page on its way off: what saves as it is left does so now, for nothing hears a field that is taken away. A button keeps it: a Back that only shut what it opened leaves the page where it is. */
function letGo(over: HTMLElement | null): void {
  const field = document.activeElement;
  if (field instanceof HTMLElement && field.matches(EDITABLE) && over?.contains(field)) field.blur();
}

export interface PagePush {
  stage: PushStage;
  /** The page shown: the one open, or the one going out. */
  pane: ReactNode;
  root: RefObject<HTMLDivElement | null>;
  under: RefObject<HTMLDivElement | null>;
  over: RefObject<HTMLDivElement | null>;
  /** The page's own shut, set by the page in it. */
  close: RefObject<(() => void) | null>;
}

/**
 * The stages of a list's page on a phone. `on` is whether the pane is the
 * page (a phone's width); off it, the stage follows `open` at once.
 */
export function usePagePush(on: boolean, open: boolean, pane: ReactNode): PagePush {
  const [stage, setStage] = useState<PushStage>(open ? "page" : "list");
  const [was, setWas] = useState(open);
  const [wasOn, setWasOn] = useState(on);
  const kept = useRef<ReactNode>(open ? pane : null);
  if (open) kept.current = pane;
  const root = useRef<HTMLDivElement>(null);
  const under = useRef<HTMLDivElement>(null);
  const over = useRef<HTMLDivElement>(null);
  const close = useRef<(() => void) | null>(null);
  /** Where the list and the page were scrolled to, each given back as it is the window's again. */
  const listY = useRef(0);
  const pageY = useRef(0);
  /** Where the page stands (0 in, 1 out), its speed as a finger let go, and what moves it. */
  const at = useRef(1);
  const speed = useRef(0);
  const moving = useRef<Animation[]>([]);
  const shown = useRef(stage);
  shown.current = stage;

  // The window came down to a phone's width with the pane open: it is the page from here, at its top, and the list is left where it was.
  if (wasOn !== on) {
    setWasOn(on);
    if (on && stage === "page") {
      listY.current = window.scrollY;
      pageY.current = 0;
    }
  }

  // Derived as it renders, so the page is over the list from the commit after the tap and never a frame later.
  if (was !== open) {
    setWas(open);
    const cut = !on || motionStill() || movedAlready();
    if (open) {
      if (stage === "list" && typeof window !== "undefined") {
        listY.current = window.scrollY;
        pageY.current = 0;
      }
      setStage(cut ? "page" : stage === "page" ? "page" : "in");
    } else {
      if (stage === "page" && typeof window !== "undefined") pageY.current = window.scrollY;
      setStage(cut || stage === "list" ? "list" : "out");
    }
  } else if (!on && stage !== (open ? "page" : "list")) setStage(open ? "page" : "list");

  /** Stops what moves the page, leaving it drawn where it got to. */
  const halt = useCallback((): void => {
    if (moving.current.length === 0) return;
    if (over.current) at.current = drawnAt(over.current);
    for (const a of moving.current) a.cancel();
    moving.current = [];
    place(over.current, under.current, at.current);
  }, []);

  /** The page to `to` on the spring (off the main thread), setting off at the speed a finger let go at. */
  const go = useCallback(
    (to: 0 | 1, then: () => void): void => {
      halt();
      const way = to - at.current;
      const v = way === 0 ? 0 : speed.current / way;
      speed.current = 0;
      const runs = slide(over.current, under.current, at.current, to, v);
      if (!runs) {
        at.current = to;
        place(over.current, under.current, to);
        return then();
      }
      moving.current = runs;
      runs[0]!.finished.then(
        () => {
          if (moving.current !== runs) return;
          at.current = to;
          place(over.current, under.current, to);
          for (const a of runs) a.cancel();
          moving.current = [];
          then();
        },
        () => undefined,
      );
    },
    [halt],
  );

  const from = useRef<PushStage>(stage);
  const fromOn = useRef(on);
  useLayoutEffect(() => {
    const before = from.current;
    from.current = stage;
    const crossed = fromOn.current !== on;
    fromOn.current = on;
    if (stage === "list" || stage === "page") {
      for (const a of moving.current) a.cancel();
      moving.current = [];
      at.current = stage === "page" ? 0 : 1;
      if (over.current) over.current.style.transform = "";
      if (under.current) under.current.style.transform = "";
      // On a phone each is the window's again where it was: the page at its top when it is new, the list where it was left.
      const y = on && stage === "page" ? pageY.current : listY.current;
      if ((crossed ? stage === "page" : on && before !== stage) && window.scrollY !== y) window.scrollTo(0, y);
      return;
    }
    if (stage !== "in") letGo(over.current);
    frame(root.current, over.current);
    if (before === "page" && over.current) {
      // Off the window and over the list again: each where it was.
      window.scrollTo(0, listY.current);
      over.current.scrollTop = pageY.current;
    }
    if (stage === "in") {
      if (before === "list") at.current = 1;
      place(over.current, under.current, at.current);
      go(0, () => {
        pageY.current = over.current?.scrollTop ?? 0;
        setStage((s) => (s === "in" ? "page" : s));
      });
    } else if (stage === "out") {
      place(over.current, under.current, at.current);
      go(1, () => setStage((s) => (s === "out" ? "list" : s)));
    } else place(over.current, under.current, at.current);
  }, [stage, go, on]);

  useEffect(() => () => moving.current.forEach((a) => a.cancel()), []);

  // A step through the history may take the page at once (reduced motion, the browser's own swipe): heard before anything answers it.
  useEffect(() => {
    if (!on) return;
    const step = (): void => letGo(over.current);
    window.addEventListener("popstate", step, { capture: true });
    return () => window.removeEventListener("popstate", step, { capture: true });
  }, [on]);

  // A finger from the left edge pulls the page.
  useEffect(() => {
    const el = root.current;
    if (!on || !el) return undefined;
    const put = (): void => {
      pageY.current = over.current?.scrollTop ?? pageY.current;
      setStage((s) => (s === "drag" ? "page" : s));
    };
    return watchPull(el, {
      ready: () => shown.current === "page",
      start: () => {
        pageY.current = window.scrollY;
        at.current = 0;
        setStage("drag");
      },
      move: (to) => {
        at.current = to;
        place(over.current, under.current, to);
      },
      end: (shut, widths) => {
        speed.current = widths;
        if (!shut) return go(0, put);
        close.current?.();
        // A page that did not shut (it asked first) goes back in.
        requestAnimationFrame(() => {
          if (shown.current === "drag") go(0, put);
        });
        return undefined;
      },
      /*
       * The browser took the touch (iOS Safari's own Back from the edge, mid-pull or before it): the page is put back at
       * once, not sprung, and the shut the browser's Back brings a moment later is a cut, so nothing slides twice.
       */
      taken: (pulling) => {
        pageMoved();
        if (!pulling) return;
        speed.current = 0;
        halt();
        at.current = 0;
        place(over.current, under.current, 0);
        put();
      },
    });
  }, [on, go, halt]);

  if (stage === "list" && !open) kept.current = null;
  return { stage, pane: kept.current, root, under, over, close };
}
