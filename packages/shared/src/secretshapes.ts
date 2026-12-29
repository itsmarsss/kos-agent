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
/** A name and password before a host, with no scheme: "ana:x1@example.com". */
const LOGIN = /[^\s:@/]:\S{1,128}@[A-Za-z0-9]/;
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

const cardIn = (text: string): boolean => [...text.replace(/%20|%c2%a0/gi, " ").matchAll(DIGIT_RUN)].some(([run]) => cardAmong(run.match(/[0-9]+/g)!));

const LINK = /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s<>"'`]+/g;
/** What stands after a link and is not of it. */
const AFTER_LINK = /[.,;:!?)\]}]+$/;
/** Parts of a path that whoever has the link gets in by. */
const WAYS_IN = new Set("reset password-reset reset-password verify confirm activate magic invite join login signin auth oauth callback token tokens hook hooks webhook webhooks share unsubscribe".split(" "));
const SECRET_NAME = /pass|pwd|token|key|sig|secret|auth|code|otp|session|jwt|cred|invite|hash|ticket/i;

/** Whether a link only says where something is: no name and password in it, no key, and none to a place that lets in whoever has it. */
function plainLink(link: string): boolean {
  const [, host, path = "", query = "", fragment = ""] = /^https?:\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?(?:#([^]*))?$/i.exec(link) ?? [];
  if (host === undefined || !/^[^:@]+(?::[0-9]{1,5})?$/.test(host) || link.includes("%") || !/^[A-Za-z_-]{0,40}$/.test(fragment)) return false;
  if (KEY.test(link) || [...link.matchAll(DIGIT_RUN)].some(([run]) => /[^0-9]/.test(run) && cardAmong(run.match(/[0-9]+/g)!))) return false;
  if (path.includes(";") || path.split("/").some((part) => WAYS_IN.has(part.toLowerCase()))) return false;
  if (query.split(/[&;]/).some((pair) => SECRET_NAME.test(pair.split("=")[0]!) || pair.split(/[=/]/).some((part) => WAYS_IN.has(part.toLowerCase())))) return false;
  return `${host}/${path}/${query}`.split(/[^A-Za-z0-9]+/).every((piece) => {
    const [letters, digits] = [/[A-Za-z]/.test(piece), /[0-9]/.test(piece)];
    return letters && digits ? piece.length <= 11 : letters ? piece.length <= 24 : piece.length < 13 || piece.length > 16;
  });
}

/** The longest words that are kept. */
export const KEEP_MAX_CHARS = 20_000;

/** Whether words may be written on the owner's device: nothing in them looks like a secret, however it is written, a link in them included. */
export function mayKeep(text: string): boolean {
  if (text.length > KEEP_MAX_CHARS) return false;
  let plain = true;
  const rest = text.replace(LINK, (all) => {
    const after = AFTER_LINK.exec(all)?.[0] ?? "";
    plain &&= plainLink(all.slice(0, all.length - after.length));
    return `link${after}`;
  });
  return plain && holdsNone(rest);
}

function holdsNone(text: string): boolean {
  if (NAMED.test(text) || LOGIN.test(text) || PRIVATE_KEY.test(text) || KEY.test(text)) return false;
  if (SECRET_VALUES.some((shape) => text.search(shape) >= 0)) return false;
  return !cardIn(text);
}

/** The end of words being typed that a card or a key may begin with: more than a year or a time, or a key's prefix. */
const BEGUN = /(?:[0-9][^0-9A-Za-z]{0,3}){5,}$|(?<![A-Za-z0-9_-])(?:[spr]k[-_]|gh[pousr]_|github_|xox[a-z]-|AKIA|AIza|glpat-|eyJ)\S*$|-----BEGIN[A-Z ]*$/;

/** How much of the end of words is looked at for the start of one. */
const BEGUN_CHARS = 200;

/** Whether words being typed end in what may be the start of a secret: they are not written until it is known. */
export function mayBeginSecret(text: string): boolean {
  return BEGUN.test(text.slice(-BEGUN_CHARS));
}
