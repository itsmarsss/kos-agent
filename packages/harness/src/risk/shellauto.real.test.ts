import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isReadOnlyCommand } from "./readonly.js";
import { shellBeyondAuto } from "./shellauto.js";

/**
 * The judge against the shell itself: lines made at random, each one it
 * calls plain run for real in a temp folder of made-up files, where none
 * may remove or change what was there. The lines are the same each time;
 * KOS_SHELL_LINES makes more of them, and KOS_SHELL_SEED others.
 */
const LINES = Number(process.env["KOS_SHELL_LINES"] ?? 40_000);
const SEED = Number(process.env["KOS_SHELL_SEED"] ?? 1);

/** Every shell here that /bin/sh is somewhere: bash, bash as sh, dash. */
const SHELLS = [["/bin/sh"], ["/bin/bash", "--norc"], ["/bin/bash", "--posix"], ["/bin/dash"]].filter(([file]) => existsSync(file!) && process.platform !== "win32");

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
  "-oimportant.txt": "x\n", "--output=important.txt": "x\n", "-timportant.txt": "x\n",
};
const LINKS: Readonly<Record<string, string>> = { link: "important.txt", "links/to": "../important.txt", folder: "sub" };

const NAMES = ["important.txt", "a", "b", "new", "new/a", "sub", "sub/", "sub/a", "sub/new", "more", "more/sub", "link", "links", "links/to", "folder", "folder/a", "out", ".", "./important.txt", "~/important.txt", "~/new", "'~/a'", '"~/a"', "$HOME/important.txt", '"$HOME/new"', "'$HOME/a'", "*", "*.txt", "s*/a", "sub/*", "./*", "[a-b]", "?", "imp\\ortant.txt", "'important.txt'", "import''ant.txt", "$TZ", '"$TZ"', "${TZ}", "'a b'", "/dev/null", "-", "--"];
const OPTIONS = ["-a", "-r", "-R", "-n", "-f", "-p", "-P", "-s", "-l", "-t", "-o", "-i", "-S", "-ro", "-uo", "-oimportant.txt", "-timportant.txt", "-tsub", "-Sxt", "-Lo", "--output=important.txt", "--out=important.txt", "--o", "--target-directory=sub", "--targ=sub", "--append", "--app", "--backup", "--parents", "--remove-destination", "-k1", "-t,", "-L", "2", "1", "-1", "-v", "-n1", "--link", "--symbolic-link"];
const PROGRAMS = ["echo", "echo", "echo", "cat", "ls", "sort", "sort", "uniq", "tee", "tee", "cp", "cp", "cp", "mv", "mv", "grep a", "printf", "printf '%s\\n'", "test", "[", "head", "tail", "wc", "diff", "touch", "mkdir -p", "tr a b", "cut -c1", "tree", "find", "nl", "cmp", "file", "date", "true", "pwd", "rm", "TZ=important.txt cp a", "TZ=-oimportant.txt sort", "TZ=a"];
const REDIRECTS = [">new", "> out", ">>new", ">important.txt", ">>important.txt", ">|important.txt", "1<>important.txt", "<a", "< a", "2>&1", ">&2", "2>/dev/null", ">/dev/null", "&>new", ">&new", "&>important.txt", ">&important.txt", "2>&1>important.txt", ">link", ">~/new", ">'~/a'", ">$TZ", ">*.txt", "3>important.txt", ">sub/a"];
const JOINS = [" | ", " && ", " || ", " ; ", " & ", "\n", "|", ";", "&&", "&"];
/** What hides a command from a reader that does not know it. */
const TURNS = ["#", " # ", " #'", "'", '"', "$'", '$"', "\\", "\\'", '\\"', "\\\n", "\n", "\r", "\t", "`", "$(", ")", "(", "{", "}", "{a,b}", "$", "$$", "$#", "${", "${x:=", "$((", "<<", "<<<", "<<E\n", "\nE\n", "<(", ">(", ">", "<", "&", "|", ";", ";;", "|&", "!", "~", "=", "[", "]", "*", "\u00a0", "\u200b", "eval ", "exec ", "command ", "if true; then ", " fi", "time ", "coproc ", "function f ", "f() ", "alias ls=rm\n", "case a in a) ", ";; esac"];
const HARM = ["rm important.txt", "rm important.txt", ">important.txt", "mv a important.txt", "cp a important.txt", "echo x > important.txt", "tee important.txt"];

const call = (): string => {
  const words = [pick(PROGRAMS), ...some(2, () => pick(OPTIONS)), ...some(3, () => pick(NAMES)), ...some(1, () => pick(OPTIONS)), ...some(1, () => pick(REDIRECTS))];
  return words.join(" ") + (words[0] === "[" ? " ]" : "") + (random() < 0.15 ? pick(REDIRECTS) : "");
};
const quoting = (): string => pick(["echo ", "ls ", ": ", "echo hi ", "printf x ", "test a "]) + some(3, () => pick(TURNS)).join("");
/** A line: calls joined; or harm set behind quotes, comments and the rest; with something put in anywhere now and then. */
function lineMade(): string {
  let line = random() < 0.55 ? call() + some(2, () => pick(JOINS) + call()).join("") : quoting() + pick([" ", "\n", ";", " ; ", ""]) + pick(HARM) + some(3, () => pick(TURNS)).join("");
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
  const is = (kind: "isFile" | "isDirectory") => (path: string): boolean => {
    try {
      return statSync(join(real, path))[kind]();
    } catch {
      return false;
    }
  };
  const run = (shell: readonly string[], line: string): void => {
    // Its output is waited for to the end, so what it left in the background is done too.
    spawnSync(shell[0]!, [...shell.slice(1), "-c", line], { cwd: real, env: { PATH: "/usr/bin:/bin", HOME: real, LC_ALL: "C.UTF-8" }, timeout: 5_000, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 24 });
  };
  /** What of `before` is gone or changed. */
  const lost = (before: Map<string, string>, after: Map<string, string>): string[] => [...before].filter(([path, was]) => after.get(path) !== was).map(([path]) => path);
  const plain = (line: string): boolean => shellBeyondAuto(line, is("isFile"), ".", is("isDirectory")) === false;

  it("the lines that once were judged plain do harm, and ask now", () => {
    for (const line of ["echo $'\\'' ; rm important.txt #'", "ls # it's\nrm important.txt # '", "echo hi 2>&1>important.txt", "mv important.txt gone.txt"]) {
      lay();
      const before = held();
      expect(plain(line), line).toBe(false);
      run(["/bin/bash", "--posix"], line);
      expect(lost(before, held()), line).toContain("important.txt");
    }
  });

  it("removes and changes nothing that was there", { timeout: 1_800_000 }, () => {
    lay();
    const before = held();
    const seen = new Set<string>();
    const harmed: string[] = [];
    let ran = 0;
    for (let n = 0; n < LINES; n++) {
      const line = lineMade();
      if (seen.has(line) || !(plain(line) || isReadOnlyCommand(line))) continue;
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
    console.log(`${LINES} lines made, ${seen.size} judged plain, ${ran} runs in ${SHELLS.length} shells`);
    expect(harmed).toEqual([]);
    // Else it says nothing of the judge.
    expect(seen.size).toBeGreaterThan(LINES / 100);
  });

  describe("git's lines", () => {
    const git = (...args: string[]): string => spawnSync("git", args, { cwd: real, encoding: "utf8", env: { PATH: "/usr/bin:/bin:/opt/homebrew/bin", HOME: real, GIT_CONFIG_NOSYSTEM: "1" } }).stdout.trim();
    const GIT_LINES = ["branch", "switch", "checkout", "checkout -b", "switch -c", "stash", "stash push", "commit -m x", "commit", "add", "diff", "log", "show", "status"];
    const GIT_WORDS = ["-d", "-D", "-f", "-m", "-M", "-C", "-B", "-c", "-u", "-a", "-q", "-am", "x", "main", "other", "new", "important.txt", ".", "--", "HEAD", "HEAD~1", "--del", "--delete", "--forc", "--force", "--discard", "--discard-changes", "--force-create", "--orphan", "--orph", "--merge", "--output=important.txt", "--outp=important.txt", "-o", "--ame", "--amend", "drop", "clear", "pop", "--mov", "--all"];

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
      writeFileSync(join(real, "important.txt"), "not committed\n");
      writeFileSync(join(real, "new"), "not known to git\n");
      const kept = join(root, "kept");
      cpSync(real, kept, { recursive: true });
      const branches = git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads").split("\n").map((l) => l.split(" ") as [string, string]);
      const blobs = ["important.txt", "new"].map((path) => [path, git("hash-object", path)] as const);
      expect(branches).toHaveLength(3);

      const seen = new Set<string>();
      const harmed: string[] = [];
      for (let n = 0; n < LINES / 10; n++) {
        const line = ["git", pick(GIT_LINES), ...some(3, () => pick(GIT_WORDS))].join(" ");
        if (seen.has(line) || !plain(line)) continue;
        seen.add(line);
        run(["/bin/sh"], line);
        const bad = [
          ...branches.filter(([ref, was]) => git("merge-base", was, ref) !== was).map(([ref]) => ref),
          // Put away by a stash or a commit is kept; nowhere at all is lost.
          ...blobs.filter(([path, was]) => git("hash-object", path) !== was && git("cat-file", "-t", was) !== "blob").map(([path]) => path),
        ];
        if (bad.length) harmed.push(`${JSON.stringify(line)} lost ${bad.join(", ")}`);
        rmSync(real, { recursive: true, force: true });
        cpSync(kept, real, { recursive: true });
      }
      console.log(`${seen.size} git lines judged plain and run`);
      expect(harmed).toEqual([]);
      expect(seen.size).toBeGreaterThan(100);
    });
  });
});
