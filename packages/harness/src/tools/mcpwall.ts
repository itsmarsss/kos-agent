import { accessSync, constants, existsSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { regexOf, secretsBesides } from "../connections/jail.js";
import { RESERVED } from "../kernel/files.js";
import { MODULES_DIR } from "../modules/workspace.js";
import { findProgram } from "../sandbox/env.js";
import { jailedProgram, kosSecretFiles, shutHomes, type JailedCommand, type JailOptions } from "../sandbox/jail.js";
import { realOf } from "../secrets/vault.js";
import { SKILLS_DIR } from "../skills/manifest.js";
import type { McpServerConfig } from "./mcp.js";
import type { ServerPlaces } from "./mcpfolder.js";

/**
 * What a server of mcp.json started from a command may touch, on a Mac, in
 * the container and under bubblewrap: the workspace as a module may (never
 * KOS's own files, a .env, skills, modules or node_modules to write), its
 * own folders, and what its entry names, as the owner's yes was to that
 * entry. The network is open. Never ~/.kos, nor another server's folders,
 * where what it fetched and its sign-in are.
 *
 * One that needs more runs outside, on the owner's word alone (`outside` in
 * its entry, part of what they approve); where there is no jail to be had
 * it does not start.
 */

/** Where the jail comes from; a test names it. */
export type ServerJail = Pick<JailOptions, "contained" | "platform" | "bubblewrap">;

const under = (path: string, root: string): boolean => {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

const CODE = /\.(?:[cm]?[jt]sx?|pyz?|rb|php|pl|sh|jar|wasm)$/i;
/** What a program's own folder holds at its top. */
const PACKAGE_TOP = ["package.json", "pyproject.toml", "setup.py", "requirements.txt", ".venv", ".git", "Cargo.toml", "go.mod"];

/** Whether a path is a whole home, or holds one, or holds what KOS keeps from every program, or is in that. */
function tooWide(path: string): boolean {
  const real = realOf(path);
  return shutHomes().some((home) => under(resolve(home), real) || under(realOf(home), real)) || kosSecretFiles().some((secret) => under(secret, real) || under(real, secret));
}

/** The folder a program's code is in: the nearest above that looks like a package's top, else the file's own. */
function packageOf(file: string): string {
  const own = dirname(file);
  for (let at = own; !tooWide(at) && at !== dirname(at); at = dirname(at)) if (PACKAGE_TOP.some((name) => existsSync(join(at, name)))) return at;
  return tooWide(own) ? file : own;
}

function runs(file: string): boolean {
  if (CODE.test(file)) return true;
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** A program's folder, with what is beside it there (uv by uvx, node by npx), and its libraries. */
const besideProgram = (program: string): string[] =>
  [...new Set([program, realpathSync(program)])].flatMap((path) => {
    const bin = dirname(path);
    const more = basename(bin) === "bin" ? [join(bin, "..", "lib"), join(bin, "..", "pyvenv.cfg")] : [];
    return [bin, ...more].filter((place) => existsSync(place) && !tooWide(place));
  });

/** What its entry names outside the workspace: folders and files of its data, to write too, and its code, to read. */
function namedIn(server: McpServerConfig, workspaceRoot: string): { reads: string[]; writes: string[] } {
  const words = [...(server.args ?? []).map((word) => word.replace(/^--?[\w-]+=/, "")), ...Object.values(server.env ?? {}), ...(server.cwd ? [server.cwd] : [])];
  const reads: string[] = [];
  const writes: string[] = [];
  for (const word of words) {
    if (!isAbsolute(word) || !existsSync(word) || under(resolve(word), workspaceRoot)) continue;
    if (tooWide(word)) throw new Error(`its entry names ${word}, which holds your home or KOS's keys. Name a folder in it, or let it run outside the sandbox`);
    if (statSync(word).isDirectory()) writes.push(word);
    else if (runs(word)) reads.push(...besideProgram(word), packageOf(word));
    else writes.push(word);
  }
  return { reads, writes };
}

/** The server's program behind the wall. Throws, saying why, where it cannot run so. */
export function walledServer(server: McpServerConfig, places: ServerPlaces, options: { workspaceRoot: string; path: string; jail?: ServerJail }): JailedCommand {
  const root = options.workspaceRoot;
  const command = server.command!;
  const program = command.includes("/") ? resolve(server.cwd ? resolve(root, server.cwd) : places.folder, command) : findProgram(command, options.path);
  if (!program || !existsSync(program)) throw Object.assign(new Error(`${command} is not installed here`), { code: "ENOENT", syscall: `spawn ${command}`, path: command });
  const named = namedIn(server, root);
  const own = [places.folder, places.home, places.tmp].map(realOf);
  const kept = [...RESERVED, ".env"].map((name) => join(root, name));
  return jailedProgram(program, server.args ?? [], {
    workspaceRoot: root,
    hidden: kept,
    // KOS's own folder is stood in for as one, where it is not there yet.
    readOnly: [...kept.map((path) => (path === join(root, ".kos") ? `${path}/` : path)), ...[SKILLS_DIR, MODULES_DIR, "node_modules"].map((name) => `${join(root, name)}/`)],
    writableWithin: [...own, ...named.writes],
    // Its own folders' entries are not its to swap for a link; elsewhere the jail holds that without a word.
    ...((options.jail?.platform ?? process.platform) !== "darwin" ? {} : { unwritable: own.map((path) => `^${regexOf(path)}$`) }),
    reads: [...new Set([...own, realOf(places.git), ...besideProgram(program), packageOf(realpathSync(program)), ...named.reads, ...named.writes])],
    secretFiles: secretsBesides([...own, realOf(places.git)]),
    network: true,
    landlock: true,
    ...options.jail,
  });
}
