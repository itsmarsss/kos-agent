import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

import type { McpServerConfig } from "./mcp.js";

/**
 * Where a server of mcp.json starts. What starts it can take a program or
 * settings from the folder it is started in, before it asks anyone else:
 * npx a package.json's `bin`, `python -m` a module. The workspace's top is
 * anyone's to write, so a server starts in an empty folder of KOS's own,
 * unless its entry, which the owner approved, names one with `cwd`.
 */

const SCRIPT = /\.(?:[cm]?[jt]s|py|rb|sh|pl)$/;

/** One for each server of each workspace, which a name of any kind makes a plain folder name of. */
function ownFolder(name: string, workspaceRoot: string): string {
  const id = createHash("sha256").update(JSON.stringify([workspaceRoot, name])).digest("hex").slice(0, 10);
  return join(homedir(), ".kos", "server-folders", `${name.replace(/[^\w-]/g, "_").slice(0, 40)}-${id}`);
}

/** The first path its command line gives from the folder it starts in, meant from the workspace's top. */
function fromTop(server: McpServerConfig, workspaceRoot: string): string | undefined {
  const words = [server.command ?? "", ...(server.args ?? [])].map((word) => word.replace(/^--?[\w-]+=/, ""));
  return words.find((word) => /^\.{1,2}(?:\/|$)/.test(word) || (!isAbsolute(word) && !word.startsWith("@") && (word.includes("/") || SCRIPT.test(word)) && existsSync(join(workspaceRoot, word))));
}

/** The folder to start it in, made empty where it is KOS's own. Throws for a server KOS will not start, and for an entry that needs the workspace and does not say so. */
export function startFolder(name: string, server: McpServerConfig, workspaceRoot: string): string {
  if (server.refused !== undefined) throw new Error(server.refused);
  if (server.cwd) return resolve(workspaceRoot, server.cwd);
  const path = fromTop(server, workspaceRoot);
  if (path !== undefined) throw new Error(`its entry names "${path}" from the workspace, and it starts in a folder of its own. Write ${resolve(workspaceRoot, path)} instead, or add "cwd": "." to the entry`);
  const own = ownFolder(name, workspaceRoot);
  rmSync(own, { recursive: true, force: true });
  mkdirSync(own, { recursive: true, mode: 0o700 });
  return own;
}

/** Says, after a result that speaks of its own folder, that a path is wanted whole: a tool given "notes/a" looks for it there. */
export function pathHint(name: string, workspaceRoot: string): (text: string) => string {
  const own = ownFolder(name, workspaceRoot);
  return (text) => (text.includes(own) ? `${text}\n(${name} works in a folder of its own, not the workspace: give it whole paths, under ${workspaceRoot}.)` : text);
}
