import { randomBytes } from "node:crypto";
import { chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, statfsSync, type Stats } from "node:fs";
import { dirname, join } from "node:path";

import { isReservedName, topRefusal } from "../kernel/files.js";
import type { Workspace } from "../store/workspace.js";
import { hashFile, type BlobStore } from "./blobs.js";

/**
 * What a call did to files, told by looking before and after: every file
 * and folder under the paths it could change, the files staged first so
 * the ones it changed can be put back exactly.
 */

export type FileState = { kind: "absent" } | { kind: "dir" } | { kind: "file"; sha: string; size: number; mode: number };

export interface FileChange {
  path: string;
  before: FileState;
  after: FileState;
  /** False when what it was could not be kept: the turn's cap, or a folder too big to copy before the call. */
  kept: boolean;
  why?: string;
}

/** Bytes a turn may keep of files as they were; past it, a changed file is listed but not put back. */
export const TURN_BYTES_MAX = 256 * 1024 * 1024;
/** Files and bytes one call's paths are copied for; past either, the call's changes are listed, not kept. */
export const CALL_FILES_MAX = 10_000;
export const CALL_BYTES_MAX = 256 * 1024 * 1024;

/** The largest file copied before a call that may change it. */
export const FILE_STAGE_MAX = 32 * 1024 * 1024;

/** Free disk below which nothing is copied before a program runs: its changes are listed, not kept. */
export const FREE_FLOOR = 2 * 1024 * 1024 * 1024;

/**
 * Folders never journaled: dependencies, history, browser profiles and
 * KOS's own, rebuilt rather than restored; nothing under them is looked at,
 * copied or listed.
 */
const SKIPPED = new Set([
  "node_modules", ".git", ".kos", ".venv", "__pycache__", ".npm", ".pnpm-store", ".yarn",
  ".mypy_cache", ".pytest_cache", ".ruff_cache", ".gradle", ".next", ".turbo",
  "chrome-profile", ".chrome-profile", "browser-profile", "browser-profiles",
]);
/** What marks a folder as a tool's project, beside which a cache or build folder is the tool's own output. */
const TOOL_ROOT = ["package.json", "Cargo.toml", "pyproject.toml", "setup.py", "requirements.txt", "Makefile", "CMakeLists.txt", "build.gradle", "pom.xml", "go.mod"];
/** Names skipped only where they are a tool's: beside a tool root's marker (a venv by its own pyvenv.cfg); elsewhere they may be the owner's. */
const TOOL_OUTPUT = new Set(["target", "build", "dist", ".cache", ".uv", ".pip", "pip-cache", ".cargo"]);
/** Files never journaled: a database's journal beside it, and lock files. */
const SKIPPED_FILE = /(\.sqlite|\.sqlite3|\.db)-(wal|shm|journal)$|^(SingletonLock|SingletonSocket|SingletonCookie|LOCK)$/;
/** A database file, whose bytes alone are not the database while its journal sits beside it. */
const DATABASE_FILE = /\.(sqlite|sqlite3|db)$/;

type Seen = { kind: "dir" } | { kind: "file"; sig: string; size: number; mode: number; staged?: string; cloned?: boolean; unkept?: string };

/** One call's look before it ran. */
export interface Watched {
  roots: string[];
  seen: Map<string, Seen>;
  stage?: string;
  /** Why nothing was staged: too many files, or a run whose writes are only new outputs. */
  unstaged?: string;
  /** The look stopped at the file cap: what is past it is unknown, so nothing under these roots is put back. */
  truncated?: boolean;
}

/** What is left of a turn's cap; shared by its calls. */
export interface Budget {
  left: number;
}

const sigOf = (st: Stats): string => `${st.ino}:${st.size}:${st.mtimeMs}`;

/** Bytes free on the disk holding `path`; as if plenty when it cannot be told. */
export function freeBytes(path: string): number {
  try {
    const fs = statfsSync(path);
    return fs.bavail * fs.bsize;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

/**
 * The first part of a path that is not there yet, or the path itself: a
 * write to a/b/c.txt where a/ is missing makes a/ too, which is the turn's.
 */
function rootOf(ws: Workspace, rel: string): string {
  const parts = rel.split("/").filter(Boolean);
  for (let i = 1; i <= parts.length; i++) {
    const prefix = parts.slice(0, i).join("/");
    if (!existsSync(ws.resolve(prefix))) return prefix;
  }
  return parts.join("/");
}

export class FileWatch {
  private readonly limits: { files: number; bytes: number };
  private readonly free: () => number;

  constructor(
    private readonly ws: Workspace,
    private readonly blobs: BlobStore,
    options: {
      limits?: { files: number; bytes: number };
      /** Bytes free on the workspace's disk. */
      free?: () => number;
    } = {},
  ) {
    this.limits = options.limits ?? { files: CALL_FILES_MAX, bytes: CALL_BYTES_MAX };
    this.free = options.free ?? (() => freeBytes(ws.root));
  }

  /** Look at these workspace paths before a call; with `stage`, copy every file under them. */
  before(paths: readonly string[], stage: boolean, unstaged = "only its new outputs are listed"): Watched {
    const roots = [...new Set(paths.map((p) => rootOf(this.ws, p)))];
    const { seen, truncated } = this.walk(roots);
    if (truncated) return { roots, seen, truncated, unstaged: "too many files under it to look at" };
    if (!stage) return { roots, seen, unstaged };
    // Low on disk, nothing is copied, not even clones that would cost nothing until changed.
    if (this.free() < FREE_FLOOR) return { roots, seen, unstaged: "disk low" };
    if (this.blobs.full()) return { roots, seen, unstaged: "the undo journal is full" };
    const dir = this.blobs.stage();
    let n = 0;
    // Clones cost nothing until the file changes; only real copies count against the call's cap.
    let realLeft = this.limits.bytes;
    for (const [path, s] of seen) {
      // A big file is not copied on the chance the call changes it; if it does, it is listed and stays.
      if (s.kind !== "file" || s.size > FILE_STAGE_MAX) continue;
      // Put back without its journal, a database could be torn: listed, never restored.
      if (DATABASE_FILE.test(path) && ["-wal", "-journal"].some((end) => existsSync(this.ws.resolve(`${path}${end}`)))) {
        s.unkept = "a database with its journal beside it is not put back by its file alone";
        continue;
      }
      try {
        const copied = this.blobs.copyInto(dir, this.ws.resolve(path), n++, s.size, realLeft);
        if (!copied) continue;
        s.staged = copied.path;
        s.cloned = copied.cloned;
        if (!copied.cloned) realLeft -= s.size;
      } catch {
        // Gone or unreadable between the look and the copy: not kept, and said so if it changed.
      }
    }
    return { roots, seen, stage: dir };
  }

  /** What changed since `before`, keeping what each changed file was while the turn's cap lasts; `truncated` when either look hit the cap. */
  after(before: Watched, budget: Budget): { changes: FileChange[]; truncated: boolean } {
    const { seen: now, truncated } = this.walk(before.roots);
    // A capped look cannot tell a file the call made from one past the cap the first time: none is put back.
    const blind = before.truncated === true || truncated;
    const out: FileChange[] = [];
    try {
      for (const path of [...new Set([...before.seen.keys(), ...now.keys()])].sort()) {
        const was = before.seen.get(path);
        const is = now.get(path);
        if (was?.kind === "dir" && is?.kind === "dir") continue;
        if (was?.kind === "file" && is?.kind === "file" && was.sig === is.sig) continue;
        const after: FileState = !is ? { kind: "absent" } : is.kind === "dir" ? { kind: "dir" } : this.stateOf(path, is);
        const kept = blind ? { state: this.unknown(was), why: "what it was is not kept: too many files under it to look at" } : this.keepBefore(was, before, budget);
        if (kept.state.kind === "file" && after.kind === "file" && kept.state.sha === after.sha) continue;
        out.push({ path, before: kept.state, after, kept: kept.why === undefined, ...(kept.why ? { why: kept.why } : {}) });
      }
    } finally {
      if (before.stage) this.blobs.drop(before.stage);
    }
    return { changes: out, truncated: blind };
  }

  /** A path as it is now: what a later undo compares against what the turn left. */
  now(path: string): FileState {
    const abs = this.ws.resolve(path);
    let st: Stats;
    try {
      st = lstatSync(abs);
    } catch {
      return { kind: "absent" };
    }
    if (st.isDirectory()) return { kind: "dir" };
    if (!st.isFile()) return { kind: "absent" };
    return { kind: "file", sha: hashFile(abs), size: st.size, mode: st.mode & 0o777 };
  }

  /** KOS's own, or a name kept at the top: neither noted nor put back. */
  private kept(top: string): boolean {
    return isReservedName(top) || topRefusal(this.ws.root, top) !== undefined;
  }

  /** Put a path back as it was. A folder is taken away only when it is empty. */
  restore(path: string, to: FileState): void {
    const refused = topRefusal(this.ws.root, path);
    if (refused) throw new Error(refused);
    const abs = this.ws.resolve(path);
    if (to.kind === "dir") {
      if (existsSync(abs) && !lstatSync(abs).isDirectory()) rmSync(abs, { force: true });
      mkdirSync(abs, { recursive: true });
      return;
    }
    if (to.kind === "absent") {
      if (!existsSync(abs)) return;
      if (lstatSync(abs).isDirectory()) rmdirSync(abs);
      else rmSync(abs, { force: true });
      return;
    }
    if (!this.blobs.has(to.sha)) throw new Error("the copy kept of it is gone");
    const there = existsSync(abs) ? lstatSync(abs) : undefined;
    // Written through a hard link, the file's other name elsewhere would change too.
    if (there?.isFile() && there.nlink > 1) throw new Error("it is hard-linked to another file: left as it is");
    if (there?.isDirectory()) rmdirSync(abs);
    mkdirSync(dirname(abs), { recursive: true });
    // Written beside it and moved into place, so nothing reads it half written and a link put there since is replaced, not followed.
    const temp = join(dirname(abs), `.kos-undo-${randomBytes(6).toString("hex")}`);
    try {
      copyFileSync(this.blobs.path(to.sha), temp, constants.COPYFILE_EXCL);
      chmodSync(temp, to.mode);
      if (!lstatSync(temp).isFile()) throw new Error("the copy did not land as a file");
      renameSync(temp, abs);
    } finally {
      rmSync(temp, { force: true });
    }
  }

  /** What a path was, as far as a capped look can say: never a claim that it was not there. */
  private unknown(was: Seen | undefined): FileState {
    if (was?.kind === "dir") return { kind: "dir" };
    return { kind: "file", sha: "", size: was?.kind === "file" ? was.size : 0, mode: was?.kind === "file" ? was.mode : 0o644 };
  }

  private stateOf(path: string, seen: Extract<Seen, { kind: "file" }>): FileState {
    try {
      return { kind: "file", sha: hashFile(this.ws.resolve(path)), size: seen.size, mode: seen.mode };
    } catch {
      return { kind: "absent" };
    }
  }

  private keepBefore(was: Seen | undefined, before: Watched, budget: Budget): { state: FileState; why?: string } {
    if (!was) return { state: { kind: "absent" } };
    if (was.kind === "dir") return { state: { kind: "dir" } };
    const unkept = (why: string): { state: FileState; why: string } => ({ state: { kind: "file", sha: "", size: was.size, mode: was.mode }, why });
    if (was.unkept) return unkept(`what it was is not kept: ${was.unkept}`);
    if (!was.staged) return unkept(`what it was is not kept: ${before.unstaged ?? (was.size > FILE_STAGE_MAX ? "it was too big to copy before the call" : "past the call's cap on copies, or it could not be copied")}`);
    // A clone shares its blocks with what it was copied from until that changed: it is not counted.
    if (!was.cloned && was.size > budget.left) return unkept("what it was is not kept: past the turn's cap on copies");
    if (!was.cloned) budget.left -= was.size;
    const sha = this.blobs.keep(was.staged);
    return { state: { kind: "file", sha, size: was.size, mode: was.mode } };
  }

  /** A cache or build folder a tool made: beside its project's marker, or a venv holding its own pyvenv.cfg. */
  private toolOutput(parent: string, name: string): boolean {
    const at = (p: string): string => this.ws.resolve(parent ? `${parent}/${p}` : p);
    if (name === "venv") return existsSync(at("venv/pyvenv.cfg"));
    return TOOL_OUTPUT.has(name) && TOOL_ROOT.some((marker) => existsSync(at(marker)));
  }

  /** Every file and folder under these roots, by workspace path; links and KOS's own left out; `truncated` past the cap. */
  private walk(roots: readonly string[]): { seen: Map<string, Seen>; truncated: boolean } {
    const out = new Map<string, Seen>();
    let truncated = false;
    const visit = (rel: string): void => {
      if (out.size >= this.limits.files) {
        truncated = true;
        return;
      }
      let st: Stats;
      try {
        st = lstatSync(this.ws.resolve(rel));
      } catch {
        return;
      }
      if (st.isFile()) {
        if (SKIPPED_FILE.test(rel.slice(rel.lastIndexOf("/") + 1))) return;
        out.set(rel, { kind: "file", sig: sigOf(st), size: st.size, mode: st.mode & 0o777 });
        return;
      }
      if (!st.isDirectory()) return;
      if (rel !== "") out.set(rel, { kind: "dir" });
      for (const name of readdirSync(this.ws.resolve(rel))) {
        if (SKIPPED.has(name) || (rel === "" && this.kept(name)) || this.toolOutput(rel, name)) continue;
        visit(rel ? `${rel}/${name}` : name);
      }
    };
    for (const root of roots) {
      const top = root.split("/")[0] ?? "";
      if (SKIPPED.has(top) || (top !== "" && this.kept(top))) continue;
      visit(root);
    }
    return { seen: out, truncated };
  }
}
