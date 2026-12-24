import { execFile } from "node:child_process";
import { accessSync, closeSync, constants, openSync, readFileSync, readSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";

import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { ClaudeCodeStatus } from "@kos/shared";

import { isContained } from "../sandbox/jail.js";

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

/** A version's three numbers, each of a length a version has: nothing longer of a program's or a file's words is kept. */
const VERSION = /\d{1,6}\.\d{1,6}\.\d{1,6}/;

/**
 * What puts the shared copy right, on the host and never by KOS, which does
 * not ship or run the host's install script: not every host has one.
 */
function remedy(path: string): string {
  return `Put Claude Code there on the host, in the folder mounted at ${dirname(path)}; if this host has it, run \`sudo ${dirname(path)}/install.sh\`.`;
}

/**
 * Why no Claude Code can be run; undefined when one can. `contained` is
 * whether this is the container, whose image holds no copy: there, no path
 * is no program, not the SDK's own.
 */
function unrunnable(path: string | undefined, contained: boolean): string | undefined {
  if (path === undefined) return contained ? "KOS_CLAUDE_BIN is not set, and the image holds no Claude Code of its own: set it to the host's shared copy (docs/vm.md, Claude Code)." : undefined;
  // Never a name looked up from wherever the host was started: a file of that name there would run with the login.
  if (!isAbsolute(path)) return "KOS_CLAUDE_BIN is not an absolute path.";
  try {
    if (!statSync(path).isFile()) return `The host's shared copy at ${path} is not a file. ${remedy(path)}`;
    accessSync(path, constants.X_OK);
    return undefined;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EACCES" ? `The host's shared copy at ${path} is not executable by KOS. ${remedy(path)}` : `The host's shared copy is missing at ${path}. ${remedy(path)}`;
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
export function claudeProgram(source: NodeJS.ProcessEnv = process.env, contained: boolean = isContained()): ClaudeProgram {
  const path = sharedClaudeBin(source);
  const why = unrunnable(path, contained);
  if (why) throw new Error(`Claude Code is unavailable. ${why}`);
  if (!path) return { options: {}, env: {} };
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
  const parts = (v: string): number[] | undefined => /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})/.exec(v)?.slice(1).map(Number);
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
    execFile(path, ["--version"], { timeout: 30_000, maxBuffer: 4096, env: { ...NO_SELF_UPDATE } }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });

/** Which copy runs, its version, and why not when it cannot. Never rejects. */
export async function probeClaudeCode(
  source: NodeJS.ProcessEnv = process.env,
  read: VersionReader = runVersion,
  tested: string | undefined = testedVersion(),
  contained: boolean = isContained(),
): Promise<ClaudeCodeStatus> {
  const path = sharedClaudeBin(source);
  const why = unrunnable(path, contained);
  if (why) return { source: "shared", ...(path ? { path } : {}), unavailable: why };
  if (!path) return { source: "bundled", ...(tested ? { version: tested } : {}) };
  let said: string;
  try {
    said = await read(path);
  } catch (err) {
    // A copy built for another libc or machine is there and executable, and still does not start.
    return { source: "shared", path, unavailable: `The host's shared copy at ${path} did not run (${(err instanceof Error ? err.message : String(err)).split("\n")[0]!.slice(0, 200)}).` };
  }
  const version = VERSION.exec(said)?.[0];
  if (!version) return { source: "shared", path, unavailable: `The host's shared copy at ${path} did not say its version.` };
  const warnings: string[] = [];
  if (tested !== undefined && olderThan(version, tested)) warnings.push(`Claude Code ${version} is older than ${tested}, which this KOS was tested with: update the host's copy. If this host has it, run \`sudo ${dirname(path)}/install.sh\`.`);
  // The program's own answer stands. The file beside it disagreeing means the folder is mid-update, or was changed by hand.
  const recorded = recordedVersion(path);
  if (recorded !== undefined && recorded !== version) warnings.push(`${versionFile(path)} says ${recorded}, the program says ${version}: the host's folder is mid-update or was changed by hand.`);
  return { source: "shared", path, version, ...(warnings.length ? { warning: warnings.join(" ") } : {}) };
}

/** Where the host's install script writes the version it installed, beside the program. */
function versionFile(path: string): string {
  return join(dirname(path), "VERSION");
}

/** The version that file names; undefined when there is none, or none in its first bytes. A regular file only: anything else there is not read. */
function recordedVersion(path: string): string | undefined {
  try {
    const file = versionFile(path);
    if (!statSync(file).isFile()) return undefined;
    const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const head = Buffer.alloc(64);
      return VERSION.exec(head.toString("utf8", 0, readSync(fd, head, 0, head.length, 0)))?.[0];
    } finally {
      closeSync(fd);
    }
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

/** How soon a copy that could not be run is tried again, the file unchanged: one failed start is not left standing. */
const RETRY_MS = 60_000;

/**
 * The status as last read. Each call checks the files and reads again when
 * the shared copy changed (it is updated on the host while KOS runs, and a
 * missing one is put right there), or when the last reading could not run it
 * and a minute has passed. The host calls it on each status and on a timer.
 * `changed` hears a reading that differs from the one before. Undefined
 * until the first is back.
 */
export function watchClaudeCode(
  changed: (status: ClaudeCodeStatus) => void,
  source: NodeJS.ProcessEnv = process.env,
  probe: (source: NodeJS.ProcessEnv) => Promise<ClaudeCodeStatus> = probeClaudeCode,
  now: () => number = Date.now,
): () => ClaudeCodeStatus | undefined {
  let status: ClaudeCodeStatus | undefined;
  let mark: string | undefined;
  let readAt = 0;
  let reading = false;
  let failed = false;
  return () => {
    const seen = fileMark(sharedClaudeBin(source));
    const retry = (failed || status?.unavailable !== undefined) && now() - readAt >= RETRY_MS;
    if ((seen !== mark || retry) && !reading) {
      reading = true;
      mark = seen;
      readAt = now();
      void probe(source)
        .then((read) => {
          failed = false;
          const differs = JSON.stringify(read) !== JSON.stringify(status);
          status = read;
          if (differs) changed(read);
        })
        // A probe or a listener that throws leaves the last reading, to be read again in a minute.
        .catch(() => (failed = true))
        .finally(() => (reading = false));
    }
    return status;
  };
}
