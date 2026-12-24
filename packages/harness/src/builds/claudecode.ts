import { execFile } from "node:child_process";
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { ClaudeCodeStatus } from "@kos/shared";

/*
 * Which Claude Code the SDK engine and builds run.
 *
 * The Agent SDK brings its own copy, and runs it unless told otherwise: on a
 * Mac checkout that is the one used. `KOS_CLAUDE_BIN` names another: in the
 * container the image holds no copy, and the variable points at the host's
 * shared one, mounted read-only (docs/vm.md, Claude Code). That copy is
 * updated on the host, so its version is whatever the host has, read here
 * rather than pinned by the lockfile. Nothing falls back from one copy to
 * the other: a shared copy that cannot be run is said, with the reason.
 */

/** The copy `KOS_CLAUDE_BIN` names; undefined to run the Agent SDK's own. */
export function sharedClaudeBin(source: NodeJS.ProcessEnv = process.env): string | undefined {
  return source.KOS_CLAUDE_BIN?.trim() || undefined;
}

/** The copy is read-only and updated on the host: it must not try to update itself. */
const NO_SELF_UPDATE = { DISABLE_AUTOUPDATER: "1", DISABLE_UPDATES: "1" } as const;

/** What puts the shared copy right: the host's own install script, never anything KOS runs. */
const INSTALL = "sudo /opt/claude-code/install.sh on the host (in the folder KOS_HOST_CLAUDE names, when it names one)";

/** Why the shared copy cannot be run; undefined when it can. */
function unrunnable(path: string): string | undefined {
  const fix = `The host's Claude Code folder is not mounted or holds no copy: run ${INSTALL}.`;
  try {
    if (!statSync(path).isFile()) return `${path} is not a file. ${fix}`;
    accessSync(path, constants.X_OK);
    return undefined;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EACCES" ? `${path} is not executable by KOS: run ${INSTALL}.` : `${path} is missing. ${fix}`;
  }
}

/** What a query is given so that it runs the right copy: SDK options, and the copy's environment. */
export interface ClaudeProgram {
  options: Pick<Options, "pathToClaudeCodeExecutable" | "settingsDelivery">;
  env: Record<string, string>;
}

/**
 * The program for a query. Nothing when the SDK's own copy runs. Throws,
 * with the reason, when the shared copy cannot be run.
 *
 * `settingsDelivery` is said outright: the SDK's default for a copy it did
 * not bring is the same `--settings` flag, with a deprecation warning; the
 * settings KOS passes hold no secret.
 */
export function claudeProgram(source: NodeJS.ProcessEnv = process.env): ClaudeProgram {
  const path = sharedClaudeBin(source);
  if (!path) return { options: {}, env: {} };
  const why = unrunnable(path);
  if (why) throw new Error(`Claude Code is unavailable: ${why}`);
  return { options: { pathToClaudeCodeExecutable: path, settingsDelivery: "argv" }, env: { ...NO_SELF_UPDATE } };
}

/** The Claude Code version the installed Agent SDK brings and was tested with, from its package. */
export function testedVersion(): string | undefined {
  try {
    const sdk = createRequire(import.meta.url).resolve("@anthropic-ai/claude-agent-sdk");
    const pkg = JSON.parse(readFileSync(join(dirname(sdk), "package.json"), "utf8")) as { claudeCodeVersion?: unknown };
    return typeof pkg.claudeCodeVersion === "string" ? pkg.claudeCodeVersion : undefined;
  } catch {
    return undefined;
  }
}

/** Whether version `a` is older than `b`, by their numbers; false when either has none. */
export function olderThan(a: string, b: string): boolean {
  const parts = (v: string): number[] | undefined => /^(\d+)\.(\d+)\.(\d+)/.exec(v)?.slice(1).map(Number);
  const x = parts(a);
  const y = parts(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i]! < y[i]!;
  return false;
}

/** What `claude --version` prints, for the copy at a path. */
export type VersionReader = (path: string) => Promise<string>;

const runVersion: VersionReader = (path) =>
  new Promise((resolve, reject) => {
    // Nothing of KOS's environment: the version needs none of it.
    execFile(path, ["--version"], { timeout: 30_000, env: { ...NO_SELF_UPDATE } }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });

/** Which copy runs, its version, and why not when it cannot. Never rejects. */
export async function probeClaudeCode(source: NodeJS.ProcessEnv = process.env, read: VersionReader = runVersion, tested: string | undefined = testedVersion()): Promise<ClaudeCodeStatus> {
  const path = sharedClaudeBin(source);
  if (!path) return { source: "bundled", ...(tested ? { version: tested } : {}) };
  const why = unrunnable(path);
  if (why) return { source: "shared", path, unavailable: why };
  let said: string;
  try {
    said = await read(path);
  } catch (err) {
    // A copy built for another libc or machine is there and executable, and still does not start.
    return { source: "shared", path, unavailable: `${path} did not run (${(err instanceof Error ? err.message : String(err)).split("\n")[0]}).` };
  }
  const version = /\d+\.\d+\.\d+/.exec(said)?.[0];
  if (!version) return { source: "shared", path, unavailable: `${path} did not say its version.` };
  const warnings: string[] = [];
  if (tested !== undefined && olderThan(version, tested)) warnings.push(`Claude Code ${version} is older than ${tested}, which this KOS was tested with: run ${INSTALL}.`);
  // The program's own answer stands. The file beside it disagreeing means the folder is mid-update, or was changed by hand.
  const recorded = recordedVersion(path);
  if (recorded !== undefined && recorded !== version) warnings.push(`${versionFile(path)} says ${recorded}, the program says ${version}: the host's folder is mid-update or was changed by hand.`);
  return { source: "shared", path, version, ...(warnings.length ? { warning: warnings.join(" ") } : {}) };
}

/** Where the host's install script writes the version it installed, beside the program. */
function versionFile(path: string): string {
  return join(dirname(path), "VERSION");
}

/** The version that file names; undefined when there is none, or none in it. */
function recordedVersion(path: string): string | undefined {
  try {
    return /\d+\.\d+\.\d+/.exec(readFileSync(versionFile(path), "utf8"))?.[0];
  } catch {
    return undefined;
  }
}

/** The program and the version file as they stand: a copy swapped in on the host is another file. */
function fileMark(path: string | undefined): string {
  if (!path) return "bundled";
  const mark = (file: string): string => {
    try {
      const s = statSync(file);
      return `${s.ino}:${s.size}:${s.mtimeMs}`;
    } catch {
      return "missing";
    }
  };
  return `${mark(path)} ${mark(versionFile(path))}`;
}

/**
 * The status as last read, read again when the shared copy changes: it is
 * updated on the host while KOS runs, and a missing one is put right there.
 * `changed` hears each reading. Undefined until the first is back.
 */
export function watchClaudeCode(changed: (status: ClaudeCodeStatus) => void, source: NodeJS.ProcessEnv = process.env, probe: (source: NodeJS.ProcessEnv) => Promise<ClaudeCodeStatus> = probeClaudeCode): () => ClaudeCodeStatus | undefined {
  let status: ClaudeCodeStatus | undefined;
  let mark: string | undefined;
  let reading = false;
  return () => {
    const now = fileMark(sharedClaudeBin(source));
    if (now !== mark && !reading) {
      reading = true;
      mark = now;
      void probe(source).then((read) => {
        reading = false;
        status = read;
        changed(read);
      });
    }
    return status;
  };
}
