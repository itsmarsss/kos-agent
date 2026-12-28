import { PHONE_DENSITY } from "./touch.js";

/**
 * Where a floating panel goes.
 *
 * Panels are portalled to the body and positioned against the viewport, so
 * the arithmetic lives here rather than in each of the things that needs one.
 */

/** Space to leave between the menu and the edge of the window. */
const MARGIN = 8;

export interface Placement {
  left: number;
  top?: number;
  bottom?: number;
  minWidth: number;
  maxHeight: number;
}

/**
 * Put the menu under its button, or above it when there is more room there.
 * `wanted` is how tall it would be: with that much on neither side, it goes
 * over the button, up to the window's own height, rather than scroll sooner.
 * Measured against the viewport because the menu is positioned fixed.
 */
export function place(button: DOMRect, wanted = 0): Placement {
  const below = window.innerHeight - button.bottom - MARGIN;
  const above = button.top - MARGIN;
  const openUp = (below < 180 || wanted > below - 6) && above > below;
  const room = Math.max(140, (openUp ? above : below) - 6);
  const most = window.innerHeight - 2 * MARGIN;
  const over = wanted > room ? window.innerHeight - MARGIN - Math.min(wanted, most) : undefined;
  const left = Math.max(
    MARGIN,
    Math.min(button.left, window.innerWidth - button.width - MARGIN),
  );
  return {
    left,
    ...(openUp
      ? { bottom: over ?? window.innerHeight - button.top + 6 }
      : { top: over ?? button.bottom + 6 }),
    minWidth: button.width,
    maxHeight: over === undefined ? room : most,
  };
}

/** A panel's margin from the window's edge: on a phone, the page's gutter (--page-gutter, set by the same 640px block); else the desk's 8. */
export function panelMargin(win: Window = window): number {
  if (typeof win.matchMedia !== "function" || !win.matchMedia(PHONE_DENSITY).matches) return MARGIN;
  const root = win.getComputedStyle(win.document.documentElement);
  const gutter = root.getPropertyValue("--page-gutter").trim();
  const px = gutter.endsWith("rem") ? parseFloat(gutter) * parseFloat(root.fontSize) : parseFloat(gutter);
  return Number.isFinite(px) && px > 0 ? px : MARGIN;
}

/**
 * Nudge a panel that animates in back inside the window: shifted by `translate`, which the
 * motion library leaves alone (it writes `left` back), and measured by its
 * laid-out width, not the scaled one it arrives at.
 */
export function nudgeInside(el: HTMLElement, margin = MARGIN): void {
  el.style.translate = "";
  const rect = el.getBoundingClientRect();
  const width = Math.max(rect.width, el.offsetWidth || 0);
  const left = Math.max(margin, Math.min(rect.left, window.innerWidth - margin - width));
  if (left !== rect.left) el.style.translate = `${left - rect.left}px 0`;
}
