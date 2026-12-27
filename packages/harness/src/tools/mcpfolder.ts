import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import { gitRunEnv } from "../sandbox/gitrun.js";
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
function ownFolder(name: string, workspaceRoot: string): string {
  const id = createHash("sha256").update(JSON.stringify([workspaceRoot, name])).digest("hex").slice(0, 10);
  return join(homedir(), ".kos", "server-folders", `${name.replace(/[^\w-]/g, "_").slice(0, 40)}-${id}`);
}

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

/** Its home, kept from one start to the next, and its temp, which is not. */
export function readyPlaces({ folder, home, tmp }: ServerPlaces): void {
  rmSync(tmp, { recursive: true, force: true });
  for (const path of [folder, home, tmp]) folderAt(path);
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
