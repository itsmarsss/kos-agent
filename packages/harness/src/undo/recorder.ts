import { placePath, summarizeAction, type FileHome } from "@kos/shared";

import { projectTables, reachesFurther } from "../kernel/rowmarks.js";
import type { Db } from "../store/db.js";
import { reverseSql, type ChangeSpec } from "../systems/migrate.js";
import type { PageStore } from "../systems/pages.js";
import { planOf } from "../tools/fence.js";
import { artifactChanges, artifactRefusal, readArtifacts, type Artifacts } from "./artifacts.js";
import { effectsOf, type Effects } from "./effects.js";
import { TURN_BYTES_MAX, type Budget, type FileWatch, type Watched } from "./files.js";
import type { Entry, TurnRef, UndoJournal } from "./journal.js";
import { readTables, rowChanges, type Tables } from "./rows.js";

/**
 * Journals a call: reads what it could change before it runs, compares
 * after, and adds the difference to its turn's journal. Wraps every call
 * a turn makes on either engine (kernel/guarded.ts) and every yes that runs
 * after its turn ended (kernel/decisions.ts). It never stops a call: a
 * look that fails is put on the sheet as something KOS could not keep.
 */

export interface RecorderDeps {
  journal: UndoJournal;
  files: FileWatch;
  db: () => Db;
  pages?: () => PageStore | undefined;
  /** The tables of the owner's task lists. */
  taskTables: () => string[];
  /** Secret values out of what the sheet shows of a call. */
  scrub: (text: string) => string;
  /** Bytes a turn may keep of files as they were; TURN_BYTES_MAX unless said. */
  turnBytes?: number;
}

/** Where a call runs: its turn's home, for placing paths and a program's write roots. */
export interface CallPlace {
  home?: FileHome;
  /** The run's jail may write the whole workspace (Maintenance): what it changes past the watched folders is looked for too. */
  wide?: boolean;
}

/** The target of the item that says a program may have written where nothing could look. */
export const UNWATCHED = "unwatched";

interface Before {
  files?: Watched;
  /** A wide writer's whole write scope, looked at without copies, and the roots that were copied. */
  scope?: { watched: Watched; copied: string[] };
  tables?: Tables;
  artifacts?: Artifacts;
  migration: number;
}

/** Turns kept in memory for their caps; a turn older than this many is long over. */
const BUDGETS_KEPT = 64;
/** Things journaled lately, remembered this long to tell one call's changes from another's running beside it. */
const RECENT_MS = 60 * 60_000;

export class UndoRecorder {
  private readonly budgets = new Map<string, Budget>();
  /** What each call journaled last, by kind and target: which call, and when. */
  private readonly recent = new Map<string, { call: number; at: number }>();
  private calls = 0;

  constructor(private readonly deps: RecorderDeps) {}

  /** Look before a call; the returned hook looks after it and journals the difference. Undefined for a read. */
  watch(turn: TurnRef, tool: string, input: Record<string, unknown>, place: CallPlace = {}): (() => void) | undefined {
    const effects = effectsOf(tool, input);
    if (!Object.keys(effects).length) return undefined;
    if (effects.outside) return () => this.keep(turn, tool, [this.outside(tool, input)]);
    let before: Before;
    try {
      before = this.before(effects, input, place);
    } catch (err) {
      return () => this.keep(turn, tool, [this.unwatched(tool, input, err)]);
    }
    const call = ++this.calls;
    const started = Date.now();
    return () => {
      let entries: Entry[];
      try {
        entries = this.ownOnly(this.after(turn, before), call, started);
      } catch (err) {
        entries = [this.unwatched(tool, input, err)];
      }
      this.keep(turn, tool, entries);
    };
  }

  /** Into the journal; a journal that cannot be written never fails the call, which has already run. */
  private keep(turn: TurnRef, tool: string, entries: readonly Entry[]): void {
    try {
      this.deps.journal.record(turn, tool, entries);
    } catch (err) {
      console.warn(`[undo] could not journal ${tool}:`, err instanceof Error ? err.message : String(err));
    }
  }

  /**
   * A call's changes less what another call journaled while it ran: a long
   * program watching a whole folder sees a file another chat wrote meanwhile,
   * which is that chat's turn's to undo, not this one's.
   */
  private ownOnly(entries: readonly Entry[], call: number, started: number): Entry[] {
    const now = Date.now();
    for (const [key, at] of this.recent) if (now - at.at > RECENT_MS) this.recent.delete(key);
    const own = entries.filter((e) => {
      const other = this.recent.get(`${e.kind}\u0000${e.target}`);
      return !other || other.call === call || other.at < started;
    });
    for (const e of own) this.recent.set(`${e.kind}\u0000${e.target}`, { call, at: now });
    return own;
  }

  private before(effects: Effects, input: Record<string, unknown>, place: CallPlace): Before {
    const db = this.deps.db();
    const paths = this.pathsOf(effects, input, place.home ?? { folder: "" });
    const tables = this.tablesOf(db, effects, input);
    const pages = effects.artifacts ? this.deps.pages?.() : undefined;
    const home = place.home ?? { folder: "" };
    // A program that may write past what is copied is looked at whole, without copies, so nothing it changed goes unlisted.
    const wide = effects.writeRoots === true && !paths.includes("") && (place.wide === true || effects.wide === true || home.folder === "");
    return {
      ...(paths.length ? { files: this.deps.files.before(paths, effects.stage === true) } : {}),
      ...(wide ? { scope: { watched: this.deps.files.before([""], false), copied: paths } } : {}),
      ...(tables.length ? { tables: readTables(db, tables) } : {}),
      ...(pages ? { artifacts: readArtifacts(pages) } : {}),
      migration: newestMigration(db),
    };
  }

  private after(turn: TurnRef, before: Before): Entry[] {
    const db = this.deps.db();
    const entries: Entry[] = [];
    for (const m of migrationsSince(db, before.migration)) {
      const reversible = reverseSql(m.slug, m.spec) !== undefined;
      entries.push({ kind: "schema", target: String(m.id), before: null, after: { id: m.id, slug: m.slug, op: m.op, sql: m.sql }, kept: reversible, ...(reversible ? {} : { why: "not undoable: schema" }) });
      // A table the call made and filled: its rows go before it does.
      if (m.op === "create_table") {
        const made = readTables(db, [m.table]).get(m.table);
        if (made && made !== "large") for (const [rowid, row] of made) entries.push({ kind: "row", target: `${m.table}#${rowid}`, before: null, after: row, kept: true });
      }
    }
    if (before.files) {
      const budget = this.budgetOf(turn.key);
      for (const c of this.deps.files.after(before.files, budget).changes) {
        entries.push({ kind: "file", target: c.path, before: c.before, after: c.after, kept: c.kept, ...(c.why ? { why: c.why } : {}) });
      }
    }
    if (before.scope) entries.push(...this.beyondCopied(before.scope, entries));
    if (before.tables) {
      const { rows, large } = rowChanges(before.tables, readTables(db, [...before.tables.keys()]));
      for (const r of rows) entries.push({ kind: "row", target: `${r.table}#${r.rowid}`, before: r.before, after: r.after, kept: true });
      for (const table of large) entries.push({ kind: "row", target: `${table}#*`, before: null, after: null, kept: false, why: "the table is too large to keep its rows: changes to it stay" });
    }
    const pages = before.artifacts ? this.deps.pages?.() : undefined;
    if (before.artifacts && pages) {
      for (const c of artifactChanges(before.artifacts, readArtifacts(pages))) {
        const why = artifactRefusal(c);
        entries.push({ kind: "artifact", target: c.id, before: c.before, after: c.after, kept: why === undefined, ...(why ? { why } : {}) });
      }
    }
    return entries;
  }

  /** What a wide writer changed past the folders copied for it: listed, never put back; or, when the look was capped, that it may have. */
  private beyondCopied(scope: NonNullable<Before["scope"]>, seen: readonly Entry[]): Entry[] {
    const { changes, truncated } = this.deps.files.after(scope.watched, { left: 0 });
    if (truncated) return [{ kind: "outside", target: UNWATCHED, before: null, after: null, kept: false, why: "A program may have written outside the watched folders: too many files to look at them all" }];
    const known = new Set(seen.filter((e) => e.kind === "file").map((e) => e.target));
    const under = (path: string): boolean => scope.copied.some((r) => path === r || path.startsWith(`${r}/`));
    return changes
      .filter((c) => !known.has(c.path) && !under(c.path))
      .map((c) => ({ kind: "file", target: c.path, before: c.before.kind === "absent" ? { kind: "absent" } : c.before, after: c.after, kept: false, why: "changed by a program, not kept" }));
  }

  /** The workspace paths a call could change, placed from its home; a path outside the workspace is the jail's to refuse. */
  private pathsOf(effects: Effects, input: Record<string, unknown>, home: FileHome): string[] {
    const named = (effects.paths ?? []).map((p) => placePath(home, p).path);
    return [...named, ...(effects.writeRoots ? writeRoots(input, home) : [])].filter((p) => !p.startsWith("/"));
  }

  private tablesOf(db: Db, effects: Effects, input: Record<string, unknown>): string[] {
    const { tables } = effects;
    if (!tables) return [];
    if (tables === "tasks") return this.deps.taskTables();
    if (tables === "projects") return projectTables(db);
    if (tables !== "plan") return [...tables];
    const params = Array.isArray(input["params"]) ? (input["params"] as unknown[]) : [];
    const written = planOf(db, String(input["sql"]), params)?.writes ?? projectTables(db);
    return written.length && reachesFurther(db, written) ? projectTables(db) : written;
  }

  private budgetOf(key: string): Budget {
    let budget = this.budgets.get(key);
    if (!budget) {
      budget = { left: this.deps.turnBytes ?? TURN_BYTES_MAX };
      this.budgets.set(key, budget);
      while (this.budgets.size > BUDGETS_KEPT) this.budgets.delete(this.budgets.keys().next().value!);
    }
    return budget;
  }

  private said(tool: string, input: Record<string, unknown>): string {
    return this.deps.scrub(summarizeAction(tool, input));
  }

  private outside(tool: string, input: Record<string, unknown>): Entry {
    return { kind: "outside", target: tool, before: null, after: null, kept: false, why: this.said(tool, input) };
  }

  private unwatched(tool: string, input: Record<string, unknown>, err: unknown): Entry {
    const message = err instanceof Error ? err.message : String(err);
    return { kind: "outside", target: tool, before: null, after: null, kept: false, why: `${this.said(tool, input)} (KOS could not journal it: ${this.deps.scrub(message)})` };
  }
}

/** The most paths a command's words are watched for. */
const NAMED_MAX = 32;

/**
 * Where a program's run is watched: the whole workspace only when the
 * owner let it write there by name; a project's or a blob's own folder and
 * scratch/; at the root, scratch/, the folder it runs in and the paths its
 * command names, rather than every file in the workspace before each run.
 */
export function writeRoots(input: Record<string, unknown>, home: FileHome): string[] {
  if (input["writes"] === "workspace") return [""];
  if (home.folder !== "") return [home.folder, ...(home.also ?? []), "scratch"];
  const cwd = typeof input["cwd"] === "string" && input["cwd"].trim() ? placePath(home, input["cwd"].trim()).path : "";
  const command = typeof input["command"] === "string" ? input["command"] : "";
  const words = command
    .split(/[\s;|&<>()`'"]+/)
    .filter((w) => w && !w.startsWith("-") && !/[$=]|:\/\//.test(w))
    .map((w) => w.replace(/^\.\//, ""))
    .map((w) => (/[*?[]/.test(w) ? w.slice(0, w.search(/[*?[]/)).replace(/\/[^/]*$/, "") : w))
    .filter((w) => w !== "" && w !== "." && w !== "~")
    .slice(0, NAMED_MAX)
    .map((w) => placePath(home, cwd ? `${cwd}/${w}` : w).path);
  return [...new Set(["scratch", ...(cwd ? [cwd] : []), ...words])].filter((p) => p !== "");
}

interface Made {
  id: number;
  slug: string;
  op: string;
  sql: string;
  spec: ChangeSpec;
  /** The physical table a create made. */
  table: string;
}

function hasLedger(db: Db): boolean {
  return db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'`).get() !== undefined;
}

function newestMigration(db: Db): number {
  if (!hasLedger(db)) return 0;
  return (db.prepare(`SELECT COALESCE(MAX(id), 0) AS id FROM schema_migrations`).get() as { id: number }).id;
}

/** Schema changes recorded since `id`, with the physical table a create made. */
function migrationsSince(db: Db, id: number): Made[] {
  if (!hasLedger(db)) return [];
  const rows = db.prepare(`SELECT id, project_slug, op, sql, spec_json FROM schema_migrations WHERE id > ? ORDER BY id`).all(id) as { id: number; project_slug: string; op: string; sql: string; spec_json: string }[];
  return rows.map((r) => ({ id: r.id, slug: r.project_slug, op: r.op, sql: r.sql, spec: JSON.parse(r.spec_json) as ChangeSpec, table: /^CREATE TABLE (\S+)/.exec(r.sql)?.[1] ?? "" }));
}
