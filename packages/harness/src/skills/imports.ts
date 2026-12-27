import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import * as nodeModule from "node:module";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { parse, type Node } from "acorn";

import type { Workspace } from "../store/workspace.js";
import { skillHash, type SkillRecord } from "./manifest.js";

/**
 * What a script skill may load: Node's own modules, and files in its own
 * folder. The owner's yes is to that folder's hash, so code from anywhere
 * else would be code they never saw: a package a module or a command put in
 * the workspace, or another skill's file. A `package.json` above the folder
 * decides nothing either.
 *
 * Node itself holds it to that as it runs (`importsOnly`), tested or for
 * real; `importProblem` says so ahead, before it is kept and in Settings,
 * from what its code names outright.
 */

export const IMPORT_FIX = "Put it in the skill's folder (an npm package: npm install --no-bin-links there) and promote the skill again";

/** What the loader needs of Node: `module.registerHooks`, from 22.15 and 23.5 on. */
const hooks = (nodeModule as { registerHooks?: unknown }).registerHooks;

/** Why no script skill runs on this Node, or nothing where they do. */
export function nodeTooOld(has: unknown = hooks, version: string = process.version): string | undefined {
  return typeof has === "function" ? undefined : `script skills need Node 22.15 or later, and this is ${version}: update Node and start KOS again`;
}

/** Runs in the skill's own process before its first line; plain JavaScript, as it is handed over as text. */
const LOADER = `
import { registerHooks } from "node:module";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
const { folder, fix } = SKILL;
const inside = (path) => path.startsWith(folder + sep);
// Its words alone: a trace would bring this whole file, as it is its own address.
const refuse = (name, why) => {
  const err = Object.assign(new Error("This skill may not load " + JSON.stringify(name) + ": " + why + ". " + fix + "."), { code: "KOS_OUTSIDE_SKILL" });
  return Object.assign(err, { stack: "Error: " + err.message });
};
const packageOf = (name) => name.split("/").slice(0, name.startsWith("@") ? 2 : 1).join("/");
/** The package.json Node asks first about a bare name is the skill's own. */
const ownScope = (from) => {
  for (let at = from; at === folder || inside(at); at = dirname(at)) if (existsSync(join(at, "package.json"))) return true;
  return false;
};
registerHooks({
  resolve(name, context, next) {
    let found;
    try {
      found = next(name, context);
    } catch (err) {
      if (err?.code !== "ERR_MODULE_NOT_FOUND" && err?.code !== "MODULE_NOT_FOUND") throw err;
      throw Object.assign(refuse(name, "it is not in the skill's folder"), { code: err.code });
    }
    if (found.url.startsWith("node:")) return found;
    if (!found.url.startsWith("file:")) throw refuse(name, "it is not a file");
    const path = realpathSync(fileURLToPath(found.url));
    if (!inside(path)) throw refuse(name, "it is outside the skill's folder, at " + path);
    if (!/^(\\.{0,2}\\/|\\.{1,2}$|[a-z][a-z0-9+.-]*:)/i.test(name)) {
      const from = context.parentURL?.startsWith("file:") ? dirname(fileURLToPath(context.parentURL)) : folder;
      if (!path.includes(sep + join("node_modules", packageOf(name)) + sep) && !ownScope(from)) throw refuse(name, "a package.json outside the skill's folder names it");
    }
    return found;
  },
});
//# sourceURL=kos-skill-imports
`;

/**
 * Node's arguments that hold the skill whose folder this is to its rule.
 * The loader is in them, whole: no file or environment name the skill's
 * side could change.
 */
export function importsOnly(folder: string): string[] {
  const code = LOADER.replace("SKILL;", () => `${JSON.stringify({ folder: realpathSync(folder), fix: IMPORT_FIX })};`);
  return ["--import", `data:text/javascript,${encodeURIComponent(code)}`];
}

/** Why this script cannot be kept as it is, for the owner and the model: an old Node, links in its folder, or what it loads from outside it. */
export function importProblem(ws: Workspace, skill: SkillRecord): string | undefined {
  if (skill.manifest.kind !== "script") return undefined;
  // Whatever its files are, it has a row that says so.
  try {
    const dir = ws.resolve(skill.dir);
    const key = `${dir}\0${skillHash(ws, skill)}`;
    if (!looked.has(key)) {
      const name = outsideImport(dir, ws.resolve(skill.file));
      if (looked.size >= KEPT) looked.clear();
      looked.set(key, name === undefined ? undefined : `it loads ${JSON.stringify(name)}, which is not in its folder. ${IMPORT_FIX}`);
    }
    return nodeTooOld() ?? looked.get(key);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** What was found of a skill, by its folder and hash: its files are parsed once, not at each look at Settings. */
const looked = new Map<string, string | undefined>();
const KEPT = 500;
/** Most of a skill's own code that is parsed: this takes the host most of a second. */
export const MOST_PARSED = 4_000_000;

/** Where a path or a file: address leads from a folder; nothing for an address that names no file here. */
function pathOf(name: string, from: string): string | undefined {
  try {
    return name.startsWith("file:") ? fileURLToPath(name) : resolve(from, name.replace(/[?#].*$/, ""));
  } catch {
    return undefined;
  }
}

/** The first thing outside the folder that the skill's own code names, from its entry on; its packages' code is not read. */
function outsideImport(dir: string, entry: string): string | undefined {
  const seen = new Set<string>();
  const next = [entry];
  let bytes = 0;
  for (let file = next.pop(); file !== undefined; file = next.pop()) {
    if (seen.has(file) || !/\.(c|m)?js$/.test(file)) continue;
    seen.add(file);
    bytes += statSync(file).size;
    if (bytes > MOST_PARSED) throw new Error(`its own code is over ${MOST_PARSED / 1_000_000} MB, too much to look through before it is kept: make it smaller, or have its packages in its node_modules, which are not looked through`);
    for (const name of namedIn(readFileSync(file, "utf8"))) {
      if (nodeModule.isBuiltin(name)) continue;
      if (/^(\.{0,2}\/|\.{1,2}$|file:)/.test(name)) {
        const path = pathOf(name, dirname(file));
        if (path !== dir && !path?.startsWith(dir + sep)) return name;
        // As require finds it too, which leaves the ending off; one that is nowhere fails when it runs.
        const at = [path, `${path}.js`, `${path}.cjs`, join(path, "index.js")].find((p) => /\.(c|m)?js$/.test(p) && statSync(p, { throwIfNoEntry: false })?.isFile());
        if (at) next.push(at);
      } else if (!inFolder(dir, dirname(file), name)) return name;
    }
  }
  return undefined;
}

/** Whether a bare name can be found without leaving the folder: a package in it, or its own package.json's business. */
function inFolder(dir: string, from: string, name: string): boolean {
  const pkg = name.split("/").slice(0, name.startsWith("@") ? 2 : 1).join("/");
  for (let at = from; at === dir || at.startsWith(dir + sep); at = dirname(at)) {
    if (existsSync(join(at, "node_modules", pkg)) || existsSync(join(at, "package.json")) && (name.startsWith("#") || ownName(at) === pkg)) return true;
  }
  return false;
}

function ownName(at: string): unknown {
  try {
    return (JSON.parse(readFileSync(join(at, "package.json"), "utf8")) as { name?: unknown }).name;
  } catch {
    return undefined;
  }
}

/** The names a file loads by a plain string; none for one that does not parse, which its run says. */
function namedIn(code: string): string[] {
  const names: string[] = [];
  const text = (node: unknown): void => {
    const n = node as { type?: string; value?: unknown; quasis?: { value: { cooked?: string } }[] } | null | undefined;
    if (n?.type === "Literal" && typeof n.value === "string") names.push(n.value);
    else if (n?.type === "TemplateLiteral" && n.quasis?.length === 1) names.push(n.quasis[0]!.value.cooked ?? "");
  };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (typeof value !== "object" || value === null || typeof (value as Node).type !== "string") return;
    const node = value as Node & { source?: unknown; callee?: { type: string; name?: string }; arguments?: unknown[] };
    if (/^(Import|ExportNamed|ExportAll)(Declaration|Expression)$/.test(node.type)) text(node.source);
    else if (node.type === "CallExpression" && node.callee?.type === "Identifier" && node.callee.name === "require") text(node.arguments?.[0]);
    Object.values(node).forEach(visit);
  };
  for (const sourceType of ["module", "script"] as const) {
    try {
      visit(parse(code, { ecmaVersion: "latest", sourceType, allowReturnOutsideFunction: sourceType === "script", allowHashBang: true }));
      return names;
    } catch {
      // Read the other way, or not at all.
    }
  }
  return names;
}
