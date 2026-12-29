import { done, type Program } from "./argv.js";
import { gitCommand, READERS } from "./readers.js";
import { callsOf, shown } from "./shellwords.js";

/**
 * Which shell commands only look.
 *
 * shell.run is risky by floor, so every call asked. Most of what an agent
 * runs there reads: a listing, a file, a grep, git status. Asking for each
 * of those trains the owner to click yes, which is the one thing an
 * approval queue must not do. A command line this can prove only reads
 * runs as safe; anything it cannot prove stays risky. Proof is an
 * allow-list, never a deny-list: a program it does not know is a program
 * that asks.
 *
 * First the line must be one that can be surely read (shellwords.ts). The
 * shape it accepts: plain commands joined by pipes, `&&`, `||`, `;` or
 * newlines, each one a known read-only program with arguments that keep
 * it so. No substitutions, no subshells, no redirection that writes
 * anywhere but /dev/null, no backgrounding, no environment assignments in
 * front of a command, and no program named by a path: `./ls` or `bin/cat`
 * is whatever the agent wrote there, not the reader it is named after.
 * Readers with an option that runs a program or writes a file (rg --pre,
 * sort -o, find -exec, git log --output) are read-only only without it.
 */

/** The programs that read, and cd, which takes the next of them elsewhere. */
const PROGRAMS: Readonly<Record<string, Program>> = { ...READERS, cd: {} };

/** Nothing there to be written over: what writes at all is no read. */
const NOWHERE = { file: () => false, folder: () => false, cwd: "." };

/** Whether the call does nothing but read. */
function readsOnly([name, ...args]: readonly string[]): boolean {
  const does = name !== undefined && Object.hasOwn(PROGRAMS, name) ? done(name, PROGRAMS[name]!, args, NOWHERE) : name;
  return typeof does === "object" && !does.acts && !does.writes?.length && !does.adds?.length && !does.removes?.length;
}

/**
 * Paths a read of which is not harmless: KOS's own files (the database,
 * the browser profile with its cookies, the config with a server's keys)
 * and anything hidden, where a server keeps its tokens. Reading them is
 * exactly what the approval is for, so a line that names one asks.
 */
const PROTECTED = /(^|\/)(\.[^/]+|kos\.sqlite(-shm|-wal)?|profile\.json|mcp\.json|daemon\.json|locks)(\/|$)/i;

function namesProtected(arg: string): boolean {
  return PROTECTED.test(arg.replace(/^\.\//, ""));
}

/**
 * The arguments that may be paths. A filter for jq or yq is its first
 * word that is not an option, and it starts with a dot by design, which
 * is not a hidden file; with -f the filter is a file, and every word is a
 * path. Git names a file in a revision as `<rev>:<path>`.
 */
function pathArgs(program: string, args: string[]): string[] {
  const after = (a: string, sep: string): string => a.slice(a.indexOf(sep) + 1);
  // An option's value given as --opt=value is a path as much as a word on its own.
  const values = args.filter((a) => a.startsWith("-") && a.includes("=")).map((a) => after(a, "="));
  if (program === "git") return [...args, ...values, ...args.filter((a) => a.includes(":")).map((a) => after(a, ":"))];
  if (program !== "jq" && program !== "yq") return [...args, ...values];
  if (args.some((a) => a === "-f" || a.startsWith("--from-file"))) return [...args, ...values];
  const filter = args.findIndex((a) => !a.startsWith("-"));
  return [...(filter < 0 ? args : args.filter((_, i) => i !== filter)), ...values];
}

interface Word {
  text: string;
  /** Holds an unquoted < or >: a redirection, not an argument. */
  redirect: boolean;
  /** Where the word ends in the line, so an option can be put after it. */
  end: number;
}

type Token = { kind: "word"; word: Word } | { kind: "join" };

/**
 * The line as words and joins, honouring quotes and backslashes as sh
 * does. Nothing when it holds what the shell would expand into words this
 * cannot see: a $ outside single quotes (a variable, $'...', ${...}), a
 * substitution, braces, a glob that could expand to an option (one at the
 * head of a word, or in a word that is an option), a subshell, a
 * background job, an open quote. `src/*` stays, since what it finds starts
 * with `src/`; `*` and `*.ts` do not. A newline joins commands as `;`
 * does, as sh reads it.
 */
function tokens(command: string): Token[] | undefined {
  const out: Token[] = [];
  let text = "";
  let redirect = false;
  let have = false;
  let glob = false;
  let globHead = false;
  let quote: string | null = null;
  let bad = false;
  const flush = (end: number): void => {
    if (globHead && text !== "[") bad = true;
    if (glob && text.startsWith("-")) bad = true;
    if (have) out.push({ kind: "word", word: { text, redirect, end } });
    text = "";
    redirect = false;
    have = false;
    glob = false;
    globHead = false;
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    const next = command[i + 1];
    if (quote === "'") {
      if (ch === quote) quote = null;
      else text += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === "$" || ch === "`") return undefined;
      else if (ch === "\\" && next !== undefined && '$`"\\\n'.includes(next)) {
        text += next;
        i++;
      } else text += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      have = true;
      continue;
    }
    if (ch === "\\") {
      // Between words, where alone it can be read (callsOf): the line goes on.
      if (next === "\n") {
        i++;
        continue;
      }
      text += next ?? "";
      have = true;
      i++;
      continue;
    }
    if (ch === "|" || ch === ";" || ch === "\n") {
      flush(i);
      out.push({ kind: "join" });
      if (ch === "|" && next === "|") i++;
      continue;
    }
    if (/\s/.test(ch)) {
      flush(i);
      continue;
    }
    if (ch === "`" || ch === "(" || ch === ")" || ch === "$" || ch === "{" || ch === "}") return undefined;
    if (ch === "&") {
      if (next === "&") {
        flush(i);
        out.push({ kind: "join" });
        i++;
        continue;
      }
      // Only ever inside a redirection: 2>&1, or &> to the bin.
      if (text.endsWith(">") || (!have && next === ">")) {
        text += ch;
        have = true;
        continue;
      }
      return undefined;
    }
    if (ch === "*" || ch === "?" || ch === "[") {
      if (text === "" || /^\d?[<>]$/.test(text)) globHead = true;
      glob = true;
    }
    if (ch === "<" || ch === ">") redirect = true;
    text += ch;
    have = true;
  }
  if (quote) return undefined;
  flush(command.length);
  return bad ? undefined : out;
}

/** The arguments of one command, with its redirections checked and set aside; nothing when one writes. */
function arguments_(words: Word[]): Word[] | undefined {
  const args: Word[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (!w.redirect) {
      args.push(w);
      continue;
    }
    // Reading from a file is fine, unless it is one a read must ask for; the file is the next word when not attached.
    if (/^<$/.test(w.text)) {
      const from = words[++i];
      if (!from || from.redirect || namesProtected(from.text)) return undefined;
      continue;
    }
    if (/^<[^<>]+$/.test(w.text)) {
      if (namesProtected(w.text.slice(1))) return undefined;
      continue;
    }
    // Output may be shut, thrown away or merged into the other stream; nothing else.
    if (/^\d?>&[\d-]$/.test(w.text)) continue;
    const bin = /^(\d?>|&>)(\/dev\/null)?$/.exec(w.text);
    if (!bin) return undefined;
    if (bin[2]) continue;
    if (words[i + 1]?.text === "/dev/null" && !words[i + 1]?.redirect) {
      i++;
      continue;
    }
    return undefined;
  }
  return args;
}

export interface ReadOnlyOptions {
  /**
   * Whether git can be held (gitHeldOn): new enough for GIT_CONFIG_COUNT
   * and GIT_ATTR_SOURCE. Otherwise a git line asks.
   */
  gitHeld?: boolean;
}

/**
 * The line to run for a command line that only reads, or nothing when it
 * may do more. Every command on it must be a known read-only program used
 * read-only; a newline joins commands as `;` does, so each line is judged
 * on its own. The line run is the line judged, but for `git diff` and
 * `git stash show`, which run diff.external (a program the repository's
 * config names) unless told not to: they are told, with --no-ext-diff.
 */
export function readOnlyLine(command: string, options: ReadOnlyOptions = {}): string | undefined {
  const calls = callsOf(command);
  const toks = typeof calls === "string" ? undefined : tokens(command);
  if (typeof calls === "string" || !toks) return undefined;
  const commands: Word[][] = [[]];
  for (const t of toks) {
    if (t.kind === "join") commands.push([]);
    else commands[commands.length - 1]!.push(t.word);
  }
  if (commands.some((c) => c.length === 0) || commands.length !== calls.length) return undefined;
  // What a redirect names is the shell's reading too: written nowhere but to the bin, and no file a read must ask for.
  if (calls.some((call) => call.redirects.some(({ does, target }) => (does === "reads" ? namesProtected(shown(target)) : target !== "/dev/null")))) return undefined;
  const inserts: number[] = [];
  for (const [n, words] of commands.entries()) {
    const argWords = arguments_(words);
    if (!argWords || argWords.length === 0) return undefined;
    const args = argWords.map((w) => w.text);
    // Read twice, as the places here are the line's and the words there are the shell's: it is sure only where both agree.
    if (JSON.stringify(args) !== JSON.stringify(calls[n]!.words.map(shown))) return undefined;
    const first = args[0]!;
    if (first.includes("=") || words[0]!.redirect) return undefined;
    // A program named by a path is whatever was put there, not the reader of that name.
    if (first.includes("/")) return undefined;
    if (first === "git" && !options.gitHeld) return undefined;
    if (pathArgs(first, args.slice(1)).some(namesProtected)) return undefined;
    if (!readsOnly(calls[n]!.words)) return undefined;
    if (first === "git") {
      const command = gitCommand(args.slice(1));
      const at = typeof command === "string" ? 0 : command.at + 1;
      const diffs = args[at] === "diff" ? at : args[at] === "stash" && args[at + 1] === "show" ? at + 1 : -1;
      if (diffs >= 0) inserts.push(argWords[diffs]!.end);
    }
  }
  let line = command;
  for (const at of inserts.reverse()) line = `${line.slice(0, at)} --no-ext-diff${line.slice(at)}`;
  return line;
}

/** True when every command on the line is a known read-only program used read-only. */
export function isReadOnlyCommand(command: string, options: ReadOnlyOptions = {}): boolean {
  return readOnlyLine(command, options) !== undefined;
}
