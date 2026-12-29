import { asksFor, done, has, options, parse, type Grammar, type Parsed, type Program, type Verdict } from "./argv.js";
import { callsOf, namesVariable, shown, varies } from "./shellwords.js";

/**
 * The programs that read, for both rules: what runs unasked in any mode
 * (readonly.ts) and what a chat's Auto runs (shellauto.ts). A program or
 * an option that is not here asks. The options are the common ones; one
 * that writes a file is here only where its value is named as written, and
 * one that runs a program not at all.
 */

const grammar = (form: string, more: Omit<Grammar, "options"> = {}): Grammar => ({ ...more, options: options(form, more.whole) });

/**
 * Programs no word can make write a file or run a program, and why: what
 * the manuals say of GNU's (coreutils, grep, diffutils, util-linux,
 * binutils), a Mac's and jq's. One is here only with a line of its own.
 */
const ANY: Readonly<Record<string, string>> = {
  ls: "lists; its options choose and order what is shown",
  cat: "copies what it reads to its output",
  head: "copies the start of what it reads",
  wc: "counts; --files0-from names files to read",
  pwd: "prints the folder",
  echo: "prints its words",
  true: "ends well",
  false: "ends badly",
  cal: "prints a calendar",
  whoami: "prints the user",
  id: "prints the user's ids",
  uname: "prints the system's name; it sets none",
  which: "looks along the PATH and runs nothing it finds",
  type: "the shell's own which",
  stat: "prints a file's state; -f and -c are formats",
  du: "adds up sizes; -X, -I and --files0-from only choose files",
  df: "prints the disks' room; --sync writes out what was written already",
  nl: "numbers lines",
  column: "lays its input out",
  cut: "prints parts of lines",
  tr: "reads its input alone, and its words are characters",
  paste: "joins lines to its output",
  fold: "wraps lines to its output",
  fmt: "wraps lines to its output, on a Mac too",
  basename: "prints part of a name",
  dirname: "prints part of a name",
  realpath: "prints where a path leads",
  readlink: "prints where a link leads",
  md5: "prints sums; -s takes a text",
  md5sum: "prints sums, or checks those of a list with -c",
  shasum: "as md5sum",
  sha1sum: "as md5sum",
  sha256sum: "as md5sum",
  cksum: "as md5sum",
  jq: "its language has no way to write or run; -f, -L and --slurpfile read",
  printenv: "prints the environment, and unlike env runs nothing",
  uptime: "prints how long it has run",
  sw_vers: "prints the Mac's version",
  grep: "prints lines; -f reads patterns, and a Mac's -z unpacks by itself",
  egrep: "grep -E",
  fgrep: "grep -F",
  diff: "prints differences; -l lays them out by the system's own pr, named by its path",
  cmp: "prints the first difference",
  comm: "prints what two files share",
  strings: "prints the text in a file; @file holds more options, none of which writes",
  od: "prints bytes",
  hexdump: "prints bytes; -f reads a format",
  tac: "prints lines from the last",
  rev: "prints lines turned round",
  expand: "prints tabs as spaces",
  unexpand: "prints spaces as tabs",
  seq: "prints numbers",
  expr: "reckons with its words",
  locale: "prints the locale's settings",
  nproc: "prints the number of processors",
};

/** Bare it reads; with words it runs them, or sets what they say. */
const bare = (name: string): Program => ({ own: (args) => (args.length ? asksFor(`${name} with ${shown(args[0]!)}`) : {}) });

/** The shell's own, which run what a variable's subscript holds where they are told a name. */
const shellsOwn = (name: string): Program => ({ own: (args) => (namesVariable(name, args) ? `${name} naming a variable, which can run what the name holds` : {}) });

/** It reads the first file it is given and writes the second, so there is only one, which the line shows. */
const oneFile = (name: string, form: string, whole = false): Program => ({
  grammar: grammar(form, { whole }),
  judge: ({ operands, late }) => (late.length || operands.length > 1 || operands.some(varies) ? asksFor(`${name} with a file it may write`) : {}),
});

/** Scripts that only print lines or substitute on the way out, and name no file. */
const SED_READS = /^(?:[\d,$]*p|s\/[^/]*\/[^/]*\/[gI\d]*)$/;

const FIND = grammar(
  `-L -H -P -E -X -x -xdev -mount -print -print0 -ls -not -a -o -and -or -prune -quit -empty -true -false -depth -follow -daystart -executable -readable -writable
   -type:text -name:text -iname:text -path:text -ipath:text -wholename:text -regex:text -iregex:text -maxdepth:text -mindepth:text -size:text -links:text -perm:text -user:text -group:text -inum:text
   -mtime:text -atime:text -ctime:text -mmin:text -amin:text -cmin:text -newer:read -samefile:read -printf:text`,
  { whole: true, dotted: true },
);

const LOG = `-puszwbaiEFPcmqgR -# -n=text -S=text -G=text -L=text -U=text -M? -C? -B? -W
  --oneline --stat? --shortstat --numstat --summary --compact-summary --name-only --name-status --graph --decorate? --no-decorate --all --branches? --tags? --remotes?
  --patch --no-patch --raw --cached --staged --merge-base --no-ext-diff --no-textconv --no-index --color? --no-color --word-diff? --color-words? --ignore-all-space --ignore-space-change --ignore-blank-lines
  --first-parent --no-merges --merges --reverse --follow --abbrev-commit --no-abbrev-commit --abbrev? --no-renames --find-renames? --find-copies? --full-index --binary --check --exit-code --quiet --text
  --function-context --patch-with-stat --pickaxe-regex --pickaxe-all --date-order --topo-order --author-date-order --left-right --cherry-pick --cherry-mark --no-notes --walk-reflogs --dirstat?
  --minimal --patience --histogram --all-match --invert-grep --regexp-ignore-case --extended-regexp --fixed-strings --no-prefix --root --not --source --relative? --boundary
  --format=text --pretty? --date=text --since=text --until=text --after=text --before=text --author=text --committer=text --grep=text --max-count=text --skip=text
  --diff-filter=text --diff-algorithm=text --unified=text --inter-hunk-context=text --output-indicator-new=text --output-indicator-old=text`;

const log: Program = { grammar: grammar(LOG) };

const LISTS = "--sort=text --format=text --contains~text --no-contains~text --merged~text --no-merged~text --points-at=text";

/** Without it git writes the branch's file over an ignored one of that name, and says nothing. */
const KEEPS_IGNORED = "--no-overwrite-ignore";
/** A new branch where HEAD is changes no file; on any other, git keeps what is not committed, and an ignored file only when told to (keepingIgnored). */
const staysHere = (parsed: Parsed): boolean => (has(parsed, "-c", "--create", "-b") && parsed.operands.length === 0) || has(parsed, KEEPS_IGNORED);

/** What of git reads. `acts` in a verdict is a branch made, which is work Auto may do and a read is not. */
export const GIT: Readonly<Record<string, Program>> = {
  status: { grammar: grammar("-sbvz -u? --short --branch --verbose --long --show-stash --porcelain? --ignored? --untracked-files? --no-renames --ahead-behind --no-ahead-behind") },
  log,
  diff: log,
  show: log,
  shortlog: { grammar: grammar("-snec -# --summary --numbered --email --all --no-merges --group=text --since=text --until=text --author=text --format=text") },
  blame: { grammar: grammar("-wselnpftc -M? -C? -L=text --porcelain --line-porcelain --show-email --show-name --show-number --date=text --since=text --ignore-rev=text") },
  describe: { grammar: grammar("--tags --always --all --long --contains --exact-match --dirty? --abbrev? --match=text --exclude=text") },
  "rev-parse": {
    grammar: grammar(`-q --quiet --verify --show-toplevel --git-dir --absolute-git-dir --git-common-dir --show-prefix --show-cdup --is-inside-work-tree --is-inside-git-dir --is-bare-repository
      --is-shallow-repository --short? --abbrev-ref? --symbolic --symbolic-full-name --all --branches? --tags? --remotes? --path-format=text --git-path:text`),
  },
  "ls-files": { grammar: grammar("-cdmosiutvz --cached --deleted --modified --others --ignored --stage --unmerged --exclude-standard --full-name --error-unmatch --directory --no-empty-directory -x=text --exclude=text") },
  "ls-tree": { grammar: grammar("-rtdlz --name-only --name-status --long --full-tree --full-name --abbrev? --format=text") },
  "cat-file": { grammar: grammar("-tpse --batch? --batch-check? --batch-all-objects") },
  "merge-base": { grammar: grammar("-a --all --is-ancestor --octopus --independent --fork-point") },
  "for-each-ref": { grammar: grammar(`--count=text ${LISTS}`) },
  "check-ignore": { grammar: grammar("-vnqz --verbose --non-matching --quiet --no-index --stdin") },
  "count-objects": { grammar: grammar("-vH --verbose --human-readable") },
  // -O opens the matches in a pager it names, so it is not here.
  grep: {
    grammar: grammar(`-nilLcwvEFGPoqhHIapWrz -# -e=text -f=read -A=text -B=text -C=text -m=text --cached --untracked --line-number --count --ignore-case --word-regexp --invert-match --heading --break --color? --no-color
      --name-only --files-with-matches --files-without-match --only-matching --show-function --function-context --fixed-strings --extended-regexp --perl-regexp --and --or --not --all-match --max-depth=text --max-count=text`),
  },
  branch: {
    grammar: grammar(`-arvilqt --all --remotes --verbose --list --show-current --ignore-case --color? --no-color --column? --no-column --abbrev? --no-abbrev --omit-empty --track? --no-track --quiet ${LISTS}`),
    judge: (parsed) => (parsed.operands.length && !has(parsed, "-l", "--list") ? { acts: true } : {}),
  },
  tag: {
    grammar: grammar(`-l -n? --list --ignore-case --color? --column? --no-column ${LISTS}`),
    judge: (parsed) => (parsed.operands.length && !has(parsed, "-l", "--list") ? asksFor("git tag making a tag") : {}),
  },
  remote: {
    grammar: grammar("-vn --verbose --all --push"),
    // show asks the remote unless -n keeps it to what is known.
    judge: (parsed) => (parsed.operands.length === 0 || parsed.operands[0] === "get-url" || (parsed.operands[0] === "show" && has(parsed, "-n")) ? {} : asksFor(`git remote ${shown(parsed.operands[0]!)}`)),
  },
  reflog: { grammar: grammar(LOG), judge: ({ operands }) => (operands.length === 0 || operands[0] === "show" ? {} : asksFor(`git reflog ${shown(operands[0]!)}`)) },
  config: {
    grammar: grammar("-lz --list --get --get-all --get-regexp --show-origin --show-scope --name-only --null --global --local --system --type=text --bool --int --path"),
    judge: (parsed) => (has(parsed, "-l", "--list", "--get", "--get-all", "--get-regexp") ? {} : asksFor("git config that may set something")),
  },
  worktree: { grammar: grammar("-vz --porcelain --verbose"), judge: ({ operands }) => (operands[0] === "list" ? {} : asksFor("git worktree")) },
  // list and show take git log's options. Any other takes changes out of the folder, or puts them back over it.
  stash: { own: ([action = "", ...rest], place) => (action === "list" || action === "show" ? done("git stash", log, rest, place) : asksFor("git stash that moves changes")) },
  add: { grammar: grammar("-AunvfN --all --no-all --update --dry-run --verbose --force --intent-to-add --renormalize --refresh --ignore-errors --chmod=text", { dotted: true }), acts: true },
  commit: { grammar: grammar("-aqsvn -m=text -F=read --all --quiet --signoff --verbose --no-verify --allow-empty --only --include --message=text --file=read --author=text --date=text"), acts: true },
  switch: {
    grammar: grammar(`-qdt -c=text --quiet --detach --track? --no-track --guess --no-guess --progress --no-progress --create=text ${KEEPS_IGNORED}`),
    acts: true,
  },
  checkout: {
    grammar: grammar(`-qt -b=text --quiet --track? --no-track ${KEEPS_IGNORED}`),
    judge: (parsed) => (has(parsed, "-b") ? {} : "git checkout, which can throw work away"),
    acts: true,
  },
};

/** Git that reaches out: under Auto a line runs with no network, so these ask, saying why. */
const GIT_NETWORK = new Set(["fetch", "pull", "clone", "push", "ls-remote", "submodule"]);

/** Options of git's own, before its command: where to look, and how to print. */
const GIT_OWN = grammar("-P --no-pager --no-optional-locks --literal-pathspecs -C:read", { stops: true });

/** git's command among its words, and its place there. */
export function gitCommand(args: readonly string[]): { name: string; at: number; elsewhere: boolean } | string {
  const parsed = parse(args, GIT_OWN);
  if (typeof parsed === "string") return "git pointed elsewhere or reconfigured";
  const [name] = parsed.operands;
  return name === undefined ? asksFor("git alone") : { name, at: args.length - parsed.rest.length - 1, elsewhere: has(parsed, "-C") };
}

function git(args: readonly string[], place: Parameters<typeof done>[3]): Verdict {
  const command = gitCommand(args);
  if (typeof command === "string") return command;
  const { name, at, elsewhere } = command;
  if (GIT_NETWORK.has(name)) return `git ${name} needs the network, which a line Auto runs does not have`;
  const program = Object.hasOwn(GIT, name) ? GIT[name] : undefined;
  if (!program) return asksFor(`git ${shown(name)}`);
  const does = done(`git ${name}`, program, args.slice(at + 1), place);
  return elsewhere && typeof does !== "string" && does.acts ? "git pointed elsewhere" : does;
}

/** The line with an option put after each of its git commands that wants one: which, and after how many of the words that follow it. */
function told(line: string, wants: (name: string, args: readonly string[]) => { option: string; after?: number } | undefined): string {
  const calls = callsOf(line);
  if (typeof calls === "string") return line;
  const puts: { at: number; option: string }[] = [];
  for (const { words, ends } of calls) {
    const git = words.findIndex((word) => !/^[A-Za-z_]\w*=/.test(word));
    const command = words[git] === "git" ? gitCommand(words.slice(git + 1)) : "";
    if (typeof command === "string") continue;
    const at = git + 1 + command.at;
    const want = wants(command.name, words.slice(at + 1));
    if (want) puts.push({ at: ends[at + (want.after ?? 0)]!, option: want.option });
  }
  return puts.reverse().reduce((said, { at, option }) => `${said.slice(0, at)} ${option}${said.slice(at)}`, line);
}

/**
 * The line with each `git diff` and `git stash show` told --no-ext-diff:
 * else they run diff.external, a program the repository's config names,
 * and no setting takes it away (sandbox/githold.ts).
 */
export const withoutExtDiff = (line: string): string =>
  told(line, (name, args) => {
    const shows = name === "stash" && args[0] === "show";
    return name === "diff" || shows ? { option: "--no-ext-diff", after: shows ? 1 : 0 } : undefined;
  });

/** The line with each `git switch` and `git checkout -b` that goes to another commit told to keep an ignored file it would write over: how Auto runs one. */
export const keepingIgnored = (line: string): string =>
  told(line, (name, args) => {
    if (name !== "switch" && name !== "checkout") return undefined;
    const parsed = parse(args, GIT[name]!.grammar!);
    return typeof parsed === "string" || staysHere(parsed) ? undefined : { option: KEEPS_IGNORED };
  });

export const READERS: Readonly<Record<string, Program>> = {
  ...Object.fromEntries(Object.keys(ANY).map((name) => [name, {}])),
  env: bare("env"),
  arch: bare("arch"),
  hostname: bare("hostname"),
  // GNU's getconf -v runs a program by the name it is given.
  getconf: { grammar: grammar("-a") },
  // A word of its own, or -s, sets the clock; +%s only prints it, and -j keeps a Mac's from setting it.
  date: {
    grammar: grammar("-uRj -I? -r=text -v=text -d=text -f=text --utc --rfc-email --date=text --iso-8601? --rfc-3339=text --reference=read"),
    judge: (parsed) => (has(parsed, "-j") || parsed.operands.every((o) => o.startsWith("+")) ? {} : asksFor("date with a word that may set the clock")),
  },
  printf: shellsOwn("printf"),
  test: shellsOwn("test"),
  "[": shellsOwn("["),
  // -f never ends.
  tail: { grammar: grammar("-qvrz -# -n=text -c=text -b=text --lines=text --bytes=text --quiet --silent --verbose --zero-terminated") },
  sort: {
    grammar: grammar(`-bcCdfghiMmnRrsuVz -k=text -t=text -S=text -T=read -o=write --numeric-sort --reverse --unique --ignore-case --human-numeric-sort --version-sort --general-numeric-sort --stable --check
      --zero-terminated --month-sort --ignore-leading-blanks --dictionary-order --merge --random-sort --key=text --field-separator=text --output=write --parallel=text --buffer-size=text`),
  },
  // The second file is the one it writes, and a Mac's takes an option after the first for it.
  uniq: {
    grammar: grammar("-cdiuz -# -f=text -s=text -w=text --count --repeated --unique --ignore-case --zero-terminated --skip-fields=text --skip-chars=text --check-chars=text"),
    judge: ({ operands, late }) => (operands.some(varies) ? asksFor("uniq with files the line does not show") : { writes: [...operands.slice(1), ...late] }),
  },
  // By letters run together an older tree reads -Lo 2 f as -L 2 -o f: a value is only the next word.
  tree: { grammar: grammar("-adfilpsughDtrFCNSqnXJAvcQ -L:text -P:text -I:text -o:write --dirsfirst --noreport --prune --gitignore --du") },
  file: { grammar: grammar("-bhiIkLNnprsv0 -m=read -f=read -F=text -e=text -P=text --brief --mime --mime-type --mime-encoding --no-pad --dereference") },
  xxd: oneFile("xxd", "-p -ps -plain -u -b -i -e -a -E -r -l:text -s:text -c:text -g:text", true),
  yq: { grammar: grammar("-rPnNCMje -o=text -p=text -I=text --no-colors --null-input --exit-status --unwrapScalar? --output-format=text --input-format=text --indent=text") },
  rg: {
    grammar: grammar(`-nNiSswxvlLcoUPFaHI0qpu -A=text -B=text -C=text -m=text -e=text -f=read -g=text -t=text -T=text -r=text -M=text -d=text -j=text
      --files --hidden --no-ignore --no-ignore-vcs --no-heading --heading --line-number --no-line-number --ignore-case --smart-case --case-sensitive --fixed-strings --multiline --multiline-dotall --pcre2 --json --count
      --count-matches --files-with-matches --files-without-match --word-regexp --line-regexp --only-matching --no-filename --with-filename --pretty --no-messages --stats --trim --vimgrep --follow --column --no-config
      --type-list --version --text --invert-match --null --passthru --glob=text --iglob=text --type=text --type-not=text --max-count=text --max-depth=text --context=text --after-context=text --before-context=text
      --color=text --colors=text --sort=text --sortr=text --replace=text --regexp=text --file=read --max-columns=text --threads=text`),
  },
  find: { grammar: FIND },
  sed: {
    grammar: grammar("-nEr -e=text --quiet --silent --regexp-extended --expression=text"),
    judge: ({ options: given, operands }) => {
      const scripts = given.flatMap((o) => (o.name === "-e" || o.name === "--expression" ? [o.value ?? ""] : []));
      const run = scripts.length ? scripts : operands.slice(0, 1);
      return run.length && run.every((script) => SED_READS.test(shown(script)) && !varies(script)) ? {} : asksFor("sed with a script that may write");
    },
  },
  git: { own: git },
  node: { own: (args) => (args.length === 1 && /^(-v|--version)$/.test(args[0]!) ? {} : asksFor("node")) },
  // Not pnpm or yarn: each may run a program the workspace names on any command, the version a package.json asks for, or a .yarnrc.yml's yarnPath.
  npm: {
    grammar: grammar("-vg --version --depth=text --json --all --long --parseable --global"),
    judge: (parsed) => (has(parsed, "-v", "--version") || ["ls", "list", "why", "root", "bin"].includes(parsed.operands[0] ?? "") ? {} : asksFor(`npm ${shown(parsed.operands[0] ?? "")}`)),
  },
};
