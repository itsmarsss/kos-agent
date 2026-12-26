/**
 * Secrets found by their shape alone, for while the vault is locked and its
 * values cannot be looked for exactly: a card number by the Luhn check, and
 * an API key by a prefix its issuer always gives it. It masks what looks
 * like a secret, so it can mask one that is not; that is the trade for
 * masking anything at all with the vault shut.
 */

import type { Sighting } from "./sight.js";

/**
 * A separator between a card's digits: a space, a tab, a dash, a dot, a
 * plus, an underscore, a slash, a no-break space, or a URL-encoded space or
 * no-break space. Shared with the exact scanner (scrub.ts).
 */
export const CARD_SEP = "(?:[ \\t.\\-+_/\\u00a0]|%20|%[cC]2%[aA]0)";

/**
 * A run of digit groups with up to three separators between groups, not
 * begun after a letter, a digit or an underscore. The whole run is taken
 * (a card and the expiry or CVC pasted after it, a list marker before it),
 * then the cards in it are looked for.
 */
const RUN = new RegExp(`(?<![A-Za-z0-9_])\\d+(?:${CARD_SEP}{1,3}\\d+)*`, "g");

/** The digit groups of a run, each with where it starts and ends; an encoded separator is not a group. */
function groupsOf(run: string): { start: number; end: number; digits: string }[] {
  const groups: { start: number; end: number; digits: string }[] = [];
  for (const m of run.matchAll(/%20|%[cC]2%[aA]0|(\d+)/g)) {
    if (m[1] !== undefined) groups.push({ start: m.index, end: m.index + m[1].length, digits: m[1] });
  }
  return groups;
}

/** A bare JSON number: after `:`, `[` or `,` and before `,`, `}` or `]`, outside quotes. */
const JSON_BEFORE = /[:[,]\s*$/;
const JSON_AFTER = /^\s*[,}\]]/;

const isCard = (digits: string): boolean => digits.length >= 13 && digits.length <= 19 && luhn(digits);

/** The most groups a card's digits can be written in: one digit each. */
const CARD_GROUPS = 19;

/** The spans of a run's groups that a card may be, leading then trailing, by first group and the one after the last: no more than a card has digits, however long the run. */
export function* cardSpans(groups: number): Generator<[number, number]> {
  for (let to = 1; to <= Math.min(CARD_GROUPS, groups); to++) yield [0, to];
  for (let from = groups - 1; from > Math.max(0, groups - CARD_GROUPS - 1); from--) yield [from, groups];
}

/** How a card is written: how many digits stand in each group. */
const LAYOUTS = [[4, 4, 4, 4], [4, 6, 5], [4, 6, 4], [16], [15], [14]];
/** How a card's number begins, by its issuer. */
const ISSUED = /^(?:4|5[1-5]|2[2-7]|3[04-9]|6)/;

interface Card {
  /** Its groups in the run, by the first and the one after the last. */
  from: number;
  to: number;
  digits: string;
}

/**
 * Every card in a run that is written as one, begins as an issuer's does and
 * passes Luhn, wherever it is. Ones that overlap are one, by the last one's
 * digits: a four-digit number before a card can pass with the card's first
 * twelve, and which is the card cannot be told.
 */
function writtenIn(groups: string[]): Card[] {
  const cards: Card[] = [];
  for (let from = 0; from < groups.length; from++) {
    const layout = LAYOUTS.find((sizes) => {
      if (!sizes.every((size, i) => groups[from + i]?.length === size)) return false;
      const digits = groups.slice(from, from + sizes.length).join("");
      return ISSUED.test(digits) && luhn(digits);
    });
    if (!layout) continue;
    const card = { from, to: from + layout.length, digits: groups.slice(from, from + layout.length).join("") };
    const last = cards.at(-1);
    if (last && from < last.to) Object.assign(last, { to: Math.max(last.to, card.to), digits: card.digits });
    else cards.push(card);
  }
  return cards;
}

/**
 * The cards in a run, in order: every one written as a card is, and the
 * longest leading or trailing span of whole groups whose digits pass as one
 * however they are grouped. Where that span meets a written card the two are
 * one, so none of it shows. No other span is tried: in a long row of numbers
 * some would pass by chance. A run of one group is a number on its own and
 * is held to more: 14 to 16 digits (13 is a millisecond timestamp, 17 and
 * more a snowflake or an id) and nothing after it that makes it part of an id.
 */
function cardsIn(run: string, after: string): { start: number; end: number; digits: string }[] {
  const groups = groupsOf(run);
  const digits = groups.map((g) => g.digits);
  if (groups.length === 1) {
    const only = digits[0]!;
    return only.length < 14 || only.length > 16 || !luhn(only) || /^[A-Za-z_]/.test(after) ? [] : groups;
  }
  let end: Card | undefined;
  for (const [from, to] of cardSpans(groups.length)) {
    const span = digits.slice(from, to).join("");
    if (isCard(span) && (!end || span.length > end.digits.length)) end = { from, to, digits: span };
  }
  const cards = writtenIn(digits);
  if (end) {
    const { from, to } = end;
    const met = cards.filter((c) => c.from < to && from < c.to);
    met.forEach((c, i) => {
      if (i === 0) c.from = Math.min(c.from, from);
      c.to = met[i + 1]?.from ?? Math.max(c.to, to);
    });
    if (!met.length) cards.push(end);
  }
  return cards.sort((a, b) => a.from - b.from).map((c) => ({ start: groups[c.from]!.start, end: groups[c.to - 1]!.end, digits: c.digits }));
}

/** Whether any groups of a run, wherever in it, pass as a card: the numbers on both sides of one may be values that are masked first, which leaves it at an end. */
function cardAmong(run: string): boolean {
  const groups = groupsOf(run);
  return groups.some((_, from) => {
    let digits = "";
    for (let at = from; at < groups.length && digits.length < 19; at++) if (isCard((digits += groups[at]!.digits)) && groups.length > 1) return true;
    return false;
  });
}

/** Keys by the prefixes their issuers give them, with enough after to be a key and not the word. */
const KEY = new RegExp(
  [
    "sk_live_[A-Za-z0-9]{8,}",
    "sk_test_[A-Za-z0-9]{8,}",
    "sk-[A-Za-z0-9_-]{16,}",
    "ghp_[A-Za-z0-9]{20,}",
    "gho_[A-Za-z0-9]{20,}",
    "github_pat_[A-Za-z0-9_]{20,}",
    "xox[a-z]-[A-Za-z0-9-]{10,}",
    "AKIA[0-9A-Z]{16}",
    "AIza[0-9A-Za-z_-]{35}",
    "glpat-[A-Za-z0-9_-]{20,}",
  ]
    .map((p) => `(?<![A-Za-z0-9_-])${p}`)
    .join("|"),
  "g",
);

/** The longest a card's span runs: 19 digits, three separators of up to six characters between each two. */
const CARD_REACH = 19 + 18 * 18;
/** A run at the end of a text, which more digits may carry on. */
const RUN_BEGUN = new RegExp(`(?<![A-Za-z0-9_])\\d+(?:${CARD_SEP}{1,3}\\d+)*${CARD_SEP}{0,3}(?:%(?:2|[cC](?:2(?:%[aA]?)?)?)?)?$`);
/** A word that is a key's prefix, or the start of one; what follows the whole prefix is the key. */
const KEY_BEGUN = /^(?:s(?:k(?:[-_].*)?)?|g(?:h(?:[po](?:_.*)?)?|i(?:t(?:h(?:u(?:b(?:_(?:p(?:a(?:t(?:_.*)?)?)?)?)?)?)?)?)?|l(?:p(?:a(?:t(?:-.*)?)?)?)?)?|x(?:o(?:x(?:[a-z](?:-.*)?)?)?)?|A(?:K(?:I(?:A.*)?)?|I(?:z(?:a.*)?)?)?)$/;

/** Every card and key by its shape in text still arriving. A run of digits longer than any card is held only as far back as a card could begin. */
export function sightShapes(text: string): Sighting {
  const whole: Sighting["whole"] = [];
  for (const m of text.matchAll(RUN)) if (cardsIn(m[0], text.slice(m.index + m[0].length, m.index + m[0].length + 8)).length || cardAmong(m[0])) whole.push({ start: m.index, end: m.index + m[0].length });
  for (const m of text.matchAll(KEY)) whole.push({ start: m.index, end: m.index + m[0].length });
  const from = Math.max(0, text.length - CARD_REACH);
  const run = RUN_BEGUN.exec(text.slice(from));
  let word = text.length;
  while (word > 0 && /[A-Za-z0-9_-]/.test(text[word - 1]!)) word -= 1;
  const key = KEY_BEGUN.test(text.slice(word)) ? word : text.length;
  return { whole, open: Math.min(run ? from + run.index : text.length, key), beside: true };
}

export function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

/** `text` with every card-shaped and key-shaped run masked, and how many of each. */
export function scrubShapes(text: string): { text: string; hits: Map<string, number> } {
  const hits = new Map<string, number>();
  const count = (name: string): void => void hits.set(name, (hits.get(name) ?? 0) + 1);
  const out = text
    .replace(RUN, (run: string, at: number, whole: string) => {
      const after = whole.slice(at + run.length, at + run.length + 8);
      let out = "";
      let from = 0;
      for (const card of cardsIn(run, after)) {
        count("card");
        const label = `[secret card ••${card.digits.slice(-4)}]`;
        // A card written as a bare JSON number becomes a JSON string, so what holds it still parses.
        const bare = card.start === 0 && card.end === run.length && JSON_BEFORE.test(whole.slice(Math.max(0, at - 8), at)) && JSON_AFTER.test(after);
        out += run.slice(from, card.start) + (bare ? JSON.stringify(label) : label);
        from = card.end;
      }
      return out + run.slice(from);
    })
    .replace(KEY, () => {
      count("key");
      return "[secret key]";
    });
  return { text: out, hits };
}
