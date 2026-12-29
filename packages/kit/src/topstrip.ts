import { useCallback, type Ref, type RefObject } from "react";

/**
 * The strip at the window's top: a phone's status bar, and the bar a browser
 * colours after the page (docs/design.md, The top strip).
 *
 * Whatever covers the window to its top owns it. Each such element hands
 * itself in as its `ref` (`topGround`, `useTopGround`), and the strip is what
 * those handed in come to there: their own computed backgrounds, over the
 * page's, in the order they lie, each as faded and as far in as it is at that
 * moment. No colour is said twice, and one that leaves gives the strip back
 * as it fades.
 *
 * It is told by `theme-color`, which Chrome colours its bars and an installed
 * app's title bar by. A Safari tab's bar is Safari's own to colour.
 *
 * What is drawn there is each surface's own doing, and only where nothing
 * holds it under the page's strip: so it is drawn at the body.
 */

/** How long after the last change the strip is still followed, frame by frame: past a fade's wait and its slowest end. */
const SETTLE_MS = 400;
/** And for how many frames: after one long frame the time is past before the fade has drawn its next. */
const SETTLE_FRAMES = 4;

/** Red, green and blue of 255, and how much of what is under shows none of itself. */
interface Colour {
  rgb: [number, number, number];
  alpha: number;
}

/** A computed colour as browsers write one: `rgb()`, or `color(srgb …)` for a mix. */
export function readColour(css: string): Colour | undefined {
  const mixed = css.startsWith("color(srgb ");
  if (!mixed && !css.startsWith("rgb")) return undefined;
  const [r, g, b, alpha = 1] = (css.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
  if (r === undefined || g === undefined || b === undefined) return undefined;
  const scale = mixed ? 255 : 1;
  return { rgb: [r * scale, g * scale, b * scale], alpha };
}

const grounds = new Set<HTMLElement>();
/** Whether this page's strip is followed (`startTopStrip`). */
let following = false;
/** The page's own ground, under everything handed in. */
let page: Colour["rgb"] = [0, 0, 0];
let frame = 0;
let followUntil = 0;
let still = 0;

/** How much of `el` shows: its own fade and those it is drawn in, a pull's filter among them. */
function shown(el: HTMLElement): number {
  let much = 1;
  for (let at: HTMLElement | null = el; at && at !== document.body; at = at.parentElement) {
    const { opacity, filter, visibility } = getComputedStyle(at);
    if (at === el && visibility === "hidden") return 0;
    much *= Number(opacity || 1) * Number(/opacity\(([\d.]+)\)/.exec(filter)?.[1] ?? 1);
  }
  return much;
}

/** Whether `el` lies along most of the window's top, `width` across, at this moment. */
function atTop(el: HTMLElement, width: number): boolean {
  const { left, right, top, bottom } = el.getBoundingClientRect();
  return top <= 1 && bottom > 1 && Math.min(right, width) - Math.max(left, 0) >= width / 2;
}

/** The layer `el` is drawn in over the page: the outermost z-index round it. */
function layerOf(el: HTMLElement): number {
  let layer = 0;
  for (let at: HTMLElement | null = el; at && at !== document.body; at = at.parentElement) {
    const { position, zIndex } = getComputedStyle(at);
    if (position !== "static" && zIndex !== "auto" && zIndex !== "") layer = Number(zIndex);
  }
  return layer;
}

/** Whether anything handed in is still on its way: an animation the browser runs may stand still for a while before it sets off. */
function animated(): boolean {
  for (const el of grounds) for (let at: HTMLElement | null = el; at && at !== document.body; at = at.parentElement) if (at.getAnimations?.().some((a) => a.playState === "running")) return true;
  return false;
}

/** What the strip comes to now, as a colour with nothing behind it. */
function colourNow(): string {
  const width = document.documentElement.getBoundingClientRect().width;
  const over = [...grounds].filter((el) => atTop(el, width)).map((el) => ({ el, layer: layerOf(el) }));
  over.sort((a, b) => a.layer - b.layer || (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  let rgb = page;
  for (const { el } of over) {
    const own = readColour(getComputedStyle(el).backgroundColor);
    if (!own) continue;
    const much = own.alpha * shown(el);
    rgb = rgb.map((under, i) => under + (own.rgb[i]! - under) * much) as Colour["rgb"];
  }
  return `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
}

/** Says the strip's colour; whether it is another than was said. */
function say(): boolean {
  const colour = colourNow();
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta || meta.getAttribute("content") === colour) return false;
  meta.setAttribute("content", colour);
  return true;
}

/** Something at the top comes, goes or is pulled: the strip follows it each frame until it has held still a while. Given what moves, only where that is or holds something handed in. */
export function followTop(moving?: Node): void {
  if (!following || (moving && ![...grounds].some((el) => moving.contains(el)))) return;
  followUntil = performance.now() + SETTLE_MS;
  still = 0;
  if (frame) return;
  const step = (): void => {
    still += 1;
    if (say() || animated()) {
      still = 0;
      followUntil = performance.now() + SETTLE_MS;
    }
    frame = still < SETTLE_FRAMES || performance.now() < followUntil ? requestAnimationFrame(step) : 0;
  };
  frame = requestAnimationFrame(step);
}

/** Hands in an element that covers the window's top, for as long as it is there: `ref={topGround}`. */
export function topGround(el: HTMLElement | null): (() => void) | undefined {
  if (!el) return undefined;
  grounds.add(el);
  followTop();
  return () => {
    grounds.delete(el);
    followTop();
  };
}

/** `topGround` for an element its owner has a ref on too. */
export function useTopGround<T extends HTMLElement>(ref: RefObject<T | null>): Ref<T> {
  return useCallback(
    (el: T | null) => {
      ref.current = el;
      const off = topGround(el);
      return () => {
        ref.current = null;
        off?.();
      };
    },
    [ref],
  );
}

/** The page's own ground, `#rrggbb`: at start and on every change of theme. */
export function setPageGround(hex: string): void {
  page = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Colour["rgb"];
  say();
  // What lies over the page takes the theme's colours too, some by a fade.
  followTop();
}

/** Follows what covers the page's top from now on; returns what stops it. */
export function startTopStrip(): () => void {
  following = true;
  say();
  const resized = (): void => followTop();
  // A drawer that comes and goes by a transition of its own; not a row's hover, which moves nothing at the top.
  const run = (e: Event): void => followTop(e.target as Node);
  window.addEventListener("resize", resized);
  document.addEventListener("transitionrun", run, true);
  return () => {
    window.removeEventListener("resize", resized);
    document.removeEventListener("transitionrun", run, true);
    cancelAnimationFrame(frame);
    frame = 0;
    following = false;
  };
}
