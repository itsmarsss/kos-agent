import { EASE, SPRING } from "@kos/shared";
import { useReducedMotionConfig, type Transition, type Variants } from "motion/react";

/**
 * Shared motion vocabulary.
 *
 * One spring and one duration for the dashboard and KOS for Chrome alike, so
 * movement reads as the same system rather than each component inventing its
 * own timing. Distances stay small: motion is here to make a change legible,
 * not to be noticed.
 *
 * Reduced motion is handled where each app mounts, by MotionConfig, which
 * drops transforms and keeps opacity, so nothing here needs to branch on it.
 */

/** Panels and anything that travels: settles without overshoot wobble. */
export const spring: Transition = { type: "spring", ...SPRING };

/** Fades and small reveals. */
export const ease: Transition = { duration: EASE.duration, ease: [...EASE.curve] };

/** What answers the pointer: a hover, a switch's knob. KOS for Mac's `Theme.hover`, and the stylesheets' 140 ms. */
export const hover: Transition = { duration: 0.14, ease: "easeOut" };

/**
 * What a drawer opens to, appearing once the room for it is made and gone
 * before the room closes, never sliding: KOS for Mac's `HomeView.inPlace`.
 */
export const inPlace = {
  enter: { duration: 0.2, ease: "easeOut", delay: 0.1 },
  exit: { duration: 0.1, ease: "easeIn" },
} as const satisfies Record<string, Transition>;

/**
 * A page that comes in from its own side and leaves to it, while the other
 * moves at once, on the spring: KOS for Mac's page move. `custom` is the
 * side, -1 for the leading edge, 1 for the trailing.
 */
export const pageMove: Variants = {
  out: (side: number) => ({ x: `${side * 100}%`, opacity: 0 }),
  in: { x: 0, opacity: 1 },
};

/** A card arriving in a list or leaving it, from its top, while the list makes room around it: KOS for Mac's. */
export const arrive: Variants = {
  hidden: { opacity: 0, scale: 0.98, originY: 0 },
  show: { opacity: 1, scale: 1, originY: 0 },
};

/** What drops in over the page's top and leaves back up: a live session, as KOS for Mac moves it. */
export const fromTop: Variants = {
  hidden: { opacity: 0, y: "-100%" },
  show: { opacity: 1, y: 0 },
};

/**
 * What floats over the page arriving and going (a menu, a popover): a fade
 * and a scale from 0.98, from the corner it hangs by (its transform-origin).
 */
export const float: Variants = {
  hidden: { opacity: 0, scale: 0.98 },
  show: { opacity: 1, scale: 1 },
};

/**
 * A sheet from a phone's foot (sheetDrag.ts): up from below the window's
 * edge and back down it, never a fade, so it reads as the thing a finger
 * pulls down. Reduced motion drops the travel and it is there at once.
 */
export const fromFoot: Variants = {
  hidden: { y: "100%" },
  show: { y: 0 },
};

/**
 * A drawer on the window's side: in from past its right edge and back out
 * past it, never a fade, so it reads as something kept there. Reduced motion
 * drops the travel and it is there at once.
 */
export const fromSide: Variants = {
  hidden: { x: "100%" },
  show: { x: 0 },
};

/**
 * A page arriving in the window: there from its first frame (a fade from
 * most of the way, never from nothing) and an 8 px rise, on the one ease.
 * The page it replaces goes at once rather than fading out first, so a
 * switch never shows a frame with no page in it. Asked to move less, it
 * only fades: MotionConfig drops the rise's time, not its start, so the page
 * was drawn 8 px low for a frame and jumped.
 */
const PAGE_RISES = { initial: { opacity: 0.6, y: 8 }, animate: { opacity: 1, y: 0 } } as const;
const PAGE_FADES = { initial: { opacity: 0.6 }, animate: { opacity: 1 } } as const;
export function usePageArrive(): typeof PAGE_RISES | typeof PAGE_FADES {
  return useReducedMotionConfig() === true ? PAGE_FADES : PAGE_RISES;
}

/**
 * Content arriving in a list or leaving it (an approval in the Inbox): a fade
 * and an 8 px rise, and back down as it goes.
 */
export const rise: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: 8 },
};

/** A row entering or leaving a list: in on the one 8 px rise. */
export const listItem: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -4, transition: { duration: 0.12 } },
};

/** Container that reveals its children in sequence on first mount. */
export const stagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.035, delayChildren: 0.02 } },
};

/** A card lifting into place, on the one 8 px rise. */
export const card: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: ease },
};
