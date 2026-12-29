import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { promisify } from "node:util";

import { parseGithubTree } from "../catalog/github.js";
import { gitHoldEnv } from "../sandbox/githold.js";
import { folderHash } from "../store/folderhash.js";
import { HomeRecord } from "../store/homerecord.js";
import type { Workspace } from "../store/workspace.js";
import { MODULE_DATA_DIR } from "./workspace.js";

/**
 * Where a module's or a skill's code comes from, and how it gets here.
 *
 * Its folder is in the workspace, which a command may write, so nothing
 * there says where to fetch from or runs while it is fetched. KOS keeps the
 * address in its own home when it installs, with a hash of what came. An
 * update clones that address afresh in KOS's home, with git held to
 * its own code, and puts the clone in the old folder's place. What the
 * folder says of itself, or changes in it, are put to the owner first.
 */

export type CodeKind = "modules" | "skills";

/** A program run to completion, in a folder and with an environment, nothing of the host's added. */
export type Runner = (file: string, args: string[], options: { cwd: string; env: Record<string, string> }) => Promise<{ stdout: string }>;

const exec = promisify(execFile);
const run: Runner = async (file, args, options) => ({ stdout: (await exec(file, args, { ...options, timeout: 120_000 })).stdout });

/** The address as its folder names it, for one KOS has no record of: only ever shown to the owner, who says whether to use it. */
export const ORIGIN_FILE = ".kos-origin";

/** Where something was installed from, and a hash of what came. */
interface Source {
  source: string;
  hash: string;
}

/** Past any fetch's own time limit: one this old was left by a crash. */
const FETCH_STALE_MS = 60 * 60_000;

/** Fetched code, in KOS's home until it is put in its place. */
const fetchFolder = (): string => join(homedir(), ".kos", "fetch");

const record = new HomeRecord<Partial<Record<CodeKind, Record<string, Source>>>>("sources.json", "where modules and skills came from");

function recorded(ws: Workspace, kind: CodeKind, name: string): Source | undefined {
  const known = record.read(ws.root)?.[kind] ?? {};
  return Object.hasOwn(known, name) ? known[name] : undefined;
}

/** Note where one came from, or, with nothing, that it is gone. */
function note(ws: Workspace, kind: CodeKind, name: string, source?: Source): void {
  const all = record.read(ws.root) ?? {};
  const { [name]: _was, ...rest } = all[kind] ?? {};
  record.write(ws.root, { ...all, [kind]: { ...rest, ...(source ? { [name]: source } : {}) } });
}

/** A git URL, and only a git URL: never something git would read as an option. */
export function isGitSource(source: string): boolean {
  return /^(https?:\/\/|ssh:\/\/|git@)[^\s]+$/.test(source) && !source.startsWith("-");
}

/** An address without the name and password in it, which is what is shown and what the folder keeps. */
function shown(source: string): string {
  return source.replace(/^(https?:\/\/)[^/@\s]*@/i, "$1").replace(/^(ssh:\/\/[^/@:\s]*):[^/@\s]*@/i, "$1@");
}

/** A small plain file's text, never through a link. */
function plainText(abs: string): string {
  const st = lstatSync(abs, { throwIfNoEntry: false });
  return st?.isFile() && st.size <= 64 * 1024 ? readFileSync(abs, "utf8") : "";
}

/** The address a folder gives for itself: anyone's who may write there. Git's config is read as text, never by git. */
function named(dir: string): string | undefined {
  const remote = (): string => (lstatSync(join(dir, ".git"), { throwIfNoEntry: false })?.isDirectory() ? (/^\s*\[remote "origin"\][^[]*?^\s*url\s*=\s*(\S+)\s*$/m.exec(plainText(join(dir, ".git", "config")))?.[1] ?? "") : "");
  const said = shown(plainText(join(dir, ORIGIN_FILE)).trim() || remote());
  return isGitSource(said) && /^[\x21-\x7e]{1,500}$/.test(said) ? said : undefined;
}

/** Where a module or a skill says it is from, for a list: KOS's record, else its folder's word. */
export function originOf(ws: Workspace, kind: CodeKind, name: string): string | null {
  // An unreadable record or folder stops an update, which says so; a list still lists.
  const readable = <T>(read: () => T | undefined): T | undefined => {
    try {
      return read();
    } catch {
      return undefined;
    }
  };
  const known = readable(() => recorded(ws, kind, name));
  return known ? shown(known.source) : (readable(() => named(join(ws.resolve(kind), name))) ?? null);
}

/** What the owner is asked before an update, and the word that says yes to exactly this. */
export class UpdateAsk extends Error {
  constructor(
    text: string,
    readonly yes: string,
  ) {
    super(text);
  }
}

/** The hash of what is in a folder, but what a module's own server keeps there. */
function codeHash(kind: CodeKind, dir: string): string {
  return folderHash(dir, kind === "modules" ? [MODULE_DATA_DIR] : []);
}

/** Where an update comes from; throws the ask when the owner has not said yes to it as things stand. */
function agreedSource(ws: Workspace, kind: CodeKind, name: string, dir: string, yes: string | undefined): string {
  const known = recorded(ws, kind, name);
  const said = named(dir);
  const source = known?.source ?? said;
  if (!source) throw new Error(`${name} was not installed from a repository; there is nothing to update from`);
  const now = codeHash(kind, dir);
  const why: string[] = [];
  if (!known) why.push(`KOS has no record of where ${name} came from. Its folder says ${source}. Update from there? Any changes in the folder are lost.`);
  else {
    if (said && said !== shown(known.source)) why.push(`${name}'s folder now says it is from ${said}. KOS installed it from ${shown(known.source)} and updates from there.`);
    if (now !== known.hash) why.push(`${name}'s folder was changed since KOS installed it. Updating loses those changes.`);
  }
  if (why.length) {
    const text = why.join(" ");
    const word = createHash("sha256").update(JSON.stringify([kind, name, source, now, text])).digest("hex").slice(0, 12);
    if (yes !== word) throw new UpdateAsk(text, word);
  }
  return source;
}

/** What git is given to fetch with: the way out and the owner's ssh agent, no config but these pins, and only network protocols. */
function fetchEnv(): Record<string, string> {
  const names = ["PATH", "HOME", "LANG", "TZ", "SSH_AUTH_SOCK", "SSL_CERT_FILE", "SSL_CERT_DIR", "HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "all_proxy", "no_proxy"];
  const env = Object.fromEntries(names.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))) as Record<string, string>;
  return {
    ...gitHoldEnv({ ...env, GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "credential.helper", GIT_CONFIG_VALUE_0: "", GIT_CONFIG_KEY_1: "submodule.recurse", GIT_CONFIG_VALUE_1: "false", GIT_CONFIG_KEY_2: "http.followRedirects", GIT_CONFIG_VALUE_2: "false" }, { readOnly: true }),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ALLOW_PROTOCOL: "http:https:ssh",
    GIT_TERMINAL_PROMPT: "0",
  };
}

/** A repository, or the folder of it a GitHub tree URL names, cloned into `at`: its files alone, with no .git. */
async function clone(source: string, at: string, runner: Runner): Promise<string> {
  const tree = parseGithubTree(source);
  const checkout = join(at, "repo");
  const url = tree ? `https://github.com/${tree.owner}/${tree.repo}.git` : source;
  try {
    await runner("git", ["clone", "--depth", "1", "--quiet", "--template=", "--no-recurse-submodules", ...(tree ? ["--branch", tree.ref] : []), "--", url, checkout], { cwd: at, env: fetchEnv() });
  } catch (err) {
    const said = (err instanceof Error ? err.message : String(err)).replaceAll(url, shown(url));
    // Followed, it could lead to a plain or a private address the owner never named.
    throw new Error(/returned error: 30\d/.test(said) ? `${shown(url)} has moved, and KOS follows no redirect: give its address now` : said);
  }
  rmSync(join(checkout, ".git"), { recursive: true, force: true });
  let folder = checkout;
  if (tree) {
    folder = join(checkout, ...tree.path.split("/"));
    // A link in the repository could lead the path out of it.
    if (!existsSync(folder) || !statSync(folder).isDirectory() || !realpathSync(folder).startsWith(realpathSync(checkout) + sep)) throw new Error(`${tree.path} is not a folder in ${tree.owner}/${tree.repo}`);
  }
  writeNew(join(folder, ORIGIN_FILE), `${shown(source)}\n`);
  return folder;
}

/** Write a file of KOS's into fetched code, in place of what is there: a link the repository put there is not written through. */
export function writeNew(abs: string, text: string): void {
  rmSync(abs, { recursive: true, force: true });
  writeFileSync(abs, text, { encoding: "utf8", flag: "wx" });
}

/** A file of fetched code as text; never one a link takes from outside the folder. */
export function fetchedText(folder: string, name: string): string {
  const at = realpathSync(join(folder, name));
  if (!at.startsWith(realpathSync(folder) + sep)) throw new Error(`${name} is a link out of it`);
  return readFileSync(at, "utf8");
}

/** The code at `source`, in a folder of KOS's own for as long as `use` runs, and whether it came from a repository. */
async function fetched<T>(source: string, runner: Runner, use: (folder: string, fromGit: boolean) => T): Promise<T> {
  const base = fetchFolder();
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const at = mkdtempSync(join(base, "code-"));
  try {
    const fromGit = isGitSource(source);
    if (fromGit) return use(await clone(source, at, runner), true);
    const from = resolve(source);
    if (!existsSync(from) || !statSync(from).isDirectory()) throw new Error(`${source} is neither a git URL nor a folder`);
    cpSync(from, join(at, "copy"), { recursive: true, verbatimSymlinks: true });
    return use(join(at, "copy"), false);
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}

const taken = (abs: string): boolean => lstatSync(abs, { throwIfNoEntry: false }) !== undefined;

/** Put fetched code at modules/<name> or skills/<name>, whole or not at all; a module's own data/ stays. */
function place(ws: Workspace, kind: CodeKind, name: string, folder: string): void {
  const root = ws.resolve(kind);
  const dir = join(root, name);
  const id = randomBytes(6).toString("hex");
  const next = join(root, `.new-${id}-${name}`);
  const old = join(root, `.old-${id}-${name}`);
  const data = (at: string): string => join(at, MODULE_DATA_DIR);
  try {
    cpSync(folder, next, { recursive: true, verbatimSymlinks: true });
    if (!taken(dir)) {
      renameSync(next, dir);
      return;
    }
    renameSync(dir, old);
    const keeps = kind === "modules" && taken(data(old));
    try {
      if (keeps) {
        rmSync(data(next), { recursive: true, force: true });
        renameSync(data(old), data(next));
      }
      renameSync(next, dir);
    } catch (err) {
      if (keeps && !taken(data(old))) renameSync(data(next), data(old));
      renameSync(old, dir);
      throw err;
    }
    rmSync(old, { recursive: true, force: true });
  } finally {
    rmSync(next, { recursive: true, force: true });
  }
}

/** A folder and not a link to one: a command can plant either. */
const realFolder = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

/**
 * What a crash in `place` left, put right at boot: a folder moved aside with
 * nothing in its place goes back, its data/ with it, and the rest is cleared.
 */
export function recoverCode(ws: Workspace): void {
  for (const kind of ["modules", "skills"] as const) {
    const root = ws.resolve(kind);
    const left = (existsSync(root) ? readdirSync(root) : []).flatMap((entry) => {
      const [, which, id, name] = /^\.(new|old)-([0-9a-f]{12})-(.+)$/.exec(entry) ?? [];
      return name === undefined ? [] : [{ at: join(root, entry), moved: which === "old", next: join(root, `.new-${id}-${name}`), dir: join(root, name) }];
    });
    // Both halves of one that could not be put back stay: its data may be in either.
    const kept = new Set<string>();
    const each = (at: string, next: string, work: () => void): void => {
      try {
        work();
      } catch (err) {
        kept.add(at).add(next);
        console.warn(`modules: what an update left half done stays: ${err instanceof Error ? err.message : String(err)}`);
      }
    };
    for (const { at, moved, next, dir } of left) {
      each(at, next, () => {
        if (!moved || taken(dir) || !realFolder(at)) return;
        const data = join(next, MODULE_DATA_DIR);
        if (kind === "modules" && !taken(join(at, MODULE_DATA_DIR)) && realFolder(next) && taken(data)) renameSync(data, join(at, MODULE_DATA_DIR));
        renameSync(at, dir);
      });
    }
    for (const { at, next } of left) if (!kept.has(at)) each(at, next, () => rmSync(at, { recursive: true, force: true }));
  }
  // One made lately may be another KOS's or the kos command's, still at work.
  for (const entry of existsSync(fetchFolder()) ? readdirSync(fetchFolder()) : []) {
    const at = join(fetchFolder(), entry);
    if (Date.now() - (lstatSync(at, { throwIfNoEntry: false })?.mtimeMs ?? 0) > FETCH_STALE_MS) rmSync(at, { recursive: true, force: true });
  }
}

export interface Landed<M> {
  name: string;
  manifest: M;
  origin: string | null;
  /** The hash of what came, taken before the workspace had it: what a pin is made of. */
  hash: string;
}

/** Reads fetched code's manifest and readies the folder; throws when it is not what it should be. */
type Read<M> = (folder: string) => { name: string; manifest: M };

/** Fetch code from an address or a folder and put it in the workspace under the name `read` gives it. */
export async function installCode<M>(ws: Workspace, kind: CodeKind, source: string, runner: Runner | undefined, read: Read<M>): Promise<Landed<M>> {
  // One that cannot be read stops this before anything is put in place.
  record.read(ws.root);
  return fetched(source, runner ?? run, (folder, fromGit) => {
    const { name, manifest } = read(folder);
    const hash = codeHash(kind, folder);
    mkdirSync(ws.resolve(kind), { recursive: true });
    place(ws, kind, name, folder);
    note(ws, kind, name, fromGit ? { source, hash } : undefined);
    return { name, manifest, origin: originOf(ws, kind, name), hash };
  });
}

/** Whether modules/<name> or skills/<name> is there, a link included. */
export function codeThere(ws: Workspace, kind: CodeKind, name: string): boolean {
  return taken(join(ws.resolve(kind), name));
}

/**
 * The owner's own update: fetched anew from where KOS installed it, and the
 * folder replaced. Throws an UpdateAsk when KOS has no record of that, the
 * folder names another address, or it was changed; `yes` is that ask's word.
 */
export async function updateCode<M>(ws: Workspace, kind: CodeKind, name: string, options: { run?: Runner; yes?: string }, read: Read<M>): Promise<Landed<M>> {
  const dir = join(ws.resolve(kind), name);
  if (!lstatSync(dir).isDirectory()) throw new Error(`${kind}/${name} is a link, not a folder; there is nothing to update`);
  const source = agreedSource(ws, kind, name, dir, options.yes);
  return fetched(source, options.run ?? run, (folder) => {
    const { manifest } = read(folder);
    const hash = codeHash(kind, folder);
    // Again, now it is here: a change made while it was fetched is asked about too.
    agreedSource(ws, kind, name, dir, options.yes);
    place(ws, kind, name, folder);
    note(ws, kind, name, { source, hash });
    return { name, manifest, origin: shown(source), hash };
  });
}

/** Delete one's folder and what KOS knew of it. */
export function removeCode(ws: Workspace, kind: CodeKind, name: string): void {
  rmSync(join(ws.resolve(kind), name), { recursive: true, force: true });
  note(ws, kind, name);
}
