import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

import type { Workspace } from "../store/workspace.js";
import { codeThere, installCode, removeCode, updateCode, type Landed, type Runner } from "./source.js";
import { MODULE_FILE, MODULE_NAME, MODULES_DIR, parseModuleManifest, type ModulePin, type WorkspaceModuleManifest } from "./workspace.js";

/**
 * Getting a module from somewhere else.
 *
 * The spec's distribution path, simplest first: a folder you copy, then a
 * git repository per module, cloneable and versioned. This is the second
 * rung. KOS remembers where a module came from (source.ts), so an update
 * fetches it again from there, and the Settings page can say.
 *
 * Installed is not running. A module arrives switched off like one KOS
 * wrote, and its manifest is checked before it is kept: a folder that is
 * not a module never reaches the workspace.
 */

/** The name a source suggests: the repository's, as a module name. */
export function nameFromSource(source: string): string {
  const base = basename(source.replace(/\/+$/, "")).replace(/\.git$/, "");
  const name = base.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return name || "module";
}

export interface InstalledModule {
  name: string;
  dir: string;
  manifest: WorkspaceModuleManifest;
  origin: string | null;
  /** What came, to switch on: never the folder as it stands. */
  pin: ModulePin;
}

function reader(name: string): (folder: string) => { name: string; manifest: WorkspaceModuleManifest } {
  return (folder) => {
    try {
      return { name, manifest: parseModuleManifest(JSON.parse(readFileSync(join(folder, MODULE_FILE), "utf8")), name) };
    } catch (err) {
      throw new Error(`not a module: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
}

const installed = ({ name, manifest, origin, hash }: Landed<WorkspaceModuleManifest>): InstalledModule => ({ name, dir: `${MODULES_DIR}/${name}`, manifest, origin, pin: { hash, manifest } });

function known(ws: Workspace, name: string): void {
  if (!MODULE_NAME.test(name)) throw new Error(`not a module name: ${name}`);
  if (!existsSync(ws.resolve(`${MODULES_DIR}/${name}`))) throw new Error(`no module named ${name}`);
}

export async function installModule(ws: Workspace, source: string, options: { name?: string; run?: Runner } = {}): Promise<InstalledModule> {
  const name = options.name?.trim() || nameFromSource(source);
  if (!MODULE_NAME.test(name)) throw new Error(`not a module name: ${name}`);
  if (codeThere(ws, MODULES_DIR, name)) throw new Error(`a module named ${name} already exists; kos module update ${name} brings it up to date`);
  return installed(await installCode(ws, MODULES_DIR, source, options.run, reader(name)));
}

/** Fetch a module again from where it was installed; throws an UpdateAsk when that needs the owner's word. */
export async function updateModule(ws: Workspace, name: string, options: { run?: Runner; yes?: string } = {}): Promise<InstalledModule> {
  known(ws, name);
  return installed(await updateCode(ws, MODULES_DIR, name, options, reader(name)));
}

export function removeModule(ws: Workspace, name: string): void {
  known(ws, name);
  removeCode(ws, MODULES_DIR, name);
}
