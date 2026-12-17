import { PART_ID_RE } from "./artifacts.js";

/**
 * A place in an artifact the owner points at: what a note hangs on and what
 * the Ask bar sends with the owner's words. Ids only, never content: a slide
 * or a doc's section by its part id (`data-kos-part`), a sheet's tab by its id
 * with a cell or a range on it, or an element of a page by its own `id`. The
 * frame reports one when the owner picks it, so whatever a page says, what
 * reaches KOS is one of these, checked here, and its words (Slide 3, Tab
 * Budget) are KOS's own, read from the artifact's files on the server.
 */
export type PartAnchor = { part: string } | { tab: string; range?: string } | { el: string };

/** A cell (B3) or a block of them (B3:D7), as a sheet names its columns and rows. */
export const CELL_RANGE_RE = /^[A-Z]{1,3}[1-9]\d{0,4}(?::[A-Z]{1,3}[1-9]\d{0,4})?$/;

/** A page element's own id, as a page may write it: a letter first, then letters, digits, _ or -, at most 64. */
export const ELEMENT_ID_RE = /^[A-Za-z][\w-]{0,63}$/;

const only = (o: Record<string, unknown>, keys: string[]): boolean => Object.keys(o).every((k) => keys.includes(k));

/** The anchor a value names, checked to the letter, or undefined for anything else (a field too many included). */
export function anchorOf(v: unknown): PartAnchor | undefined {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.part === "string") return only(o, ["part"]) && PART_ID_RE.test(o.part) ? { part: o.part } : undefined;
  if (typeof o.tab === "string") {
    if (!only(o, ["tab", "range"]) || !PART_ID_RE.test(o.tab)) return undefined;
    if (o.range === undefined) return { tab: o.tab };
    return typeof o.range === "string" && CELL_RANGE_RE.test(o.range) ? { tab: o.tab, range: o.range } : undefined;
  }
  if (typeof o.el === "string") return only(o, ["el"]) && ELEMENT_ID_RE.test(o.el) ? { el: o.el } : undefined;
  return undefined;
}

/** Two anchors name the same place. */
export const sameAnchor = (a: PartAnchor | null | undefined, b: PartAnchor | null | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Whether a note or a request names KOS ("@KOS", any case), which sends it to KOS. */
export const namesKos = (text: string): boolean => /(^|[^\w@])@kos\b/i.test(text);
