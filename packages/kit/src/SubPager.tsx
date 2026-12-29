import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { sheetOpen } from "./layers.js";
import { curveFor, drawnAt, FLICK_SPEED, PULL_EDGE, PULL_START, TURN_SHARE } from "./PagePush.js";
import { useSheetMode } from "./sheetDrag.js";
import { motionStill } from "./still.js";

/**
 * A page's sub-pages (the Inbox's Waiting and Decided), one drawn at a time.
 *
 * On a phone a finger across the page takes it to the one beside it, and a tab
 * slides there the same way; the bar and the tabs stay where they are and what
 * is under them moves (docs/design.md, Motion). At a desk the new one fades in.
 * Each sub-page is a whole page (its bar, its tabs, its list, its own row's
 * page): the one at rest is the window's, and the other is mounted over it only
 * while they move. The window stays the one scroller.
 *
 * The left edge is the menu's, a strip that scrolls sideways keeps its own
 * swipe, and nothing here answers over a sheet, a menu or a row's page.
 */
export interface SubPagerProps {
  pages: readonly { id: string; node: ReactNode }[];
  current: string;
  /** A swipe went over to this one: the app's own way there, once. */
  onChange: (id: string) => void;
  /** No swipe now: rows are being chosen. */
  held?: boolean;
}

/** What moves of a page whose tabs are in sight, and of one whose tabs are scrolled away: its own come back with it. */
const UNDER_TABS = ".list-filter-bar--pages > :not(.list-pages), .list-split";
const WITH_TABS = ".list-filter-bar--pages, .list-split";
const TABS = ".list-pages";
const NOT_FROM = ".chips, input, textarea, select, [contenteditable='true'], [role='slider']";
/** Past the last page the finger pulls against it. */
const RESIST = 0.3;
const FADE_MS = 140;

/** The width a page goes to be one over: its scroller's, which on a phone is the window. */
const pageWidth = (): number => document.documentElement.clientWidth;

export type Axis = "across" | "down";

/** Which way a finger is going, once it has gone far enough to say: the first to win keeps the touch. */
export function axisOf(dx: number, dy: number): Axis | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) <= PULL_START) return null;
  return Math.abs(dx) > 1.5 * Math.abs(dy) ? "across" : "down";
}

/** How many pages over a swipe let go here lands: `gone` is the share of the width it went (to the next, positive), `speed` its px a ms the same way. */
export function turns(gone: number, speed: number): -1 | 0 | 1 {
  if (gone > 0 && (gone > TURN_SHARE || speed > FLICK_SPEED) && speed > -FLICK_SPEED) return 1;
  if (gone < 0 && (gone < -TURN_SHARE || speed < -FLICK_SPEED) && speed < FLICK_SPEED) return -1;
  return 0;
}

/** Something between the finger and the page scrolls sideways itself. */
function scrollsAcross(from: Element, root: Element): boolean {
  for (let el: Element | null = from; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

export function SubPager({ pages, current, onChange, held = false }: SubPagerProps): ReactElement {
  const phone = useSheetMode();
  const root = useRef<HTMLDivElement>(null);
  const boxes = useRef(new Map<string, HTMLElement>());
  /** The page the window scrolls, and the one over it while they move. */
  const [base, setBase] = useState(current);
  const [other, setOther] = useState<string | null>(null);
  const indexOf = (id: string): number => pages.findIndex((p) => p.id === id);

  const now = useRef({ base, other, current, held, onChange, pages });
  now.current = { base, other, current, held, onChange, pages };
  /** Which page is in the window, in pages: 0.4 is two fifths of the way from the first to the second. */
  const at = useRef(indexOf(current));
  const speed = useRef(0);
  const target = useRef<number | null>(null);
  const moving = useRef<Animation[]>([]);
  const dragging = useRef(false);
  /** Where the window was as they began to move, where it will be on the other, and whether the tabs were in sight. */
  const scroll = useRef({ from: 0, to: 0, tabs: true });
  const places = useRef(new Map<string, number>());
  /** The focus was on a tab: each page has its own, so it goes to the new page's. */
  const onTab = useRef(false);

  // Another page asked for (a tab, a link, Back): slid to on a phone, else there at once.
  if (current !== base) {
    onTab.current ||= typeof document !== "undefined" && document.activeElement?.closest(TABS) !== null && root.current?.contains(document.activeElement) === true;
    if (!phone || motionStill()) {
      setBase(current);
      setOther(null);
    } else if (other === null || (other !== current && !dragging.current)) setOther(current);
  }

  const parts = useCallback((id: string): HTMLElement[] => {
    const box = boxes.current.get(id);
    return box ? [...box.querySelectorAll<HTMLElement>(scroll.current.tabs ? UNDER_TABS : WITH_TABS)] : [];
  }, []);
  /** Where a page's parts are drawn with the window at `pos`. */
  const placed = useCallback((id: string, pos: number): string => {
    const { base: b, pages: all } = now.current;
    const across = (all.findIndex((p) => p.id === id) - pos) * pageWidth();
    return `translate3d(${across}px, ${id === b ? 0 : scroll.current.from - scroll.current.to}px, 0)`;
  }, []);
  const both = useCallback((): string[] => [now.current.base, ...(now.current.other === null ? [] : [now.current.other])], []);
  const place = useCallback((): void => {
    for (const id of both()) for (const el of parts(id)) el.style.transform = placed(id, at.current);
  }, [both, parts, placed]);

  const go = useCallback(
    (to: number): void => {
      if (target.current === to) return;
      const drawn = moving.current.length > 0 ? parts(now.current.base)[0] : undefined;
      if (drawn) at.current = now.current.pages.findIndex((p) => p.id === now.current.base) - drawnAt(drawn);
      for (const a of moving.current) a.cancel();
      place();
      const way = to - at.current;
      const { easing, ms } = curveFor(way === 0 ? 0 : Math.max(0, speed.current / way));
      speed.current = 0;
      target.current = to;
      const arrive = (): void => {
        at.current = to;
        target.current = null;
        moving.current = [];
        const { pages: all, current: wanted, base: b } = now.current;
        // The app went elsewhere meanwhile, or did not follow the swipe: to where it is.
        if (all[to]?.id !== wanted) return go(all.findIndex((p) => p.id === wanted));
        if (wanted !== b) setBase(wanted);
        setOther(null);
      };
      const runs = both().flatMap((id) => parts(id).flatMap((el) => (typeof el.animate === "function" ? [el.animate([{ transform: placed(id, at.current) }, { transform: placed(id, to) }], { duration: ms, easing, fill: "forwards" })] : [])));
      if (runs.length === 0 || Math.abs(way) < 0.001) {
        for (const a of runs) a.cancel();
        return arrive();
      }
      moving.current = runs;
      runs[0]!.finished.then(
        () => {
          if (moving.current !== runs) return;
          at.current = to;
          place();
          for (const a of runs) a.cancel();
          arrive();
        },
        () => undefined,
      );
    },
    [both, parts, place, placed],
  );

  // Both are mounted: where the window will be on the other is known only now, and it is drawn at its start.
  useLayoutEffect(() => {
    if (other === null) return;
    const bar = root.current?.querySelector(TABS)?.getBoundingClientRect();
    const covered = root.current?.querySelector(".page-bar")?.getBoundingClientRect().bottom ?? 0;
    const from = window.scrollY;
    const tabs = bar === undefined || bar.bottom > Math.max(0, covered);
    const height = document.documentElement.scrollHeight - (boxes.current.get(now.current.base)?.offsetHeight ?? 0) + (boxes.current.get(other)?.offsetHeight ?? 0);
    const to = Math.min(tabs ? from : (places.current.get(other) ?? 0), Math.max(0, height - window.innerHeight));
    places.current.set(now.current.base, from);
    scroll.current = { from, to, tabs };
    root.current?.toggleAttribute("data-tabs-away", !tabs);
    place();
  }, [other, place]);
  useLayoutEffect(() => {
    if (other !== null && !dragging.current) go(indexOf(current));
    // By the page asked for and what is mounted: `pages` is new on every render.
  }, [other, current, go]);

  // At rest: the page is the window's, scrolled to where it was shown.
  const rested = useRef(base);
  useLayoutEffect(() => {
    if (other !== null) return;
    at.current = indexOf(base);
    for (const box of boxes.current.values()) for (const el of box.querySelectorAll<HTMLElement>(WITH_TABS + ", " + UNDER_TABS)) el.style.transform = "";
    if (rested.current === base) return;
    rested.current = base;
    if (onTab.current) boxes.current.get(base)?.querySelector<HTMLElement>(`${TABS} [aria-current="page"]`)?.focus({ preventScroll: true });
    onTab.current = false;
    const { from, to } = scroll.current;
    if (phone && !motionStill()) window.scrollTo(0, to + window.scrollY - from);
    else if (!motionStill()) for (const el of parts(base)) el.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: "ease-out" });
  }, [base, other, phone, parts]);
  useEffect(() => () => moving.current.forEach((a) => a.cancel()), []);

  // A finger across the page.
  useEffect(() => {
    const el = root.current;
    if (!phone || !el) return;
    let start: { x: number; y: number } | null = null;
    let last = { x: 0, t: 0 };
    let gone = 0;
    let axis: Axis | null = null;
    const down = (e: TouchEvent): void => {
      const t = e.touches[0];
      const on = e.target instanceof Element ? e.target : null;
      done();
      if (e.touches.length !== 1 || !t || !on || t.clientX <= PULL_EDGE || now.current.other !== null || now.current.held) return;
      if (sheetOpen() || el.querySelector(".has-pane, .is-pushing") || on.closest(NOT_FROM) || scrollsAcross(on, el)) return;
      start = { x: t.clientX, y: t.clientY };
      last = { x: t.clientX, t: e.timeStamp };
      gone = 0;
      axis = null;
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
      if (axis === null) {
        axis = axisOf(dx, t.clientY - start.y);
        if (axis === null) return;
        // The page's own scroll, a second finger, or a menu a long press opened meanwhile.
        if (axis === "down" || e.touches.length > 1 || document.querySelector('[role="menu"]')) return done();
        dragging.current = true;
      }
      e.preventDefault();
      speed.current = -(t.clientX - last.x) / Math.max(1, e.timeStamp - last.t);
      last = { x: t.clientX, t: e.timeStamp };
      gone = -(dx - Math.sign(dx) * PULL_START) / pageWidth();
      if (motionStill()) return;
      const { base: b, other: o, pages: all } = now.current;
      const from = all.findIndex((p) => p.id === b);
      const beside = all[from + Math.sign(gone)]?.id ?? null;
      at.current = from + (beside === null ? gone * RESIST : Math.max(-1, Math.min(1, gone)));
      if (beside !== o) setOther(beside);
      place();
    };
    const up = (e: TouchEvent): void => {
      const swiped = axis === "across" && start !== null;
      done();
      if (!swiped) return;
      const { base: b, other: o, pages: all, onChange: change } = now.current;
      const from = all.findIndex((p) => p.id === b);
      const next = e.type === "touchcancel" ? undefined : all[from + turns(gone, speed.current)]?.id;
      dragging.current = false;
      // The spring's speed is in widths a second.
      speed.current = (speed.current * 1000) / pageWidth();
      if (next !== undefined && next !== b) change(next);
      if (motionStill()) return;
      if (o === null && next === b) return void go(from);
      go(next === undefined ? from : all.findIndex((p) => p.id === next));
    };
    el.addEventListener("touchstart", down, { passive: true });
    el.addEventListener("touchend", up, { passive: true });
    el.addEventListener("touchcancel", up, { passive: true });
    return () => {
      done();
      el.removeEventListener("touchstart", down);
      el.removeEventListener("touchend", up);
      el.removeEventListener("touchcancel", up);
    };
  }, [phone, go, place]);

  return (
    <div className={`sub-pager${other === null ? "" : " is-moving"}`} ref={root}>
      {pages
        .filter((p) => p.id === base || p.id === other)
        .map((p) => (
          <div
            key={p.id}
            ref={(el) => void (el ? boxes.current.set(p.id, el) : boxes.current.delete(p.id))}
            className={`sub-page${p.id === base ? "" : " is-over"}`}
            {...(other !== null && p.id !== current ? { inert: true, "aria-hidden": true } : {})}
          >
            {p.node}
          </div>
        ))}
    </div>
  );
}
