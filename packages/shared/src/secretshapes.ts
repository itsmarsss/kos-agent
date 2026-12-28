/**
 * What a secret looks like, for whoever must not show it (the host's masks
 * and titles) or must not write it down (the words a surface keeps on its
 * device). `mayKeep` is the strict one of them: a device's store has no
 * vault behind it, so words that only may hold a secret are not kept, and
 * live in memory alone. KOS for Mac and iPhone ask the same (`SecretWords`),
 * held with it to packages/shared/fixtures/secretwords.json.
 */

import { luhn } from "./secretwords.js";

/** Keys by the prefixes their issuers give them, with enough after to be a key and not the word. */
export const KEY_SHAPES: readonly string[] = [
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
];

/** A value that is a secret by what is written before it, or by how it is made. */
export const SECRET_VALUES: readonly RegExp[] = [
  // The value after a word that says one follows, only where something says it does:
  // "password: x", "token=x", "my password is x"; "password reset flow" is about one.
  /\b(?:password|passwd|pwd|passcode|secret|token|api[_ -]?key|apikey)(?:\s+(?:is|was)\s+|\s*[:=]\s*)\S+/gi,
  // An environment line: API_KEY=x, DB_PASSWORD=x.
  /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+=\S+/g,
  // A bearer token, not the word: "Bearer tokens explained" is about them.
  /\bBearer\s+[\w.~+/=-]{16,}/gi,
  /\b(?:sk|pk|rk)-[\w-]{8,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}/g,
  /\bxox[abprs]-[\w-]{8,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[\w-]{30,}/g,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  // A long run of letters and digits mixed is a key or a token, not a word.
  /\b(?=[\w+/=-]*\d)(?=[\w+/=-]*[A-Za-z])[\w+/=-]{24,}/g,
];

/** A value said to be a secret, more freely written: quoted as in JSON, on the next line, after a dash. */
const NAMED = /(?<![A-Za-z0-9])(?:pass(?:word|wd|code|phrase)|pwd|pw|pin|cvc|cvv|secret|token|api[_ -]?key)["'`]?(?:\s+(?:is|was)\s+|\s*[:=]\s*|\s+[-\u2013\u2014]\s+)["'`]?[^\s"'`]/i;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY/;
const KEY = new RegExp(`(?<![A-Za-z0-9_-])(?:${KEY_SHAPES.join("|")})`);

/** Digits with up to three of anything between them but letters: spaces, dashes, dots, a new line. */
const DIGIT_RUN = /[0-9](?:[^0-9A-Za-z]{0,3}[0-9])+/g;
const CARD_SIZES = { from: 13, to: 19 };
/** How a card's number begins, by its issuer. */
const ISSUED = /^(?:4|5[1-5]|2[2-7]|3[04-9]|6)/;

/** Whether some whole groups of a row of digits pass as a card, wherever in it, or a card stands at an end of one long group. */
function cardAmong(groups: string[]): boolean {
  return groups.some((group, from) => {
    if (group.length > 16 && [14, 15, 16].some((size) => [group.slice(0, size), group.slice(-size)].some((digits) => ISSUED.test(digits) && luhn(digits)))) return true;
    let digits = "";
    for (let at = from; at < groups.length && digits.length < CARD_SIZES.to; at++) {
      digits += groups[at]!;
      if (digits.length >= CARD_SIZES.from && digits.length <= CARD_SIZES.to && luhn(digits)) return true;
    }
    return false;
  });
}

/** Whether words may be written on the owner's device: nothing in them looks like a secret, however it is written. */
export function mayKeep(text: string): boolean {
  if (NAMED.test(text) || PRIVATE_KEY.test(text) || KEY.test(text)) return false;
  if (SECRET_VALUES.some((shape) => text.search(shape) >= 0)) return false;
  for (const [run] of text.replace(/%20|%c2%a0/gi, " ").matchAll(DIGIT_RUN)) if (cardAmong(run.match(/[0-9]+/g)!)) return false;
  return true;
}

/** The end of words being typed that a card or a key may begin with: more than a year or a time, or a key's prefix. */
const BEGUN = /(?:[0-9][^0-9A-Za-z]{0,3}){5,}$|(?<![A-Za-z0-9_-])(?:[spr]k[-_]|gh[pousr]_|github_|xox[a-z]-|AKIA|AIza|glpat-|eyJ)\S*$|-----BEGIN[A-Z ]*$/;

/** Whether words being typed end in what may be the start of a secret: they are not written until it is known. */
export function mayBeginSecret(text: string): boolean {
  return BEGUN.test(text);
}
