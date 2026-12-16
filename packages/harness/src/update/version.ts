import { execFileSync } from "node:child_process";

/**
 * The commit this KOS was built from (docs/configuration.md, Version).
 *
 * In the container it is baked into the image at build (the Dockerfile's
 * KOS_VERSION_* build arguments, from kosc), since the image holds no .git.
 * On a Mac, which runs from its checkout, it is read from that checkout once
 * at start: what was checked out when the host started, which a rebuild
 * without a restart does not change.
 */
export interface KosVersion {
  sha: string;
  short: string;
  /** The commit's date, ISO 8601; null when it is not known. */
  date: string | null;
  /** The branch it was built on; null when built from a tag or commit. */
  branch: string | null;
  /** The repository on GitHub, as https://github.com/<owner>/<repo>, for links to a commit; null for any other. */
  repo: string | null;
}

const SHA = /^[0-9a-f]{40}$/;
const BRANCH = /^[A-Za-z0-9._/-]{1,100}$/;

/** A GitHub repository's web address from a remote's URL, https or ssh; null for anything else. */
export function githubRepo(url: string | undefined): string | null {
  const m = /^(?:https:\/\/github\.com\/|git@github\.com:)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(url?.trim() ?? "");
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

function versionOf(sha: string | undefined, date: string | undefined, branch: string | undefined, repo: string | undefined): KosVersion | null {
  const commit = sha?.trim().toLowerCase() ?? "";
  if (!SHA.test(commit)) return null;
  const when = date?.trim() ?? "";
  const name = branch?.trim() ?? "";
  return {
    sha: commit,
    short: commit.slice(0, 7),
    date: when && Number.isFinite(Date.parse(when)) ? new Date(Date.parse(when)).toISOString() : null,
    branch: BRANCH.test(name) && !name.includes("..") ? name : null,
    repo: githubRepo(repo),
  };
}

/** The version the image was built with, from its environment. */
export function versionFromEnv(env: NodeJS.ProcessEnv): KosVersion | null {
  return versionOf(env.KOS_VERSION_SHA, env.KOS_VERSION_DATE, env.KOS_VERSION_BRANCH, env.KOS_VERSION_REPO);
}

export type GitRunner = (dir: string, args: string[]) => string | undefined;

const runGit: GitRunner = (dir, args) => {
  try {
    return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 5_000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
};

/** The version of a checkout: its HEAD, that commit's date, its branch and its origin. */
export function versionFromCheckout(dir: string, git: GitRunner = runGit): KosVersion | null {
  const sha = git(dir, ["rev-parse", "-q", "--verify", "HEAD"]);
  if (!sha) return null;
  return versionOf(sha, git(dir, ["log", "-1", "--format=%cI"]), git(dir, ["symbolic-ref", "-q", "--short", "HEAD"]), git(dir, ["remote", "get-url", "origin"]));
}

/** The image's version when it has one, else the checkout's when KOS runs from one; null when neither says. */
export function readVersion(env: NodeJS.ProcessEnv, checkout: string | undefined, git: GitRunner = runGit): KosVersion | null {
  return versionFromEnv(env) ?? (checkout ? versionFromCheckout(checkout, git) : null);
}
