import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

import { gitHoldEnv } from "../sandbox/githold.js";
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

/** What npm, pnpm, yarn, bun, deno, uv and a program that reads `.env` take from the folder they start in. */
const READ_AT_START = ["package.json", "package.json5", "package.yaml", "package-lock.json", "npm-shrinkwrap.json", "node_modules", ".npmrc", "pnpm-workspace.yaml", ".pnpmfile.cjs", ".pnpmfile.mjs", ".yarnrc", ".yarnrc.yml", ".yarn", ".pnp.cjs", ".pnp.loader.mjs", "bunfig.toml", "tsconfig.json", "jsconfig.json", "deno.json", "deno.jsonc", "pyproject.toml", "uv.toml", ".python-version", ".python-versions", ".venv"];

/** One for each server of each workspace, which a name of any kind makes a plain folder name of. */
function ownFolder(name: string, workspaceRoot: string): string {
  const id = createHash("sha256").update(JSON.stringify([workspaceRoot, name])).digest("hex").slice(0, 10);
  return join(homedir(), ".kos", "server-folders", `${name.replace(/[^\w-]/g, "_").slice(0, 40)}-${id}`);
}

/** The first path its command line or environment gives from the folder it starts in, meant from the workspace's top. */
function fromTop(server: McpServerConfig, workspaceRoot: string): string | undefined {
  const words = [server.command ?? "", ...(server.args ?? []).map((word) => word.replace(/^--?[\w-]+=/, "")), ...Object.values(server.env ?? {})];
  return words.find((word) => /^\.{1,2}(?:\/|$)/.test(word) || (!isAbsolute(word) && !word.startsWith("@") && (word.includes("/") || FILE.test(word)) && existsSync(join(workspaceRoot, word))));
}

/** Whether a start reads it: also any .env, and what `python -m` would import. */
function readAtStart(own: string, entry: string): boolean {
  return /^\.env(?:\.|$)/i.test(entry) || /\.(?:py|pyc|so)$/.test(entry) || ["py", "pyc", "so"].some((end) => existsSync(join(own, entry, `__init__.${end}`)));
}

/** The folder to start it in; KOS's own holds nothing a start would read. Throws for a server KOS will not start, and for an entry that needs the workspace and does not say so. */
export function startFolder(name: string, server: McpServerConfig, workspaceRoot: string): string {
  if (server.refused !== undefined) throw new Error(server.refused);
  if (server.cwd) return resolve(workspaceRoot, server.cwd);
  const path = fromTop(server, workspaceRoot);
  if (path !== undefined) throw new Error(`its entry names "${path}" from the workspace, and it starts in a folder of its own. Write ${resolve(workspaceRoot, path)} instead, or add "cwd": "." to the entry`);
  const own = ownFolder(name, workspaceRoot);
  if (!lstatSync(own, { throwIfNoEntry: false })?.isDirectory()) rmSync(own, { force: true });
  mkdirSync(own, { recursive: true, mode: 0o700 });
  // The fixed names by asking the disk, which may take one written in other case for the same.
  for (const entry of [...READ_AT_START, ...readdirSync(own).filter((entry) => readAtStart(own, entry))]) rmSync(join(own, entry), { recursive: true, force: true });
  // With none, npm looks for one in the folders above, up to the owner's home.
  writeFileSync(join(own, "package.json"), '{"private":true}');
  return own;
}

/**
 * Its environment. Git's own server runs git in whatever repository it is
 * given, and a repository's config and hooks name programs, so it is held as
 * a command is, and runs no hook: the yes was for the tool, not for those.
 */
export function serverEnv(server: McpServerConfig, env: Record<string, string>): Record<string, string> {
  const isGit = [server.command ?? "", ...(server.args ?? [])].some((word) => /(?:^|\/)mcp[-_]server[-_]git(?![\w-])/.test(word));
  return isGit ? gitHoldEnv(env, { hooks: false }) : env;
}

/** Says, after a result that speaks of its own folder, that a path is wanted whole: a tool given "notes/a" looks for it there. */
export function pathHint(name: string, workspaceRoot: string): (text: string) => string {
  const own = ownFolder(name, workspaceRoot);
  return (text) => (text.includes(own) ? `${text}\n(${name} works in a folder of its own, not the workspace: give it whole paths, under ${workspaceRoot}.)` : text);
}
