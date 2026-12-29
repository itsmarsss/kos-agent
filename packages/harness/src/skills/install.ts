import { existsSync } from "node:fs";
import { basename, join } from "node:path";

import { nameFromSource } from "../modules/install.js";
import { codeThere, fetchedText, installCode, removeCode, updateCode, writeNew, type Landed, type Runner } from "../modules/source.js";
import type { Workspace } from "../store/workspace.js";
import { MANIFEST_FILE, SKILL_NAME, SKILLS_DIR, parseManifest, type SkillManifest } from "./manifest.js";

/**
 * Getting a skill from somewhere else.
 *
 * The same two rungs as a module: a folder you copy, or a git repository,
 * or a folder in one, that can be fetched again later (modules/source.ts). A skill is either KOS's own shape, a folder with
 * a skill.json, or the shape Claude Code uses, a folder with a SKILL.md
 * whose front matter names and describes it; the second is read as a
 * prompt skill and given a skill.json, so from then on it is one of ours.
 *
 * What arrives is held outside the workspace until its manifest has been
 * read, because the name comes from the manifest, not the URL. A folder
 * that turns out not to be a skill never reaches it. Installed is not on:
 * the caller switches an installed skill off until the owner says.
 */

export interface InstalledSkill {
  name: string;
  /** Workspace-relative, `skills/<name>`. */
  dir: string;
  manifest: SkillManifest;
  origin: string | null;
}

/**
 * A manifest from a SKILL.md: its YAML front matter's name and description,
 * or failing those the folder's name and the file's first line of prose.
 */
export function manifestFromSkillMd(text: string, fallbackName: string): SkillManifest {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const field = (key: string): string | undefined => {
    if (!front) return undefined;
    const m = new RegExp(`^${key}:[ \\t]*(.*)$`, "m").exec(front[1]!);
    if (!m) return undefined;
    const value = (m[1] ?? "").trim();
    // A block scalar (`>` folded, `|` literal) runs on over the indented
    // lines beneath. Read as one line either way: a description is prose.
    if (/^[>|][+-]?$/.test(value)) {
      const rest = front[1]!.slice((m.index ?? 0) + m[0].length).split(/\r?\n/);
      const lines: string[] = [];
      for (const line of rest) {
        if (line.trim() === "") continue;
        if (!/^[ \t]/.test(line)) break;
        lines.push(line.trim());
      }
      return lines.join(" ") || undefined;
    }
    return value.replace(/^(["'])(.*)\1$/, "$2") || undefined;
  };
  const body = front ? text.slice(front[0].length) : text;
  const prose = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== "" && !l.startsWith("#"));
  return {
    name: field("name") ?? fallbackName,
    description: field("description") ?? prose ?? "",
    kind: "prompt",
    instructions: "SKILL.md",
  };
}

/** Reads a fetched skill and gives it our manifest; `given` names it whatever the manifest says. */
function reader(source: string, given: string | undefined, installing?: (name: string) => void): (folder: string) => { name: string; manifest: SkillManifest } {
  return (folder) => {
    let name: string;
    let manifest: SkillManifest;
    try {
      const manifestPath = join(folder, MANIFEST_FILE);
      let raw: Record<string, unknown>;
      if (existsSync(manifestPath)) raw = JSON.parse(fetchedText(folder, MANIFEST_FILE)) as Record<string, unknown>;
      else if (existsSync(join(folder, "SKILL.md"))) raw = { ...manifestFromSkillMd(fetchedText(folder, "SKILL.md"), nameFromSource(source)) };
      else throw new Error(`no ${MANIFEST_FILE} and no SKILL.md`);
      name = given || (typeof raw["name"] === "string" ? raw["name"].trim() : "") || nameFromSource(source);
      if (!SKILL_NAME.test(name)) throw new Error(`not a skill name: ${name}`);
      // The manifest names its own directory. Given a name, it is told the name.
      manifest = parseManifest({ ...raw, name }, name);
      const main = manifest.kind === "script" ? manifest.entry! : manifest.instructions!;
      if (!existsSync(join(folder, main))) throw new Error(`${main} does not exist`);
      fetchedText(folder, main);
      writeNew(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    } catch (err) {
      throw new Error(`${source} is not a skill: ${err instanceof Error ? err.message : String(err)}`);
    }
    installing?.(name);
    return { name, manifest };
  };
}

const installed = ({ name, manifest, origin }: Landed<SkillManifest>): InstalledSkill => ({ name, dir: `${SKILLS_DIR}/${name}`, manifest, origin });

function known(ws: Workspace, name: string): void {
  if (!SKILL_NAME.test(name)) throw new Error(`not a skill name: ${name}`);
  if (!existsSync(ws.resolve(`${SKILLS_DIR}/${name}`))) throw new Error(`no skill named ${name}`);
}

export async function installSkill(ws: Workspace, source: string, options: { name?: string; run?: Runner } = {}): Promise<InstalledSkill> {
  const free = (name: string): void => {
    if (codeThere(ws, SKILLS_DIR, name)) throw new Error(`a skill named ${name} already exists; kos skill update ${name} brings it up to date`);
  };
  return installed(await installCode(ws, SKILLS_DIR, source.trim(), options.run, reader(source, options.name?.trim(), free)));
}

/** Fetch a skill again from where it was installed; throws an UpdateAsk when that needs the owner's word. */
export async function updateSkill(ws: Workspace, name: string, options: { run?: Runner; yes?: string } = {}): Promise<InstalledSkill> {
  known(ws, name);
  return installed(await updateCode(ws, SKILLS_DIR, name, options, reader(name, name)));
}

/** Whatever is in skills/ by that name, one that could not be read too: a link goes, never what it leads to. */
export function removeSkill(ws: Workspace, name: string): void {
  if (name !== basename(name) || name === "." || name === "..") throw new Error(`not a skill name: ${name}`);
  if (!codeThere(ws, SKILLS_DIR, name)) throw new Error(`no skill named ${name}`);
  removeCode(ws, SKILLS_DIR, name);
}
