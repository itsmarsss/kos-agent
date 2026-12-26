import { registrableDomain } from "./domain.js";
import { BIDI, showInvisible } from "./invisible.js";

/**
 * What a turn read that someone other than the owner wrote: a page, an
 * email, a guest's message, rows guests put in a table. Once a turn has
 * read one, no saved yes covers what it does next that reaches outside
 * (the harness's risk/taint.ts), and the ask it raises names what it read,
 * on every surface, from this one line.
 */

/** The kind of outside text a turn read. */
export type TaintKind = "page" | "mail" | "doc" | "file" | "artifact" | "guest" | "rows" | "stored" | "server" | "chat" | "log" | "program" | "speech" | "agent";

/** One thing a turn read that the owner did not write: what kind, and where it came from (a host, a sender, a file, a table). */
export interface TaintSource {
  kind: TaintKind;
  /** Host, sender, file name, table or server: short and scrubbed. A row's words only in quotes (inQuotes), where they say which row it is. */
  where?: string;
}

/** The most sources a turn keeps: past this, it is tainted however many more it reads. */
export const TAINT_SOURCES_MAX = 12;
/** The most of them the card's line names; the rest are counted. */
const SHOWN = 3;
/** The longest a source's place reads on the card. */
const WHERE_MAX = 48;

const WORDS: Readonly<Record<TaintKind, (where: string | undefined) => string>> = {
  page: (w) => (w ? `a page on ${w}` : "a web page"),
  mail: (w) => (w ? `an email from ${w}` : "an email"),
  doc: (w) => (w ? `a document, ${w}` : "a document"),
  file: (w) => (w ? `the file ${w}` : "a file someone else wrote"),
  // Set only where an artifact is read (artifacts.get, artifacts.files) or asked about: a file's name never makes one.
  artifact: (w) => (w ? `the artifact ${w}` : "an artifact"),
  guest: (w) => (w ? `a message from ${w}, a guest` : "a guest's message"),
  rows: (w) => (w ? `rows guests wrote in ${w}` : "rows guests wrote"),
  stored: (w) => (w ? `what was kept after reading outside text, in ${w}` : "what was kept after reading outside text"),
  server: (w) => (w ? `a result from ${w}` : "a connected server's result"),
  chat: (w) => (w ? `what ${w} said` : "another chat's words"),
  log: () => "KOS's log",
  program: (w) => (w ? `the output of ${w}` : "a program's output"),
  // Words a device's microphone heard while KOS worked that device: the owner's, or the room's, or a video's.
  speech: () => "words a microphone heard while KOS worked",
  // Words another program sent KOS as a job: never the owner's, whoever they say they quote.
  agent: (w) => (w ? `a request from ${w}, an outside app` : "an outside app's request"),
};

/** A source's place as a card shows it: one line, no fence or quote characters, short. */
export function cleanWhere(where: string | undefined): string | undefined {
  const line = showInvisible((where ?? "").replace(BIDI, "").replace(/[\u0000-\u001f\u007f\u2028\u2029<>`"]+/g, " ").replace(/\s+/g, " ").trim());
  if (!line) return undefined;
  return line.length > WHERE_MAX ? `${line.slice(0, WHERE_MAX - 1).trimEnd()}…` : line;
}

/** The longest a title reads in quotes, so a place that holds one is never cut inside them. */
const QUOTED_MAX = 27;

/** Every mark that could close a quote. */
export const QUOTES = /["\u201c-\u201f\u2033\u2036\u00ab\u00bb\u300c-\u300f\u301d-\u301f\uff02]+/g;

/** Outside words as a part of KOS's own sentence: in quotes they cannot close, since none of their own is left in. */
export function inQuotes(words: string): string {
  const line = (cleanWhere(words.replace(QUOTES, " ")) ?? "").trim();
  return `\u201c${line.length > QUOTED_MAX ? `${line.slice(0, QUOTED_MAX - 1).trimEnd()}\u2026` : line}\u201d`;
}

/** The outside app a memory scope or source is of (`caller:<name>#<id>`), by its name; one kept before ids has none. Undefined for any other. */
export function appOfScope(scope: string): string | undefined {
  return scope.startsWith("caller:") ? scope.slice("caller:".length).replace(/#\d+$/, "") : undefined;
}

/** Whether two sources are the same one. */
export function sameSource(a: TaintSource, b: TaintSource): boolean {
  return a.kind === b.kind && (a.where ?? "") === (b.where ?? "");
}

/** Sources as kept: each cleaned, the same one once, at most TAINT_SOURCES_MAX. */
export function keptSources(sources: readonly TaintSource[]): TaintSource[] {
  const out: TaintSource[] = [];
  for (const s of sources) {
    const where = cleanWhere(s.where);
    const kept: TaintSource = where ? { kind: s.kind, where } : { kind: s.kind };
    if (!WORDS[kept.kind] || out.some((o) => sameSource(o, kept))) continue;
    out.push(kept);
    if (out.length === TAINT_SOURCES_MAX) break;
  }
  return out;
}

/**
 * The card's line: "After reading: an email from x@y, a page on
 * example.com". Undefined for an untainted ask.
 */
export function taintLine(sources: readonly TaintSource[] | null | undefined): string | undefined {
  const kept = keptSources(sources ?? []);
  if (!kept.length) return undefined;
  const named = kept.slice(0, SHOWN).map((s) => WORDS[s.kind](s.where));
  const more = kept.length - SHOWN;
  return `After reading: ${named.join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
}

/** One source as "KOS read ..." says it, ahead of a comma: a noun phrase that needs nothing after it. */
const READ: Readonly<Record<TaintKind, (where: string | undefined) => string>> = {
  page: (w) => (w ? `a page on ${w}` : "a web page"),
  mail: (w) => (w ? `an email from ${w}` : "an email"),
  doc: () => "a document someone else wrote",
  file: () => "a file someone else wrote",
  artifact: () => "an artifact, which may hold outside text",
  guest: () => "a guest's message",
  rows: () => "rows guests wrote",
  stored: () => "something kept from outside text",
  server: (w) => (w ? `a result from ${w}` : "a connected server's result"),
  chat: () => "another chat's words",
  log: () => "KOS's log",
  program: () => "a program's output",
  speech: () => "words a microphone heard while KOS worked",
  agent: (w) => (w ? `a request from ${w}, an outside app` : "an outside app's request"),
};

/**
 * What a turn read, as the sentence on an ask held by it names it: "this
 * page's text" when every source is a page of the site the call acts on,
 * one source in a phrase, else "text you did not write". The card's
 * "After reading" line names them all.
 */
export function readWords(sources: readonly TaintSource[] | null | undefined, site?: string): string {
  const kept = keptSources(sources ?? []);
  const here = site ? registrableDomain(site.toLowerCase()) : undefined;
  if (here && kept.length && kept.every((s) => s.kind === "page" && s.where !== undefined && registrableDomain(s.where.toLowerCase()) === here)) return "this page's text";
  return kept.length === 1 ? READ[kept[0]!.kind](kept[0]!.where) : "text you did not write";
}

/** Sources read back from storage or the wire: anything not of their shape is dropped. */
export function readSources(v: unknown): TaintSource[] {
  if (!Array.isArray(v)) return [];
  const shaped = v.filter((s): s is TaintSource => typeof s === "object" && s !== null && typeof (s as TaintSource).kind === "string" && ((s as TaintSource).where === undefined || typeof (s as TaintSource).where === "string"));
  return keptSources(shaped);
}
