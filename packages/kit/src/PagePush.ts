import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { sheetOpen } from "./layers.js";
import { onArrive } from "./navhistory.js";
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
let browserMovedAt = 0;
if (typeof window !== "undefined") {
  window.addEventListener(
    "popstate",
    (e) => {
      if ((e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition) browserMovedAt = Date.now();
    },
    { capture: true },
  );
}

/** What a page tells the layout it is in: how it shuts, for a pull to shut it. */
export const PagePushContext = createContext<RefObject<(() => void) | null> | null>(null);

const overAt = (at: number): string => `translate3d(${Math.round(at * window.innerWidth * 10) / 10}px, 0, 0)`;
const underAt = (at: number): string => `translate3d(${Math.round(-(1 - at) * UNDER_SHIFT * window.innerWidth * 10) / 10}px, 0, 0)`;

/** Where the page stands: 0 in, 1 out at the right. */
function place(over: HTMLElement | null, under: HTMLElement | null, at: number): void {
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
  const taken = useRef(0);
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
    const cut = !on || motionStill() || Date.now() - Math.max(taken.current, browserMovedAt) < TAKEN_MS;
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
      const o = over.current;
      if (Math.abs(way) < 0.001 || !o || typeof o.animate !== "function" || motionStill()) {
        at.current = to;
        place(o, under.current, to);
        return then();
      }
      const { easing, ms } = curveFor(Math.max(0, v));
      const timing: KeyframeAnimationOptions = { duration: ms, easing, fill: "forwards" };
      const runs = [o.animate([{ transform: overAt(at.current) }, { transform: overAt(to) }], timing)];
      if (under.current) runs.push(under.current.animate([{ transform: underAt(at.current) }, { transform: underAt(to) }], timing));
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

  // A step through the history may take the page at once (reduced motion, the browser's own swipe): heard before the page is drawn anew.
  useEffect(() => {
    if (!on) return;
    // Not one off an overlay's entry: the page stays, and so does the field a choice opened in it.
    return onArrive(({ traversed, still }) => {
      if (traversed && !still) letGo(over.current);
    });
  }, [on]);

  // A finger from the left edge pulls the page.
  useEffect(() => {
    const el = root.current;
    if (!on || !el) return;
    let start: { x: number; y: number } | null = null;
    let pulling = false;
    let last = { x: 0, t: 0 };
    const down = (e: TouchEvent): void => {
      const t = e.touches[0];
      if (e.touches.length !== 1 || !t || t.clientX > PULL_EDGE || shown.current !== "page") return;
      // A sheet over the page has it until it shuts, as the menu drawer's own swipe does.
      if (sheetOpen()) return;
      start = { x: t.clientX, y: t.clientY };
      last = { x: t.clientX, t: e.timeStamp };
      // The menu drawer opens from the same edge; on a row's page it is the way back instead.
      e.stopPropagation();
      // Only a touch from the edge is listened to as it moves, and held from scrolling once it pulls: any other scrolls freely.
      el.addEventListener("touchmove", move, { passive: false });
    };
    const done = (): void => {
      start = null;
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
          pageY.current = window.scrollY;
          at.current = 0;
          setStage("drag");
        }
        if (!pulling) return;
      }
      e.preventDefault();
      speed.current = (t.clientX - last.x) / Math.max(1, e.timeStamp - last.t);
      last = { x: t.clientX, t: e.timeStamp };
      at.current = Math.min(1, Math.max(0, (dx - PULL_START) / window.innerWidth));
      place(over.current, under.current, at.current);
    };
    const up = (): void => {
      done();
      if (!pulling) return;
      const shut = at.current > TURN_SHARE || speed.current > FLICK_SPEED;
      // The spring's speed is in widths a second.
      speed.current = (speed.current * 1000) / window.innerWidth;
      pulling = false;
      const back = (): void => go(0, () => {
        pageY.current = over.current?.scrollTop ?? pageY.current;
        setStage((s) => (s === "drag" ? "page" : s));
      });
      if (!shut) return back();
      close.current?.();
      // A page that did not shut (it asked first) goes back in.
      requestAnimationFrame(() => {
        if (shown.current === "drag") back();
      });
    };
    /*
     * The browser took the touch (iOS Safari's own Back from the edge, mid-pull or before it): the page is put back at
     * once, not sprung, and the shut the browser's Back brings a moment later is a cut, so nothing slides twice.
     */
    const cancel = (): void => {
      if (start) taken.current = Date.now();
      if (pulling) {
        pulling = false;
        speed.current = 0;
        halt();
        at.current = 0;
        place(over.current, under.current, 0);
        pageY.current = over.current?.scrollTop ?? pageY.current;
        setStage((s) => (s === "drag" ? "page" : s));
      }
      done();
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
  }, [on, go, halt]);

  if (stage === "list" && !open) kept.current = null;
  return { stage, pane: kept.current, root, under, over, close };
}
