/** Marks that turn text's direction around: an approval or a link that reads one way and does another. */
export const BIDI = /[؜‎‏‪-‮⁦-⁩]/g;

/** An emoji with the selector, the skin tone and the joiners that make it one picture, or a keycap's digit. */
const EMOJI = "\\p{Extended_Pictographic}[\\uFE0E\\uFE0F]?\\p{Emoji_Modifier}?(?:\\u200D\\p{Extended_Pictographic}[\\uFE0E\\uFE0F]?\\p{Emoji_Modifier}?)*|[0-9#*]\\uFE0F\\u20E3";

/**
 * Every character that is there and not seen: the format characters (the
 * direction marks, zero-width spaces and joiners, the byte-order mark and the
 * rest), controls but a line's end and a tab, the line and paragraph
 * separators, variation selectors, and the letters drawn as a blank.
 */
const UNSEEN = "\\p{Cf}|(?![\\t\\n\\r])\\p{Cc}|[\\u2028\\u2029\\u034F\\u115F\\u1160\\u17B4\\u17B5\\u180B-\\u180D\\u180F\\u2800\\u3164\\uFE00-\\uFE0F\\uFFA0]|[\\u{E0100}-\\u{E01EF}]";
const EMOJI_OR_UNSEEN = new RegExp(`(${EMOJI})|${UNSEEN}`, "gu");

/**
 * Text with each character that is not seen shown as its code point,
 * "⟨U+202E⟩": in an approval, a character that reorders or hides what
 * follows must be seen, not obeyed. The ones that make an emoji are its own.
 */
export function showInvisible(text: string): string {
  return text.replace(EMOJI_OR_UNSEEN, (c, emoji?: string) => emoji ?? `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`);
}

/** Text on one line, as a name or an address is: a break in it is seen as one, never obeyed. */
export const seenLine = (text: string): string => showInvisible(text.replace(/\r\n|\r|\n/g, " ⏎ "));

/**
 * Text with what changes how it reads without being seen taken out: controls,
 * format characters (zero-width marks, the bidi overrides that turn "txt.exe"
 * into "exe.txt", the byte-order mark) and the line and paragraph separators.
 * For a name from outside drawn as a label, and an ask's words.
 */
export function withoutUnseen(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "");
}
