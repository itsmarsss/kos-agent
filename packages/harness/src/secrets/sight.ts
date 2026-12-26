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

/** A look at `text` from `from` on. What stands before it has gone out: it says whether what follows it is a value, and begins none. */
export type Look = (text: string, from: number) => Sighting;

/** Two looks as two passes scrub: the second sees what the first found as already masked, so what stands against a value stands alone. */
export function inTurn(first: Look, second: Look): Look {
  return (text, from) => {
    const found = first(text, from);
    let rest = "";
    let at = 0;
    for (const m of [...found.whole].sort((a, b) => a.start - b.start)) {
      if (m.end <= at) continue;
      const start = Math.max(at, m.start);
      // As long as the value, and ending as its label does.
      rest += text.slice(at, start) + "]".repeat(m.end - start);
      at = m.end;
    }
    const then = second(rest + text.slice(at), from);
    return { whole: [...found.whole, ...then.whole], open: Math.min(found.open, then.open) };
  };
}

/**
 * How much of what has gone out is kept: as far back as what stands before
 * a value says whether it is one, a letter, a digit or an escape (`%3D`).
 */
export const BESIDE = 3;

/**
 * How much of `text`, the end of a stream so far, can be scrubbed and passed
 * on: all before the first value that may still be on its way, and never
 * the start of a value without its end. The rest is kept until more comes.
 * `before` is the end of what went out ahead of it, so nothing is held for
 * its sake and each look reads only what is held and what is new.
 */
export function settled(text: string, looks: Look[], before = ""): number {
  const from = before.length;
  // Half a character is not looked at: its other half comes next.
  const seen = before + (/[\uD800-\uDBFF]$/.test(text) ? text.slice(0, -1) : text);
  const found = looks.map((look) => look(seen, from));
  let cut = Math.min(seen.length, ...found.map((s) => s.open));
  // A whole value the cut falls in waits with what overlaps it, latest first, since one kept may reach into another.
  for (const m of found.flatMap((s) => s.whole).sort((a, b) => b.end - a.end || b.start - a.start)) if (m.start < cut && cut < m.end) cut = m.start;
  return cut - from;
}

/** Every match of a global `pattern` that begins at `from` or after. */
export function matchesFrom(text: string, pattern: RegExp, from: number): IterableIterator<RegExpExecArray> {
  // matchAll reads on from where the pattern says, and leaves it as it was.
  pattern.lastIndex = from;
  const found = text.matchAll(pattern);
  pattern.lastIndex = 0;
  return found;
}

/** What stands around a piece of a stream: the end of what went out ahead of it, and what is held after it. */
export interface Beside {
  before: string;
  after: string;
}

export const ALONE: Beside = { before: "", after: "" };

/** `text` with every match in it of a global `pattern` replaced; what stands beside it is read and left out. */
export function replaceIn(text: string, pattern: RegExp, { before, after }: Beside, by: (match: string, at: number, whole: string) => string): string {
  const whole = before + text + after;
  const end = before.length + text.length;
  let out = "";
  let from = before.length;
  for (const m of matchesFrom(whole, pattern, from)) {
    if (m.index + m[0].length > end) break;
    out += whole.slice(from, m.index) + by(m[0], m.index, whole);
    from = m.index + m[0].length;
  }
  return out + whole.slice(from, end);
}
