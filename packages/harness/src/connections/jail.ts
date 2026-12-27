import { existsSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

import { serverDirs, type ServerPlaces } from "../google/account.js";
import { isContained, jailedProgram, kosPorts, kosSecretFiles, shutFolders, WallUnsure } from "../sandbox/jail.js";
import { realOf } from "../secrets/vault.js";

/**
 * One account's server, jailed: the network open (it talks to its
 * provider), KOS's own ports shut but a sign-in's callback, writes only
 * inside the account's own server folders (never their own entries, so none
 * can be swapped for a link), the owner's home unreadable but for the
 * program itself, and every other secret of KOS's denied: the vault, the
 * rest of ~/.kos, the record of accounts, and every other account's folder,
 * those added after this server started included. In the container Landlock
 * holds it to its own folders, without the ports; a kernel that has none
 * leaves it to the container, and the owner is told. Where a jail cannot be
 * set up the server does not run, but on a Linux without bubblewrap, where it
 * runs without one, and the owner is told.
 */

export type JailKind = "kos" | "container" | "none";

export interface ServerRun {
  command: string;
  args: string[];
  jail: JailKind;
  problem?: string;
}

export interface ServerJailOptions {
  /** The program, found on PATH; undefined when it is not installed. */
  program: string | undefined;
  /** What to tell the owner to install when it is missing. */
  install: string;
  args: string[];
  /** The account folders' parent: no other account's folder is readable. */
  accounts: string;
  /** A sign-in's callback port left open to it; undefined shuts every KOS port. */
  port?: number;
  /** Readable beside the program: its interpreter, its own libraries. */
  reads?: string[];
  /** Who it is, in the refusal: "the Google server". */
  what: string;
  platform?: NodeJS.Platform;
  contained?: boolean;
}

/** A path as a regex matching it exactly, for the jail's rules. */
export function regexOf(path: string): string {
  return path.replace(/[.^$*+?()[\]{}|\\]/g, "\\$&");
}

/**
 * KOS's secret files with the account's own folder carved out: a secret
 * folder holding it is replaced by its other entries, level by level down
 * to the account's root, so the server reads its own folder and nothing
 * beside it.
 */
export function secretsBesides(root: string, secrets: readonly string[] = kosSecretFiles()): string[] {
  const own = resolve(root);
  const out: string[] = [];
  for (const raw of secrets) {
    const p = resolve(raw);
    if (p === own) continue;
    if (!own.startsWith(`${p}${sep}`)) {
      out.push(p);
      continue;
    }
    // Walk from the secret folder down to the root, denying every sibling on the way.
    let at = p;
    for (const part of own.slice(p.length + 1).split(sep)) {
      let names: string[] = [];
      try {
        names = readdirSync(at);
      } catch {
        names = [];
      }
      for (const name of names) if (name !== part) out.push(join(at, name));
      at = join(at, part);
    }
  }
  return [...new Set(out)];
}

export function jailedServer(places: ServerPlaces, options: ServerJailOptions): ServerRun {
  const platform = options.platform ?? process.platform;
  const contained = options.contained ?? isContained();
  const command = options.program ?? options.install;
  const refuse = (problem: string): ServerRun => {
    if (platform === "darwin" || contained) throw new Error(`${options.what} needs KOS's jail, and ${problem}`);
    return { command, args: options.args, jail: "none", problem };
  };
  const missing = `${options.install} is not installed`;
  if (!options.program) return contained ? { command, args: options.args, jail: "container", problem: missing } : refuse(missing);
  try {
    const cmd = jailedProgram(options.program, options.args, {
      workspaceRoot: realOf(places.root),
      // Every account's folder is a home of its own: unreadable but this one's, those made later too.
      homes: [...shutFolders(), realOf(options.accounts)],
      writes: serverDirs(places).map(realOf),
      // Each folder's own entry is not the server's: it may write inside, never remove the folder or put a link in its place. Landlock's writes are inside alone.
      ...(contained ? {} : { unwritable: serverDirs(places).map((d) => `^${regexOf(realOf(d))}$`) }),
      reads: [...new Set([realpathSync(options.program), ...(options.reads ?? []).filter((r) => existsSync(r)).map((r) => realpathSync(r))])],
      network: true,
      kosPorts: kosPorts().filter((p) => p !== options.port),
      secretFiles: secretsBesides(realOf(places.root)),
      platform,
      contained,
      landlock: true,
    });
    if (cmd.bare !== undefined) return { command: cmd.file, args: cmd.args, jail: "container", problem: `only the container holds it: ${cmd.bare}` };
    return { command: cmd.file, args: cmd.args, jail: "kos" };
  } catch (err) {
    if (err instanceof WallUnsure) throw err;
    return refuse(err instanceof Error ? err.message : String(err));
  }
}

/** The folder a program's install lives in, two up from its binary (bin/node, lib/node_modules): readable for its own libraries. */
export function installRoot(program: string): string {
  return dirname(dirname(realpathSync(program)));
}
