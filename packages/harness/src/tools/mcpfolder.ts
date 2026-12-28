import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import { gitRunEnv } from "../sandbox/gitrun.js";
import { realOf } from "../secrets/vault.js";
import { writeAtomic } from "../secrets/vaultfs.js";
import type { McpServerConfig } from "./mcp.js";

/**
 * Where a server of mcp.json starts. What starts it can take a program or
 * settings from the folder it is started in, before it asks anyone else:
 * npx a package.json's `bin`, `python -m` a module. The workspace's top is
 * anyone's to write, so a server starts in a folder of KOS's own, unless its
 * entry, which the owner approved, names one with `cwd`. What the server
 * writes there stays, but for what the next start would read: its tools
 * take names from a model.
 */

/** A file's name with an ending, which `pkg@1.2.3` and `pkg==1.2` have not. */
const FILE = /^[^@=]*\.[a-z]\w*$/i;

/** What a start reads that is neither a dot-name nor code by its name: npm's, pnpm's, bun's, deno's, uv's, bundler's and docker's. */
const READ_AT_START = new Set(["package.json", "package.json5", "package.yaml", "package-lock.json", "npm-shrinkwrap.json", "node_modules", "pnpm-workspace.yaml", "bunfig.toml", "tsconfig.json", "jsconfig.json", "deno.json", "deno.jsonc", "pyproject.toml", "uv.toml", "gemfile", "compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"]);
/** The dot-names npm, yarn, pnpm, bun, uv, git, tool choosers and programs that read `.env` take. A server's own stay: `.auth` can be its login. */
const DOT_READ = /^\.(?:env(?:\..*)?|corepack\.env|.*rc|pnp(?:\..*)?|pnpmfile\..*|yarn|venv|git|gitconfig|mise(?:\..*)?|tool-versions|prototools|cargo|bundle|(?:node|python|ruby)-versions?)$/;
const CODE = /^mise\..*toml$|\.(?:[cm]?[jt]sx?|py[a-z]?|so|dylib|node|wasm|rb|p[lm]|php|lua|sh|bash|zsh|fish)$|\.config\.[^.]+$|rc\.[^.]+$/;
/** With none, npm looks for one in the folders above, up to the owner's home. */
const PACKAGE = '{"private":true}';

/** One for each server of each workspace, which a name of any kind makes a plain folder name of. */
function folderBy(name: string, root: string): string {
  const id = createHash("sha256").update(JSON.stringify([root, name])).digest("hex").slice(0, 10);
  return join(homedir(), ".kos", "server-folders", `${name.replace(/[^\w-]/g, "_").slice(0, 40)}-${id}`);
}

const ownFolder = (name: string, workspaceRoot: string): string => folderBy(name, realOf(workspaceRoot));

/** The folders of KOS's own a server has: where it starts, its home with all it fetches and signs in with, its temp, and the git KOS makes for git's server. */
export interface ServerPlaces {
  folder: string;
  home: string;
  tmp: string;
  git: string;
}

export function serverPlaces(name: string, workspaceRoot: string): ServerPlaces {
  const folder = ownFolder(name, workspaceRoot);
  return { folder, home: `${folder}-home`, tmp: `${folder}-tmp`, git: `${folder}-git` };
}

const isFolder = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

/** The one copy kept of what a server had before its command changed, or it left mcp.json; what goes to it, while it is gathered; and one on its way back. Each says in `for` what entry it was made for. */
const earlierOf = (folder: string): string => `${folder}-was`;
const gatheredOf = (folder: string): string => `${folder}-next`;
const returningOf = (folder: string): string => `${folder}-back`;

/** Where that copy is, for the server's row; nothing where there is none. */
export const earlierCopy = ({ folder }: Pick<ServerPlaces, "folder">): string | undefined => (isFolder(earlierOf(folder)) ? earlierOf(folder) : undefined);

const remove = (path: string): void => rmSync(path, { recursive: true, force: true, maxRetries: 3 });

function entryOf(copy: string): string | undefined {
  try {
    return readFileSync(join(copy, "for"), "utf8");
  } catch {
    return undefined;
  }
}

/** What a server's folders were made for, beside them: its command and arguments, hashed, or nothing once they were put aside; the workspace, which no name of a folder says; and when mcp.json was first seen without it. */
interface MadeFor {
  entry: string;
  root: string;
  gone?: number;
}

function madeFor(folder: string): MadeFor | undefined {
  try {
    const made = JSON.parse(readFileSync(`${folder}-for`, "utf8")) as Partial<MadeFor> | null;
    return typeof made?.entry === "string" && typeof made.root === "string" ? { entry: made.entry, root: made.root, ...(typeof made.gone === "number" ? { gone: made.gone } : {}) } : undefined;
  } catch {
    return undefined;
  }
}

const noteFor = (folder: string, made: MadeFor): void => writeAtomic(`${folder}-for`, JSON.stringify(made), dirname(folder));

type Kept = Pick<ServerPlaces, "folder" | "home">;

/** Moves what it has to where the copy is gathered: a sign-in or data may be in its home or in the folder it starts in. */
function gather({ folder, home }: Kept, entry: string): void {
  const next = gatheredOf(folder);
  const had = [home, folder].filter((path) => isFolder(path) && readdirSync(path).some((name) => name !== "package.json"));
  if (!had.length && !isFolder(next)) return;
  folderAt(next);
  writeFileSync(join(next, "for"), entry, { mode: 0o600 });
  for (const path of had) renameSync(path, join(next, path === home ? "home" : "folder"));
}

/** What was gathered takes the place of the last copy; the rest of it goes along, where a crash cut the gathering short. */
function settle(places: Kept): void {
  const { folder } = places;
  const next = gatheredOf(folder);
  if (!isFolder(next)) return;
  const made = madeFor(folder);
  if (made?.entry && made.entry === (entryOf(next) ?? made.entry)) {
    gather(places, made.entry);
    noteFor(folder, { ...made, entry: "" });
  }
  remove(earlierOf(folder));
  renameSync(next, earlierOf(folder));
}

/** Puts what it has aside as the one earlier copy. */
function keepEarlier(places: Kept, made: MadeFor): void {
  gather(places, made.entry);
  noteFor(places.folder, { ...made, entry: "" });
  settle(places);
}

/** Puts the copy made for this entry back in its place, once what was there is aside. */
function bringBack({ folder, home }: Kept, entry: string): void {
  const [was, back] = [earlierOf(folder), returningOf(folder)];
  const copy = [back, was].find((path) => entryOf(path) === entry);
  if (copy) {
    for (const [part, to] of [["home", home], ["folder", folder]] as const) {
      if (!isFolder(join(copy, part))) continue;
      remove(to);
      renameSync(join(copy, part), to);
    }
    remove(copy);
  }
  if (!isFolder(back)) return;
  if (isFolder(was)) remove(back);
  else renameSync(back, was);
}

/** Ends what a crash cut short, before anything else is done with its folders. */
function finish(places: Kept): void {
  settle(places);
  const live = madeFor(places.folder)?.entry;
  if (live) bringBack(places, live);
}

/**
 * Its home, kept from one start to the next, and its temp, which is not.
 * What it fetched and signed in with is for the program the owner approved:
 * another command, or other arguments, starts with none of it, and it is
 * kept aside, as the one earlier copy. The entry put back as it was has it
 * again, and what was made meanwhile is the copy.
 */
export function readyPlaces(places: ServerPlaces, server: Pick<McpServerConfig, "command" | "args">, workspaceRoot: string): void {
  const { folder, home, tmp } = places;
  const entry = createHash("sha256").update(JSON.stringify([server.command, server.args ?? []])).digest("hex");
  folderAt(dirname(folder));
  finish(places);
  const made = madeFor(folder);
  if (made?.entry !== entry) {
    if (entryOf(earlierOf(folder)) === entry && !isFolder(returningOf(folder))) renameSync(earlierOf(folder), returningOf(folder));
    // One from before KOS kept this has its sign-in in the folder it starts in: that program is the approved one.
    if (made?.entry) keepEarlier(places, made);
    noteFor(folder, { entry, root: realOf(workspaceRoot) });
  }
  bringBack(places, entry);
  remove(tmp);
  for (const path of [folder, home, tmp]) folderAt(path);
  const own = join(folder, "package.json");
  if (!lstatSync(own, { throwIfNoEntry: false })) writeFileSync(own, PACKAGE);
}

/** How long the copy of a server that left mcp.json is kept, for a file put back or an edit undone. */
const KEPT_MS = 7 * 24 * 60 * 60_000;

/** Moves a server's folders named by the workspace as it was spelled, before KOS went by where that really is, to their name now; not over any there. */
function rename(name: string, workspaceRoot: string): void {
  const [was, now] = [folderBy(name, workspaceRoot), ownFolder(name, workspaceRoot)];
  if (was === now || !isFolder(was) || lstatSync(now, { throwIfNoEntry: false })) return;
  for (const part of ["-git", "-aside", ""]) if (isFolder(was + part)) renameSync(was + part, now + part);
}

/**
 * As KOS starts, the folders of servers mcp.json no longer has, as a file
 * edited by hand leaves them: what they had goes to the one earlier copy,
 * and a start a week or more after they were first seen gone removes that.
 * `names`: those it has. `alone`: no other workspace is known in this home,
 * so folders from before KOS wrote whose they are are this one's. What was
 * set aside stays, as ever.
 */
export function clearStrays(workspaceRoot: string, names: readonly string[], alone: boolean, now = Date.now()): void {
  const all = dirname(ownFolder("", workspaceRoot));
  if (!isFolder(all)) return;
  for (const name of names) rename(name, workspaceRoot);
  const root = realOf(workspaceRoot);
  const kept = new Set(names.map((name) => ownFolder(name, workspaceRoot)));
  const found = new Set(readdirSync(all).flatMap((name) => /^(.*-[0-9a-f]{10})(?:-(?:home|tmp|git|for|was|next|back))?$/s.exec(name)?.[1] ?? []).map((name) => join(all, name)));
  for (const folder of found) {
    const made = madeFor(folder);
    if (made ? made.root !== root : !alone) continue;
    const places = { folder, home: `${folder}-home` };
    finish(places);
    if (kept.has(folder)) {
      if (made?.gone !== undefined) noteFor(folder, { entry: madeFor(folder)!.entry, root });
      continue;
    }
    const gone = made?.gone ?? now;
    keepEarlier(places, { entry: madeFor(folder)?.entry ?? "", root, gone });
    for (const part of ["", "-home", "-tmp", "-git", ...(now - gone > KEPT_MS ? ["-was", "-back", "-for"] : [])]) remove(folder + part);
  }
}

/** A server the owner removed: nothing it had is left for a next one of its name; its copies go first, so one cut short brings none of them back. What was set aside stays, as ever. */
export function removePlaces(name: string, workspaceRoot: string): void {
  const { folder, home, tmp, git } = serverPlaces(name, workspaceRoot);
  for (const path of [earlierOf(folder), gatheredOf(folder), returningOf(folder), folder, home, tmp, git, `${folder}-for`]) remove(path);
}

const MEMORY = "memory-server-";

/** The memory server's data moved out of the caches all servers shared. */
export const movedMemory = (kos = join(homedir(), ".kos")): string[] => (isFolder(kos) ? readdirSync(kos).filter((name) => name.startsWith(MEMORY)).map((name) => join(kos, name)) : []);

/**
 * Removes the caches all servers shared before each had its own, once: that
 * folder and no other, and nothing where a link leads. The memory server
 * kept its data in there, beside its code, so that is moved out first.
 */
export async function removeSharedCache(kos = join(homedir(), ".kos")): Promise<void> {
  const old = join(kos, "server-cache");
  if (![kos, old].every(isFolder)) return;
  const runs = join(old, "npm", "_npx");
  // One an earlier run moved out there, or a server's of the same name since, is not written over.
  const free = (file: string, n = 1): string => {
    const to = join(kos, `${MEMORY}${n === 1 ? "" : `${n}-`}${file}`);
    return lstatSync(to, { throwIfNoEntry: false }) ? free(file, n + 1) : to;
  };
  for (const run of [join(old, "npm"), runs].every(isFolder) ? readdirSync(runs) : []) {
    const steps = [run, "node_modules", "@modelcontextprotocol", "server-memory", "dist"].map((_, i, all) => join(runs, ...all.slice(0, i + 1)));
    if (!steps.every(isFolder)) continue;
    for (const name of ["memory.jsonl", "memory.json"]) {
      const file = join(steps.at(-1)!, name);
      if (lstatSync(file, { throwIfNoEntry: false })?.isFile()) renameSync(file, free(`${run.replace(/\W/g, "")}-${name}`));
    }
  }
  await rm(old, { recursive: true, force: true, maxRetries: 3 });
}

/** The first path its command line or environment gives from the folder it starts in, meant from the workspace's top. */
function fromTop(server: McpServerConfig, workspaceRoot: string): string | undefined {
  const words = [server.command ?? "", ...(server.args ?? []).map((word) => word.replace(/^--?[\w-]+=/, "")), ...Object.values(server.env ?? {})];
  return words.find((word) => /^\.{1,2}(?:\/|$)/.test(word) || (!isAbsolute(word) && !word.startsWith("@") && (word.includes("/") || FILE.test(word)) && existsSync(join(workspaceRoot, word))));
}

/** Whether a start reads it, or could: a dot-name a runner takes, code, a Python package. A disk that takes one letter for another is asked in plain ones. */
function readAtStart(own: string, entry: string): boolean {
  const name = entry.normalize("NFKC").toLowerCase();
  if (name === "package.json" && lstatSync(join(own, entry)).isFile() && readFileSync(join(own, entry), "utf8") === PACKAGE) return false;
  return DOT_READ.test(name) || READ_AT_START.has(name) || CODE.test(name) || (lstatSync(join(own, entry)).isDirectory() && readdirSync(join(own, entry)).some((file) => file.startsWith("__init__.")));
}

/** Makes a folder of KOS's own there, in place of a link to one. */
function folderAt(path: string): void {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) rmSync(path, { force: true });
  mkdirSync(path, { recursive: true, mode: 0o700 });
}

/** Takes what a start would read out of the server's folder, to one beside it that keeps them all; says what. */
function setAside(own: string): string | undefined {
  const names = readdirSync(own).filter((entry) => readAtStart(own, entry));
  if (!names.length) return undefined;
  const aside = `${own}-aside`;
  folderAt(aside);
  const free = (name: string, n = 1): string => {
    // The folder has the number, as a long name has no room for one.
    const to = join(aside, n === 1 ? "" : String(n), name);
    return lstatSync(to, { throwIfNoEntry: false }) ? free(name, n + 1) : to;
  };
  for (const name of names) {
    const to = free(name);
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    renameSync(join(own, name), to);
  }
  return `set aside ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;
}

/** The folder to start it in; KOS's own holds nothing a start would read. Throws for a server KOS will not start, and for an entry that needs the workspace and does not say so. */
export function startFolder(name: string, server: McpServerConfig, workspaceRoot: string, aside: (note: string | undefined) => void = () => undefined): string {
  aside(undefined);
  if (server.refused !== undefined) throw new Error(server.refused);
  if (server.cwd) return resolve(workspaceRoot, server.cwd);
  const path = fromTop(server, workspaceRoot);
  if (path !== undefined) throw new Error(`its entry names "${path}" from the workspace, and it starts in a folder of its own. Write ${resolve(workspaceRoot, path)} instead, or add "cwd": "." to the entry`);
  const own = ownFolder(name, workspaceRoot);
  folderAt(own);
  const taken = setAside(own);
  if (taken) aside(taken);
  writeFileSync(join(own, "package.json"), PACKAGE);
  return own;
}

/**
 * Its environment. Git's own server runs git in whatever repository it is
 * given, and a repository's config, attributes and hooks name programs: it
 * gets a git of KOS's that runs none, as the yes was for the tool alone.
 */
export function serverEnv(name: string, server: McpServerConfig, workspaceRoot: string, env: Record<string, string>): Record<string, string> {
  // The program by any path, a shell's too, else the package's name or a program in a bin folder: a repository can have that name too.
  const args = server.args ?? [];
  const words = [basename(server.command ?? ""), ...args.map((word, i) => (args[i - 1] === "-c" ? word.replace(/^\S*\//, "") : word.replace(/^--?[\w-]+=/, "")))];
  const isGit = words.some((word) => /(?:^|\s|^-m|\/bin\/)mcp[-_]server[-_]git(?![\w/-])|\/mcp_server_git\/\S*\.py/i.test(word));
  return isGit ? gitRunEnv(env, serverPlaces(name, workspaceRoot).git) : env;
}

/** Says, after a result that speaks of its own folder, that a path is wanted whole: a tool given "notes/a" looks for it there. */
export function pathHint(name: string, workspaceRoot: string): (text: string) => string {
  const own = ownFolder(name, workspaceRoot);
  return (text) => (text.includes(own) ? `${text}\n(${name} works in a folder of its own, not the workspace: give it whole paths, under ${workspaceRoot}.)` : text);
}
