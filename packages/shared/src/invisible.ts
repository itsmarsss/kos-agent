/** Marks that turn text's direction around: an approval or a link that reads one way and does another. */
export const BIDI = /[؜‎‏‪-‮⁦-⁩]/g;

/** Every format character: the direction marks, zero-width spaces and joiners, the byte-order mark and the rest. */
const FORMAT = /\p{Cf}/gu;

/**
 * Text with each invisible format character shown as its code point,
 * "⟨U+202E⟩": in an approval, a character that reorders or hides what
 * follows must be seen, not obeyed.
 */
export function showInvisible(text: string): string {
  return text.replace(FORMAT, (c) => `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`);
}

/**
 * Text with what changes how it reads without being seen taken out: controls,
 * format characters (zero-width marks, the bidi overrides that turn "txt.exe"
 * into "exe.txt", the byte-order mark) and the line and paragraph separators.
 * For a name from outside drawn as a label, and an ask's words.
 */
export function withoutUnseen(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "");
}
