import { cpSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

import { RESERVED } from "../kernel/files.js";
import { childEnv } from "./env.js";
import { runCaptured } from "./capture.js";
import { jailedProgram, readyJail, type JailOptions } from "./jail.js";
import { resolvePath } from "../jail/resolvePath.js";
import { importsOnly, nodeTooOld } from "../skills/imports.js";
import { openTables, type TablesLimits } from "../skills/tables.js";

/** Where the jail comes from: the platform's sandbox, or the container the host runs in. Tests name it. */
export type SkillJail = Pick<JailOptions, "contained" | "platform" | "homes" | "bubblewrap">;

export interface SandboxOptions {
  /** Absolute workspace root; the entry path is jailed against it. */
  workspaceRoot: string;
  /** Workspace-relative path to the script to run, in a skill's own folder. */
  entry: string;
  /** Extra argv passed to the script. */
  args?: string[];
  /** Wall-clock cap; on expiry the child is killed and timedOut is set. */
  timeoutMs?: number;
  jail?: SkillJail;
  limits?: TablesLimits;
  /** Run as a schedule's check rather than a test (skills/check.ts). */
  check?: { last: string; tables: readonly string[]; verify: () => void };
}

export interface SandboxResult {
  /** True only when the child exited 0 and did not time out. */
  ok: boolean;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** What became of its tables, where there is something to say: nothing kept, or a copy that took long. */
  tables?: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;
/** Longest stdout or stderr kept from a skill, in characters. */
export const SKILL_MAX_OUTPUT = 100_000;

/**
 * The folder node runs from, which a jailed skill must read to start at all:
 * under the owner's home when node came from nvm, and so denied otherwise.
 */
export function nodeReads(): string[] {
  return [dirname(dirname(realpathSync(process.execPath)))];
}

/** KOS's own state, settings and database, and a .env the host may have been started beside: never read by a skill, tested or for real. */
export function unreadBySkill(root: string): string[] {
  return [...RESERVED, ".env"].map((name) => join(root, name));
}

/** A script skill, which loads what is in its own folder alone (skills/imports.ts), run to its end or its timeout in a process group of its own, output capped. */
export async function runJailedNode(
  entry: string,
  args: string[],
  run: { cwd: string; env: Record<string, string>; timeoutMs: number; jail: JailOptions },
): Promise<SandboxResult> {
  // Throws where there is no jail: such a skill is refused, never run on the host unconfined.
  const old = nodeTooOld();
  if (old) throw new Error(old);
  const command = jailedProgram(process.execPath, [...importsOnly(dirname(entry)), entry, ...args], run.jail);
  try {
    const ran = await runCaptured(command, { cwd: run.cwd, env: run.env, timeoutMs: run.timeoutMs, maxOutput: SKILL_MAX_OUTPUT });
    return { ok: ran.exitCode === 0 && !ran.timedOut, exitCode: ran.exitCode, signal: null, stdout: ran.stdout, stderr: ran.stderr, timedOut: ran.timedOut };
  } catch (err) {
    return { ok: false, exitCode: null, signal: null, stdout: "", stderr: String(err), timedOut: false };
  }
}

/**
 * Run an agent-written skill in isolation: a separate child process in the
 * jail, with no network, no reach past the sandbox (sealed), and writes
 * only to a scratch folder holding a copy of the skill and a throwaway copy
 * of the project tables (KOS_DB), the same it would have for real
 * (skills/tables.ts). Effects run dry (KOS_DRY_RUN), which the jail, not the
 * script's good manners, makes so. The database and KOS's own files are not
 * even readable. With no jail on this machine it is refused: the throw says
 * how to get one.
 *
 * A schedule's check runs the same, with three differences: the network is
 * open, as for a promoted skill's run; so of the workspace it reads its own
 * folder's copy and nothing else; and its tables are only those its code
 * named when the owner said yes to it. What it said last time is in the file
 * KOS_CHECK names.
 */
export async function runSandbox(options: SandboxOptions): Promise<SandboxResult> {
  const entryAbs = resolvePath(options.workspaceRoot, options.entry);
  const skillDir = dirname(entryAbs);
  if (relative(options.workspaceRoot, skillDir) === "") throw new Error("a skill runs from its own folder, not the workspace root");
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  await readyJail(options.jail);
  const tables = await openTables(options.workspaceRoot, skillDir, entryAbs, options.check ? { only: options.check.tables } : "test", options.limits);
  const tmp = tables.folder;
  const copy = join(tmp, "skill");

  try {
    const scratch = join(tmp, "tmp");
    mkdirSync(scratch);
    // A scratch copy, so whatever the skill writes beside itself is thrown away with it.
    cpSync(skillDir, copy, { recursive: true, verbatimSymlinks: true });
    const last = join(tmp, "last.json");
    if (options.check) writeFileSync(last, options.check.last);
    options.check?.verify();
    const ran = await runJailedNode(join(copy, basename(entryAbs)), options.args ?? [], {
      cwd: copy,
      // An allow-list, not the host's environment: see childEnv.
      env: childEnv({ home: tmp, tmp: scratch }, { ...(options.check ? { KOS_CHECK: last } : { KOS_SANDBOX: "1", KOS_DRY_RUN: "1" }), KOS_DB: tables.db }),
      timeoutMs,
      jail: {
        workspaceRoot: options.workspaceRoot,
        writes: [tmp],
        hidden: options.check ? [options.workspaceRoot] : unreadBySkill(options.workspaceRoot),
        reads: nodeReads(),
        network: options.check !== undefined,
        sealed: true,
        // Names are resolved for a check alone: under test a lookup would be a way out.
        ...(options.check ? { services: ["com.apple.dnssd.service"] } : {}),
        landlock: true,
        ...options.jail,
      },
    });
    // What a real run could not keep fails here first.
    if (!options.check && ran.ok && tables.wrote()) {
      try {
        await tables.judge();
      } catch (err) {
        return { ...ran, ok: false, tables: `Run for real, nothing would be kept: ${err instanceof Error ? err.message : String(err)}` };
      }
    }
    return ran;
  } finally {
    tables.close();
  }
}
