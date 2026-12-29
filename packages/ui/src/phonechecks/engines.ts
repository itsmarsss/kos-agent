import type { Box, PageFacts } from "./probe.js";

/**
 * Where two engines disagree about one page (docs/phone-checks.md): a text
 * one shows and the other does not, a different set of scrollers, and a row
 * or control whose box differs by more than 2 px. A box's top is not set
 * against the other's: a line of type a fraction taller moves everything
 * under it, and that is the font's doing, not the layout's.
 */

export interface Disagreement {
  visibility: string[];
  scrollers: string[];
  boxes: string[];
  /** How many boxes differed, of how many both engines drew. */
  boxesDiffering: number;
  boxesCompared: number;
  /** Rows and controls only one engine drew. */
  onlyInOne: string[];
}

const TOLERANCE = 2;
const LISTED = 25;

const seenTexts = (facts: PageFacts): Map<string, string> => {
  const out = new Map<string, string>();
  for (const t of facts.texts) if (out.get(t.text) !== "seen") out.set(t.text, t.hidden ?? "seen");
  return out;
};

export function disagreements(a: { engine: string; facts: PageFacts }, b: { engine: string; facts: PageFacts }): Disagreement {
  const visibility: string[] = [];
  const ta = seenTexts(a.facts), tb = seenTexts(b.facts);
  for (const text of new Set([...ta.keys(), ...tb.keys()])) {
    const va = ta.get(text) ?? "absent", vb = tb.get(text) ?? "absent";
    if ((va === "seen") !== (vb === "seen")) visibility.push(`"${text}": ${a.engine} ${va}, ${b.engine} ${vb}`);
  }
  const sa = a.facts.scrollers.all.join(", "), sb = b.facts.scrollers.all.join(", ");
  const scrollers = sa === sb ? [] : [`${a.engine} [${sa}], ${b.engine} [${sb}]`];
  const boxes: string[] = [], onlyInOne: string[] = [];
  let compared = 0;
  const differs = (x: Box, y: Box): boolean => [0, 2, 3].some((i) => Math.abs(x[i]! - y[i]!) > TOLERANCE);
  for (const [key, box] of Object.entries(a.facts.boxes)) {
    const other = b.facts.boxes[key];
    if (!other) onlyInOne.push(`${a.engine} only: ${key}`);
    else if ((compared++, differs(box, other))) boxes.push(`${key}: ${a.engine} x ${box[0]} w ${box[2]} h ${box[3]}, ${b.engine} x ${other[0]} w ${other[2]} h ${other[3]}`);
  }
  for (const key of Object.keys(b.facts.boxes)) if (!(key in a.facts.boxes)) onlyInOne.push(`${b.engine} only: ${key}`);
  return { visibility: visibility.sort(), scrollers, boxes: boxes.slice(0, LISTED), boxesDiffering: boxes.length, boxesCompared: compared, onlyInOne: onlyInOne.slice(0, LISTED) };
}
