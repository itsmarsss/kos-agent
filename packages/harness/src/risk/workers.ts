import { posix } from "node:path";

import { foldName } from "../kernel/files.js";
import { asksFor, done, has, options, unread, valuesOf, type Grammar, type Place, type Program, type Verdict } from "./argv.js";
import { homeRest, inWorkspace, mayBeOption, shown, varies } from "./shellwords.js";
import { quotedIn } from "./words.js";

/**
 * The programs a chat's Auto runs beyond those that read (readers.ts):
 * what makes, copies and moves files, and what builds and tests in the
 * workspace. A program or an option that is not here asks.
 */

const grammar = (form: string, more: Omit<Grammar, "options"> = {}): Grammar => ({ ...more, options: options(form, more.whole) });

/** A path as the line names it, from the workspace root: ~ and $HOME are the root, the child's home. */
export const rootPath = (path: string, cwd: string): string => (homeRest(path) ?? posix.join(cwd, path)).replace(/(?<=.)\/+$/, "");

/**
 * A word that is the same to a second shell. A package manager puts a
 * script's arguments into a line it hands to one (pnpm in double quotes,
 * where $(…) still runs), and make puts names and values into its commands.
 */
export const SAME_AGAIN = /^[\w@%+=:,./ -]*$/;

/** Assignments before a program that change nothing about what runs. */
export const SAFE_ASSIGNMENTS = /^(CI|NODE_ENV|FORCE_COLOR|NO_COLOR|TZ|LANG|LC_[A-Z_]+|DEBUG)$/;

/** The package managers' scripts that build, test or check. */
const SCRIPTS = new Set(["build", "test", "lint", "typecheck", "check", "format"]);

/** What a copy or a move into a folder may do to what the folder holds. */
const overIn = (folder: string): string => `may write over files in ${quotedIn(shown(folder.replace(/(?<=.)\/+$/, "")))}`;

/** Where cp and mv put each source: at the target, or in it where that is a folder. */
function moved(sources: readonly string[], target: string, { folder, cwd }: Place): Verdict {
  if (varies(target)) return "may write over files in a place only the shell knows";
  if (sources.some(varies) && folder(rootPath(target, cwd))) return overIn(target);
  return { writes: [target, ...sources.filter((s) => !varies(s)).map((s) => `${target.replace(/\/+$/, "")}/${posix.basename(s)}`)] };
}

/** Whether two sources may have one last name, so the second is written over, or through, the first: named so, or found by globs. */
function sharesName(sources: readonly string[]): boolean {
  const names = sources.map((s) => foldName(posix.basename(s)));
  return new Set(names).size < names.length || (sources.some(varies) && (sources.length > 1 || varies(posix.dirname(sources[0]!))));
}

/** Options both cp and mv read alike on every system, but for -S, which is not here: a Mac's takes no value. */
const COPIES = "-vnfi -t=write --verbose --no-clobber --force --interactive --target-directory=write";

const copies = (name: "cp" | "mv"): Program => ({
  acts: true,
  grammar: grammar(name === "cp" ? `${COPIES} -rRpaPLH --recursive --archive --preserve` : COPIES),
  judge: (parsed, place) => {
    const into = valuesOf(parsed, "-t", "--target-directory");
    const sources = into.length ? parsed.operands : parsed.operands.slice(0, -1);
    const target = into.at(-1) ?? parsed.operands.at(-1) ?? "";
    const does = moved(sources, target, place);
    if (typeof does === "string") return does;
    if (into.length > 1 || parsed.late.length) return unread(name, `with options not every ${name} reads alike`);
    const away = sources.find((s) => !inWorkspace(s));
    if (away !== undefined) return !inWorkspace(target) ? `writes ${quotedIn(shown(target))}, outside the workspace` : name === "mv" ? `moves away ${quotedIn(shown(away))}` : `copies ${quotedIn(shown(away))}, from outside the workspace`;
    if (sharesName(sources)) return `${overIn(target)}: two may share a name`;
    const deep = name === "mv" || has(parsed, "-r", "-R", "-a", "--recursive", "--archive");
    // What a folder holds lands on what a folder of that name there holds, or, named with a slash or a dot at its end, on the target's own.
    const onto = deep && place.folder(rootPath(target, place.cwd)) ? sources.find((s) => /(^|\/)\.{0,2}$/.test(s) || place.folder(rootPath(`${target}/${posix.basename(s)}`, place.cwd))) : undefined;
    if (onto !== undefined) return overIn(/(^|\/)\.{0,2}$/.test(onto) ? target : posix.join(target, posix.basename(onto)));
    if (name === "cp") return does;
    return sources.some(varies) ? "moves away files only the shell knows" : { ...does, removes: [...sources] };
  },
});

const PYTEST: Program = {
  acts: true,
  operands: "within",
  grammar: grammar(`-qvslx -k=text -m=text -r=text -p=text -n=text --quiet --verbose --exitfirst --lf --last-failed --ff --failed-first --nf --new-first --sw --stepwise --co --collect-only --no-header --no-summary
    --strict-markers --strict-config --showlocals --tb=text --maxfail=text --durations=text --color=text --timeout=text --deselect=text --ignore=text --cov?`),
  judge: (parsed) => {
    if (!valuesOf(parsed, "-p").every((v) => v.startsWith("no:"))) return "pytest loading a plugin named on the line";
    // @file is more options, read from it.
    return [...parsed.operands, ...parsed.options.map((o) => o.value ?? "")].some((v) => v.startsWith("@")) ? "pytest reading its options from a file" : {};
  },
};

const UNITTEST: Program = {
  acts: true,
  operands: "within",
  grammar: grammar("-vqfcb -k=text -p=text -s=within -t=within --verbose --quiet --failfast --catch --buffer --locals --start-directory=within --top-level-directory=within --pattern=text --durations=text"),
};

/** A program's script, after options of its own that change nothing about what runs. What follows the script is the script's. */
function script(name: string, args: readonly string[], own: RegExp): Verdict {
  const file = args.find((a) => !own.test(a));
  // With none it runs what it is piped, but for a word that is all it does.
  if (file === undefined) return args.some((a) => /^(--test|--version|-[vV])$/.test(a)) ? {} : `${name} with no script`;
  if (file.startsWith("-")) return `${name} with code or a module on the line, or an option Auto does not know`;
  if (varies(file)) return `${name} with a script only the shell knows`;
  return inWorkspace(file) ? {} : `runs ${quotedIn(shown(file))}, a program outside the workspace`;
}

function python(args: readonly string[], place: Place): Verdict {
  const m = args.findIndex((a) => !/^-[uBIsSEOqb]+$/.test(a));
  if (args[m] !== "-m") return script("python", args, /^(-[uBIsSEOqb]+|-V|--version)$/);
  const tests = args[m + 1] === "unittest" ? UNITTEST : args[m + 1] === "pytest" ? PYTEST : undefined;
  return tests ? done(`python -m ${args[m + 1]!}`, tests, args.slice(m + 2), place) : "python running a module";
}

function node(args: readonly string[]): Verdict {
  // Its own test runner takes files, not one script.
  if (args[0] === "--test" && args.slice(1).every((a) => !a.startsWith("-") && !mayBeOption(a) && inWorkspace(a))) return {};
  return script("node", args, /^(--test|--test-only|--check|--version|-v|--no-warnings|--enable-source-maps|--trace-warnings|--experimental-strip-types|--max-old-space-size=\d+)$/);
}

const MAKE: Program = {
  acts: true,
  grammar: grammar("-ksBnw -j? -C=within -f=within --keep-going --silent --quiet --always-make --dry-run --no-print-directory --jobs? --file=within --makefile=within --directory=within"),
  judge: (parsed) => {
    for (const operand of parsed.operands) {
      // A variable's value is put into the makefile's commands, or is a command itself.
      const set = /^([^=]*?)[:+?!]*=(.*)$/s.exec(operand);
      if (set && !(SAFE_ASSIGNMENTS.test(set[1]!) || /^(V|VERBOSE)$/.test(set[1]!))) return `make with ${shown(set[1]!)} set on the line`;
      if (!SAME_AGAIN.test(operand) || (set && !operand.startsWith(`${set[1]}=`))) return "make with more than a name on the line";
    }
    return parsed.options.every((o) => o.value === undefined || (o.value !== "-" && SAME_AGAIN.test(o.value))) ? {} : "make with more than a path on the line";
  },
};

/** tsc reads its options in any case, by one dash or two, each value the next word. */
const TSC: Program = {
  acts: true,
  grammar: grammar(
    `-b -build -v -version -h -help -d -declaration -declarationmap -emitdeclarationonly -noemit -noemitonerror -nocheck -strict -skiplibcheck -pretty -incremental -composite -force -f -verbose -dry -listfiles
     -listfilesonly -listemittedfiles -showconfig -explainfiles -diagnostics -extendeddiagnostics -traceresolution -sourcemap -inlinesourcemap -esmoduleinterop -allowjs -checkjs -resolvejsonmodule -isolatedmodules
     -p:within -project:within -rootdir:within -baseurl:within -outdir:into -declarationdir:into -generatetrace:into -outfile:write -tsbuildinfofile:write -generatecpuprofile:write
     -t:text -target:text -m:text -module:text -moduleresolution:text -jsx:text -lib:text -types:text`,
    { whole: true, anyCase: true },
  ),
  judge: ({ operands }) => (operands.some((o) => o.startsWith("@")) ? "tsc reading its options from a file" : {}),
};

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

const CARGO: Program = {
  acts: true,
  operands: "read",
  grammar: grammar(`-vqr -p=text -F=text -j=text --release --all --workspace --all-targets --all-features --no-default-features --locked --offline --frozen --verbose --quiet --lib --bins --tests --examples --benches
    --no-run --no-fail-fast --keep-going --doc --check --package=text --features=text --bin=text --test=text --example=text --profile=text --target=text --jobs=text --color=text --message-format=text --exclude=text
    --target-dir=into`),
};

function cargo(args: readonly string[], place: Place): Verdict {
  if (!["build", "test", "check", "fmt"].includes(args[0] ?? "")) return asksFor("cargo");
  // Past the --, the options of the tests or of rustfmt.
  const end = args.indexOf("--");
  const strange = end < 0 ? undefined : args.slice(end + 1).find((a) => mayBeOption(a) || (a.startsWith("-") && !/^--(nocapture|exact|ignored|include-ignored|test-threads=\d+|check)$/.test(a)));
  return strange === undefined ? done("cargo", CARGO, args.slice(1, end < 0 ? undefined : end), place) : asksFor(`cargo ${args[0]} -- ${shown(strange)}`);
}

const GO: Program = {
  acts: true,
  grammar: grammar(
    `-v -race -short -cover -benchmem -failfast -json -x -n -a -trimpath -run=text -skip=text -bench=text -count=text -timeout=text -parallel=text -p=text -cpu=text -tags=text -mod=text -shuffle=text -covermode=text
     -exec=within -toolexec=within -o=write -coverprofile=write`,
    { whole: true },
  ),
  judge: (parsed) => {
    // go splits it into words, so a space would make it a program and its arguments.
    const program = valuesOf(parsed, "-exec", "-toolexec").find((v) => !/^[\w./-]+$/.test(v) || !v.includes("/"));
    return program === undefined ? {} : `go running ${quotedIn(shown(program))}, a program outside the workspace`;
  },
};

const go = (args: readonly string[], place: Place): Verdict => (["build", "test", "vet", "fmt"].includes(args[0] ?? "") ? done(`go ${args[0]!}`, GO, args.slice(1), place) : asksFor("go"));

export const WORKERS: Readonly<Record<string, Program>> = {
  // Whatever their options, they only make what is not there.
  mkdir: { acts: true, own: (args) => ({ makes: args }) },
  touch: { acts: true, own: (args) => ({ makes: args }) },
  tee: {
    acts: true,
    grammar: grammar("-ai --append --ignore-interrupts"),
    judge: (parsed) => (parsed.late.length ? unread("tee", "with an option after its file") : { [has(parsed, "-a", "--append") ? "adds" : "writes"]: parsed.operands }),
  },
  cp: copies("cp"),
  mv: copies("mv"),
  python: { acts: true, own: python },
  python3: { acts: true, own: python },
  pytest: PYTEST,
  node: { acts: true, own: node },
  make: MAKE,
  tsc: TSC,
  npm: { acts: true, own: packages("npm") },
  pnpm: { acts: true, own: packages("pnpm") },
  yarn: { acts: true, own: packages("yarn") },
  cargo: { acts: true, own: cargo },
  go: { acts: true, own: go },
};
