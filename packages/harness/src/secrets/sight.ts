/**
 * What of a stream can be passed on: words flow as they come, but for an end
 * that may be the start of a value the scrubber would take out. Each way a
 * value is looked for (scrub.ts, scrubindex.ts, shapes.ts) says what it
 * sees whole and what it sees begun.
 */

/** What a look at text still arriving finds: the values whole in it, and where the first that what follows may yet complete begins (the text's end when none). */
export interface Sighting {
  whole: { start: number; end: number }[];
  open: number;
  /** What stands beside a value says whether it is one: the word a cut would fall in is kept whole. */
  beside?: boolean;
}

/**
 * How much of `text`, the end of a stream so far, can be scrubbed and passed
 * on: all before the first value that may still be on its way, and never
 * the start of a value without its end. The rest is kept until more comes.
 */
export function settled(text: string, looks: ((text: string) => Sighting)[]): number {
  // Half a character is not looked at: its other half comes next.
  const seen = /[\uD800-\uDBFF]$/.test(text) ? text.slice(0, -1) : text;
  const found = looks.map((look) => look(seen));
  let cut = Math.min(seen.length, ...found.map((s) => s.open));
  if (found.some((s) => s.beside)) cut = lastWord(seen.slice(0, cut));
  const whole = found.flatMap((s) => s.whole).sort((a, b) => b.end - a.end || b.start - a.start);
  for (let was = -1; cut !== was; ) {
    was = cut;
    // A whole value the cut falls in waits with what overlaps it, latest first, since one kept may reach into another.
    for (const m of whole) if (m.start < cut && cut < m.end) cut = m.start;
    // Never inside an escape: a number can begin in one, and a code after it would no longer be seen as standing after `%26`.
    cut -= /%[0-9A-Fa-f]?$/.exec(seen.slice(Math.max(0, cut - 2), cut))?.[0].length ?? 0;
  }
  return cut;
}

/** How much of a word is kept before it may be cut. */
const WORD_KEPT = 64;

/**
 * Where the word at the end of `text` begins: what stands beside a number or
 * a code says whether it is one, so the word it may be in is looked at
 * whole. One with no end in sight (a line of Chinese) is cut past WORD_KEPT,
 * before a character that begins no number or code and stands for all before
 * it: never inside `%3D`, which would let a code after it go unseen, so a
 * long encoded address is kept to its end.
 */
function lastWord(text: string): number {
  let at = text.length;
  while (at > 0) {
    const low = /[\uDC00-\uDFFF]/.test(text[at - 1]!) && at > 1;
    const ch = text.slice(at - (low ? 2 : 1), at);
    if (!/[\p{L}\p{N}_%-]/u.test(ch)) break;
    at -= ch.length;
    if (text.length - at >= WORD_KEPT && !/[A-Za-z0-9%]/.test(ch)) break;
  }
  return at;
}
