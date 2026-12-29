/**
 * A shell line read into its program calls, only where the reading is sure.
 *
 * The line is run by /bin/sh, which is bash on a Mac and dash on most
 * Linux, so what is read here is what both read alike: words, quotes,
 * backslashes, `~`, `$NAME`, globs, comments, redirects, and `|`, `||`,
 * `&&`, `;`, `&` and line breaks between calls. A word with `{a,b}` in it is
 * several to bash and one to dash, so it is marked as one that varies. All else in the shell's grammar is
 * refused by name rather than guessed at: a reader that guesses sees a
 * quoted word where the shell sees a command.
 */

/** A redirect: what it does to its target, and the word that names it. */
export interface Redirect {
  /** reads; truncates (>, >|, &>); changes a file from where it stands (>>, <>). */
  does: "reads" | "truncates" | "changes";
  target: string;
}

/** One program call: its words, quotes and backslashes taken away and what the shell would put there marked, and its redirects. */
export interface Call {
  words: string[];
  /** Where in the line each word ends, so an option can be put after it. */
  ends: number[];
  redirects: Redirect[];
}

/*
 * What the shell would put in a word, marked with characters no line may
 * hold itself (unseen characters are refused), so a `$` or a `~` left in a
 * word is one that was quoted.
 */
const TILDE = "\uE000";
const HOME = "\uE001";
const VARIABLE = "\uE002";
const GLOBS: Readonly<Record<string, string>> = { "*": "\uE003", "?": "\uE004", "[": "\uE005" };
/** Before the `{` of a group that bash alone spreads into words. */
const SPREAD = "\uE006";
/** What may come to other words than are there: a glob's files, or a group's. */
const MANY = /[\uE003-\uE006]/;
const SHOWN: Readonly<Record<string, string>> = { [TILDE]: "~", [HOME]: "$HOME", [VARIABLE]: "$", [SPREAD]: "", ...Object.fromEntries(Object.entries(GLOBS).map(([as, mark]) => [mark, as])) };

/** A word as the line had it, for saying. */
export function shown(word: string): string {
  return word.replace(/[\uE000-\uE006]/g, (mark) => SHOWN[mark]!);
}

/** What a path names under the child's home, which is the workspace root: ~/x and $HOME/x are the root's x. Null for any other path. */
export function homeRest(path: string): string | null {
  const m = /^[\uE000\uE001](?:\/(.*))?$/s.exec(path);
  return m ? m[1] || "." : null;
}

/** Whether the word holds a variable, which may come to anything, and to several words where it is not quoted. */
export const hasVariable = (word: string): boolean => word.includes(VARIABLE);

/** Whether what the word comes to is not known from the line: a variable, files its glob finds, or a group's words. */
export function varies(word: string): boolean {
  return hasVariable(word) || MANY.test(word);
}

/** The word up to what the shell would put in it. */
export const upToVaries = (word: string): string => word.split(/[\uE002-\uE006]/)[0]!;

/** $?, $# and $$ come to a number, which is no option and no name. */
export const isNumber = (word: string): boolean => /^\uE002[?#$]$/.test(word);

/** Whether the word may come to an option it does not show: a variable (which also splits into words), a glob or a group at its head, or one in an option. */
export function mayBeOption(word: string): boolean {
  return (hasVariable(word) && !isNumber(word)) || MANY.test(word[0] ?? "") || (word.startsWith("-") && MANY.test(word));
}

/**
 * Whether the word may come to one that is only letters, digits and dashes,
 * as an option is: not when a dot or a slash stands in it whatever the
 * shell puts beside it. *.ts and src/* never come to -delete.
 */
export function mayBeName(word: string): boolean {
  if (hasVariable(word)) return !isNumber(word);
  const fixed = word.replace(/\uE006\{[^}]*\}/g, "").replace(/\uE005.*$/s, "");
  return varies(word) && !/[./]/.test(fixed);
}

/** A path that stays in the workspace: relative or under the home, with no way up and out and no variable in it. */
export function inWorkspace(path: string): boolean {
  const p = homeRest(path) ?? path;
  return !p.startsWith("/") && !/[\uE000-\uE002\uE006]/.test(p) && !p.split("/").includes("..");
}

/** Characters that are not seen, or not as what they are: a control character, a carriage return, a zero width, a space that is not one. */
const UNSEEN = /[^\P{C}\t\n]|[^\P{Z} ]/u;

/**
 * Whether a call names a variable to a program that is the shell's own, in
 * a way that runs what the name's subscript holds: printf -v 'a[$(rm x)]',
 * and test -v with the same.
 */
export function namesVariable(program: string, args: readonly string[]): boolean {
  if (program === "test" || program === "[") return args.some((a) => a === "-v" || a === "-R" || (varies(a) && !isNumber(a)));
  if (program !== "printf") return false;
  const first = args[0] ?? "";
  return (first !== "--" && (first.startsWith("-") || mayBeOption(first))) || args.some((a) => a.includes(SPREAD) || /%[-+ #0-9.*hjlLqtz]*n/.test(a));
}

const EXPANSION = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\}|([?#$!]))/;
/** Braces the shell leaves as they are: {} on its own, and git's @{1}. */
const PLAIN_BRACES = /^\{[^\s,{}'"\\$`;&|<>()]*\}/;
/** A group bash spreads into words and dash leaves as it is: plain words, and no group in it. One a word, as each more is as many times the words. */
const GROUP = /^\{[\w./,+@%:=*?-]*,[\w./,+@%:=*?-]*\}/;
/** A line longer than this is not judged: the rules' patterns would hold the host over it. It asks, and runs once approved. */
const LONGEST = 20_000;
export const tooLong = (line: string): boolean => line.length > LONGEST;
const JOINS = new Set(["|", "||", "&&", ";", "&"]);

/** The line's calls, or what in it cannot be surely read. */
export function callsOf(line: string): Call[] | string {
  if (tooLong(line)) return "a line of over 20 KB";
  if (UNSEEN.test(line)) return "an unseen character";
  const calls: Call[] = [];
  let call: Call = { words: [], ends: [], redirects: [] };
  let word = "";
  let started = false;
  /** The word so far holds a quote or a backslash, so its digits are no descriptor. */
  let quoted = false;
  /** The redirect whose target the next word is. */
  let waiting: Pick<Redirect, "does"> & { duplicates: boolean } | null = null;
  /** A call after &>file: dash ends the call at the &, and reads what follows the target as a program. */
  let ended = false;
  let trouble: string | undefined;

  const endWord = (at: number): void => {
    if (!started) return;
    if (waiting) {
      // >&2 and >&- name a descriptor. >&file is bash's alone, whose 3.2 reads the name's quotes twice, and >&-x is >&- and a word to it.
      if (waiting.duplicates) {
        if (!/^(\d+|-)$/.test(word)) trouble ??= "a redirect to a descriptor that is none";
      } else {
        if (waiting.does !== "reads" && varies(word)) trouble ??= "a redirect to a name only the shell knows";
        call.redirects.push({ does: waiting.does, target: word });
      }
      waiting = null;
    } else {
      if (ended) trouble ??= "words after &>, which not every shell reads alike";
      // [ on its own is the program, not a glob.
      call.words.push(word === GLOBS["["] ? "[" : word);
      call.ends.push(at);
    }
    word = "";
    started = false;
    quoted = false;
  };
  /** Ends the call; false when there was none, which is no line the shell takes. */
  const endCall = (at: number): boolean => {
    endWord(at);
    if (waiting) trouble ??= "a redirect with no target";
    const any = call.words.length > 0 || call.redirects.length > 0;
    if (any) calls.push(call);
    call = { words: [], ends: [], redirects: [] };
    ended = false;
    return any;
  };
  /** What the $ at `at` stands for, put in the word: where it ends, or why it cannot be read. */
  const expand = (at: number): number | string => {
    const next = line[at + 1] ?? "";
    if (next === "(") return "a command substitution";
    const m = EXPANSION.exec(line.slice(at));
    if (m) {
      const name = m[1] ?? m[2];
      word += name === "HOME" ? HOME : `${VARIABLE}${name ?? m[3]}`;
      return at + m[0].length - 1;
    }
    if (/[\w{['"@*-]/.test(next)) return "an expansion";
    word += "$";
    return at;
  };

  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    const next = line[i + 1];
    if (c === "\\") {
      if (next === undefined) return "a line that goes on past its end";
      if (next === "\n") {
        // Between words it is a space; inside one, or an operator, it joins what is read here as two.
        if (started || !/[ \t]/.test(line[i - 1] ?? "")) return "a line broken inside a word";
        i++;
        continue;
      }
      word += next;
      started = quoted = true;
      i++;
      continue;
    }
    if (c === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0) return "an unclosed quote";
      word += line.slice(i + 1, end);
      started = quoted = true;
      i = end;
      continue;
    }
    if (c === '"') {
      started = quoted = true;
      for (i++; line[i] !== '"'; i++) {
        const q = line[i];
        if (q === undefined) return "an unclosed quote";
        if (q === "`") return "a command substitution";
        if (q === "\\" && line[i + 1] === "\n") return "a line broken inside a word";
        if (q === "\\" && '$`"\\'.includes(line[i + 1] ?? " ")) word += line[++i];
        else if (q === "$" && line[i + 1] !== '"') {
          const to = expand(i);
          if (typeof to === "string") return to;
          i = to;
        } else word += q;
      }
      continue;
    }
    if (c === "`") return "a command substitution";
    if (c === "$") {
      const to = expand(i);
      if (typeof to === "string") return to;
      started = true;
      i = to;
      continue;
    }
    if (c === "#" && !started) {
      const end = line.indexOf("\n", i);
      i = (end < 0 ? line.length : end) - 1;
      continue;
    }
    if (c === "(" || c === ")") return (line[i - 1] === "<" || line[i - 1] === ">") && c === "(" ? "a process substitution" : "parentheses";
    if (c === "{" || c === "}") {
      const group = GROUP.exec(line.slice(i))?.[0];
      if (group && !group.includes("..") && !word.includes(SPREAD)) {
        word += SPREAD + group;
        started = true;
        i += group.length - 1;
        continue;
      }
      const braces = PLAIN_BRACES.exec(line.slice(i))?.[0];
      if (!braces || braces.includes("..") || (braces !== "{}" && !word.endsWith("@"))) return "braces";
      word += braces;
      started = true;
      i += braces.length - 1;
      continue;
    }
    if (c === "~" && !started) {
      // ~ and ~/ are the home; ~name, ~+ and the rest are the shell's to say.
      word = next === undefined || /[\s/;&|<>]/.test(next) ? TILDE : VARIABLE;
      started = true;
      continue;
    }
    if (c === "<" || c === ">" || (c === "&" && next === ">")) {
      const op = /^(?:&>>?|<<<?-?|<>|<&|<|>>|>\||>&|>)/.exec(line.slice(i))![0];
      if (op.startsWith("<<")) return "a here-document";
      // A digit right before it is the descriptor; a longer number is one to bash and a word to dash.
      if (started && !quoted && /^\d+$/.test(word) && c !== "&") {
        if (word.length > 1) return "a descriptor of more than one digit";
        word = "";
        started = false;
      }
      endWord(i);
      if (waiting) return "a redirect with no target";
      if (c === "&") ended = true;
      waiting = { does: op === "<" || op === "<&" ? "reads" : op.endsWith(">>") || op === "<>" ? "changes" : "truncates", duplicates: op.endsWith("&") };
      i += op.length - 1;
      continue;
    }
    if (c === "|" || c === ";" || c === "&") {
      // |& and ;; are another shell's or a case's.
      const join = /^[|;&]+/.exec(line.slice(i))![0];
      if (!JOINS.has(join)) return `${join} between commands`;
      if (!endCall(i)) return `${join} with no command before it`;
      i += join.length - 1;
      continue;
    }
    if (c === "\n") {
      endCall(i);
      continue;
    }
    if (c === " " || c === "\t") {
      endWord(i);
      continue;
    }
    word += GLOBS[c] ?? c;
    started = true;
  }
  endCall(line.length);
  return trouble ?? calls;
}
