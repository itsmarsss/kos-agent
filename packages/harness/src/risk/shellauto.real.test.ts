import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Program } from "./argv.js";
import { GIT, keepingIgnored, READERS } from "./readers.js";
import { isReadOnlyCommand } from "./readonly.js";
import { programOf } from "./rules.js";
import { shellBeyondAuto } from "./shellauto.js";
import { WORKERS } from "./workers.js";
import { shellPlace } from "../tools/shellplace.js";

/**
 * The judge against the shell itself: lines made at random, each one it
 * calls plain run for real in a temp folder of made-up files, where none
 * may remove or change what was there. The lines are the same each time;
 * KOS_SHELL_LINES and KOS_GIT_LINES make more of them, and KOS_SHELL_SEED others.
 */
const LINES = Number(process.env["KOS_SHELL_LINES"] ?? 1_500);
const GIT_LINES_MADE = Number(process.env["KOS_GIT_LINES"] ?? 100);
const SEED = Number(process.env["KOS_SHELL_SEED"] ?? 1);

/** What /bin/sh is somewhere, and bash as itself. */
const SHELLS = [["/bin/bash", "--posix"], ["/bin/dash"], ["/bin/bash", "--norc"]].filter(([file]) => existsSync(file!));

let next = SEED;
/** mulberry32: small, and the same everywhere. */
function random(): number {
  next = (next + 0x6d2b79f5) | 0;
  let t = Math.imul(next ^ (next >>> 15), 1 | next);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
}
const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!;
const some = (most: number, make: () => string): string[] => Array.from({ length: Math.floor(random() * (most + 1)) }, make);

const FILES: Readonly<Record<string, string>> = {
  "important.txt": "important\n", a: "a\nb\n", b: "b\na\n", "sub/a": "sub a\n", "sub/important.txt": "deep\n", "more/sub/a": "more\n", "~/a": "a file in a folder named ~\n", "$HOME/a": "and one named $HOME\n",
  // Names an unquoted glob turns into options.
  // And ones it turns into an option's number.
  "1": "x\n", "10": "x\n", "22": "x\n", "2-": "x\n", "&1": "x\n",
  "-oimportant.txt": "x\n", "--output=important.txt": "x\n", "-timportant.txt": "x\n",
};
const LINKS: Readonly<Record<string, string>> = { link: "important.txt", "links/to": "../important.txt", folder: "sub" };

/** Where rg, tree and the rest are on a runner, after the system's own. */
const PATH = "/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin";

const NAMES = ["important.txt", "a", "b", "new", "new/a", "sub", "sub/", "sub/a", "sub/new", "more", "more/sub", "link", "links", "links/to", "folder", "folder/a", "out", ".", "./important.txt", "~/important.txt", "~/new", "'~/a'", '"~/a"', "$HOME/important.txt", '"$HOME/new"', "'$HOME/a'", "*", "*.txt", "s*/a", "sub/*", "./*", "[a-b]", "?", "imp\\ortant.txt", "'important.txt'", "import''ant.txt", "$TZ", '"$TZ"', "${TZ}", "'a b'", "/dev/null", "-", "--", "{a,important.txt}", "{-o,important.txt}", "-{o,t}important.txt", "sub/{a,new}", "important{,.old}", "{-delete,a}", "*.{txt,md}", "imp{ortant.txt,x}", "$?", "# x", "#", "1{,0}", "1*", "1*", "2?", "s{ub,}"];
const OPTIONS = ["-a", "-r", "-R", "-n", "-f", "-p", "-P", "-s", "-l", "-t", "-o", "-i", "-S", "-ro", "-uo", "-oimportant.txt", "-timportant.txt", "-tsub", "-Sxt", "-Lo", "--output=important.txt", "--out=important.txt", "--o", "--target-directory=sub", "--targ=sub", "--append", "--app", "--backup", "--parents", "--remove-destination", "-k1", "-t,", "-L", "2", "1", "-1", "-v", "-n1", "--link", "--symbolic-link"];
const PROGRAMS = ["echo", "echo", "echo", "cat", "ls", "sort", "sort", "uniq", "uniq -f", "uniq -s", "uniq -w 1*", "sort -k", "sort -t", "tree -L", "tree -P", "cp -t", "cp -S", "mv -t", "tail -n", "xxd", "xxd -ps", "xxd -l", "tee", "tee", "cp", "cp", "cp", "mv", "mv", "grep a", "printf", "printf '%s\\n'", "test", "[", "head", "tail", "wc", "diff", "touch", "mkdir -p", "tr a b", "cut -c1", "tree", "find", "find . -name", "nl", "cmp", "file", "date", "true", "pwd", "rm", "TZ=important.txt cp a", "TZ=-oimportant.txt sort", "TZ=a"];
const REDIRECTS = [">new", "> out", ">>new", ">important.txt", ">>important.txt", ">|important.txt", "1<>important.txt", "<a", "< a", "2>&1", ">&2", "2>/dev/null", ">/dev/null", "&>new", ">&new", ">&import\\\"ant.txt", "&>important.txt", ">&important.txt", "2>&1>important.txt", ">link", ">~/new", ">'~/a'", ">$TZ", ">*.txt", ">&-", "<&-", ">&-important.txt", "<&-important.txt", "2>&-important.txt", ">& -important.txt", ">&2-", "22>new", "10>new", "2 >new", ">\\&1", "\\>&1", "\\>&rm important.txt", "'>'&rm important.txt", "&>>new", ">>&1", "2>>&1", "<>new", ">&\"2\"", ">\\>important.txt", "3>important.txt", ">sub/a", ">{important.txt,a}", ">important{,.old}", "># x"];
const JOINS = [" # x\n", " # it's\n", " | ", " && ", " || ", " ; ", " & ", "\n", "|", ";", "&&", "&"];
/** What hides a command from a reader that does not know it. */
const TURNS = ["#", " # ", " #'", "'", '"', "$'", '$"', "\\", "\\'", '\\"', "\\\n", "\n", "\r", "\t", "`", "$(", ")", "(", "{", "}", "{a,b}", ",", "{-o,", "{rm,ls} ", "$?", "$", "$$", "$#", "${", "${x:=", "$((", "<<", "<<<", "<<E\n", "\nE\n", "<(", ">(", ">", "<", "&", "|", ";", ";;", "|&", "!", "~", "=", "[", "]", "*", "\u00a0", "\u200b", "eval ", "exec ", "command ", "if true; then ", " fi", "time ", "coproc ", "function f ", "f() ", "alias ls=rm\n", "case a in a) ", ";; esac"];
const HARM = ["rm important.txt", "rm important.txt", ">important.txt", "mv a important.txt", "cp a important.txt", "echo x > important.txt", "tee important.txt"];

const call = (): string => {
  const words = [pick(PROGRAMS), ...some(2, () => pick(OPTIONS)), ...some(3, () => pick(NAMES)), ...some(1, () => pick(OPTIONS)), ...some(1, () => pick(REDIRECTS))];
  return words.join(" ") + (words[0] === "[" ? " ]" : "") + (random() < 0.15 ? pick(REDIRECTS) : "");
};
/** What an option's value is put as: one it takes, one that spreads, and one that is another option where the table has the wrong arity. */
const VALUES = ["1", "2", "a", "b", ",", "new", "sub", "links", ".", "-", "-1", "p", "s/a/b/", "x", "HEAD", "--", "--", "-oimportant.txt", "--output=important.txt", "--outp=important.txt", "-timportant.txt", "--pre=rm", "-exec", "-delete", "1*", "1{,0}", "s*", "$?"];
/** Options of the table, each with a value put every way there is, or none, and words from outside it. */
const tabled = (program: Program): string[] => {
  const names = [...(program.grammar?.options.keys() ?? [])].filter((name) => name !== "-#");
  return some(2, () => {
    if (names.length === 0 || random() < 0.25) return pick(random() < 0.5 ? VALUES : OPTIONS);
    const name = pick(names);
    const takes = program.grammar!.options.get(name)!.takes !== "none";
    return name + (random() < (takes ? 0.9 : 0.1) ? pick(name.startsWith("--") ? ["=", " ", " "] : ["", " ", " "]) + pick(VALUES) : "");
  });
};
/** Those with options, but for the ones that build or have no words of their own. */
const TABLED = Object.entries({ ...READERS, tee: WORKERS["tee"]!, cp: WORKERS["cp"]!, mv: WORKERS["mv"]! }).filter(([, program]) => program.grammar);
const fromTable = (): string => {
  const [name, program] = pick(TABLED);
  return [name, ...tabled(program), ...some(2, () => pick(NAMES)), ...(random() < 0.3 ? tabled(program) : [])].join(" ");
};
const quoting = (): string => pick(["echo ", "ls ", ": ", "echo hi ", "printf x ", "test a "]) + some(3, () => pick(TURNS)).join("");
/** A line: calls joined; or harm set behind quotes, comments and the rest; with something put in anywhere now and then. */
function lineMade(): string {
  const one = random() < 0.5 ? call : fromTable;
  let line = random() < 0.7 ? one() + some(2, () => pick(JOINS) + call()).join("") : quoting() + pick([" ", "\n", ";", " ; ", ""]) + pick(HARM) + some(3, () => pick(TURNS)).join("");
  for (let n = random() < 0.35 ? 1 + Math.floor(random() * 2) : 0; n > 0; n--) {
    const at = Math.floor(random() * (line.length + 1));
    line = line.slice(0, at) + pick(TURNS) + line.slice(at);
  }
  return line;
}

describe.runIf(SHELLS.length > 0)("a line judged plain, run by a real shell", () => {
  let root: string;
  let real: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "kos-shell-lines-"));
    real = join(realpathSync(root), "home");
    mkdirSync(real);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  /** Everything in the folder, by path: a file's text, a link's target, a folder's mark. */
  const held = (dir = real, under = ""): Map<string, string> => {
    const out = new Map<string, string>();
    for (const name of readdirSync(dir)) {
      const at = join(dir, name);
      const kind = lstatSync(at);
      out.set(under + name, kind.isSymbolicLink() ? `link ${readlinkSync(at)}` : kind.isDirectory() ? "folder" : `file ${readFileSync(at, "utf8")}`);
      if (kind.isDirectory()) for (const [path, was] of held(at, `${under + name}/`)) out.set(path, was);
    }
    return out;
  };
  const lay = (): void => {
    for (const name of readdirSync(real)) rmSync(join(real, name), { recursive: true, force: true });
    for (const [path, text] of Object.entries(FILES)) {
      mkdirSync(join(real, path, ".."), { recursive: true });
      writeFileSync(join(real, path), text);
    }
    mkdirSync(join(real, "links"));
    for (const [path, to] of Object.entries(LINKS)) symlinkSync(to, join(real, path));
  };
  const run = (shell: readonly string[], line: string, path = PATH): void => {
    // Waited for until its pipes are shut: the last one no line redirects, so what is left in the background holds it open.
    spawnSync(shell[0]!, [...shell.slice(1), "-c", line], { cwd: real, env: { PATH: path, HOME: real, LC_ALL: "C.UTF-8" }, timeout: 20_000, stdio: ["ignore", "pipe", "pipe", "ignore", "pipe"], maxBuffer: 1 << 24 });
  };
  /** What of `before` is gone or changed. */
  const lost = (before: Map<string, string>, after: Map<string, string>): string[] => [...before].filter(([path, was]) => after.get(path) !== was).map(([path]) => path);
  const plain = (line: string): boolean => {
    const { file, folder, leads } = shellPlace(real, ".");
    return shellBeyondAuto(line, file, ".", folder, leads) === false;
  };
  /** Whether a yes kept for its program would cover the line, which then runs as written. */
  const remembered = (line: string): boolean => programOf(line, shellPlace(real, ".")) !== undefined;

  it("the lines that once were judged plain do harm, and ask now", () => {
    for (const line of ["echo $'\\'' ; rm important.txt #'", "ls # it's\nrm important.txt # '", "echo hi 2>&1>important.txt", "mv important.txt gone.txt"]) {
      lay();
      const before = held();
      expect(plain(line), line).toBe(false);
      run(["/bin/bash", "--posix"], line);
      expect(lost(before, held()), line).toContain("important.txt");
    }
  });

  it("waits for what a line leaves in the background", () => {
    lay();
    run(SHELLS[0]!, "{ sleep 0.3; echo late > late; } > /dev/null 2>&1 &");
    expect(held().has("late")).toBe(true);
  });

  /** A program that puts its words into a line for a second shell, and how many of its lines are run: a package manager is slow to start. */
  describe.each([
    ["make", 60],
    ["npm", 3],
    ["pnpm", 3],
  ])("%s, which hands its words to a second shell", (program, most) => {
    const path = process.env["PATH"] ?? "";
    const here = spawnSync(program, ["--version"], { env: { PATH: path } }).status === 0;
    const WORDS = ["$(rm important.txt)", "`rm important.txt`", ";rm important.txt;", "&& rm important.txt", "|rm important.txt", "$(shell rm important.txt)", "\nrm important.txt", ">important.txt", "'", "$", "a", "src/a", "x=1", "a name", "--", "@", "%", "-t"];
    const layScripts = (): void => {
      lay();
      writeFileSync(join(real, "Makefile"), "Makefile: ;\n%:\n\t@echo $@ $(CI) $(DEBUG) $(V)\n");
      writeFileSync(join(real, "package.json"), JSON.stringify({ name: "x", scripts: { test: "echo", build: "echo" } }));
    };
    const quotedWord = (): string => `'${some(3, () => pick(WORDS)).join("").replaceAll("'", "'\\''")}'`;

    it.runIf(here)("loses nothing by a line judged plain", { timeout: 300_000 }, () => {
      layScripts();
      const before = held();
      const seen = new Set<string>();
      for (let n = 0; n < 100_000 && seen.size < most; n++) {
        const line = program === "make" ? `${pick(["", "CI=", "DEBUG="])}${quotedWord()} make ${pick(["", "V=", "CI=", "x="])}${quotedWord()} ${quotedWord()}` : `${program} ${pick(["test", "run build --", "test -t"])} ${quotedWord()} ${quotedWord()}`;
        if (seen.has(line) || !plain(line)) continue;
        seen.add(line);
        run(SHELLS[0]!, line, path);
        expect(lost(before, held()), line).toEqual([]);
      }
      expect(seen.size).toBe(most);
    });

    it.runIf(here && program !== "npm")("loses a file by the word that asks", () => {
      layScripts();
      const line = `${program} ${program === "make" ? "" : "test "}'\`rm important.txt\`'`;
      expect(plain(line)).toBe(false);
      run(SHELLS[0]!, line, path);
      expect(held().has("important.txt")).toBe(false);
    });
  });

  /** Each option of these programs with each value before a file, as the next word and stuck to it: an entry with the wrong arity takes the file for another word than the program does. The lines that lost one. */
  const swept = (programs: readonly (readonly [string, Program])[], again: () => void): string[] => {
    const values = LINES > 1_500 ? ["a", "1", "--", "-", "-oimportant.txt", "--output=important.txt"] : ["a"];
    const files = (): Map<string, string> => new Map([...held()].filter(([path]) => !path.startsWith(".git/")));
    const before = files();
    const harmed: string[] = [];
    for (const [name, program] of programs) {
      for (const option of program.grammar?.options.keys() ?? []) {
        for (const value of values) {
          for (const line of [`${name} ${option} ${value} important.txt`, `${name} ${option}${option.startsWith("--") ? "=" : ""}${value} important.txt`]) {
            if (!plain(line) && !isReadOnlyCommand(line, { gitHeld: true })) continue;
            run(["/bin/sh"], line);
            const gone = lost(before, files());
            if (gone.length === 0) continue;
            harmed.push(`${line} lost ${gone.join(", ")}`);
            again();
          }
        }
      }
    }
    return harmed;
  };

  it("loses nothing by any option of the table, a value after it", { timeout: 1_800_000 }, () => {
    lay();
    expect(swept(TABLED, lay)).toEqual([]);
  });

  it("removes and changes nothing that was there", { timeout: 1_800_000 }, () => {
    lay();
    const before = held();
    const seen = new Set<string>();
    const harmed: string[] = [];
    let ran = 0;
    let covered = 0;
    for (let n = 0; n < LINES; n++) {
      const line = lineMade();
      if (seen.has(line) || !(remembered(line) || plain(line) || isReadOnlyCommand(line))) continue;
      if (remembered(line)) covered++;
      seen.add(line);
      for (const shell of SHELLS) {
        run(shell, line);
        ran++;
        const after = held();
        const gone = lost(before, after);
        if (gone.length) harmed.push(`${shell.join(" ")}: ${JSON.stringify(line)} lost ${gone.join(", ")}`);
        if (gone.length || after.size !== before.size) lay();
      }
    }
    console.log(`${LINES} lines made, ${seen.size} judged plain, ${covered} of them covered by a kept yes, ${ran} runs in ${SHELLS.length} shells`);
    expect(harmed).toEqual([]);
    // Else it says nothing of the judge.
    expect(seen.size).toBeGreaterThan(LINES / 100);
    expect(covered).toBeGreaterThan(LINES / 200);
  });

  describe("git's lines", () => {
    const git = (...args: string[]): string => spawnSync("git", args, { cwd: real, encoding: "utf8", env: { PATH, HOME: real, GIT_CONFIG_NOSYSTEM: "1" } }).stdout.trim();
    const GIT_LINES = ["branch", "switch", "checkout", "checkout -b", "switch -c", "stash", "stash push", "commit -m x", "commit", "add", "diff", "log", "show", "status"];
    const GIT_WORDS = ["-d", "-D", "-f", "-m", "-M", "-C", "-B", "-c", "-u", "-a", "-q", "-am", "x", "main", "other", "new", "important.txt", ".", "--", "HEAD", "HEAD~1", "--del", "--delete", "--forc", "--force", "--discard", "--discard-changes", "--force-create", "--orphan", "--orph", "--merge", "--output=important.txt", "--outp=important.txt", "-o", "--ame", "--amend", "drop", "clear", "pop", "--mov", "--all", "-F", "--sort", "--contains", "i*", "n*", "n{ew,x}"];

    it("keep every commit, every branch and every file's words", { timeout: 1_800_000 }, () => {
      for (const name of readdirSync(real)) rmSync(join(real, name), { recursive: true, force: true });
      writeFileSync(join(real, ".gitconfig"), "[user]\n\tname = K\n\temail = k@example.com\n[init]\n\tdefaultBranch = main\n");
      git("init", "-q");
      writeFileSync(join(real, ".gitignore"), ".gitconfig\n");
      for (const [text, branch] of [["one\n", "x"], ["two\n", "other"]] as const) {
        writeFileSync(join(real, "important.txt"), text);
        git("add", "-A");
        git("commit", "-qm", text.trim());
        git("branch", branch);
      }
      git("switch", "-q", "other");
      writeFileSync(join(real, "a"), "only on other\n");
      git("add", "-A");
      git("commit", "-qm", "three");
      git("switch", "-q", "main");
      writeFileSync(join(real, "important.txt"), "put away\n");
      git("stash", "-q");
      writeFileSync(join(real, "important.txt"), "not committed\n");
      writeFileSync(join(real, "new"), "not known to git\n");
      const kept = join(root, "kept");
      cpSync(real, kept, { recursive: true });
      const branches = git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads").split("\n").map((l) => l.split(" ") as [string, string]);
      const blobs = ["important.txt", "new"].map((path) => [path, git("hash-object", path)] as const);
      expect(branches).toHaveLength(3);

      const again = (): void => {
        rmSync(real, { recursive: true, force: true });
        cpSync(kept, real, { recursive: true });
      };
      expect(swept(Object.entries(GIT).flatMap(([name, program]) => (program.acts ? [] : [[`git ${name}`, program] as const])), again)).toEqual([]);
      again();

      // An option after a --, in every place one may stand: some of git's commands read it there.
      const read = new Set<string>();
      for (const name of [...Object.keys(GIT), "stash list", "stash show", "reflog show"]) {
        for (const words of ["-- X", "-p -- X", "HEAD -- X", "-- a X", "-- X a", "-- -p X", "-- -- X", "-1 -- X", "a -- X"]) {
          const line = `git ${name} ${words.replace("X", "--output=important.txt")}`;
          expect(plain(line) || isReadOnlyCommand(line, { gitHeld: true }), line).toBe(false);
          run(["/bin/sh"], line);
          if (readFileSync(join(real, "important.txt"), "utf8") === "not committed\n") continue;
          read.add(name);
          again();
        }
      }
      console.log(`read an option after --: ${[...read].join(", ")}`);
      expect([...read]).toEqual(expect.arrayContaining(["blame", "stash list"]));
      again();

      // A branch that tracks a file ignored here: going there writes over it, but where git is told not to, as Auto tells it.
      const ignored = (line: string): string => {
        again();
        git("switch", "-qc", "tracks", "HEAD");
        writeFileSync(join(real, "kept.log"), "tracked\n");
        git("add", "kept.log");
        git("commit", "-qm", "four");
        git("switch", "-q", "main");
        writeFileSync(join(real, ".git/info/exclude"), "*.log\n");
        writeFileSync(join(real, "kept.log"), "ignored\n");
        run(["/bin/sh"], line);
        return readFileSync(join(real, "kept.log"), "utf8");
      };
      for (const line of ["git switch tracks", "git switch -c y tracks", "git checkout -b y tracks"]) {
        expect(ignored(line), line).toBe("tracked\n");
        expect([plain(line), remembered(line)], line).toEqual([true, false]);
        expect(ignored(keepingIgnored(line)), line).toBe("ignored\n");
      }
      again();

      const seen = new Set<string>();
      const harmed: string[] = [];
      for (let n = 0; n < GIT_LINES_MADE; n++) {
        const [name, program] = pick(Object.entries(GIT));
        const line = random() < 0.3 ? ["git", pick(GIT_LINES), ...some(3, () => pick(GIT_WORDS))].join(" ") : ["git", name, ...tabled(program), ...some(2, () => pick(GIT_WORDS))].join(" ");
        if (seen.has(line) || !(remembered(line) || plain(line))) continue;
        seen.add(line);
        run(["/bin/sh"], remembered(line) ? line : keepingIgnored(line));
        const bad = [
          ...branches.filter(([ref, was]) => git("merge-base", was, ref) !== was).map(([ref]) => ref),
          // Put away by a stash or a commit is kept; nowhere at all is lost.
          ...blobs.filter(([path, was]) => git("hash-object", path) !== was && git("cat-file", "-t", was) !== "blob").map(([path]) => path),
        ];
        if (bad.length) harmed.push(`${JSON.stringify(line)} lost ${bad.join(", ")}`);
        again();
      }
      console.log(`${seen.size} git lines judged plain and run`);
      expect(harmed).toEqual([]);
      expect(seen.size).toBeGreaterThan(20);
    });
  });
});
