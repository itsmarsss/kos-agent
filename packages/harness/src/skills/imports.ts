import { realpathSync } from "node:fs";
import * as nodeModule from "node:module";

import type { Workspace } from "../store/workspace.js";
import { kosTablesIn, ownTables, readCode } from "./code.js";
import { skillHash, type SkillRecord } from "./manifest.js";

/**
 * What a script skill may load: Node's own modules, and files in its own
 * folder. The owner's yes is to that folder's hash, so code from anywhere
 * else would be code they never saw: a package a module or a command put in
 * the workspace, or another skill's file. A `package.json` above the folder
 * decides nothing either.
 *
 * Node itself holds it to that as it runs (`importsOnly`), tested or for
 * real; `skillProblem` says so ahead, before it is kept and in Settings,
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

/** What reading a skill's code found against it. */
interface Found {
  /** It loads what is not in its folder. */
  outside?: string;
  /** It names KOS's own tables. */
  tables?: string;
}

/** Of one skill as its files are now, read once for the same files. Throws for files that are no skill's: a link, or too much code. */
function lookAt(ws: Workspace, skill: SkillRecord): Found {
  const dir = ws.resolve(skill.dir);
  const key = `${dir}\0${skillHash(ws, skill)}`;
  const known = looked.get(key);
  if (known) return known;
  const { outside, strings } = readCode(dir, ws.resolve(skill.file));
  const tables = kosTablesIn(strings);
  const found: Found = {
    ...(outside === undefined ? {} : { outside: `it loads ${JSON.stringify(outside)}, which is not in its folder. ${IMPORT_FIX}` }),
    ...(tables.length ? { tables: `it uses ${ownTables(tables)}. KOS's tools read those (cron.list, chats.list, kos.status, memory.recall); a skill can be given what they say as its args` } : {}),
  };
  if (looked.size >= KEPT) looked.clear();
  looked.set(key, found);
  return found;
}

/** What was found of each, by its folder and hash. */
const looked = new Map<string, Found>();
const KEPT = 500;

/** Why this script cannot be kept as it is, for the owner and the model: an old Node, links in its folder, what it loads from outside it, or KOS's tables. */
export function skillProblem(ws: Workspace, skill: SkillRecord): string | undefined {
  if (skill.manifest.kind !== "script") return undefined;
  // Whatever its files are, it has a row that says so.
  try {
    const found = lookAt(ws, skill);
    return nodeTooOld() ?? found.outside ?? found.tables;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Why this script is not run at all: it would stop halfway, or take a table it is not given for an empty one. */
export function tableProblem(ws: Workspace, skill: SkillRecord): string | undefined {
  try {
    return lookAt(ws, skill).tables;
  } catch {
    // What else is wrong with it, its run says.
    return undefined;
  }
}
