import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { RESERVED } from "../kernel/files.js";
import { childEnv } from "../sandbox/env.js";
import { GIT_CONTROL_WRITES, gitGlobalConfig } from "../sandbox/githold.js";
import { readyJail } from "../sandbox/jail.js";
import { nodeReads, runJailedNode, unreadBySkill, type SandboxResult, type SkillJail } from "../sandbox/runner.js";
import { resolvePath } from "../jail/resolvePath.js";
import { inSkillTurn, inTurnOf, LONG_COPY_MS, openTables, type TablesLimits } from "./tables.js";

/** For one whose code has the database's own name. */
const SHUT_DATABASE = "KOS's database is shut to a skill: open the file process.env.KOS_DB names, its copy of the project tables.";

/**
 * Run a promoted skill for real: with effects unmocked, and still jailed.
 * It writes the workspace and its own copy of the project tables
 * (skills/tables.ts), and nothing else: not a repository's config or hooks,
 * not the git config every child reads; it reads none of the owner's home,
 * a .env, KOS's keys, settings or database, and, but in the container,
 * never reaches KOS's own ports. The network is open, as the owner's yes
 * to the code was a yes to what it does. With no jail on this machine it is
 * refused.
 *
 * What it changed in its tables goes back in one transaction when it exits
 * 0, before this returns; ended any other way, nothing does. Changes that
 * cannot go back throw. The time limit is the program's own: waiting for an
 * earlier skill on the same tables, and the copy, are not counted.
 *
 * It runs unasked only on that yes, to the files as they were (see
 * skillHash): the most dangerous thing KOS does, which is why the jail
 * holds even then.
 */
export async function runSkillLive(options: {
  workspaceRoot: string;
  entry: string;
  args?: string[];
  timeoutMs?: number;
  jail?: SkillJail;
  /** Throws to refuse the run, checked at the last moment before the program starts: the files still being the ones judged. */
  verify?: () => void;
  limits?: TablesLimits;
}): Promise<SandboxResult> {
  const root = options.workspaceRoot;
  const entryAbs = resolvePath(root, options.entry);
  await readyJail(options.jail);
  const run = (): Promise<SandboxResult> => runInTurn(options, entryAbs);
  // A call of skills.run came with its turn (tools/skills.ts); any other waits for it here.
  return inTurnOf(dirname(entryAbs)) ? run() : inSkillTurn(root, dirname(entryAbs), entryAbs, run, options.limits?.mostWaitMs);
}

async function runInTurn(options: Parameters<typeof runSkillLive>[0], entryAbs: string): Promise<SandboxResult> {
  const root = options.workspaceRoot;
  const tables = await openTables(root, dirname(entryAbs), entryAbs, "run", options.limits);
  try {
    const tmp = join(tables.folder, "tmp");
    mkdirSync(tmp);
    options.verify?.();
    const ran = await runJailedNode(entryAbs, options.args ?? [], {
      cwd: root,
      // An allow-list, not the host's environment: see childEnv.
      env: childEnv({ home: root, tmp }, { KOS_DB: tables.db }),
      timeoutMs: options.timeoutMs ?? 30_000,
      jail: {
        workspaceRoot: root,
        hidden: unreadBySkill(root),
        readOnly: [...[...RESERVED].map((name) => join(root, name)), join(root, ".env"), ...gitGlobalConfig(root)],
        writableWithin: [tables.folder],
        unwritable: GIT_CONTROL_WRITES,
        reads: [...nodeReads(), tables.folder],
        landlock: true,
        ...options.jail,
      },
    });
    const long = tables.copied.ms > (options.limits?.longCopyMs ?? LONG_COPY_MS) ? `Copying its tables (${Math.round(tables.copied.bytes / 1e6)} MB) took ${Math.round(tables.copied.ms / 1000)} s.` : undefined;
    const wrote = tables.wrote();
    if (ran.ok && wrote) {
      try {
        await tables.land();
      } catch (err) {
        throw new Error(`the skill ended well, but nothing it wrote to its tables was kept: ${err instanceof Error ? err.message : String(err)}. What it did elsewhere stands`);
      }
    }
    const said = [...(wrote && !ran.ok ? ["Nothing it wrote to its tables was kept, as it did not end well."] : []), ...(!ran.ok && tables.byPath ? [SHUT_DATABASE] : []), ...(long ? [long] : [])].join(" ");
    return said ? { ...ran, tables: said } : ran;
  } finally {
    tables.close();
  }
}
