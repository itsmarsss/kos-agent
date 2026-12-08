/**
 * Where a hover card goes beside what it points at, as a popover library
 * places one: the first side in order the card fits on whole, against the
 * element and clear of it, then slid along that side to stay inside the
 * bounds, its arrow still on the middle of the element's visible part.
 */

export type TipSide = "top" | "bottom" | "left" | "right";

/** A box in the window's coordinates. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface TipSpot {
  side: TipSide;
  left: number;
  top: number;
  /** The arrow's distance from the card's top-left corner along the side it points from. */
  arrow: number;
}

export interface TipRoom {
  /** Between the card and the element. */
  gap: number;
  /** Between the card and the bounds' edge. */
  edge: number;
  /** How near the card's corner the arrow may go. */
  inset: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(v, hi));

/** The part of `a` inside `b`, or null when they do not meet. */
export function overlap(a: Box, b: Box): Box | null {
  const box = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
  return box.left < box.right && box.top < box.bottom ? box : null;
}

/** How much room a side leaves for the card, across the side's own axis. */
function room(side: TipSide, at: Box, bounds: Box, { gap, edge }: TipRoom): number {
  switch (side) {
    case "top":
      return at.top - gap - (bounds.top + edge);
    case "bottom":
      return bounds.bottom - edge - (at.bottom + gap);
    case "left":
      return at.left - gap - (bounds.left + edge);
    case "right":
      return bounds.right - edge - (at.right + gap);
  }
}

const across = (side: TipSide): boolean => side === "left" || side === "right";

/** Whether the card fits whole on `side`: room enough against the element, and the bounds wide or tall enough along it. */
function fits(side: TipSide, at: Box, card: { width: number; height: number }, bounds: Box, r: TipRoom): boolean {
  const deep = across(side) ? card.width : card.height;
  const long = across(side) ? card.height : card.width;
  const span = across(side) ? bounds.bottom - bounds.top : bounds.right - bounds.left;
  return room(side, at, bounds, r) >= deep && span - 2 * r.edge >= long;
}

/**
 * Where a card of `card`'s size goes for the element at `at` inside `bounds`.
 * `null` when no side in `sides` holds it whole; the caller then tries wider
 * bounds or `tipFallback`. `aim` is what the arrow points at when the card
 * keeps clear of more than it (a band around it): `at` itself otherwise.
 */
export function tipPlace(at: Box, card: { width: number; height: number }, bounds: Box, sides: readonly TipSide[], r: TipRoom, aim: Box = at): TipSpot | null {
  const side = sides.find((s) => fits(s, at, card, bounds, r));
  return side ? spotOn(side, at, card, bounds, r, aim) : null;
}

/** The side with the most room, for a card that fits whole nowhere: against the element on that side, slid inside the bounds along it. */
export function tipFallback(at: Box, card: { width: number; height: number }, bounds: Box, sides: readonly TipSide[], r: TipRoom, aim: Box = at): TipSpot {
  const side = [...sides].sort((a, b) => room(b, at, bounds, r) - room(a, at, bounds, r))[0] ?? "top";
  return spotOn(side, at, card, bounds, r, aim);
}

/**
 * Where the card starts along its side: centred on `middle`, inside the bounds
 * with the edge kept, and for an element at the very edge giving up that
 * margin (never the bounds) so the arrow still reaches it.
 */
function slide(middle: number, size: number, lo: number, hi: number, r: TipRoom): number {
  const start = clamp(middle - size / 2, lo + r.edge, hi - r.edge - size);
  return clamp(clamp(start, middle - size + r.inset, middle - r.inset), lo, hi - size);
}

function spotOn(side: TipSide, at: Box, card: { width: number; height: number }, bounds: Box, r: TipRoom, aim: Box): TipSpot {
  // The arrow points at the middle of what shows of the element.
  const seen = overlap(aim, bounds) ?? aim;
  if (across(side)) {
    const middle = (seen.top + seen.bottom) / 2;
    const top = slide(middle, card.height, bounds.top, bounds.bottom, r);
    const left = side === "right" ? at.right + r.gap : at.left - r.gap - card.width;
    return { side, left, top, arrow: clamp(middle - top, r.inset, card.height - r.inset) };
  }
  const middle = (seen.left + seen.right) / 2;
  const left = slide(middle, card.width, bounds.left, bounds.right, r);
  const top = side === "bottom" ? at.bottom + r.gap : at.top - r.gap - card.height;
  return { side, left, top, arrow: clamp(middle - left, r.inset, card.width - r.inset) };
}
