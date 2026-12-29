import { quotedIn } from "./words.js";
import { hasVariable, inWorkspace, isNumber, mayBeName, mayBeOption, shown, varies } from "./shellwords.js";

/**
 * How a program reads the words it is given, by a table and not by a
 * guess: which options it has, which of them take a value and where from,
 * and what each value is. What the table does not hold asks: an option it
 * does not name, one cut short, a word the shell may turn into several or
 * into an option, or a value that looks like one. So a value is never taken
 * for an option, nor an option for a value, and no `--` is a value. Nor is a
 * `--` trusted to end the options: git blame, git stash list and pytest read
 * some after it, so a word there that looks like one asks too.
 *
 * The table holds for GNU's programs and a Mac's at once: the stricter
 * reading of the two is the one in it.
 */

/** What a word is to the program: text it uses, a file or folder it reads, one it must find in the workspace, one there it makes files in, or a file it writes. */
export type What = "text" | "read" | "within" | "into" | "write";

/** Where an option's value comes from: there is none; stuck to it or the next word; only the next word; stuck to it if there is one; the next word, if there is one. */
type Takes = "none" | "either" | "next" | "maybe" | "last";

export type Options = ReadonlyMap<string, { takes: Takes; what: What }>;

const TAKES: Readonly<Record<string, Takes>> = { "=": "either", ":": "next", "~": "last" };

/**
 * A program's options from their short form, a word for each: `-n` and
 * `--name` stand alone (`-abc` is three of them), `-k=text` takes a value
 * stuck to it or next, `-L:text` only next, `-M?` stuck if at all, `--merged~text` next unless it is last. `-#` is a
 * number for an option.
 */
export function options(form: string, whole = false): Options {
  const out = new Map<string, { takes: Takes; what: What }>();
  for (const word of form.split(/\s+/).filter(Boolean)) {
    const m = /^(-#|--?[\w-]+)(?:\?|([=:~])(text|read|within|into|write))?$/.exec(word);
    if (!m) throw new Error(`${word} is no option's form`);
    const [, name, by, what] = m as unknown as [string, string, string?, What?];
    const option = { takes: by ? TAKES[by]! : word.endsWith("?") ? ("maybe" as const) : ("none" as const), what: what ?? "text" };
    for (const each of whole || name.startsWith("--") || name === "-#" ? [name] : [...name.slice(1)].map((letter) => `-${letter}`)) out.set(each, option);
  }
  return out;
}

export interface Grammar {
  options: Options;
  /** An option is its whole word, by one dash or two, and never letters run together: find's, go's, tsc's, xxd's. */
  whole?: boolean;
  /** An option is the same in any case: tsc's. */
  anyCase?: boolean;
  /** Its first operand ends its own options, and is a program or a command of its own. */
  stops?: boolean;
  /** A word with a dot or a slash of its own is harmless here even at an option's place: no option looks so. */
  dotted?: boolean;
}

export interface Parsed {
  options: { name: string; what: What; value?: string }[];
  operands: string[];
  /** The words from the first option, or --, that stands after an operand: GNU's programs take it as one, a Mac's all of them as operands. */
  late: readonly string[];
  /** The words after the first operand, where that ends the options. */
  rest: readonly string[];
}

/** The program's words as it reads them, or what in them the table does not hold. */
export function parse(args: readonly string[], grammar: Grammar): Parsed | string {
  const out: Parsed = { options: [], operands: [], late: [], rest: [] };
  /** Whether the shell may put another word there, or several, that this place does not hold. */
  const unsure = (word: string, may: (word: string) => boolean): boolean => may(word) && !isNumber(word) && !(grammar.dotted && !mayBeName(word));

  /** Notes the option, with what it takes of the next words; how many that is, or why it is not read. */
  const take = (name: string, stuck: string | undefined, next: string | undefined): number | string => {
    const option = grammar.options.get(name);
    if (!option) return shown(name);
    const { takes, what } = option;
    if (stuck !== undefined) {
      if (takes === "none" || takes === "next") return `${name} with ${shown(stuck)} stuck to it`;
      // The shell may make several of it, each the same option with a value of its own: that is all it can come to, but by a variable.
      if (varies(stuck) && (hasVariable(stuck) || what === "write" || what === "within" || what === "into")) return `${name} with a value only the shell knows`;
      out.options.push({ name, what, value: stuck });
      return 0;
    }
    if (takes === "none" || takes === "maybe" || (takes === "last" && next === undefined)) {
      out.options.push({ name, what });
      return 0;
    }
    if (next === undefined) return `${name} with no value`;
    // Where a value may be left out, or -- stands, the next option is not one: no value that looks like an option is surely a value.
    if (/^-(?!(\d+[A-Za-z]?)?$)/.test(next)) return `${name} before ${shown(next)}, which may be an option`;
    // Two words made of one move the rest along, and a file read may be one written.
    if (unsure(next, varies)) return `${name} with a value only the shell knows`;
    out.options.push({ name, what, value: next });
    return 1;
  };

  let ended = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith("-") || arg === "-" || (ended && /^-\d+$/.test(arg))) {
      if (unsure(arg, mayBeOption)) return "with a word only the shell knows, which may be an option";
      out.operands.push(arg);
      if (!grammar.stops) continue;
      out.rest = args.slice(i + 1);
      break;
    }
    if (ended) return `with ${shown(arg)} after --, which may be an option still`;
    if (out.operands.length && !out.late.length) out.late = args.slice(i);
    if (arg === "--" && !grammar.whole) {
      ended = true;
      continue;
    }
    if (/^-\d+$/.test(arg) && grammar.options.has("-#")) continue;
    if (grammar.whole || arg.startsWith("--")) {
      const at = arg.indexOf("=");
      const name = at < 0 ? arg : arg.slice(0, at);
      const as = grammar.whole ? name.replace(/^--/, "-") : name;
      const took = take(grammar.anyCase ? as.toLowerCase() : as, at < 0 ? undefined : arg.slice(at + 1), args[i + 1]);
      if (typeof took === "string") return took;
      i += took;
      continue;
    }
    for (let at = 1; at < arg.length; at++) {
      const name = `-${arg[at]!}`;
      const alone = (grammar.options.get(name)?.takes ?? "none") === "none";
      const took = take(name, alone || at === arg.length - 1 ? undefined : arg.slice(at + 1), args[i + 1]);
      if (typeof took === "string") return took;
      i += took;
      if (!alone) break;
    }
  }
  return out;
}

/** The values given to these options. */
export const valuesOf = (parsed: Parsed, ...names: string[]): string[] => parsed.options.filter((o) => names.includes(o.name)).map((o) => o.value ?? "");

export const has = (parsed: Parsed, ...names: string[]): boolean => parsed.options.some((o) => names.includes(o.name));

/** What a call does: the files it names itself to write, add to or take away, and whether it does more than read. */
export interface Done {
  writes?: readonly string[];
  adds?: readonly string[];
  removes?: readonly string[];
  /** What it makes, or makes files in, and never empties: harm only where the name itself is held (sandbox/topkept.ts). */
  makes?: readonly string[];
  acts?: boolean;
}

/** Why a call is not known to be harmless, or what it does. */
export type Verdict = string | Done;

/** What is there now outside scratch, by path from the workspace root, and where the line runs from there. */
export interface Place {
  file: (path: string) => boolean;
  folder: (path: string) => boolean;
  cwd: string;
  /** Where a path leads once its links are followed, from the root; undefined where that cannot be told. */
  leads: (path: string) => string | undefined;
}

/** A program of the table. */
export interface Program {
  /** How it reads its words. Without it, no word it could be given makes it write a file or run a program. */
  grammar?: Grammar;
  /** What its operands are; else `judge` says. */
  operands?: "read" | "within";
  judge?: (parsed: Parsed, place: Place) => Verdict;
  /** In place of a grammar, for one whose words are read in a way of its own. */
  own?: (args: readonly string[], place: Place) => Verdict;
  /** It does more than read: builds, commits, makes a folder. */
  acts?: boolean;
}

export const asksFor = (what: string): string => `runs ${what}, which a chat's Auto does not run unasked`;

/** Programs that put files where they are told: what KOS cannot read of their line may land on a file that is there. */
const PLACES = new Set(["cp", "mv", "tee"]);

/** Why a line KOS cannot surely read asks, by its program and what it did not read. */
export const unread = (name: string, what: string): string => (PLACES.has(name) ? `may write over files: ${name} ${what}` : asksFor(`${name} ${what}`));

/** What the program does with these words, or why that is not known. */
export function done(name: string, program: Program, args: readonly string[], place: Place): Verdict {
  const acts = program.acts ? { acts: true } : {};
  if (program.own) {
    const own = program.own(args, place);
    return typeof own === "string" ? own : { ...acts, ...own };
  }
  if (!program.grammar) return acts;
  const parsed = parse(args, program.grammar);
  if (typeof parsed === "string") return unread(name, parsed);
  const valued = (...what: What[]): string[] => parsed.options.flatMap((o) => (what.includes(o.what) && o.value !== undefined ? [o.value] : []));
  const within = [...valued("within", "into"), ...(program.operands === "within" ? parsed.operands : [])];
  const away = within.find((path) => !inWorkspace(path));
  if (away !== undefined) return `${name} pointed at ${quotedIn(shown(away))}, outside the workspace`;
  const judged = program.judge?.(parsed, place) ?? {};
  if (typeof judged === "string") return judged;
  return { ...acts, ...judged, writes: [...valued("write"), ...(judged.writes ?? [])], makes: valued("into") };
}
