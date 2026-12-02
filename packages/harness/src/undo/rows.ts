import { BYTES_MAX, ROWS_MAX } from "../kernel/rowmarks.js";
import { ROWID_NAMES } from "../systems/identifiers.js";
import type { Db } from "../store/db.js";

/**
 * Rows as a call found and left them, each cell kept exactly (an integer
 * past 2^53, a blob's bytes), so an undo can put a row back, take one the
 * turn added away, or add one it removed, by rowid. The same caps as the
 * row marks (kernel/rowmarks.ts): a table past them is listed whole and
 * not kept.
 */

/** A cell as kept: null, an integer as its digits, a real, text, or a blob as base64. */
export type Cell = null | { i: string } | { r: number } | { s: string } | { b: string };
export type Row = Record<string, Cell>;
export type TableImage = Map<number, Row> | "large";
export type Tables = Map<string, TableImage>;

export interface RowChange {
  table: string;
  rowid: number;
  before: Row | null;
  after: Row | null;
}

const ROWID = "__kos_undo_rowid";

const quote = (name: string): string => `"${name.replace(/"/g, '""')}"`;

function cellOf(value: unknown): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === "bigint") return { i: value.toString() };
  if (typeof value === "number") return { r: value };
  if (Buffer.isBuffer(value)) return { b: value.toString("base64") };
  return { s: String(value) };
}

function valueOf(cell: Cell): unknown {
  if (cell === null) return null;
  if ("i" in cell) return BigInt(cell.i);
  if ("r" in cell) return cell.r;
  if ("b" in cell) return Buffer.from(cell.b, "base64");
  return cell.s;
}

const sizeOf = (cell: Cell): number => (cell === null ? 4 : "s" in cell ? cell.s.length : "b" in cell ? cell.b.length : 16);

/** Two rows hold the same cells. */
export function sameRow(a: Row | null, b: Row | null): boolean {
  if (a === null || b === null) return a === b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && JSON.stringify(a[k]) === JSON.stringify(b[k]));
}

/** Read these tables as they are now, every row by rowid, or "large" past the caps or without rowids. */
export function readTables(db: Db, tables: readonly string[]): Tables {
  const out: Tables = new Map();
  for (const table of new Set(tables)) {
    try {
      const { n } = db.prepare(`SELECT count(*) AS n FROM ${quote(table)}`).get() as { n: number };
      if (n > ROWS_MAX || hidesRowid(db, table)) {
        out.set(table, "large");
        continue;
      }
      const rows = new Map<number, Row>();
      let bytes = 0;
      const stmt = db.prepare(`SELECT rowid AS ${ROWID}, * FROM ${quote(table)}`).safeIntegers(true);
      for (const raw of stmt.iterate() as IterableIterator<Record<string, unknown>>) {
        const row: Row = {};
        for (const [column, value] of Object.entries(raw)) {
          if (column === ROWID) continue;
          row[column] = cellOf(value);
          bytes += column.length + sizeOf(row[column]!);
        }
        rows.set(Number(raw[ROWID]), row);
        if (bytes > BYTES_MAX) break;
      }
      out.set(table, bytes > BYTES_MAX ? "large" : rows);
    } catch {
      // No such table yet (one the call makes is the schema's to undo), or no rowids.
      if (tableExists(db, table)) out.set(table, "large");
    }
  }
  return out;
}

/** A table with a column named for the rowid: reading "rowid" gives that column, so it is not compared by row. */
export function hidesRowid(db: Db, table: string): boolean {
  return (db.prepare(`SELECT name FROM pragma_table_xinfo(?)`).all(table) as { name: string }[]).some((c) => ROWID_NAMES.has(c.name.toLowerCase()));
}

function tableExists(db: Db, table: string): boolean {
  return db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table) !== undefined;
}

/** Each row added, changed or removed between two reads; and the tables too large to compare. */
export function rowChanges(before: Tables, after: Tables): { rows: RowChange[]; large: string[] } {
  const rows: RowChange[] = [];
  const large: string[] = [];
  for (const table of new Set([...before.keys(), ...after.keys()])) {
    const was = before.get(table);
    const now = after.get(table);
    if (was === "large" || now === "large") {
      large.push(table);
      continue;
    }
    // A table made or dropped by the call is the schema's change, not its rows'.
    if (!was || !now) continue;
    for (const rowid of new Set([...was.keys(), ...now.keys()])) {
      const b = was.get(rowid) ?? null;
      const a = now.get(rowid) ?? null;
      if (!sameRow(b, a)) rows.push({ table, rowid, before: b, after: a });
    }
  }
  return { rows, large };
}

/** One row as it is now, or null when it is not there. */
export function rowNow(db: Db, table: string, rowid: number): Row | null {
  const raw = db.prepare(`SELECT * FROM ${quote(table)} WHERE rowid = ?`).safeIntegers(true).get(rowid) as Record<string, unknown> | undefined;
  if (!raw) return null;
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, cellOf(v)]));
}

/** The columns a write may set: a generated column is the database's own. */
function writable(db: Db, table: string): Set<string> {
  const info = db.prepare(`SELECT name, hidden FROM pragma_table_xinfo(?)`).all(table) as { name: string; hidden: number }[];
  return new Set(info.filter((c) => c.hidden === 0).map((c) => c.name));
}

/** Whether a table still has every one of these columns (a generated one counts). */
export function hasColumns(db: Db, table: string, columns: readonly string[]): boolean {
  const now = new Set((db.prepare(`SELECT name FROM pragma_table_xinfo(?)`).all(table) as { name: string }[]).map((c) => c.name));
  return now.size > 0 && columns.every((c) => now.has(c));
}

/** Put a row back as `to` (null: take it away), by rowid. */
export function restoreRow(db: Db, table: string, rowid: number, to: Row | null): void {
  const t = quote(table);
  if (to === null) {
    db.prepare(`DELETE FROM ${t} WHERE rowid = ?`).run(rowid);
    return;
  }
  const columns = writable(db, table);
  const cells = Object.entries(to).filter(([c]) => columns.has(c));
  const values = cells.map(([, cell]) => valueOf(cell));
  const there = db.prepare(`SELECT 1 FROM ${t} WHERE rowid = ?`).get(rowid) !== undefined;
  if (there) {
    if (!cells.length) return;
    db.prepare(`UPDATE ${t} SET ${cells.map(([c]) => `${quote(c)} = ?`).join(", ")} WHERE rowid = ?`).run(...values, rowid);
    return;
  }
  db.prepare(`INSERT INTO ${t} (rowid${cells.map(([c]) => `, ${quote(c)}`).join("")}) VALUES (?${", ?".repeat(cells.length)})`).run(rowid, ...values);
}

/** A cell as the sheet may show it: clipped, and never more than its first characters. */
export function shownCell(cell: Cell | undefined, max = 40): string {
  if (cell === undefined || cell === null) return "empty";
  if ("i" in cell) return cell.i;
  if ("r" in cell) return String(cell.r);
  if ("b" in cell) return `${Math.round((cell.b.length * 3) / 4)} bytes`;
  const one = cell.s.replace(/\s+/g, " ");
  return one.length > max ? `${one.slice(0, max)}…` : one;
}
