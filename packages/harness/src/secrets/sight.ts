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
  // A whole value the cut falls in waits with what overlaps it, latest first, since one kept may reach into another.
  for (const m of found.flatMap((s) => s.whole).sort((a, b) => b.end - a.end || b.start - a.start)) if (m.start < cut && cut < m.end) cut = m.start;
  return cut;
}

/** Where the word at the end of `text` begins: what stands beside a number or a code says whether it is one, so the word it may be in is looked at whole. */
export function lastWord(text: string): number {
  return /[\p{L}\p{N}_%]{1,64}$/u.exec(text)?.index ?? text.length;
}
