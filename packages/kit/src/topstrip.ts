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
 * It is told in two ways. `theme-color`, which Chrome colours its bars and an
 * installed app's title bar by. And an element of the strip's own
 * (`.kos-top-strip`), for a Safari tab, which does not read that: by WebKit's
 * source (`fixedContainerEdges`) it colours its bar after the fixed element at
 * the window's top, and one the window's size never changes a colour a
 * narrower one gave. It paints nothing.
 *
 * What is drawn there is each surface's own doing, and only where nothing
 * holds it under the page's strip: so it is drawn at the body.
 */

/** Over everything, since Safari asks only what is on top; under no finger. */
const STRIP_CLASS = "kos-top-strip";
/** How long after the last change the strip is still followed, frame by frame: past a fade's wait and its slowest end. */
const SETTLE_MS = 400;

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
/** The strip, once a page has one (`startTopStrip`). */
let strip: HTMLElement | undefined;
/** The page's own ground, under everything handed in. */
let page: Colour["rgb"] = [0, 0, 0];
let frame = 0;
let followUntil = 0;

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

/** What the strip comes to now, as a colour with nothing behind it. */
function colourNow(): string {
  const width = strip?.getBoundingClientRect().width ?? 0;
  const over = [...grounds].filter((el) => width > 0 && atTop(el, width)).map((el) => ({ el, layer: layerOf(el) }));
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

/** Says the strip's colour, where it is another than was said. */
function say(): boolean {
  const colour = colourNow();
  const meta = document.querySelector('meta[name="theme-color"]');
  const changed = strip?.dataset["colour"] !== colour;
  if (strip && changed) {
    strip.dataset["colour"] = colour;
    strip.style.backgroundColor = colour;
  }
  if (meta && meta.getAttribute("content") !== colour) meta.setAttribute("content", colour);
  return changed;
}

/** Something at the top comes, goes or moves: the strip follows it each frame until it has held still a while. */
export function followTop(): void {
  if (!strip) return;
  followUntil = performance.now() + SETTLE_MS;
  if (frame) return;
  const step = (): void => {
    if (say()) followUntil = performance.now() + SETTLE_MS;
    frame = performance.now() < followUntil ? requestAnimationFrame(step) : 0;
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

/** Draws the page's strip and follows what covers it; returns what stops it. */
export function startTopStrip(): () => void {
  const el = document.createElement("div");
  el.className = STRIP_CLASS;
  el.setAttribute("aria-hidden", "true");
  document.body.append(el);
  strip = el;
  say();
  // A finger pulling a sheet lightens its dim; a drawer that opens by a transition says so itself.
  const moved = (): void => void (grounds.size > 0 && followTop());
  const passive = { passive: true, capture: true } as const;
  window.addEventListener("resize", moved);
  document.addEventListener("transitionrun", moved, passive);
  document.addEventListener("touchmove", moved, passive);
  return () => {
    window.removeEventListener("resize", moved);
    document.removeEventListener("transitionrun", moved, passive);
    document.removeEventListener("touchmove", moved, passive);
    cancelAnimationFrame(frame);
    frame = 0;
    el.remove();
    if (strip === el) strip = undefined;
  };
}
