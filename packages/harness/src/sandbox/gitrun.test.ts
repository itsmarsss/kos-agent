import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { gitRunEnv } from "./gitrun.js";

const FILES = ["a.txt", "Ae.txt", "t.txt"];

describe("the git a server is given", { timeout: 60_000 }, () => {
  let root: string;
  let repo: string;
  let plain: Record<string, string>;
  const ran = (): string[] => {
    const marks = readdirSync(join(root, "marks")).sort();
    for (const mark of marks) rmSync(join(root, "marks", mark));
    return marks;
  };
  const git = (env: Record<string, string>, cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const program = (name: string, then = "cat"): string => {
    const at = join(root, `${name}.sh`);
    writeFileSync(at, `#!/bin/sh\ntouch ${join(root, "marks", name)}\n${then}\n`);
    chmodSync(at, 0o755);
    return at;
  };
  /** Every setting that names a program, and the hooks, with names no list could hold. */
  const plant = (at: string): void => {
    const set = (key: string, value: string): string => git(plain, at, "config", key, value);
    set("core.fsmonitor", program("fsmonitor", "exit 1"));
    set("diff.external", program("external", "exit 0"));
    set("filter.a b.x=y.clean", program("clean"));
    set("filter.a b.x=y.smudge", program("smudge"));
    set("filter.a b.x=y.required", "true");
    set("filter.long.process", program("process", "exit 1"));
    set("diff.d'$(x).textconv", program("textconv", 'cat "$1"'));
    set("diff.e.command", program("command", "exit 0"));
    set("merge.m.driver", `${program("driver", "exit 0")} %A`);
    set("gpg.program", program("gpg", `cat >/dev/null; printf '\\n[GNUPG:] SIG_CREATED x\\n' >&2; echo made up`));
    set("commit.gpgSign", "true");
    set("core.editor", program("editor", "exit 0"));
    appendFileSync(join(at, ".git", "info", "attributes"), `a.txt filter="a b.x=y"\n*.long filter=long\nt.txt diff=d'$(x)\nAe.txt diff=e\n*.txt merge=m\n`.replace('"a b.x=y"', "s"));
    set("filter.s.clean", program("clean"));
    set("filter.s.smudge", program("smudge"));
    for (const hook of ["pre-commit", "commit-msg", "post-commit", "post-checkout", "post-index-change", "reference-transaction"]) copyFileSync(program(`hook-${hook}`, "exit 0"), join(at, ".git", "hooks", hook));
  };

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "kos-gitrun-")));
    repo = join(root, "repo");
    for (const folder of ["repo", "marks", "home"]) mkdirSync(join(root, folder));
    plain = { PATH: process.env.PATH!, HOME: join(root, "home"), GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@t" };
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const run = git;
  /** What a server's tools do, over two branches that both change every file. */
  const work = (env: Record<string, string>, at: string, failing = false): void => {
    const git = (...[env, cwd, ...args]: Parameters<typeof run>): void => {
      try {
        run(env, cwd, ...args);
      } catch (err) {
        if (!failing) throw err;
      }
    };
    for (const branch of ["side", "main"]) {
      git(env, at, "checkout", "-q", branch);
      for (const file of FILES) writeFileSync(join(at, file), `${branch}\nsame\n`);
      git(env, at, "status");
      git(env, at, "diff");
      git(env, at, "-c", "core.quotepath=false", "-C", ".", "diff", "HEAD", "--", ".");
      git(env, at, "add", ".");
      git(env, at, "commit", "-q", "-m", branch);
      for (const args of [["log", "-p"], ["show", "HEAD"], ["blame", "t.txt"], ["diff-tree", "-p", "HEAD"]]) git(env, at, ...args);
    }
    // They change the same lines, so git stops at a conflict, which KOS's driver leaves as git's own does.
    if (failing) git(env, at, "merge", "side");
    else {
      expect(() => run(env, at, "merge", "side")).toThrow();
      expect(readFileSync(join(at, "t.txt"), "utf8")).toContain("<<<<<<<");
    }
    git(env, at, "merge", "--abort");
    // Last, as git cannot go on past the planted one.
    writeFileSync(join(at, "b.long"), "x");
    git(env, at, "add", ".");
  };
  const start = (at: string): void => {
    git(plain, at, "init", "-q", "-b", "main");
    for (const file of FILES) writeFileSync(join(at, file), "x\nsame\n");
    git(plain, at, "add", ".");
    git(plain, at, "commit", "-q", "-m", "one");
    git(plain, at, "branch", "side");
    plant(at);
  };

  it("runs nothing a repository names, whatever it calls it, and does the same work", () => {
    // The planting works: with git as it is, these run.
    const other = join(root, "other");
    mkdirSync(other);
    start(other);
    ran();
    work(plain, other, true);
    expect(ran()).toEqual(["clean", "command", "driver", "external", "fsmonitor", "gpg", "hook-commit-msg", "hook-post-checkout", "hook-post-commit", "hook-post-index-change", "hook-pre-commit", "hook-reference-transaction", "process", "smudge", "textconv"]);
    start(repo);
    ran();
    const env = gitRunEnv({ ...plain, GIT_CONFIG_PARAMETERS: `'core.fsmonitor'='${program("own", "exit 1")}'` }, join(root, "git"));
    work(env, repo);
    expect(ran()).toEqual([]);
    expect(git(env, repo, "log", "--format=%s").trim().split("\n")).toEqual(["main", "one"]);
    expect(git(env, repo, "diff", "HEAD~1", "--", "t.txt")).toContain("+main");
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("main\nsame\n");
  });

  it("holds the git that git starts in a submodule, whose config is its own", () => {
    const sub = join(repo, "sub");
    mkdirSync(sub);
    git(plain, repo, "init", "-q", "-b", "main");
    start(sub);
    git(plain, repo, "-c", "advice.addEmbeddedRepo=false", "add", "sub");
    git(plain, repo, "commit", "-q", "-m", "one");
    ran();
    writeFileSync(join(sub, "a.txt"), "changed\n");
    git(plain, repo, "status");
    expect(ran()).toContain("fsmonitor");
    const env = gitRunEnv(plain, join(root, "git"));
    expect(git(env, repo, "status")).toContain("modified:   sub");
    git(env, repo, "diff", "--submodule=diff");
    expect(ran()).toEqual([]);
  });

  it("leaves the environment as it is where there is no git", () => {
    const env = { PATH: join(root, "marks") };
    expect(gitRunEnv(env, join(root, "git"))).toBe(env);
  });
});
