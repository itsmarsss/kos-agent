import { fork, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { AsyncLocalStorage } from "node:async_hooks";

import { ranIn, turnStop } from "../kernel/caller.js";
import { openReadOnlyDatabase, type Db } from "../store/db.js";
import { DB_FILENAME, type Workspace } from "../store/workspace.js";
import { isKernelTable, KERNEL_TABLE_PREFIXES, KERNEL_TABLES, ownerOf, tableNames, type Owner } from "../tools/fence.js";
import { ownTables, readCode, tablesIn, unnamedIn, type SkillCode } from "./code.js";
import { MANIFEST_FILE } from "./manifest.js";
import { fold, LANDINGS, TOO_LONG, WORK_ENV, type Answer, type Ask, type Copied, type CopyPlan, type Landed } from "./tableswork.js";

/**
 * The tables a script skill runs on: a copy of the project tables, its own
 * for the run's length, never the database. What a run that ended well
 * changed in it goes back in one transaction (skills/tableswork.ts).
 *
 * A skill gets every project table its code names, whichever project's it is,
 * as the owner's yes was to that code; its own projects' tables and those of
 * no project, or every project's where it says none; and of those it does
 * not name, only the ones that are quick to copy. KOS's own tables are not
 * in it: a name of one answers with why.
 *
 * The copies are in ~/.kos-skills, on the disk and not in ~/.kos, which is
 * shut to a skill too: no other jailed program reads the owner's home. Each
 * run's folder is the owner's alone and goes with the run; one a crash left
 * is removed at the next start, which also tells whether its changes are in.
 */

/** A table the code does not name is copied up to this size. */
const MOST_UNNAMED = 32_000_000;
/** What the disk keeps free past a copy. */
const SPARE = 500_000_000;
/** The longest any one step on the copy may take, for one that hangs: a copy of gigabytes is minutes. */
const STEP_MS = 15 * 60_000;
/** Longest what a run changed holds the database as it goes in: KOS waits meanwhile, and gives up on its own write at 5 s. */
const MOST_LOCKED_MS = 2_000;
/** Longest a run waits for those before it. */
const MOST_WAIT_MS = 10 * 60_000;
/** A copy that took this long is told of. */
export const LONG_COPY_MS = 5_000;

const copiesOf = (root: string): string => join(realpathSync(homedir()), ".kos-skills", createHash("sha256").update(realpathSync(root)).digest("hex").slice(0, 16));

/** The workspace's folder of copies goes with the last of them. */
function tidy(base: string): void {
  try {
    rmdirSync(base);
  } catch {
    // Another run's copy is in it, or it is gone.
  }
}

/** Folders of runs going on in this process. */
const going = new Set<string>();

/** What a run's folder says of it, for the start after a crash. */
interface RunNote {
  skill: string;
  /** The run in runs_log it was a step of. */
  run?: number;
}

/** A run KOS stopping cut off, and whether what it wrote to its tables is in. */
export interface CutRun extends RunNote {
  landed: boolean;
}

/** The process at work on a copy ended before it answered. */
class Ended extends Error {}

/** One process at work on one copy. */
class Worker {
  private readonly child: ChildProcess;
  private ended?: string;

  constructor() {
    const here = fileURLToPath(import.meta.url);
    const source = here.endsWith(".ts");
    this.child = fork(join(dirname(here), source ? "tableswork.ts" : "tableswork.js"), [], {
      env: { PATH: "/usr/bin:/bin", [WORK_ENV]: "1" },
      execArgv: source ? ["--experimental-strip-types", "--no-warnings"] : [],
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    this.child.on("error", (err) => (this.ended = err.message));
    this.child.on("exit", (code, signal) => (this.ended ??= signal === TOO_LONG ? "putting it in held KOS's database for too long, so it was taken back: have it change fewer rows in a run" : `the work on its tables ended early (${signal ?? code})`));
  }

  ask(ask: Ask): Promise<Copied | Landed | null> {
    return new Promise((resolve, reject) => {
      if (this.ended !== undefined) return reject(new Ended(this.ended));
      const done = (settle: () => void): void => {
        clearTimeout(timer);
        this.child.off("message", heard);
        this.child.off("close", gone);
        settle();
      };
      const heard = (answer: unknown): void => done(() => ("error" in (answer as Answer) ? reject(new Error((answer as { error: string }).error)) : resolve((answer as { ok: Copied | Landed | null }).ok)));
      const gone = (): void => done(() => reject(new Ended(this.ended ?? "the work on its tables ended early")));
      const timer = setTimeout(() => this.child.kill("SIGKILL"), STEP_MS);
      this.child.on("message", heard);
      this.child.on("close", gone);
      this.child.send(ask, () => undefined);
    });
  }

  end(): void {
    if (this.child.connected) this.child.disconnect();
  }
}

/** The projects a skill says it is for, by its own folder's word; none where it says none. */
function projectsOf(skillDir: string): string[] {
  try {
    const said = (JSON.parse(readFileSync(join(skillDir, MANIFEST_FILE), "utf8")) as { projects?: unknown }).projects;
    return Array.isArray(said) ? said.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

function slugs(db: Db): Owner[] {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'manifest'").get() ? (db.prepare("SELECT slug, name FROM manifest").all() as Owner[]) : [];
}

const has = (db: Db, table: string): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;

/** Whether the run of this id put its changes in. */
const landed = (db: Db, id: string): boolean => has(db, LANDINGS) && db.prepare(`SELECT 1 FROM ${LANDINGS} WHERE id = ?`).get(id) !== undefined;

/** Whether a table's new rows may take other ids than their copy gave them: the code never learns them (unnamedIn), and no trigger hands them on. */
function idFree(db: Db, code: Code, table: string): boolean {
  const keys = db.prepare("SELECT name, type FROM pragma_table_xinfo(?) WHERE pk > 0").all(table) as { name: string; type: string }[];
  if (keys.length !== 1 || keys[0]!.type.toUpperCase() !== "INTEGER" || !unnamedIn(code, table, keys[0]!.name)) return false;
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? COLLATE NOCASE").get(table) === undefined;
}

/** Which tables a skill of this code and these projects is given. */
export function tablesFor(db: Db, code: Pick<SkillCode, "words" | "strings">, projects: readonly string[]): Pick<CopyPlan, "tables" | "shut"> {
  const all = tableNames(db).filter((t) => !t.toLowerCase().startsWith("sqlite_"));
  const owners = slugs(db);
  const tables = all.flatMap((name) => {
    if (isKernelTable(name)) return [];
    const named = code.words.has(fold(name));
    const owner = ownerOf(name, owners);
    return named || !projects.length || !owner || projects.includes(owner.slug) ? [{ name, named }] : [];
  });
  const given = new Set(tables.map((t) => t.name));
  // Only those the code has a word for: a view that answers with why stops SQLite renaming anything beside it.
  const shut = all.filter((t) => !given.has(t) && code.words.has(fold(t))).map((name) => ({ name, why: ownTables([name]) }));
  return { tables, shut };
}

/** One run's place in the lines for its tables. */
interface Place {
  who: string;
  before: Place[];
  over: boolean;
  done: Promise<void>;
}

/** The last in the line for each table: a run waits for all before it in its lines and no other, so none is passed over and no two wait for each other. */
const lines = new Map<string, Place>();

/** Who holds up a place: the first still going of those before it, not one that waits itself. */
function holding(place: Place): string {
  const next = place.before.find((p) => !p.over);
  return next ? holding(next) : place.who;
}

/** Waits until no earlier run that names one of these is going; the hook given back lets the next one go. Throws past `mostMs`, and when its turn is stopped. */
export async function turnAt(names: readonly string[], who = "another run", mostMs = MOST_WAIT_MS): Promise<() => void> {
  const keys = [...new Set(names)];
  const before = [...new Set(keys.flatMap((k) => lines.get(k) ?? []))];
  let done!: () => void;
  const place: Place = { who, before, over: false, done: new Promise<void>((free) => (done = free)) };
  for (const key of keys) lines.set(key, place);
  const free = (): void => {
    place.over = true;
    for (const key of keys) if (lines.get(key) === place) lines.delete(key);
    done();
  };
  const ahead = Promise.all(before.map((p) => p.done));
  const signal = turnStop.getStore();
  let timer: NodeJS.Timeout | undefined;
  let stopped: (() => void) | undefined;
  try {
    await Promise.race([
      ahead,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`it waited ${mostMs < 60_000 ? `${Math.round(mostMs / 1000)} s` : `${Math.round(mostMs / 60_000)} min`} for ${holding(place)}, which has the same tables and is still running, so it did not run`)), mostMs);
        stopped = () => reject(new Error("stopped as it waited for its tables"));
        if (signal?.aborted) stopped();
        signal?.addEventListener("abort", stopped);
      }),
    ]);
  } catch (err) {
    // It leaves, but whoever waits for it still waits for those before it.
    void ahead.then(free);
    throw err;
  } finally {
    clearTimeout(timer);
    if (stopped) signal?.removeEventListener("abort", stopped);
  }
  return free;
}

/** The turn a run has, for what it does inside. */
const turnHeld = new AsyncLocalStorage<string>();

/** Whether what is running now has this skill's turn. */
export const inTurnOf = (skillDir: string): boolean => turnHeld.getStore() === skillDir;

type Code = Pick<SkillCode, "words" | "strings">;

/** Code that cannot be read is told of when it is kept or run; it names no table here. */
function codeIn(skillDir: string, entry: string): Code {
  try {
    return readCode(skillDir, entry);
  } catch {
    return { words: new Set(), strings: [] };
  }
}

function read<T>(live: string, look: (db: Db) => T): T {
  const db = openReadOnlyDatabase(live);
  try {
    return look(db);
  } finally {
    db.close();
  }
}

/** Runs `work` once no earlier run is on a table this skill names; none of that is the run's own time. */
export async function inSkillTurn<T>(root: string, skillDir: string, entry: string, work: () => Promise<T>, mostWaitMs = MOST_WAIT_MS): Promise<T> {
  const live = join(realpathSync(root), DB_FILENAME);
  const code = codeIn(skillDir, entry);
  const names = (): string[] => [...read(live, (db) => tablesFor(db, code, [])).tables.filter((t) => t.named).map((t) => fold(t.name)), ...tablesIn(code.strings)];
  const until = Date.now() + mostWaitMs;
  for (let keys = new Set(names()); ; ) {
    const next = await turnAt([...keys].map((t) => `${live}\0${t}`), basename(skillDir), Math.max(0, until - Date.now()));
    try {
      // One made while it waited, which its code has a word for: it goes back in line for that one too.
      const more = names().filter((t) => !keys.has(t));
      if (!more.length) return await turnHeld.run(skillDir, work);
      keys = new Set([...keys, ...more]);
    } finally {
      next();
    }
  }
}

export interface OpenedTables {
  /** The one folder of its own the skill may write: the copy is in it, as KOS_DB says. */
  folder: string;
  db: string;
  copied: Copied;
  /** Its code has the name of KOS's own database, which it cannot open. */
  byPath: boolean;
  /** Whether the skill wrote anything to its copy. */
  wrote(): boolean;
  /** Throws for what could not be kept, on a test, where nothing is. */
  judge(): Promise<void>;
  /** Puts what it changed in, whole, or throws with why nothing was. */
  land(): Promise<Landed>;
  /** The copy is removed. */
  close(): void;
}

/** What the tests set. */
export interface TablesLimits {
  mostUnnamed?: number;
  spare?: number;
  longCopyMs?: number;
  mostLockedMs?: number;
  mostWaitMs?: number;
}

/** Makes a skill's copy, of the tables as they are now: a real run's is made in its turn (`inSkillTurn`). */
export async function openTables(root: string, skillDir: string, entry: string, kind: "run" | "test", limits: TablesLimits = {}): Promise<OpenedTables> {
  if (kind === "run" && !inTurnOf(skillDir)) throw new Error("a skill's tables are opened in its turn");
  const code = codeIn(skillDir, entry);
  const live = join(realpathSync(root), DB_FILENAME);
  const base = copiesOf(root);
  const id = randomUUID();
  const dir = join(base, id);
  const folder = join(dir, "open");
  const note = join(dir, "run.json");
  const db = join(folder, DB_FILENAME);
  let worker: Worker | undefined;
  const close = (): void => {
    worker?.end();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    tidy(base);
    going.delete(dir);
  };
  const plan = read(live, (reader): CopyPlan => {
    const { tables, shut } = tablesFor(reader, code, projectsOf(skillDir));
    return {
      live,
      copy: db,
      changes: join(dir, "changes.sqlite"),
      tables,
      shut,
      unnamed: tables.filter((t) => t.named && idFree(reader, code, t.name)).map((t) => fold(t.name)),
      most: limits.mostUnnamed ?? MOST_UNNAMED,
      spare: limits.spare ?? SPARE,
      mostLockedMs: limits.mostLockedMs ?? MOST_LOCKED_MS,
      kos: { names: [...KERNEL_TABLES], prefixes: KERNEL_TABLE_PREFIXES },
    };
  });
  try {
    going.add(dir);
    mkdirSync(base, { recursive: true, mode: 0o700 });
    mkdirSync(dir, { mode: 0o700 });
    mkdirSync(folder, { mode: 0o700 });
    const run = ranIn.getStore();
    if (kind === "run") writeFileSync(note, JSON.stringify({ skill: basename(skillDir), ...(run === undefined ? {} : { run }) } satisfies RunNote), { mode: 0o600 });
    for (const file of [db, plan.changes]) closeSync(openSync(file, "wx", 0o600));
    worker = new Worker();
    const copied = (await worker.ask({ copy: plan })) as Copied;
    const stamp = (): string => [db, `${db}-wal`].map((p) => { const s = lstatSync(p, { throwIfNoEntry: false }); return p === db ? `${s?.ino}:${s?.size}:${s?.mtimeMs}` : String(s?.size ?? 0); }).join();
    const made = stamp();
    const kept = join(dir, DB_FILENAME);
    /** Out of the skill's reach, and nothing but a database it wrote: no link, and no journal, whose own words SQLite would follow. */
    const take = (): string => {
      for (const [from, to] of [[db, kept], [`${db}-wal`, `${kept}-wal`]] as const) {
        const at = lstatSync(from, { throwIfNoEntry: false });
        if (!at && from !== db) continue;
        if (!at?.isFile() || at.nlink !== 1) throw new Error("its tables are not where it was given them");
        renameSync(from, to);
      }
      if ((lstatSync(`${db}-journal`, { throwIfNoEntry: false })?.size ?? 0) > 0) throw new Error("it ended in the middle of a write to its tables");
      return kept;
    };
    return {
      folder,
      db,
      copied,
      byPath: code.strings.some((s) => s.includes(DB_FILENAME)),
      wrote: () => stamp() !== made,
      judge: async () => void (await worker!.ask({ judge: take() })),
      land: async () => {
        try {
          return (await worker!.ask({ land: { kept: take(), id, note } })) as Landed;
        } catch (err) {
          // It may have ended after they went in, before it could say so: the row they went in with tells.
          if (err instanceof Ended && read(live, (now) => landed(now, id))) return { rows: {}, tables: [] };
          throw err;
        }
      },
      close,
    };
  } catch (err) {
    close();
    throw err;
  }
}

/**
 * At a start, for the one host that runs this workspace: the copies runs
 * that KOS stopping cut off left behind are removed, and each run told of
 * as landed whole or not at all, by the row its changes went in with.
 */
export function sweepTables(ws: Workspace): CutRun[] {
  const base = copiesOf(ws.root);
  const left = existsSync(base) ? readdirSync(base).filter((name) => !going.has(join(base, name))) : [];
  const cut: CutRun[] = [];
  // The write lock is held, so a process that outlived KOS has landed by now, or finds its run's file gone and does not.
  ws.db.transaction(() => {
    for (const name of left) {
      const note = join(base, name, "run.json");
      const said = noteIn(note);
      rmSync(note, { force: true });
      if (said) cut.push({ ...said, landed: landed(ws.db, name) });
    }
    if (has(ws.db, LANDINGS)) ws.db.prepare(`DELETE FROM ${LANDINGS}`).run();
  }).immediate();
  for (const name of left) rmSync(join(base, name), { recursive: true, force: true, maxRetries: 3 });
  tidy(base);
  return cut;
}

function noteIn(file: string): RunNote | undefined {
  try {
    const said = JSON.parse(readFileSync(file, "utf8")) as Partial<RunNote>;
    return typeof said.skill === "string" ? { skill: said.skill, ...(typeof said.run === "number" ? { run: said.run } : {}) } : undefined;
  } catch {
    return undefined;
  }
}

/** A cut run as its chat and its row in Runs say it. */
export function cutLine(cut: CutRun): string {
  return cut.landed ? `The skill ${cut.skill} had ended: all it wrote to its tables was kept.` : `The skill ${cut.skill} was cut off: nothing it wrote to its tables was kept.`;
}
