/**
 * What an @ can name, and how one is written: one list, read by the server
 * that resolves them, the box that offers them as you type, the box that
 * colours them, and the markdown that draws them.
 *
 * Three copies had grown, and a kind added to one (tab, approval) was a
 * plain word in the others until someone noticed. The same went for how an
 * id is written: seven copies of the plain-or-bracketed rule, none of which
 * knew a file name may hold "%" or "]", or that a model writes a space as
 * "%20" (a reference to "Agreement - SIGNED.pdf" stopped at the first "%").
 */

/** The kinds, in the order the autocomplete offers them. "agent" is what a blob was called first; it still reads as one. */
export const MENTION_KINDS = ["project", "page", "file", "schedule", "chat", "site", "blob", "agent", "build", "tab", "approval", "run"] as const;

export type MentionKind = (typeof MENTION_KINDS)[number];

/** A character of a plain id: a safe one, or a percent escape standing for any other. */
const PLAIN_CHAR = String.raw`(?:[A-Za-z0-9._/-]|%[0-9A-Fa-f]{2})`;
/** What a plain id may end on: not a dot, or a mention finishing a sentence eats the full stop. */
const PLAIN_END = String.raw`(?:[A-Za-z0-9_/-]|%[0-9A-Fa-f]{2})`;
/** A plain id as a pattern's source; it may hold colons after its first segment ("cmv…:owner"). */
export const PLAIN_ID_SOURCE = `${PLAIN_CHAR}*(?::${PLAIN_CHAR}+)*${PLAIN_END}`;

/**
 * A mention of one of `kinds` as a pattern's source: the kind, then the id
 * either bracketed, which may hold anything but a bracket, or plain. Groups:
 * 1 the kind, 2 the bracketed id, 3 the plain one, both as written: read the
 * id with `mentionIdOf`. The bracketed branch is tried first so "[a b]" is
 * not read as the plain id "".
 */
export function mentionSource(kinds: readonly string[]): string {
  return String.raw`@(${kinds.join("|")}):(?:\[([^\]]+)\]|(${PLAIN_ID_SOURCE}))`;
}

/** A mention of any kind, as `mentionSource` describes. */
export const MENTION_SOURCE = mentionSource(MENTION_KINDS);

/** Ids written as they are, with no brackets and nothing escaped. */
const BARE_ID = /^[A-Za-z0-9._/-]*(?::[A-Za-z0-9._/-]+)*[A-Za-z0-9_/-]$/;

/** What a bracketed id cannot hold as itself: the escape character, the closing bracket, a line break. */
const BRACKET_UNSAFE = /[%\]\r\n]/g;

const escape = (c: string): string => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`;

/**
 * An id as a reference carries it: bare when it can be, else in brackets,
 * with "%", "]" and line breaks escaped so any name at all reads back as
 * itself through `decodeRefId`. Spaces, parentheses and other scripts stay
 * as they are, so the reference still reads as the name.
 */
export function encodeRefId(id: string): string {
  return BARE_ID.test(id) ? id : `[${id.replace(BRACKET_UNSAFE, escape)}]`;
}

/**
 * An id as written back to the name it stands for: each run of percent
 * escapes decoded where it is valid UTF-8, anything else left as written,
 * so "100% done.pdf" stays itself and "a%20b.pdf" is "a b.pdf".
 */
export function decodeRefId(written: string): string {
  return written.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/** A reference to one of the owner's things, written so it reads back as exactly that id. */
export function writeRef(kind: string, id: string): string {
  return `@${kind}:${encodeRefId(id)}`;
}

/** A workspace file as a reference: `@file:notes/a.md`, `@file:[uploads/a b.pdf]`. */
export function fileRef(path: string): string {
  return writeRef("file", path);
}

/**
 * A name as a chip or a link shows it: one line, with no invisible format
 * characters. A decoded id can hold anything a file name can, and a bidi
 * override or a line break in a label would make it read as something else.
 */
export function refLabel(name: string): string {
  return name.replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim();
}

/** The id a match of `mentionSource` names, decoded: groups 2 and 3, whichever matched. */
export function mentionIdOf(match: ArrayLike<string | undefined>): string {
  return decodeRefId(match[2] ?? match[3] ?? "");
}
