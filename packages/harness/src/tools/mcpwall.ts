import { accessSync, constants, existsSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { regexOf, secretsBesides } from "../connections/jail.js";
import { RESERVED } from "../kernel/files.js";
import { MODULES_DIR } from "../modules/workspace.js";
import { findProgram } from "../sandbox/env.js";
import { jailedProgram, kosSecretFiles, shutHomes, type JailedCommand, type JailOptions } from "../sandbox/jail.js";
import { REPO_ROOT } from "../secrets/envpath.js";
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
 * where what it fetched and its sign-in are, and never KOS's own program to
 * write, a folder that holds it named or not.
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

/** Claude's own folder and file, with its sign-in: what KOS thinks with. */
const claudes = (): string[] => [...shutHomes().flatMap((home) => [join(home, ".claude"), join(home, ".claude.json")]), ...(process.env.CLAUDE_CONFIG_DIR ? [process.env.CLAUDE_CONFIG_DIR] : [])].map(realOf);

/** Where a Mac has any path again under another name: by its volume, its inode. */
const ROUNDABOUT = /^\/(?:\.|System\/Volumes(?:\/|$))/i;

/** Whether a path is a whole home, or holds one, or holds what KOS keeps from every program or Claude's sign-in, or is in that; one by a roundabout name is not looked through. */
function tooWide(path: string): boolean {
  const real = realOf(path);
  if (process.platform === "darwin" && ROUNDABOUT.test(real)) return true;
  return shutHomes().some((home) => under(resolve(home), real) || under(realOf(home), real)) || [...kosSecretFiles(), ...claudes()].some((secret) => under(secret, real) || under(real, secret));
}

/** The folder a program's code is in: what holds the packages it is among, or the nearest above that looks like a package's top; with neither, that file alone. */
function packageOf(file: string): string {
  const among = file.split(`${sep}node_modules${sep}`);
  if (among.length > 1 && !tooWide(among[0]!)) return join(among[0]!, "node_modules");
  for (let at = dirname(file); !tooWide(at) && at !== dirname(at); at = dirname(at)) if (PACKAGE_TOP.some((name) => existsSync(join(at, name)))) return at;
  return file;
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

/** A program in a `bin`, with what is beside it there (uv by uvx, node by npx), and its libraries. */
const besideProgram = (program: string): string[] =>
  [...new Set([program, realpathSync(program)])].flatMap((path) => {
    const bin = dirname(path);
    const more = basename(bin) === "bin" ? [bin, join(bin, "..", "lib"), join(bin, "..", "pyvenv.cfg")] : [];
    return [path, ...more].filter((place) => existsSync(place) && !tooWide(place));
  });

/** Whether a path is in the workspace, by any spelling, or is reached through it: a link there is a command's to aim, and opens nothing. */
function inWorkspace(path: string, root: string): boolean {
  const at = resolve(path);
  return under(realOf(at), root) || (dirname(at) !== at && inWorkspace(dirname(at), root));
}

/** What its entry names outside the workspace: folders and files of its data, to write too, and its code, to read; each where it really is, as the jail compares names letter by letter. In KOS's program all is to read. */
function namedIn(server: McpServerConfig, root: string, program: string): { reads: string[]; writes: string[] } {
  const words = [...(server.args ?? []).map((word) => word.replace(/^--?[\w-]+=/, "")), ...Object.values(server.env ?? {}), ...(server.cwd ? [server.cwd] : [])];
  const reads: string[] = [];
  const writes: string[] = [];
  for (const word of words) {
    if (!isAbsolute(word) || !existsSync(word) || inWorkspace(word, root)) continue;
    if (tooWide(word)) throw new Error(`its entry names ${word}, which holds your home, KOS's keys or Claude's sign-in. Name a folder in it, or let it run outside the sandbox`);
    const real = realOf(word);
    if (!statSync(real).isDirectory() && runs(real)) reads.push(...besideProgram(resolve(word)), packageOf(resolve(word)));
    else (under(real, program) ? reads : writes).push(real);
  }
  return { reads, writes };
}

/** The server's program behind the wall. Throws, saying why, where it cannot run so. */
export function walledServer(server: McpServerConfig, places: ServerPlaces, options: { workspaceRoot: string; path: string; jail?: ServerJail }): JailedCommand {
  const root = realOf(options.workspaceRoot);
  const kosProgram = realOf(REPO_ROOT);
  const command = server.command!;
  const program = command.includes("/") ? resolve(server.cwd ? resolve(root, server.cwd) : places.folder, command) : findProgram(command, options.path);
  if (!program || !existsSync(program)) throw Object.assign(new Error(`${command} is not installed here`), { code: "ENOENT", syscall: `spawn ${command}`, path: command });
  const named = namedIn(server, root, kosProgram);
  const own = [places.folder, places.home, places.tmp].map(realOf);
  const kept = [...RESERVED, ".env"].map((name) => join(root, name));
  const programWritable = [root, ...named.writes].some((path) => under(kosProgram, path));
  return jailedProgram(program, server.args ?? [], {
    workspaceRoot: root,
    hidden: kept,
    // KOS's own folder is stood in for as one, where it is not there yet.
    readOnly: [...kept.map((path) => (path === join(root, ".kos") ? `${path}/` : path)), ...[SKILLS_DIR, MODULES_DIR, "node_modules"].map((name) => `${join(root, name)}/`), ...(programWritable ? secretsBesides([root], [kosProgram]) : [])],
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
