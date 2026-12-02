import { isSqlWrite } from "../risk/rules.js";
import type { Db } from "../store/db.js";
import { isKernelTable, planOf, tableNames } from "../tools/fence.js";

/**
 * What a write made in a tainted turn changed, cell by cell, so a job's
 * fixed post can tell its own rows from ones a run that read outside text
 * wrote (kernel/jobposts.ts). Told by SQLite itself: each table a write can
 * touch is read before and after it runs, and compared by rowid and column,
 * never guessed from the statement's words. A table past ROWS_MAX rows, or
 * one without rowids, is too big to compare and is marked whole.
 */

/** A change kept: a row's columns, or a whole table ("*" for both). */
export interface RowMark {
  table: string;
  rowid: number | "*";
  columns: string[] | "*";
}

/** What a call could write, read before it runs: the returned hook compares after. Undefined for a call that writes no rows. */
export interface RowWrites {
  watch(tool: string, input: Record<string, unknown>, tainted: boolean): (() => void) | undefined;
}

/** The most rows a table is compared by; past it, a write marks the table whole. */
export const ROWS_MAX = 5000;
/** The most marks kept; past it, a table's rows collapse into one whole-table mark. */
const MARKS_MAX = 5000;
const ROWID = "__kos_rowid";

/** A table's rows by rowid, each cell as comparable text; "large" past the cap or without rowids. */
export type TableRows = Map<number, Map<string, string>> | "large";
export type Snapshot = Map<string, TableRows>;

/** A cell as text two reads of it compare equal by. */
function cell(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Buffer.isBuffer(value)) return `x:${value.toString("hex")}`;
  return `${typeof value}:${String(value)}`;
}

/** The project tables a write could change: every table but KOS's own. */
export function projectTables(db: Db): string[] {
  return tableNames(db).filter((t) => !isKernelTable(t));
}

/** Read these tables as they are now, each by rowid, or as "large". */
export function snapshot(db: Db, tables: readonly string[]): Snapshot {
  const out: Snapshot = new Map();
  for (const table of new Set(tables.map((t) => t.toLowerCase()))) {
    if (isKernelTable(table)) continue;
    const quoted = `"${table.replace(/"/g, '""')}"`;
    try {
      const { n } = db.prepare(`SELECT count(*) AS n FROM ${quoted}`).get() as { n: number };
      if (n > ROWS_MAX) {
        out.set(table, "large");
        continue;
      }
      const rows = new Map<number, Map<string, string>>();
      for (const row of db.prepare(`SELECT rowid AS ${ROWID}, * FROM ${quoted}`).all() as Record<string, unknown>[]) {
        const cells = new Map<string, string>();
        for (const [column, value] of Object.entries(row)) if (column !== ROWID) cells.set(column.toLowerCase(), cell(value));
        rows.set(Number(row[ROWID]), cells);
      }
      out.set(table, rows);
    } catch {
      // No such table yet, or no rowids: one made by this write is read after it, whole.
      out.set(table, "large");
    }
  }
  return out;
}

/**
 * What changed between two reads: each row added or changed, by the columns
 * that differ (all of them for a new row), and each large table whole. A
 * row removed is not kept: what is left was there before the write.
 */
export function changes(before: Snapshot, after: Snapshot): RowMark[] {
  const out: RowMark[] = [];
  for (const [table, now] of after) {
    const was = before.get(table);
    if (now === "large" || was === "large") {
      out.push({ table, rowid: "*", columns: "*" });
      continue;
    }
    for (const [rowid, cells] of now) {
      const old = was?.get(rowid);
      if (!old) {
        out.push({ table, rowid, columns: "*" });
        continue;
      }
      const changed = [...cells].filter(([column, value]) => old.get(column) !== value).map(([column]) => column);
      if (changed.length) out.push({ table, rowid, columns: changed });
    }
  }
  return out;
}

const union = (a: string[] | "*", b: string[] | "*"): string[] | "*" => (a === "*" || b === "*" ? "*" : [...new Set([...a, ...b])]);

/** Marks with these added: a row's columns joined, a whole table taking its rows, the oldest tables made whole past the cap. */
export function addMarks(kept: readonly RowMark[], added: readonly RowMark[]): RowMark[] {
  const out = kept.map((m) => ({ ...m }));
  for (const mark of added) {
    if (out.some((m) => m.table === mark.table && m.rowid === "*" && m.columns === "*")) continue;
    if (mark.rowid === "*") {
      const rest = out.filter((m) => m.table !== mark.table);
      out.length = 0;
      out.push(...rest, { ...mark });
      continue;
    }
    const at = out.find((m) => m.table === mark.table && m.rowid === mark.rowid);
    if (at) at.columns = union(at.columns, mark.columns);
    else out.push({ ...mark });
  }
  while (out.length > MARKS_MAX) {
    const table = out[0]!.table;
    const rest = out.filter((m) => m.table !== table);
    out.length = 0;
    out.push(...rest, { table, rowid: "*", columns: "*" });
  }
  return out;
}

/** Marks with these cells cleared: a later clean write to a row, or the owner's yes to a post of it. A whole-table mark stays. */
export function clearMarks(kept: readonly RowMark[], cleared: readonly RowMark[]): RowMark[] {
  const out: RowMark[] = [];
  for (const mark of kept) {
    const hit = cleared.find((c) => c.table === mark.table && c.rowid === mark.rowid && mark.rowid !== "*");
    if (!hit) {
      out.push(mark);
      continue;
    }
    if (hit.columns === "*") continue;
    const left = mark.columns === "*" ? "*" : mark.columns.filter((c) => !hit.columns.includes(c));
    if (left === "*" || left.length) out.push({ ...mark, columns: left });
  }
  return out;
}

export function isRowMark(value: unknown): value is RowMark {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.table === "string" &&
    (v.rowid === "*" || typeof v.rowid === "number") &&
    (v.columns === "*" || (Array.isArray(v.columns) && v.columns.every((c) => typeof c === "string")))
  );
}

/** Marks after a table is renamed, dropped, or a column of it is renamed or dropped. */
export function migrateMarks(kept: readonly RowMark[], change: { table: string; renameTo?: string; drop?: boolean; column?: string; columnTo?: string }): RowMark[] {
  const table = change.table.toLowerCase();
  return kept.flatMap((mark): RowMark[] => {
    if (mark.table !== table) return [mark];
    if (change.drop && !change.column) return [];
    if (change.renameTo && !change.column) return [{ ...mark, table: change.renameTo.toLowerCase() }];
    if (!change.column || mark.columns === "*") return [mark];
    const column = change.column.toLowerCase();
    const columns = change.columnTo ? mark.columns.map((c) => (c === column ? change.columnTo!.toLowerCase() : c)) : mark.columns.filter((c) => c !== column);
    return columns.length ? [{ ...mark, columns }] : [];
  });
}

/** Tools besides sql that write project rows, or run code that can. */
const ROW_WRITERS = new Set(["tasks.add", "tasks.complete", "tasks.create_list", "skills.run", "skills.test", "shell.run", "python.run"]);

/**
 * What a call could write, read before it runs: a sql write's tables as
 * SQLite plans it, every project table for a task tool or a program. In a
 * tainted turn every change is kept; in a clean one only marked tables are
 * read, and the cells it rewrote are cleared.
 */
export function rowWritesOver(dbOf: () => Db, marks: { get(): RowMark[]; set(marks: RowMark[]): void }): RowWrites {
  return {
    watch: (tool, input, tainted) => {
      const db = dbOf();
      let tables: string[];
      if (tool === "sql") {
        const sql = typeof input["sql"] === "string" ? input["sql"] : "";
        if (!sql || !isSqlWrite(sql)) return undefined;
        const params = Array.isArray(input["params"]) ? (input["params"] as unknown[]) : [];
        tables = planOf(db, sql, params)?.writes ?? projectTables(db);
      } else if (ROW_WRITERS.has(tool)) {
        tables = projectTables(db);
      } else {
        return undefined;
      }
      if (!tainted) {
        const marked = new Set(marks.get().map((m) => m.table));
        tables = tables.filter((t) => marked.has(t.toLowerCase()));
      }
      if (!tables.length) return undefined;
      const before = snapshot(db, tables);
      return () => {
        const changed = changes(before, snapshot(db, tables));
        if (changed.length) marks.set(tainted ? addMarks(marks.get(), changed) : clearMarks(marks.get(), changed));
      };
    },
  };
}
