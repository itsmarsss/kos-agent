import { posix } from "node:path";

import { foldName } from "../kernel/files.js";
import { callsOf, homeRest, inWorkspace, mayBeOption, namesVariable, shown, varies, type Call } from "./shellwords.js";
import { quotedIn } from "./words.js";

/**
 * Which shell lines a chat's Auto may run unasked: an allow-list, not a
 * deny-list. A line is covered only when it can be surely read
 * (shellwords.ts) and every program in it is one that reads, or builds and
 * tests inside the workspace, called in a way that stays so and that
 * neither changes nor removes a file that is there. Anything else asks,
 * whatever the chat is set to: a deny-list is a list of the bypasses not
 * yet found.
 */

/** What a call does to the files it names itself: those it writes, adds to and takes away. */
interface Touched {
  writes: string[];
  adds: string[];
  removes: string[];
}

/** Why a call is beyond Auto, or what it touches. */
type Verdict = string | Partial<Touched>;

/** What is there now outside scratch, by path from the workspace root. */
interface There {
  file: (path: string) => boolean;
  folder: (path: string) => boolean;
}

/** A program's options that Auto covers. Any other asks, a covered one cut short among them, as what it stands for is the program's to say. */
interface Options {
  /** Short letters that stand alone, and those that take a value. */
  letters?: string;
  valued?: string;
  long?: readonly string[];
  /** Long options that take a value, after = or as the next word. */
  longValued?: readonly string[];
}

interface Parsed {
  /** Each option's name with its value, in order. */
  options: { name: string; value?: string }[];
  operands: string[];
  /** An option, or a --, stands after an operand: GNU's programs take it as one, a Mac's as an operand. */
  late: boolean;
}

/** The call's options and operands, or the option that is not one of these. */
function parse(args: readonly string[], known: Options): Parsed | { unknown: string } {
  const out: Parsed = { options: [], operands: [], late: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (out.operands.length && arg.startsWith("-") && arg !== "-") out.late = true;
    if (arg === "--") {
      out.operands.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith("-") || arg === "-") {
      out.operands.push(arg);
      continue;
    }
    if (arg.startsWith("--")) {
      const at = arg.indexOf("=");
      const name = at < 0 ? arg : arg.slice(0, at);
      const takes = known.longValued?.includes(name.slice(2)) ?? false;
      if (takes) out.options.push({ name, value: at < 0 ? (args[++i] ?? "") : arg.slice(at + 1) });
      else if (at < 0 && known.long?.includes(name.slice(2))) out.options.push({ name });
      else return { unknown: name };
      continue;
    }
    for (let at = 1; at < arg.length; at++) {
      const letter = arg[at]!;
      if (known.valued?.includes(letter)) {
        out.options.push({ name: `-${letter}`, value: arg.slice(at + 1) || (args[++i] ?? "") });
        break;
      }
      if (!known.letters?.includes(letter)) return { unknown: arg };
      out.options.push({ name: `-${letter}` });
    }
  }
  return out;
}

/** The values given to these options. */
const valuesOf = (parsed: Parsed, ...names: string[]): string[] => parsed.options.filter((o) => names.includes(o.name)).map((o) => o.value ?? "");

const asksFor = (what: string): string => `runs ${what}, which a chat's Auto does not run unasked`;

/** Programs that put files where they are told: what KOS cannot read of their line may land on a file that is there. */
const PLACES = new Set(["cp", "mv", "tee"]);

const unread = (program: string, what: string): string => (PLACES.has(program) ? `may write over files: ${what}` : asksFor(what));

/** Judges by the call's options, once every one is known. */
const withOptions = (program: string, known: Options, judge: (parsed: Parsed) => Verdict) => (args: readonly string[]): Verdict => {
  const parsed = parse(args, known);
  return "unknown" in parsed ? unread(program, `${program} ${shown(parsed.unknown)}`) : judge(parsed);
};

/**
 * Whether an argument names one of these options of a program that reads
 * whatever else it is given: a long one by any prefix, as getopt and git
 * take it cut short, a short one anywhere in a cluster.
 */
function names(args: readonly string[], barred: readonly string[], own: readonly string[] = []): boolean {
  const end = args.indexOf("--");
  return (end < 0 ? args : args.slice(0, end)).some((arg) => {
    if (arg.startsWith("--")) {
      const given = arg.split("=")[0]!;
      return !own.includes(given) && barred.some((name) => name.startsWith(given));
    }
    return arg.startsWith("-") && barred.some((name) => name.length === 2 && arg.includes(name[1]!));
  });
}

const PLAIN = (): Verdict => ({});

/**
 * A word that is the same to a second shell. A package manager puts a
 * script's arguments into a line it hands to one (pnpm in double quotes,
 * where $(…) still runs), and make puts names and values into its commands.
 */
const SAME_AGAIN = /^[\w@%+=:,./ -]*$/;

/** Programs that change nothing but by a redirect, whatever their options, so a word only the shell knows is no matter either. mkdir and touch make what is not there. */
const HARMLESS = new Set(["ls", "cat", "head", "wc", "grep", "egrep", "fgrep", "diff", "cmp", "comm", "echo", "pwd", "true", "false", "which", "stat", "du", "df", "date", "basename", "dirname", "realpath", "tr", "cut", "nl", "mkdir", "touch"]);

/** Assignments before a program that change nothing about what runs. */
const SAFE_ASSIGNMENTS = /^(CI|NODE_ENV|FORCE_COLOR|NO_COLOR|TZ|LANG|LC_[A-Z_]+|DEBUG)$/;

/** The package managers' scripts that build, test or check. */
const SCRIPTS = new Set(["build", "test", "lint", "typecheck", "check", "format"]);

/** Git that reaches out: under Auto a line runs with no network, so these ask, saying why. */
const GIT_NETWORK = new Set(["fetch", "pull", "clone", "push", "ls-remote", "submodule"]);

/** A git command that reads, unless told to run a program or write a file. */
const gitReads = (args: readonly string[]): Verdict => {
  if (names(args, ["--ext-diff"], ["--exit-code"])) return "git running an external diff program";
  if (names(args, ["--textconv", "--upload-pack", "--exec", "--config"], ["--text"])) return "git with a program or config set on the line";
  return names(args, ["--output"]) || args.some((a) => /^-o/.test(a)) ? "git writing its output to a file" : {};
};

const STASH = { letters: "ukqS", valued: "m", long: ["include-untracked", "keep-index", "no-keep-index", "quiet", "staged"], longValued: ["message"] };

/** What git may do unasked: read, and record work locally, where git keeps what was there. */
const GIT: Readonly<Record<string, (args: readonly string[]) => Verdict>> = {
  status: PLAIN,
  log: gitReads,
  diff: gitReads,
  show: gitReads,
  shortlog: gitReads,
  blame: gitReads,
  describe: gitReads,
  "rev-parse": PLAIN,
  "ls-files": PLAIN,
  add: PLAIN,
  commit: withOptions("git commit", { letters: "aqsvn", valued: "mF", long: ["all", "quiet", "signoff", "verbose", "no-verify", "allow-empty", "only", "include"], longValued: ["message", "file", "author", "date"] }, PLAIN),
  switch: withOptions("git switch", { letters: "qdt", valued: "c", long: ["quiet", "detach", "track", "no-track", "guess", "no-guess", "progress", "no-progress"], longValued: ["create"] }, PLAIN),
  checkout: withOptions("git checkout", { letters: "qt", valued: "b", long: ["quiet", "track", "no-track"] }, (parsed) => (valuesOf(parsed, "-b").length ? {} : "git checkout, which can throw work away")),
  branch: withOptions(
    "git branch",
    { letters: "arvilqt", long: ["all", "remotes", "verbose", "list", "show-current", "ignore-case", "no-color", "no-column", "track", "no-track", "quiet"], longValued: ["sort", "format", "contains", "no-contains", "merged", "no-merged", "points-at"] },
    PLAIN,
  ),
  stash: ([action, ...rest]) => {
    if (action === undefined) return {};
    if (action === "list" || action === "show") return gitReads(rest);
    return action === "push" || action === "save" ? withOptions("git stash", STASH, PLAIN)(rest) : "git stash that drops work";
  },
};

/** Options of git's own, before its command, that point it at nothing else. */
const GIT_OWN = new Set(["--no-pager", "-P", "--no-optional-locks", "--literal-pathspecs"]);

function git(args: readonly string[]): Verdict {
  const at = args.findIndex((a) => !a.startsWith("-"));
  if (args.slice(0, at < 0 ? args.length : at).some((a) => !GIT_OWN.has(a))) return "git pointed elsewhere or reconfigured";
  const sub = args[at];
  if (sub === undefined) return asksFor("git alone");
  if (GIT_NETWORK.has(sub)) return `git ${sub} needs the network, which a line Auto runs does not have`;
  const rest = args.slice(at + 1);
  if (sub !== "add" && hidesOption(rest)) return hidden("git");
  return Object.hasOwn(GIT, sub) ? GIT[sub]!(rest) : asksFor(`git ${shown(sub)}`);
}

/** A program's script and what comes before it: `own` are the program's options that change nothing about what runs. */
function script(program: string, args: readonly string[], own: RegExp): Verdict | { rest: readonly string[] } {
  const at = args.findIndex((a) => !own.test(a));
  const file = args[at];
  // With none it runs what it is piped, but for a word that is all it does.
  if (file === undefined) return args.some((a) => /^(--test|--version|-[vV])$/.test(a)) ? {} : `${program} with no script`;
  if (file.startsWith("-")) return `${program} with code or a module on the line, or an option Auto does not know`;
  if (varies(file)) return hidden(program);
  return inWorkspace(file) ? { rest: args.slice(at + 1) } : `runs ${shown(file)}, a program outside the workspace`;
}

const PYTEST = withOptions(
  "pytest",
  {
    letters: "qvslx",
    valued: "kmrpn",
    long: ["quiet", "verbose", "exitfirst", "lf", "last-failed", "ff", "failed-first", "nf", "new-first", "sw", "stepwise", "co", "collect-only", "no-header", "no-summary", "strict-markers", "strict-config", "showlocals"],
    longValued: ["tb", "maxfail", "durations", "color", "timeout", "deselect", "ignore", "cov"],
  },
  (parsed) => {
    if (!valuesOf(parsed, "-p").every((v) => v.startsWith("no:"))) return "pytest loading a plugin named on the line";
    // @file is more options, read from it.
    if ([...parsed.operands, ...parsed.options.map((o) => o.value ?? "")].some((v) => v.startsWith("@"))) return "pytest reading its options from a file";
    const away = parsed.operands.find((v) => !inWorkspace(v));
    return away === undefined ? {} : `pytest testing ${shown(away)}, outside the workspace`;
  },
);

const UNITTEST = withOptions(
  "python -m unittest",
  { letters: "vqfcb", valued: "kspt", long: ["verbose", "quiet", "failfast", "catch", "buffer", "locals"], longValued: ["start-directory", "pattern", "top-level-directory", "durations"] },
  (parsed) => ([...parsed.operands, ...valuesOf(parsed, "-s", "-t", "--start-directory", "--top-level-directory")].every(inWorkspace) ? {} : "python testing outside the workspace"),
);

function python(args: readonly string[]): Verdict {
  const m = args.findIndex((a) => !/^-[uBIsSEOqb]+$/.test(a));
  if (args[m] === "-m") {
    const rest = args.slice(m + 2);
    const tests = args[m + 1] === "unittest" ? UNITTEST : args[m + 1] === "pytest" ? PYTEST : undefined;
    if (!tests) return "python running a module";
    return hidesOption(rest) ? hidden("python testing") : tests(rest);
  }
  const ran = script("python", args, /^(-[uBIsSEOqb]+|-V|--version)$/);
  return typeof ran === "object" && "rest" in ran ? {} : ran;
}

function node(args: readonly string[]): Verdict {
  // Its own test runner takes files, not one script.
  if (args[0] === "--test" && args.slice(1).every((a) => !a.startsWith("-") && !mayBeOption(a) && inWorkspace(a))) return {};
  const ran = script("node", args, /^(--test|--test-only|--check|--version|-v|--no-warnings|--enable-source-maps|--trace-warnings|--experimental-strip-types|--max-old-space-size=\d+)$/);
  return typeof ran === "object" && "rest" in ran ? {} : ran;
}

const makeCalled = withOptions(
  "make",
  { letters: "jksBnw", valued: "Cf", long: ["keep-going", "silent", "quiet", "always-make", "dry-run", "no-print-directory"], longValued: ["file", "makefile", "directory"] },
  (parsed) => {
    for (const operand of parsed.operands) {
      // A variable's value is put into the makefile's commands, or is a command itself.
      const set = /^([^=]*?)[:+?!]*=(.*)$/s.exec(operand);
      if (set && !(SAFE_ASSIGNMENTS.test(set[1]!) || /^(V|VERBOSE)$/.test(set[1]!))) return `make with ${shown(set[1]!)} set on the line`;
      if (!SAME_AGAIN.test(operand) || (set && !operand.startsWith(`${set[1]}=`))) return "make with more than a name on the line";
    }
    const from = valuesOf(parsed, "-C", "-f", "--file", "--makefile", "--directory").find((v) => v === "-" || !inWorkspace(v) || !SAME_AGAIN.test(v));
    return from === undefined ? {} : `make pointed at ${shown(from)}, outside the workspace`;
  },
);

/** -j takes a count only right after it. */
const make = (args: readonly string[]): Verdict => makeCalled(args.map((a) => a.replace(/^(?:-j|--jobs=)\d+$/, "-j")));

/** tsc reads its options in any case, by one dash or two, each value the next word. */
function tsc(args: readonly string[]): Verdict {
  const writes: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg.startsWith("@")) return "tsc reading its options from a file";
    if (!arg.startsWith("-")) continue;
    const name = arg.replace(/^--?/, "").toLowerCase();
    if (["clean", "init", "w", "watch"].includes(name)) return asksFor(`tsc ${arg}`);
    const value = args[i + 1] ?? "";
    if (["outdir", "declarationdir", "generatetrace"].includes(name) && !inWorkspace(value)) return `writes ${quotedIn(shown(value))}, outside the workspace`;
    if (["outfile", "out", "tsbuildinfofile", "generatecpuprofile"].includes(name)) writes.push(value);
  }
  return { writes };
}

/** Options of a package's script and its manager's that say how it runs, not what. */
const SCRIPT_OPTIONS = /^(--|-s|--silent|--if-present|-r|--recursive|--run|--coverage|--fix|--watch=false|--no-watch|-t|--testNamePattern|--filter=[\w@./-]+)$/;

const packages = (manager: string) => (args: readonly string[]): Verdict => {
  const plain = args.filter((a) => !a.startsWith("-"));
  const script = plain[0] === "run" ? plain[1] : plain[0];
  if (plain[0] !== undefined && ["install", "i", "add", "ci"].includes(plain[0])) return `${manager} ${plain[0]} needs the network, which a line Auto runs does not have`;
  if (!script || !SCRIPTS.has(script)) return asksFor(shown([manager, ...plain].join(" ")));
  const strange = args.find((a) => (a.startsWith("-") ? !SCRIPT_OPTIONS.test(a) : !inWorkspace(a) || !SAME_AGAIN.test(a)));
  return strange === undefined ? {} : asksFor(`${manager} ${script} with ${shown(strange)}`);
};

const cargoOwn = withOptions(
  "cargo",
  {
    letters: "vqr",
    valued: "pFj",
    long: ["release", "all", "workspace", "all-targets", "all-features", "no-default-features", "locked", "offline", "frozen", "verbose", "quiet", "lib", "bins", "tests", "examples", "benches", "no-run", "no-fail-fast", "keep-going", "doc", "check"],
    longValued: ["package", "features", "bin", "test", "example", "profile", "target", "jobs", "color", "message-format", "exclude", "target-dir"],
  },
  (parsed) => {
    const away = valuesOf(parsed, "--target-dir").find((v) => !inWorkspace(v));
    return away === undefined ? {} : `cargo building into ${shown(away)}, outside the workspace`;
  },
);

function cargo(args: readonly string[]): Verdict {
  if (!["build", "test", "check", "fmt"].includes(args[0] ?? "")) return asksFor("cargo");
  // Past the --, the options of the tests or of rustfmt.
  const end = args.indexOf("--");
  const strange = end < 0 ? undefined : args.slice(end + 1).find((a) => a.startsWith("-") && !/^--(nocapture|exact|ignored|include-ignored|test-threads=\d+|check)$/.test(a));
  return strange === undefined ? cargoOwn(args.slice(1, end < 0 ? undefined : end)) : asksFor(`cargo ${args[0]} -- ${shown(strange)}`);
}

const GO_FLAGS = new Set(["v", "race", "short", "cover", "benchmem", "failfast", "json", "x", "n", "a", "trimpath"]);
const GO_VALUES = new Set(["run", "skip", "bench", "count", "timeout", "parallel", "p", "cpu", "tags", "mod", "shuffle", "covermode"]);

/** go takes its options by one dash or two, a value after = or as the next word. */
function go(args: readonly string[]): Verdict {
  if (!["build", "test", "vet", "fmt"].includes(args[0] ?? "")) return asksFor("go");
  const writes: string[] = [];
  for (let i = 1; i < args.length; i++) {
    const m = /^--?([^=]*)(?:=(.*))?$/s.exec(args[i]!);
    if (!m) continue;
    const name = m[1]!;
    const given = args[i]!;
    if (GO_FLAGS.has(name)) continue;
    const value = m[2] ?? args[++i] ?? "";
    if (name === "exec" || name === "toolexec") {
      // go splits it into words, so a space would make it a program and its arguments.
      if (!/^[\w./-]+$/.test(value) || !value.includes("/") || !inWorkspace(value)) return `go running ${shown(value)}, a program outside the workspace`;
    } else if (name === "o" || name === "coverprofile") writes.push(value);
    else if (!GO_VALUES.has(name)) return asksFor(`go ${args[0]} ${shown(given)}`);
  }
  return { writes };
}

/** What a copy or a move into a folder may do to what the folder holds. */
const overIn = (folder: string): string => `may write over files in ${quotedIn(shown(folder.replace(/(?<=.)\/+$/, "")))}`;

/** Where cp and mv put each source: at the target, or in it where that is a folder. */
function moved(sources: readonly string[], target: string, there: There, cwd: string): Verdict {
  if (varies(target)) return "may write over files in a place only the shell knows";
  if (sources.some(varies) && there.folder(rootPath(target, cwd))) return overIn(target);
  return { writes: [target, ...sources.filter((s) => !varies(s)).map((s) => `${target.replace(/\/+$/, "")}/${posix.basename(s)}`)] };
}

/** Whether two sources may have one last name, so the second is written over, or through, the first: named so, or found by globs. */
function sharesName(sources: readonly string[]): boolean {
  const names = sources.map((s) => foldName(posix.basename(s)));
  return new Set(names).size < names.length || (sources.some(varies) && (sources.length > 1 || varies(posix.dirname(sources[0]!))));
}

const copies = (program: "cp" | "mv", there: There, cwd: string) =>
  withOptions(program, { letters: program === "cp" ? "rRpvnfiaPLH" : "fnvi", valued: "tS", longValued: ["target-directory"], long: ["verbose", "no-clobber", "force", "interactive", ...(program === "cp" ? ["recursive", "archive", "preserve"] : [])] }, (parsed) => {
    const into = valuesOf(parsed, "-t", "--target-directory");
    const sources = into.length ? parsed.operands : parsed.operands.slice(0, -1);
    const target = into.at(-1) ?? parsed.operands.at(-1) ?? "";
    const verdict = moved(sources, target, there, cwd);
    if (typeof verdict === "string") return verdict;
    if (into.length > 1 || parsed.late || valuesOf(parsed, "-S").length) return unread(program, `${program} with options not every ${program} reads alike`);
    const away = sources.find((s) => !inWorkspace(s));
    if (away !== undefined) return !inWorkspace(target) ? `writes ${quotedIn(shown(target))}, outside the workspace` : program === "mv" ? `moves away ${quotedIn(shown(away))}` : `copies ${quotedIn(shown(away))}, from outside the workspace`;
    if (sharesName(sources)) return `${overIn(target)}: two may share a name`;
    const deep = program === "mv" || parsed.options.some((o) => /^(-[rRa]|--recursive|--archive)$/.test(o.name));
    // What a folder holds lands on what a folder of that name there holds, or, named with a slash or a dot at its end, on the target's own.
    const onto = deep && there.folder(rootPath(target, cwd)) ? sources.find((s) => /(^|\/)\.{0,2}$/.test(s) || there.folder(rootPath(`${target}/${posix.basename(s)}`, cwd))) : undefined;
    if (onto !== undefined) return overIn(/(^|\/)\.{0,2}$/.test(onto) ? target : posix.join(target, posix.basename(onto)));
    if (program === "cp") return verdict;
    return sources.some(varies) ? "moves away files only the shell knows" : { ...verdict, removes: [...sources] };
  });

const SORT = withOptions(
  "sort",
  {
    letters: "bcCdfghiMmnRrsuVz",
    valued: "kotST",
    long: ["numeric-sort", "reverse", "unique", "ignore-case", "human-numeric-sort", "version-sort", "general-numeric-sort", "stable", "check", "zero-terminated", "month-sort", "ignore-leading-blanks", "dictionary-order", "merge", "random-sort"],
    longValued: ["key", "field-separator", "output", "parallel", "buffer-size"],
  },
  (parsed) => ({ writes: valuesOf(parsed, "-o", "--output") }),
);

const UNIQ = withOptions(
  "uniq",
  { letters: "cdiuz", valued: "fsw", long: ["count", "repeated", "unique", "ignore-case", "zero-terminated"], longValued: ["skip-fields", "skip-chars", "check-chars"] },
  // One glob may be both the file it reads and the one it writes.
  (parsed) => (parsed.late || parsed.operands.some(varies) ? asksFor("uniq with files the line does not show") : { writes: parsed.operands.slice(1) }),
);

/** An older tree reads -Lo 2 f as -L 2 -o f, so an option that takes a value ends its cluster. */
const TREE = withOptions("tree", { letters: "adfilpsughDtrFCNSqnXJAvcQ", valued: "LPIo", long: ["dirsfirst", "noreport", "prune", "gitignore", "du"] }, (parsed) => {
  const fused = parsed.options.some((o) => o.name === "-L" && !/^\d+$/.test(o.value ?? ""));
  return fused ? asksFor("tree with its options run together") : { writes: valuesOf(parsed, "-o") };
});

const TEE = withOptions("tee", { letters: "ai", long: ["append", "ignore-interrupts"] }, (parsed) => (parsed.late ? unread("tee", "tee with an option after its file") : { [valuesOf(parsed, "-a", "--append").length ? "adds" : "writes"]: parsed.operands }));

/** Programs judged by how they are called; each word is one the line itself shows. */
const JUDGED: Readonly<Record<string, (args: readonly string[], there: There, cwd: string) => Verdict>> = {
  rg: (args) => (names(args, ["--pre", "--pre-glob", "--hostname-bin"]) ? "rg running a program" : names(args, ["--search-zip", "-z"]) ? "rg running decompression programs" : {}),
  file: (args) => (names(args, ["--compile", "-C"]) ? "file compiling a magic file, which writes one" : names(args, ["--uncompress", "--uncompress-noreport", "-z", "-Z"]) ? "file running decompression programs" : {}),
  // -5f and -10F follow too: tail's old form, a count and the letter.
  tail: (args) => (names(args, ["--follow", "--retry", "-f", "-F"]) ? "tail following a file, which never ends" : {}),
  find: (args) => (args.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/.test(a)) ? "find that runs or deletes" : {}),
  printf: PLAIN,
  test: PLAIN,
  "[": PLAIN,
  sort: SORT,
  uniq: UNIQ,
  tree: TREE,
  tee: TEE,
  cp: (args, there, cwd) => copies("cp", there, cwd)(args),
  mv: (args, there, cwd) => copies("mv", there, cwd)(args),
  python,
  python3: python,
  node,
  pytest: PYTEST,
  make,
  tsc,
  npm: packages("npm"),
  pnpm: packages("pnpm"),
  yarn: packages("yarn"),
  cargo,
  go,
};
/** Programs that say themselves which of their words the shell may fill in: a script takes any, and so does a format. */
const OWN_WORDS = new Set(["python", "python3", "node", "printf"]);

/** Whether a word before the -- may come to an option the line does not show. */
function hidesOption(args: readonly string[]): boolean {
  const end = args.indexOf("--");
  return (end < 0 ? args : args.slice(0, end)).some(mayBeOption);
}

const hidden = (program: string): string => `${PLACES.has(program) ? "may write over files: " : ""}${program} with a word only the shell knows, which may be an option`;

/** Why one call is beyond Auto, or what it touches. */
function judge(call: Call, there: There, cwd: string): Verdict {
  let words = call.words;
  // An assignment before the program changes its environment, and some (GIT_CONFIG_*, PATH, LD_PRELOAD) change what runs: only a few harmless ones are covered.
  for (let set; (set = /^([A-Za-z_]\w*)=(.*)$/s.exec(words[0] ?? "")); words = words.slice(1)) {
    // make reads its environment as variables, so a value is held to what is the same again; a * is DEBUG's.
    if (!SAFE_ASSIGNMENTS.test(set[1]!) || !SAME_AGAIN.test(shown(set[2]!).replaceAll("*", ""))) return `sets ${set[1]}, which a chat's Auto does not set unasked`;
  }
  const [program, ...args] = words;
  if (program === undefined) return {};
  // A program named by its path is not the one on the list, whatever it is called.
  if (program.includes("/")) return `runs ${shown(program)}, a program by its path`;
  // An option's value that is a path outside the workspace, whatever the option.
  const away = args.map((a) => /^--?[A-Za-z][\w-]*=(.+)$/s.exec(a)?.[1]).find((v) => v !== undefined && !inWorkspace(v));
  if (away !== undefined) return `may write ${quotedIn(shown(away))}, outside the workspace`;
  if (HARMLESS.has(program)) return {};
  if (program === "git") return git(args);
  if (namesVariable(program, args)) return `${program} naming a variable, which can run what the name holds`;
  if (!Object.hasOwn(JUDGED, program)) return asksFor(shown(program));
  if (!OWN_WORDS.has(program) && hidesOption(args)) return hidden(program);
  return JUDGED[program]!(args, there, cwd);
}

const rootPath = (path: string, cwd: string): string => (homeRest(path) ?? posix.join(cwd, path)).replace(/(?<=.)\/+$/, "");

/** Why a write to `path` is beyond Auto, or false. */
function writeBeyond(path: string, there: There, cwd: string, does: "overwrites" | "adds to"): string | false {
  if (varies(path)) return `${does === "adds to" ? does : "may write over"} ${quotedIn(shown(path))}, a name only the shell knows`;
  if (!inWorkspace(path)) return `writes ${quotedIn(shown(path))}, outside the workspace`;
  // git's own folder holds config and hooks git runs: a line that writes there changes what runs next.
  if ((homeRest(path) ?? path).split("/").some((part) => foldName(part) === ".git")) return `writes ${quotedIn(shown(path))}, inside git's own folder`;
  return there.file(rootPath(path, cwd)) && `${does} ${quotedIn(shown(path))}`;
}

/** Whether a call puts a link where another write on the line would go through it. */
const placesLinks = ({ words }: Call): boolean => words.includes("mv") || words.includes("cp") && words.some((w) => /^-[A-Za-z]*[rRaP]/.test(w) || w === "--recursive" || w === "--archive");

/**
 * Why a shell line is beyond a chat's Auto, or false: it cannot be surely
 * read, it runs a program not on the list or one in a way that runs code,
 * deletes or reaches the network, or it writes outside the workspace or
 * changes, replaces or moves away what is there. `file` and `folder` say
 * what is there now outside scratch, given the path from the workspace
 * root; `cwd` is where the line runs, from the root; ~ and $HOME are the
 * root, the child's home. A `folder` not given takes all that is there for
 * one as well.
 */
export function shellBeyondAuto(line: string, file: (path: string) => boolean, cwd = ".", folder = file): string | false {
  const calls = callsOf(line);
  if (typeof calls === "string") return `${calls}, which hides what runs`;
  const there = { file, folder };
  let writing = 0;
  for (const call of calls) {
    const targets = call.redirects.filter((r) => r.does !== "reads" && !["/dev/null", "/dev/stdout", "/dev/stderr"].includes(r.target));
    for (const { target, does } of targets) {
      const beyond = writeBeyond(target, there, cwd, does === "changes" ? "adds to" : "overwrites");
      if (beyond) return beyond;
    }
    const verdict = judge(call, there, cwd);
    if (typeof verdict === "string") return verdict;
    const { writes = [], adds = [], removes = [] } = verdict;
    for (const path of [...writes, ...adds]) {
      const beyond = writeBeyond(path, there, cwd, adds.includes(path) ? "adds to" : "overwrites");
      if (beyond) return beyond;
    }
    const gone = removes.find((path) => file(rootPath(path, cwd)) || folder(rootPath(path, cwd)));
    if (gone !== undefined) return `moves away ${quotedIn(shown(gone))}`;
    if (targets.length || writes.length || adds.length) writing++;
  }
  return writing > 1 && calls.some(placesLinks) ? "may write through a link it places" : false;
}
