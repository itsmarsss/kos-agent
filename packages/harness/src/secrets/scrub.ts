/**
 * The second line: a secret's value taken out of text before it is kept or
 * shown.
 *
 * The first line is that a value only ever enters a tool through a declared
 * slot. Whatever a call sends can still come back in what it answers (an
 * API that echoes its key, a page that prints a header), so every result,
 * and every progress event, passes through here before the model, a reader
 * or the database sees it.
 *
 * A value is looked for as it is and as the common encodings write it, so a
 * key that comes back JSON-escaped, URL-encoded, in base64 or in hex is still
 * caught. Short values are not looked for at all: below six characters a
 * match says more about the text than the secret.
 */

import { CARD_SEP } from "./shapes.js";
import { ALONE, matchesFrom, replaceIn, type Beside, type Sighting } from "./sight.js";

/** Values shorter than this are not scanned for: they would match ordinary text. */
export const MIN_SCANNED = 6;

/** What a found value is replaced with; a card number keeps its last four digits, as a receipt does. */
export function scrubbedLabel(name: string, last4?: string): string {
  return last4 ? `[secret ${name} ••${last4}]` : `[secret ${name}]`;
}

/**
 * How a value is looked for: `exact` as it is and encoded; `digits` (a card
 * number) by its digits alone, whatever spaces, dashes or dots run between;
 * `code` (a one-time code) in its encodings as exact, and as it is only where
 * no letter or digit stands beside it (so a six-digit code is not found
 * inside a timestamp or an id), in either case, with a space or a dash
 * between any two of its characters, its digits percent-encoded or not.
 */
export type ScanMode = "exact" | "digits" | "code";

/** A watched value: its name in a label, the value, and how it is looked for (exact when left out). */
export type Watched = [name: string, value: string] | [name: string, value: string, mode: ScanMode];

/** The fewest digits a digits-only value has before it is looked for: shorter runs are dates and amounts. */
const DIGITS_MIN = 12;

/**
 * A number written with up to three separators between any two of its
 * digits (CARD_SEP: spaces, tabs, dashes, dots, plus, underscore, slash,
 * no-break spaces, their URL encodings), never inside a longer number.
 */
function digitsPattern(digits: string): RegExp {
  return new RegExp(`(?<!\\d)${[...digits].join(`${CARD_SEP}{0,3}`)}(?!\\d)`, "g");
}

/** A separator of more than one character that has begun and not ended: `%20`, `%C2%A0`. */
const SEP_BEGUN = "%(?:2|[cC](?:2(?:%[aA]?)?)?)?";

/** The end of a text that may be the start of such a number, whatever stands before it; all its digits count until the next character says it goes no further. */
function digitsBegun(digits: string): RegExp {
  return new RegExp([...digits].reduceRight((rest, d, i) => `${d}${i === digits.length - 1 ? "$" : `${CARD_SEP}{0,3}(?:$|${SEP_BEGUN}$|${rest})`}`, ""));
}

/**
 * Base64 of `value` as it appears inside a longer encoding, at each of the
 * three byte alignments: only the characters `value`'s own bits decide, so
 * the match holds whatever came before or after it.
 */
function base64Runs(value: Buffer, alphabet: "base64" | "base64url"): string[] {
  const runs: string[] = [];
  for (let offset = 0; offset < 3; offset++) {
    const encoded = Buffer.concat([Buffer.alloc(offset), value]).toString(alphabet);
    const start = Math.ceil((offset * 8) / 6);
    const end = Math.floor(((offset + value.length) * 8) / 6);
    runs.push(encoded.slice(start, end));
  }
  return runs;
}

/** Every way `value` is looked for: itself and how the common encodings write it. */
export function needlesOf(value: string): string[] {
  if (value.length < MIN_SCANNED) return [];
  const bytes = Buffer.from(value, "utf8");
  const hex = bytes.toString("hex");
  const json = JSON.stringify(value).slice(1, -1);
  const uri = encodeURIComponent(value);
  const forms = [
    value,
    json,
    // PHP and some JSON writers escape the slash too.
    json.replaceAll("/", "\\/"),
    uri,
    // RFC 3986 strict: the sub-delims encodeURIComponent leaves alone.
    uri.replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`),
    // Percent escapes in lowercase hex, as some encoders write them.
    uri.replace(/%[0-9A-F]{2}/g, (escape) => escape.toLowerCase()),
    new URLSearchParams({ v: value }).toString().slice(2),
    ...base64Runs(bytes, "base64"),
    ...base64Runs(bytes, "base64url"),
    hex,
    hex.toUpperCase(),
  ];
  return [...new Set(forms)].filter((form) => form.length >= MIN_SCANNED);
}

interface State {
  next: Map<string, number>;
  fail: number;
  /** The needle ending here, by index, if one does. */
  ends?: number;
  /** The nearest state down the fail chain where a needle ends. */
  out: number;
  /** How much of a needle has been read here, in UTF-16 units. */
  depth: number;
}

interface Needle {
  text: string;
  name: string;
}

interface Match {
  start: number;
  end: number;
  name: string;
}

/** What may stand beside a code as it is: no letter or digit, a percent escape (`code%3D481926`) or nothing at all. */
const CODE_BEFORE = "(?<=^|[^\\p{L}\\p{N}]|%[0-9A-Fa-f]{2})";
const CODE_AFTER = "(?=$|[^\\p{L}\\p{N}]|%[0-9A-Fa-f]{2})";

/**
 * A one-time code as it is, in either case, with a space or a dash (its own
 * dashes among them) or neither between any two of its letters and digits,
 * its digits percent-encoded or not.
 */
function codePattern(code: string): RegExp {
  const part = (ch: string): string => (/\d/.test(ch) ? `(?:${ch}|%3${ch})` : `[${ch.toLowerCase()}${ch.toUpperCase()}]`);
  const between = "(?:[ \\u00a0-]|%20|%2[dD])?";
  return new RegExp(`${CODE_BEFORE}${[...code.replaceAll("-", "")].map(part).join(between)}${CODE_AFTER}`, "gu");
}

/** The end of a text that may be the start of a code, as `codePattern` reads one, whatever stands before it. */
function codeBegun(code: string): RegExp {
  const parts = [...code.replaceAll("-", "")];
  const part = (ch: string): string => (/\d/.test(ch) ? `(?:${ch}|%3${ch})` : `[${ch.toLowerCase()}${ch.toUpperCase()}]`);
  const rest = parts.reduceRight((after, ch, i) => `${part(ch)}${i === parts.length - 1 ? "$" : `(?:[ \\u00a0-]|%20|%2[dD])?(?:$|%[23]?$|${after})`}`, "");
  return new RegExp(`${rest}|%3?$`, "u");
}

/**
 * Aho-Corasick over every needle, so a long result is read once however many
 * secrets there are. Overlapping matches resolve leftmost, then longest.
 */
class Automaton {
  private readonly states: State[] = [{ next: new Map(), fail: 0, out: -1, depth: 0 }];

  constructor(private readonly needles: Needle[]) {
    needles.forEach((needle, index) => this.add(needle.text, index));
    this.link();
  }

  private add(text: string, index: number): void {
    let at = 0;
    for (const ch of text) {
      let to = this.states[at]!.next.get(ch);
      if (to === undefined) {
        to = this.states.push({ next: new Map(), fail: 0, out: -1, depth: this.states[at]!.depth + ch.length }) - 1;
        this.states[at]!.next.set(ch, to);
      }
      at = to;
    }
    // A value shared by two secrets keeps the first name.
    this.states[at]!.ends ??= index;
  }

  private link(): void {
    const queue: number[] = [...this.states[0]!.next.values()];
    while (queue.length > 0) {
      const at = queue.shift()!;
      const state = this.states[at]!;
      for (const [ch, to] of state.next) {
        let fail = state.fail;
        while (fail !== 0 && !this.states[fail]!.next.has(ch)) fail = this.states[fail]!.fail;
        const back = this.states[fail]!.next.get(ch);
        const child = this.states[to]!;
        child.fail = back !== undefined && back !== to ? back : 0;
        const below = this.states[child.fail]!;
        child.out = below.ends !== undefined ? child.fail : below.out;
        queue.push(to);
      }
    }
  }

  /** Every needle found in `text`, by UTF-16 offsets, and where the longest one its end may be the start of begins. */
  find(text: string): { whole: Match[]; open: number } {
    const found: Match[] = [];
    let at = 0;
    let offset = 0;
    for (const ch of text) {
      offset += ch.length;
      while (at !== 0 && !this.states[at]!.next.has(ch)) at = this.states[at]!.fail;
      at = this.states[at]!.next.get(ch) ?? 0;
      for (let hit = this.states[at]!.ends !== undefined ? at : this.states[at]!.out; hit > 0; hit = this.states[hit]!.out) {
        const needle = this.needles[this.states[hit]!.ends!]!;
        found.push({ start: offset - needle.text.length, end: offset, name: needle.name });
      }
    }
    return { whole: found, open: text.length - this.states[at]!.depth };
  }

  /** `text` with each found needle replaced, and which secrets were found how often. */
  replace(text: string): { text: string; hits: Map<string, number> } {
    const hits = new Map<string, number>();
    const found = this.find(text).whole.sort((a, b) => a.start - b.start || b.end - a.end);
    if (found.length === 0) return { text, hits };
    let out = "";
    let from = 0;
    for (const match of found) {
      // Overlapping values are one run: the label already said covers it, and none of the rest shows.
      if (match.start < from) {
        from = Math.max(from, match.end);
        continue;
      }
      out += text.slice(from, match.start) + scrubbedLabel(match.name);
      from = match.end;
      hits.set(match.name, (hits.get(match.name) ?? 0) + 1);
    }
    return { text: out + text.slice(from), hits };
  }
}

/**
 * Secret values taken out of text. Built once from a set of named values;
 * a change to the secrets builds a new one.
 */
export class Scrubber {
  private readonly automaton: Automaton | undefined;
  /** Card numbers, each found by its digits however they are spaced. */
  private readonly numbers: { name: string; pattern: RegExp; begun: RegExp; last4: string }[] = [];
  /** One-time codes as they are, each found by its own pattern. */
  private readonly codes: { name: string; pattern: RegExp; begun: RegExp }[] = [];

  constructor(
    values: Iterable<Watched>,
    private readonly onHit: (name: string, count: number) => void = () => undefined,
  ) {
    const needles: Needle[] = [];
    for (const [name, value, mode = "exact"] of values) {
      if (mode === "digits") {
        const digits = value.replace(/\D/g, "");
        if (digits.length < DIGITS_MIN) continue;
        this.numbers.push({ name, pattern: digitsPattern(digits), begun: digitsBegun(digits), last4: digits.slice(-4) });
        // Its digits as the encodings write them too, as an exact value's are: a page may echo a number in base64 or hex,
        // as it is or written in fours with spaces or dashes.
        for (const written of [digits, ...[" ", "-"].map((sep) => digits.match(/.{1,4}/g)!.join(sep))]) {
          for (const text of needlesOf(written)) {
            if (text === written) continue;
            needles.push({ text, name });
          }
        }
        continue;
      }
      if (mode === "code") {
        this.codes.push({ name, pattern: codePattern(value), begun: codeBegun(value) });
        for (const written of new Set([value, value.toUpperCase(), value.toLowerCase()])) {
          for (const text of needlesOf(written)) {
            if (/^[A-Za-z0-9-]+$/.test(text) && text.toLowerCase() === written.toLowerCase()) continue;
            needles.push({ text, name });
          }
        }
        continue;
      }
      for (const text of needlesOf(value)) needles.push({ text, name });
    }
    this.automaton = needles.length > 0 ? new Automaton(needles) : undefined;
  }

  /** Every value in text still arriving, from `from` on, in any form looked for, whole or begun at its end. */
  sight(text: string, from = 0): Sighting {
    const rest = text.slice(from);
    const exact = this.automaton?.find(rest);
    const whole: Sighting["whole"] = (exact?.whole ?? []).map((m) => ({ start: from + m.start, end: from + m.end }));
    let open = from + (exact?.open ?? rest.length);
    for (const { pattern, begun } of [...this.numbers, ...this.codes]) {
      for (const m of matchesFrom(text, pattern, from)) whole.push({ start: m.index, end: m.index + m[0].length });
      open = Math.min(open, from + (begun.exec(rest)?.index ?? rest.length));
    }
    return { whole, open };
  }

  /** `text` with every known value, in any form looked for, replaced by `[secret <name>]`. */
  scrub(text: string): string {
    return this.found(text).text;
  }

  /** `text` scrubbed, and which secrets were found in it how often. What stands beside it says whether a number or a code at its start or end is one. */
  found(text: string, beside: Beside = ALONE): { text: string; hits: Map<string, number> } {
    const hits = new Map<string, number>();
    // A code can be shorter than what is looked for exactly.
    if (text.length < MIN_SCANNED && !this.codes.length) return { text, hits };
    let out = text;
    for (const { name, pattern } of this.codes) {
      out = replaceIn(out, pattern, beside, () => {
        hits.set(name, (hits.get(name) ?? 0) + 1);
        return scrubbedLabel(name);
      });
    }
    for (const { name, pattern, last4 } of this.numbers) {
      out = replaceIn(out, pattern, beside, () => {
        hits.set(name, (hits.get(name) ?? 0) + 1);
        return scrubbedLabel(name, last4);
      });
    }
    if (this.automaton) {
      const replaced = this.automaton.replace(out);
      out = replaced.text;
      for (const [name, count] of replaced.hits) hits.set(name, (hits.get(name) ?? 0) + count);
    }
    for (const [name, count] of hits) this.onHit(name, count);
    return { text: out, hits };
  }
}

/** Every string in a value scrubbed, objects and arrays walked; the value itself when nothing changed. */
export function scrubDeep<T>(value: T, scrub: (text: string) => string): T {
  if (typeof value === "string") return scrub(value) as T;
  if (Array.isArray(value)) {
    const out = value.map((item: unknown) => scrubDeep(item, scrub));
    return (out.some((item, i) => item !== value[i]) ? out : value) as T;
  }
  if (value && typeof value === "object") {
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = scrubDeep(item, scrub);
      if (out[key] !== item) changed = true;
    }
    return (changed ? out : value) as T;
  }
  return value;
}

/** Text with every address's query and fragment cut, for a log or an error passed on: a sign-in address carries the app's client id and the owner's address. */
export function withoutQueries(text: string): string {
  return text.replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, "$1?...");
}
