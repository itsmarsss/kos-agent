import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { RESERVED } from "../kernel/files.js";
import { childEnv, findProgram } from "../sandbox/env.js";
import { isContained, jailedProgram, WallUnsure } from "../sandbox/jail.js";
import { SKILL_NAME } from "../skills/manifest.js";
import { folderHash } from "../store/folderhash.js";
import type { Workspace } from "../store/workspace.js";
import type { McpServerConfig } from "../tools/mcp.js";
import { parseBlueprint, type Blueprint } from "./blueprint.js";

/**
 * Modules in the workspace: a folder under modules/ with a module.json.
 *
 * The kernel is primitives; a feature is a module. A module is a Model
 * Context Protocol server the folder knows how to start, which is the
 * spec's boundary for anything that is not a primitive: it runs as its
 * own process, in the jail, and the harness floors its tools the way it
 * floors any server's. The agent may write one. It runs only once the
 * owner has switched it on, which is the gate between "KOS wrote some
 * code" and "KOS runs some code". The yes is to the folder as it was then:
 * its hash and its manifest are kept with the switch, a folder changed
 * since does not run until the owner switches it on again, and its floors
 * are the ones the owner saw, whatever module.json says now.
 */

export const MODULES_DIR = "modules";
export const MODULE_FILE = "module.json";
export const MODULES_KEY = "modules";

/** A module's name is a directory name and a tool prefix. Same rule as a skill. */
export const MODULE_NAME = SKILL_NAME;

export interface WorkspaceModuleManifest {
  name: string;
  description: string;
  /** The program that serves it, run from the module's own directory. Absent for a blueprint-only module. */
  command?: string;
  /** A project template: schema, pages and jobs an instance is made from. */
  blueprint?: Blueprint;
  args?: string[];
  env?: Record<string, string>;
  risk?: "safe" | "risky";
  tools?: Record<string, "safe" | "risky">;
  /** Project slugs this module is for. Its tools exist only in their conversations. Absent means everywhere. */
  projects?: string[];
}

export interface WorkspaceModule {
  manifest: WorkspaceModuleManifest;
  /** Workspace-relative directory, `modules/<name>`. */
  dir: string;
}

export interface InvalidModule {
  name: string;
  reason: string;
}

function isStringMap(v: unknown): v is Record<string, string> {
  return typeof v === "object" && v !== null && Object.values(v as object).every((x) => typeof x === "string");
}

export function parseModuleManifest(raw: unknown, dirName: string): WorkspaceModuleManifest {
  if (typeof raw !== "object" || raw === null) throw new Error(`${MODULE_FILE} is not an object`);
  const m = raw as Record<string, unknown>;
  const name = typeof m["name"] === "string" ? m["name"].trim() : "";
  if (!MODULE_NAME.test(name)) throw new Error(`name must match ${MODULE_NAME}`);
  if (name !== dirName) throw new Error(`name "${name}" does not match its directory "${dirName}"`);
  const description = typeof m["description"] === "string" ? m["description"].trim() : "";
  if (!description) throw new Error("description is required");
  const command = typeof m["command"] === "string" ? m["command"].trim() : "";
  const blueprint = m["blueprint"] !== undefined ? parseBlueprint(m["blueprint"]) : undefined;
  if (!command && !blueprint) throw new Error("command (the program that serves the module) or blueprint is required");
  const out: WorkspaceModuleManifest = { name, description, ...(command ? { command } : {}), ...(blueprint ? { blueprint } : {}) };
  if (Array.isArray(m["args"])) out.args = m["args"].filter((a): a is string => typeof a === "string");
  if (isStringMap(m["env"])) out.env = m["env"];
  if (m["risk"] === "safe" || m["risk"] === "risky") out.risk = m["risk"];
  if (Array.isArray(m["projects"])) {
    const projects = m["projects"].filter((p): p is string => typeof p === "string" && p.trim() !== "").map((p) => p.trim());
    if (projects.length) out.projects = projects;
  }
  if (typeof m["tools"] === "object" && m["tools"] !== null) {
    const floors: Record<string, "safe" | "risky"> = {};
    for (const [tool, floor] of Object.entries(m["tools"] as Record<string, unknown>)) {
      if (floor === "safe" || floor === "risky") floors[tool] = floor;
    }
    if (Object.keys(floors).length) out.tools = floors;
  }
  return out;
}

/** Every module in the workspace, valid ones and the reasons the rest are not. */
export function readWorkspaceModules(ws: Workspace): { modules: WorkspaceModule[]; invalid: InvalidModule[] } {
  const modules: WorkspaceModule[] = [];
  const invalid: InvalidModule[] = [];
  let root: string;
  try {
    root = ws.resolve(MODULES_DIR);
  } catch {
    return { modules, invalid };
  }
  if (!existsSync(root) || !statSync(root).isDirectory()) return { modules, invalid };
  for (const dirName of readdirSync(root).sort()) {
    const abs = join(root, dirName);
    if (!statSync(abs).isDirectory()) continue;
    const file = join(abs, MODULE_FILE);
    if (!existsSync(file)) {
      invalid.push({ name: dirName, reason: `no ${MODULE_FILE}` });
      continue;
    }
    try {
      const manifest = parseModuleManifest(JSON.parse(readFileSync(file, "utf8")), dirName);
      modules.push({ manifest, dir: `${MODULES_DIR}/${dirName}` });
    } catch (err) {
      invalid.push({ name: dirName, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return { modules, invalid };
}

/** A module as the owner switched it on: its folder's hash, and the manifest it had. */
export interface ModulePin {
  hash: string;
  manifest: WorkspaceModuleManifest;
  /** Switched on since its home in the container is its data/, not the workspace's top: nothing of it was left there. */
  homed?: true;
}

export interface ModuleSettings {
  /** Off is the default: a workspace module runs only after the owner switched it on. */
  enabled: string[];
  /** On is the default for a built-in feature; these are the ones switched off. */
  disabledBuiltins: string[];
  /** What each module was when the owner switched it on, by name. */
  pins?: Record<string, ModulePin>;
}

/** A module's own writable folder, `modules/<name>/data`: what its server keeps, never part of its hash. */
export const MODULE_DATA_DIR = "data";

/**
 * The hash of a module's folder (see store/folderhash.ts), leaving out its
 * data/, which the module's own server writes.
 */
export function moduleHash(ws: Workspace, module: WorkspaceModule): string {
  return folderHash(ws.resolve(module.dir), [MODULE_DATA_DIR]);
}

/** What the owner switches on: the module's folder as it is now. */
export function pinModule(ws: Workspace, module: WorkspaceModule): ModulePin {
  return { hash: moduleHash(ws, module), manifest: module.manifest, homed: true };
}

/** The pin a module still matches, or nothing when it was never pinned or has changed since. */
export function standingPin(ws: Workspace, module: WorkspaceModule, settings: ModuleSettings): ModulePin | undefined {
  const pin = settings.pins?.[module.manifest.name];
  if (!pin || !settings.enabled.includes(module.manifest.name)) return undefined;
  try {
    return moduleHash(ws, module) === pin.hash ? pin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Pins for the modules that are on with none: switched on before pins were
 * kept. Trusted as they are now, once, on the first boot that keeps pins;
 * the names come back to be told to the owner and audited.
 */
export function adoptUnpinned(ws: Workspace, settings: ModuleSettings): { settings: ModuleSettings; adopted: string[] } {
  let next = settings;
  const adopted: string[] = [];
  for (const module of readWorkspaceModules(ws).modules) {
    const name = module.manifest.name;
    if (!settings.enabled.includes(name) || settings.pins?.[name]) continue;
    try {
      next = withModuleEnabled(next, name, true, pinModule(ws, module));
      adopted.push(name);
    } catch {
      // A folder that cannot be pinned stays off until the owner switches it on.
    }
  }
  return { settings: next, adopted };
}

/** The owner's own update of a module: one that was on stays on, as what came. Gives the settings to keep, or nothing when it was off. */
export function repinModule(settings: ModuleSettings, name: string, pin: ModulePin): ModuleSettings | undefined {
  return settings.enabled.includes(name) ? withModuleEnabled(settings, name, true, { ...pin, ...(settings.pins?.[name]?.homed ? { homed: true } : {}) }) : undefined;
}

/** The modules that are on and unchanged since the owner switched them on: the ones that run. */
export function runnableModules(ws: Workspace, settings: ModuleSettings): string[] {
  return readWorkspaceModules(ws).modules.filter((m) => standingPin(ws, m, settings)).map((m) => m.manifest.name);
}

function names(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((n): n is string => typeof n === "string" && n.trim() !== "").map((n) => n.trim()))];
}

function pins(raw: unknown): Record<string, ModulePin> {
  if (typeof raw !== "object" || raw === null) return {};
  const out: Record<string, ModulePin> = {};
  for (const [name, pin] of Object.entries(raw as Record<string, unknown>)) {
    const p = pin as { hash?: unknown; manifest?: unknown; homed?: unknown } | null;
    if (typeof p?.hash !== "string") continue;
    try {
      out[name] = { hash: p.hash, manifest: parseModuleManifest(p.manifest, name), ...(p.homed === true ? { homed: true as const } : {}) };
    } catch {
      // A pin that does not read back is no pin: the module waits to be switched on again.
    }
  }
  return out;
}

export function parseModuleSettings(raw: unknown): ModuleSettings {
  if (typeof raw !== "object" || raw === null) return { enabled: [], disabledBuiltins: [] };
  const r = raw as { enabled?: unknown; disabledBuiltins?: unknown; pins?: unknown };
  const pinned = pins(r.pins);
  return { enabled: names(r.enabled), disabledBuiltins: names(r.disabledBuiltins), ...(Object.keys(pinned).length ? { pins: pinned } : {}) };
}

/** On with the folder as it is now (`pin`), or off, its pin dropped. */
export function withModuleEnabled(current: ModuleSettings, name: string, enabled: boolean, pin?: ModulePin): ModuleSettings {
  const on = new Set(current.enabled);
  const pinned = { ...current.pins };
  if (enabled) on.add(name);
  else on.delete(name);
  if (enabled && pin) pinned[name] = pin;
  else delete pinned[name];
  return { enabled: [...on].sort(), disabledBuiltins: current.disabledBuiltins, ...(Object.keys(pinned).length ? { pins: pinned } : {}) };
}

export function withBuiltinEnabled(current: ModuleSettings, name: string, enabled: boolean): ModuleSettings {
  const off = new Set(current.disabledBuiltins);
  if (enabled) off.delete(name);
  else off.add(name);
  return { ...current, disabledBuiltins: [...off].sort() };
}

/**
 * The server a module is, as the MCP module understands one: its program
 * run from its own directory, jailed to the workspace unless the host is
 * the jail already, and floored as the manifest says. The jail keeps it
 * from reading or writing KOS's own state, database and settings (its
 * trust tables among them), and from rewriting its own folder but data/,
 * which is its own to keep things in and which its hash leaves out.
 */
export function serverFor(
  module: WorkspaceModule,
  options: { workspaceRoot: string; contained?: boolean; instances?: string[] },
): McpServerConfig {
  const command = module.manifest.command;
  if (!command) throw new Error(`${module.manifest.name} is a blueprint: it has no server to run`);
  const contained = options.contained ?? isContained();
  const cwd = join(options.workspaceRoot, module.dir);
  const data = join(cwd, MODULE_DATA_DIR);
  // The launcher starts a program by its path, and a folder that is there.
  if (contained) mkdirSync(data, { recursive: true });
  const program = contained && !command.includes("/") ? findProgram(command, childEnv({ home: options.workspaceRoot }).PATH ?? "") : command;
  if (!program) throw new Error(`${command} is not installed here`);
  const { file, args, release, walled } = jailedProgram(program, module.manifest.args ?? [], {
    workspaceRoot: options.workspaceRoot,
    hidden: [...RESERVED, ".env"].map((name) => join(options.workspaceRoot, name)),
    // Nor what runs later unheld or as someone else's: a skill, the packages it finds beside it or at the top, another module.
    readOnly: [...[...RESERVED, ".env"].map((name) => join(options.workspaceRoot, name)), ...["skills", MODULES_DIR, "node_modules"].map((name) => `${join(options.workspaceRoot, name)}/`)],
    writableWithin: [data],
    landlock: true,
    contained,
  });
  // Its home and its temp are its own folder there: the workspace's top takes no new name, and /tmp is shut.
  const env = { ...(contained ? { HOME: data, TMPDIR: data } : {}), ...module.manifest.env };
  return {
    command: file,
    args,
    cwd,
    ...(Object.keys(env).length ? { env } : {}),
    ...(walled ? { held: true } : {}),
    ...(module.manifest.risk ? { risk: module.manifest.risk } : {}),
    ...(module.manifest.tools ? { tools: module.manifest.tools } : {}),
    // A blueprint's server is for its instances; a plain module says its own.
    ...(projectsFor(module, options.instances ?? []).length ? { projects: projectsFor(module, options.instances ?? []) } : {}),
    // What jailing it put in place (a stand-in for a settings file not there), kept until the server is dropped.
    ...(release ? { release } : {}),
  };
}

function projectsFor(module: WorkspaceModule, instances: string[]): string[] {
  return [...new Set([...(module.manifest.projects ?? []), ...(module.manifest.blueprint ? instances : [])])];
}

/** Top-level dot-folders that are KOS's, git's or caches: none a module's sign-in is in. */
const NOT_A_HOME = new Set([".kos", ".git", ".github", ".claude", ".cache", ".npm", ".vscode"]);

/**
 * What to say of a module that was on while its home in the container was
 * the workspace's top: the folders there that may hold its sign-in, until
 * its own home has one of each name. KOS moves none, as every module,
 * server and command shared that home.
 */
function homeLeft(root: string, module: WorkspaceModule): string | undefined {
  const left = readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith(".") && !NOT_A_HOME.has(e.name) && !existsSync(join(root, module.dir, MODULE_DATA_DIR, e.name)))
    .map((e) => e.name);
  return left.length ? `its home is now ${module.dir}/${MODULE_DATA_DIR}: sign in again, or move its own there (${left.slice(0, 4).join(", ")})` : undefined;
}

/**
 * The servers for the modules the owner switched on, each as it was then:
 * its manifest from the pin, and only while its folder still matches.
 * Invalid, unknown, unpinned and changed ones are skipped, the changed ones
 * told to `onChanged`.
 */
export function enabledServers(
  ws: Workspace,
  settings: ModuleSettings,
  options: {
    /** The instances of a blueprint, so a blueprint's server is scoped to them. */
    instancesOf?: (module: string) => string[];
    onChanged?: (module: string) => void;
    /** Told of one KOS could not tell what holds, so it is tried again. */
    onUnsure?: () => void;
    contained?: boolean;
  } = {},
): Record<string, McpServerConfig> {
  const out: Record<string, McpServerConfig> = {};
  for (const module of readWorkspaceModules(ws).modules) {
    if (!settings.enabled.includes(module.manifest.name)) continue;
    const pin = standingPin(ws, module, settings);
    if (!pin) {
      options.onChanged?.(module.manifest.name);
      continue;
    }
    // A blueprint alone has nothing to start; on or off, it is a template.
    if (pin.manifest.command) {
      try {
        const note = pin.homed ? undefined : homeLeft(ws.root, module);
        const server = serverFor({ ...module, manifest: pin.manifest }, { workspaceRoot: ws.root, instances: options.instancesOf?.(module.manifest.name) ?? [], ...(options.contained !== undefined ? { contained: options.contained } : {}) });
        out[module.manifest.name] = { ...server, ...(note && server.env?.["HOME"] ? { note } : {}) };
      } catch (err) {
        if (err instanceof WallUnsure) options.onUnsure?.();
        // Its own row says why, and the rest start.
        out[module.manifest.name] = { command: pin.manifest.command, refused: err instanceof Error ? err.message : String(err) };
      }
    }
  }
  return out;
}

/** A new module: the manifest and a server that speaks the protocol with no dependencies. */
export function scaffoldModule(ws: Workspace, name: string, description: string): { dir: string; files: string[] } {
  if (!MODULE_NAME.test(name)) throw new Error(`not a module name: ${name}`);
  const dirRel = `${MODULES_DIR}/${name}`;
  const dirAbs = ws.resolve(dirRel);
  if (existsSync(dirAbs)) throw new Error(`a module named ${name} already exists`);
  mkdirSync(dirAbs, { recursive: true });
  const manifest: WorkspaceModuleManifest = {
    name,
    description,
    command: "node",
    args: ["server.mjs"],
    tools: { greet: "safe" },
  };
  writeFileSync(join(dirAbs, MODULE_FILE), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  writeFileSync(join(dirAbs, "server.mjs"), serverTemplate(name), "utf8");
  return { dir: dirRel, files: [`${dirRel}/${MODULE_FILE}`, `${dirRel}/server.mjs`] };
}

function serverTemplate(name: string): string {
  return `#!/usr/bin/env node
// ${name}: a Model Context Protocol server over stdio, with no dependencies.
// Add a tool: an entry in \`tools\` (name, description, JSON schema) and a
// handler of the same name that returns text. Floors go in module.json.
import { createInterface } from "node:readline";

const tools = [
  {
    name: "greet",
    description: "Say hello to someone",
    inputSchema: { type: "object", properties: { name: { type: "string" } } },
  },
];

const handlers = {
  greet: async ({ name }) => \`Hello, \${name ?? "world"}\`,
};

const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n");

createInterface({ input: process.stdin }).on("line", async (line) => {
  let req;
  try { req = JSON.parse(line); } catch { return; }
  if (req.id === undefined) return; // a notification needs no answer
  const reply = (result) => send({ jsonrpc: "2.0", id: req.id, result });
  const fail = (code, message) => send({ jsonrpc: "2.0", id: req.id, error: { code, message } });
  switch (req.method) {
    case "initialize":
      return reply({
        protocolVersion: req.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: ${JSON.stringify(name)}, version: "0.1.0" },
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools });
    case "tools/call": {
      const handler = handlers[req.params?.name];
      if (!handler) return fail(-32602, \`no tool named \${req.params?.name}\`);
      try {
        const text = await handler(req.params?.arguments ?? {});
        return reply({ content: [{ type: "text", text: String(text) }] });
      } catch (err) {
        return reply({ content: [{ type: "text", text: err?.message ?? String(err) }], isError: true });
      }
    }
    default:
      return fail(-32601, \`unknown method \${req.method}\`);
  }
});
`;
}
