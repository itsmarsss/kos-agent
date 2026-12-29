import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { findProgram } from "./env.js";

/**
 * Git, held to its own code.
 *
 * Git reads config and attributes from the repository it runs in, which
 * the agent can write, and several settings there name a program to run:
 * core.fsmonitor on every status, a textconv or clean filter picked by
 * .gitattributes, a pager, an editor, a signing program, hooks. Every
 * shell command gets them pinned from the environment, at command scope,
 * which beats any repository's config, and reads attributes from the
 * empty tree, so no .gitattributes picks a driver. A run nobody approved
 * (a line judged read-only) also gets no hooks, no transport and no lazy
 * fetch; an approved one keeps the repository's hooks, which the owner
 * approved with the commit.
 *
 * Not pinned: diff.external. Set empty, git tries to run "" and every
 * `git diff` fails; it cannot be unset. In a line that
 * nobody approved, read-only or Auto's, it is run with --no-ext-diff
 * instead (risk/readers.ts withoutExtDiff), and the
 * file tools never write a repository's config (gitControlRefusal).
 */

/** Settings that each name a program, pinned to one that runs nothing of the agent's. */
const PINNED: ReadonlyArray<readonly [string, string]> = [
  ["core.fsmonitor", "false"],
  ["core.pager", "cat"],
  ["core.editor", "true"],
  ["core.attributesFile", "/dev/null"],
  // Told to show a submodule's changes, git runs another in it, which reads that repository's config without these.
  ["diff.submodule", "short"],
  ["sequence.editor", "true"],
  ["commit.gpgSign", "false"],
  ["tag.gpgSign", "false"],
  ["log.showSignature", "false"],
  ["gpg.program", "gpg"],
  ["gpg.ssh.program", "ssh-keygen"],
  ["gpg.x509.program", "gpgsm"],
  // A folder laid out as a bare repository is otherwise opened as one, config and all.
  ["safe.bareRepository", "explicit"],
];

/** Pinned too for a run nobody approved: the repository's hooks, and those its config names, each by its event, as their own names are not known. Git reads such hooks from 2.54 and this switch from 2.55. */
const EVENTS = "applypatch-msg pre-applypatch post-applypatch pre-commit pre-merge-commit prepare-commit-msg commit-msg post-commit pre-rebase post-checkout post-merge pre-push pre-receive receive-report update proc-receive post-receive post-update reference-transaction push-to-checkout pre-auto-gc post-rewrite sendemail-validate fsmonitor-watchman p4-changelist p4-prepare-changelist p4-post-changelist p4-pre-submit post-index-change".split(" ");
const HELD: ReadonlyArray<readonly [string, string]> = [["core.hooksPath", "/dev/null"], ...EVENTS.map((event) => [`hook.${event}.enabled`, "false"] as const)];

/** The empty tree's id: attributes read from it are none. */
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/**
 * True for a `git --version` of 2.40 or later: GIT_CONFIG_COUNT came in
 * 2.31 and GIT_ATTR_SOURCE in 2.40, and without both git is not held.
 */
export function gitHoldable(version: string): boolean {
  return gitSince(version, 40);
}

/** Whether a `git --version` is of 2.<minor> or later. */
export function gitSince(version: string, minor: number): boolean {
  const m = /(\d+)\.(\d+)/.exec(version);
  return m !== null && (Number(m[1]) > 2 || (Number(m[1]) === 2 && Number(m[2]) >= minor));
}

const probed = new Map<string, boolean>();

/** Whether the git first on this PATH can be held; asked once per PATH. */
export function gitHeldOn(path: string): boolean {
  let held = probed.get(path);
  if (held === undefined) {
    const git = findProgram("git", path);
    const run = git ? spawnSync(git, ["--version"], { encoding: "utf8", env: { PATH: path }, timeout: 5000 }) : undefined;
    held = run?.status === 0 && gitHoldable(run.stdout);
    probed.set(path, held);
  }
  return held;
}

export interface GitHoldOptions {
  /** A run nobody approved: no hooks, no transport, no lazy fetch. */
  readOnly?: boolean;
  /** Whether the git on the PATH honours GIT_ATTR_SOURCE; probed when not given. */
  attrSource?: boolean;
}

/**
 * The environment with git's program-running settings pinned, after any of
 * its own GIT_CONFIG_* entries so these are read last and win.
 */
export function gitHoldEnv(env: Record<string, string>, options: GitHoldOptions = {}): Record<string, string> {
  const out = { ...env };
  const pins = options.readOnly ? [...PINNED, ...HELD] : PINNED;
  const own = Number.parseInt(env.GIT_CONFIG_COUNT ?? "0", 10);
  const start = Number.isInteger(own) && own > 0 ? own : 0;
  pins.forEach(([key, value], i) => {
    out[`GIT_CONFIG_KEY_${start + i}`] = key;
    out[`GIT_CONFIG_VALUE_${start + i}`] = value;
  });
  out.GIT_CONFIG_COUNT = String(start + pins.length);
  if (options.attrSource ?? gitHeldOn(env.PATH ?? "")) out.GIT_ATTR_SOURCE = EMPTY_TREE;
  out.GIT_EDITOR = "true";
  out.GIT_SEQUENCE_EDITOR = "true";
  out.GIT_PAGER = "cat";
  out.PAGER = "cat";
  if (options.readOnly) {
    out.GIT_ALLOW_PROTOCOL = "";
    out.GIT_NO_LAZY_FETCH = "1";
  }
  return out;
}

/** A name in either case, as a sandbox regex: the disk opens `.GIT/Hooks` as `.git/hooks`. */
function anyCase(name: string): string {
  return [...name].map((c) => (/[a-z]/i.test(c) ? `[${c.toLowerCase()}${c.toUpperCase()}]` : c === "." ? "\\." : c)).join("");
}

/**
 * Sandbox regexes for what a run nobody approved may not write in any
 * repository: its config (a worktree's own too), hooks, info (attributes,
 * excludes), commondir (which points git's config and hooks elsewhere),
 * submodules' and worktrees' control, and a .git file, which can point git
 * at a folder of the agent's. Planted there, a program would run on the owner's next
 * approved git command. The index, objects and refs stay writable, so
 * `git add` and `git commit` work.
 */
export const GIT_CONTROL_WRITES = [
  `/${anyCase(".git")}/(${["config", "config.worktree", "commondir", "hooks", "info", "modules", "worktrees"].map(anyCase).join("|")})(/|$)`,
  `/${anyCase(".git")}$`,
];

/** Git's global config under a home, which every child reads: HOME is the workspace root. The folder ends in a slash, as a jail's readOnly names one. */
export function gitGlobalConfig(home: string): string[] {
  return [join(home, ".gitconfig"), `${join(home, ".config", "git")}/`];
}

/** Sandbox regex for a repository's info/attributes, which a read-only run does not read. */
export const GIT_INFO_ATTRIBUTES = "/\\.git/info/attributes$";

/**
 * Why the file tools may not write or move `rel`, a workspace-relative path
 * as foldedPath gives it: anything inside a .git, a .git itself (a file
 * there could point git at a folder of the agent's), or git's global
 * config under the workspace, which is the home every child is given.
 */
export function gitControlRefusal(rel: string): string | undefined {
  const parts = rel.toLowerCase().split("/");
  const global = parts[0] === ".gitconfig" || (parts[0] === ".config" && parts[1] === "git");
  if (!parts.includes(".git") && !global) return undefined;
  return `${rel} is git's own control (config, hooks, attributes), which can name programs to run; files.* does not change it. Use git itself through shell.run, which asks the owner`;
}
