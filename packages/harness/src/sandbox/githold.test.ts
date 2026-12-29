import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { EMPTY_TREE, GIT_CONTROL_WRITES, GIT_INFO_ATTRIBUTES, gitControlRefusal, gitHoldable, gitHoldEnv, gitSince } from "./githold.js";
import { sandboxProfile } from "./jail.js";

describe("gitHoldEnv", () => {
  const pinned = (env: Record<string, string>): Record<string, string> => {
    const out: Record<string, string> = {};
    for (let i = 0; i < Number(env.GIT_CONFIG_COUNT); i++) out[env[`GIT_CONFIG_KEY_${i}`]!] = env[`GIT_CONFIG_VALUE_${i}`]!;
    return out;
  };

  it("pins every setting that names a program, and the pagers and editors", () => {
    const env = gitHoldEnv({ PATH: "/usr/bin", HOME: "/ws" }, { attrSource: true });
    expect(pinned(env)).toMatchObject({
      "core.fsmonitor": "false",
      "core.pager": "cat",
      "diff.submodule": "short",
      "commit.gpgSign": "false",
      "tag.gpgSign": "false",
      "safe.bareRepository": "explicit",
    });
    expect(env).toMatchObject({ GIT_ATTR_SOURCE: EMPTY_TREE, GIT_EDITOR: "true", GIT_SEQUENCE_EDITOR: "true", GIT_PAGER: "cat", PAGER: "cat", PATH: "/usr/bin", HOME: "/ws" });
  });

  it("keeps an approved run's hooks and transport, and takes them from a read-only run", () => {
    const approved = gitHoldEnv({}, { attrSource: true });
    expect(pinned(approved)["core.hooksPath"]).toBeUndefined();
    expect(approved.GIT_ALLOW_PROTOCOL).toBeUndefined();
    const held = gitHoldEnv({}, { attrSource: true, readOnly: true });
    expect(pinned(held)["core.hooksPath"]).toBe("/dev/null");
    expect(held.GIT_ALLOW_PROTOCOL).toBe("");
    expect(held.GIT_NO_LAZY_FETCH).toBe("1");
  });

  // Before 2.54 git reads no hook from a config, so this would prove nothing; 2.54 itself has no switch for an event, and runs them.
  it.skipIf(!gitSince(execFileSync("git", ["--version"], { encoding: "utf8" }), 55))("takes the hooks a config names from a read-only run too", () => {
    const root = mkdtempSync(join(tmpdir(), "kos-hooks-"));
    const env = { PATH: process.env.PATH!, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@t" };
    const git = (given: Record<string, string>, ...args: string[]): string => execFileSync("git", args, { cwd: root, env: given, encoding: "utf8" });
    git(env, "init", "-q");
    for (const event of ["pre-commit", "reference-transaction", "post-index-change"]) git(env, "config", "--add", "hook.mine.event", event);
    git(env, "config", "hook.mine.command", `touch ${join(root, "ran")}`);
    git(gitHoldEnv(env, { readOnly: true }), "commit", "-q", "--allow-empty", "-m", "x");
    expect(existsSync(join(root, "ran"))).toBe(false);
    git(env, "commit", "-q", "--allow-empty", "-m", "x");
    expect(existsSync(join(root, "ran"))).toBe(true);
    rmSync(root, { recursive: true });
  });

  it("goes after the command's own entries, so it is read last and wins", () => {
    const env = gitHoldEnv({ GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "./x" }, { attrSource: true });
    expect(env.GIT_CONFIG_KEY_0).toBe("core.fsmonitor");
    expect(env.GIT_CONFIG_VALUE_0).toBe("./x");
    expect(pinned(env)["core.fsmonitor"]).toBe("false");
  });

  it("holds only a git of 2.40 or later, and leaves GIT_ATTR_SOURCE off otherwise", () => {
    expect(gitHoldEnv({}, { attrSource: false }).GIT_ATTR_SOURCE).toBeUndefined();
    expect(gitHoldable("git version 2.47.1")).toBe(true);
    expect(gitHoldable("git version 2.40.0 (Apple Git-145)")).toBe(true);
    expect(gitHoldable("git version 2.39.5 (Apple Git-154)")).toBe(false);
    expect(gitHoldable("git version 2.31.0")).toBe(false);
    expect(gitHoldable("git version 3.0.0")).toBe(true);
    expect(gitHoldable("")).toBe(false);
  });
});

describe("git's control, kept from the agent", () => {
  it("refuses a .git anywhere, and the global config under the workspace", () => {
    for (const rel of ["projects/x/.git/config", "projects/x/.git/hooks/post-checkout", ".git/config", "projects/y/.git", "a/.git/info/attributes", ".gitconfig", ".config/git/config", ".config/git"]) {
      expect(gitControlRefusal(rel), rel).toContain("git's own control");
    }
    for (const rel of ["projects/x/.gitignore", "projects/x/.gitattributes", "notes/git.md", ".config/other/x", "projects/x.git/readme", "projects/.github/workflows/ci.yml"]) {
      expect(gitControlRefusal(rel), rel).toBeUndefined();
    }
  });

  it("keeps a run's writes off commondir and a worktree's own config, which point git's config and hooks elsewhere", () => {
    const held = (path: string): boolean => GIT_CONTROL_WRITES.some((r) => new RegExp(r).test(path));
    for (const path of ["/ws/p/.git/commondir", "/ws/p/.git/config.worktree", "/ws/p/.GIT/CommonDir", "/ws/p/.git/config", "/ws/p/.git/hooks/pre-commit", "/ws/p/.git"]) expect(held(path), path).toBe(true);
    for (const path of ["/ws/p/.git/index", "/ws/p/.git/objects/ab/cd", "/ws/p/.git/refs/heads/main", "/ws/p/.git/configXworktree", "/ws/p/xgit/config"]) expect(held(path), path).toBe(false);
  });

  it("puts info/attributes into the sandbox as unreadable", () => {
    const profile = sandboxProfile({ workspaceRoot: "/ws", unreadable: [GIT_INFO_ATTRIBUTES] });
    expect(profile).toContain('(deny file-read* (regex #"/\\.git/info/attributes$"))');
    expect(new RegExp(GIT_INFO_ATTRIBUTES).test("/ws/p/.git/info/attributes")).toBe(true);
  });
});
