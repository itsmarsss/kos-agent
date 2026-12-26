import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";

import { ROWID_NAMES } from "../systems/identifiers.js";
import type { Db } from "./db.js";

/**
 * Which writes were KOS's own while a program ran beside it. A program
 * opens the database on a connection of its own, so what this connection
 * wrote meanwhile (the owner ticking a task) is not the program's. SQLite
 * tells them apart: a temp trigger fires for this connection's writes alone,
 * and `data_version` moves for the others' alone.
 */

/** A row's cells by column, each as comparable text. */
export type Cells = Map<string, string>;

/** One write of KOS's own to a row: what it held before, and after; absent where there was, or is, no row. */
export interface OwnWrite {
  was?: Cells;
  now?: Cells;
}
/** KOS's own writes by table and rowid, in order. */
export type OwnWrites = Map<string, Map<number, OwnWrite[]>>;

/** A cell as text two reads of it compare equal by. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Buffer.isBuffer(value)) return `x:${value.toString("hex")}`;
  return `${typeof value}:${String(value)}`;
}

/** The function the triggers call. Maintenance may read their text, the token in it, so the sql fence refuses the name to every statement. */
export const OWN_WRITE_FUNCTION = "kos_own_write";
const TRIGGER = "kos_own_";
/** The most arguments an SQL function is sure to take: a table with more columns than fit is not watched. */
const ARGS_MAX = 127;

/** What each watch going on a connection is told, by its token. */
const watches = new WeakMap<Db, Map<string, (args: readonly unknown[]) => void>>();

function watchesOf(db: Db): Map<string, (args: readonly unknown[]) => void> {
  const kept = watches.get(db);
  if (kept) return kept;
  const made = new Map<string, (args: readonly unknown[]) => void>();
  db.function(OWN_WRITE_FUNCTION, { varargs: true }, (token: unknown, ...args: unknown[]) => {
    made.get(String(token))?.(args);
    return null;
  });
  watches.set(db, made);
  return made;
}

const quoted = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** Triggers that tell of every row this connection inserts, updates or deletes in a table, each cell before and after. */
function triggersFor(token: string, n: number, table: string, columns: readonly string[]): string {
  const cells = (row: "old" | "new"): string[] => columns.map((c) => `${row}.${quoted(c)}`);
  const told = (args: readonly string[]): string => `BEGIN SELECT ${OWN_WRITE_FUNCTION}('${token}', ${[n, ...args].join(", ")}); END`;
  const on = (what: string): string => `CREATE TEMP TRIGGER ${quoted(`${TRIGGER}${token}_${n}_${what}`)} AFTER ${what} ON main.${quoted(table)}`;
  return [
    `${on("INSERT")} ${told(["NULL", "new.rowid", ...cells("new")])};`,
    `${on("UPDATE")} ${told(["old.rowid", "new.rowid", ...cells("old"), ...cells("new")])};`,
    `${on("DELETE")} ${told(["old.rowid", "NULL", ...cells("old")])};`,
  ].join("\n");
}

/**
 * Watch these tables for this connection's own writes until the hook given
 * back is called, which says what they were. A table without rowids or with
 * too many columns, or a connection busy with a read, is not watched: its
 * writes are then nobody's known own.
 */
export function watchOwnWrites(db: Db, tables: readonly string[]): () => OwnWrites {
  const out: OwnWrites = new Map();
  const token = randomBytes(16).toString("hex");
  const watched: { table: string; columns: string[] }[] = [];
  for (const table of tables) {
    try {
      const columns = db.prepare(`SELECT * FROM main.${quoted(table)}`).columns().map((c) => c.name);
      if (columns.length * 2 + 4 > ARGS_MAX || columns.some((c) => ROWID_NAMES.has(c.toLowerCase()))) continue;
      db.exec(triggersFor(token, watched.length, table, columns));
      watched.push({ table: table.toLowerCase(), columns: columns.map((c) => c.toLowerCase()) });
    } catch {
      dropTriggers(db, `${TRIGGER}${token}_${watched.length}_`);
    }
  }
  watchesOf(db).set(token, ([n, from, to, ...values]) => {
    const at = watched[Number(n)];
    if (!at) return;
    const cells = (start: number): Cells => new Map(at.columns.map((c, i) => [c, cellText(values[start + i])]));
    const rows = out.get(at.table) ?? new Map<number, OwnWrite[]>();
    out.set(at.table, rows);
    const add = (rowid: number, write: OwnWrite): void => void rows.set(rowid, [...(rows.get(rowid) ?? []), write]);
    const was = from === null ? undefined : cells(0);
    const now = to === null ? undefined : cells(was ? at.columns.length : 0);
    if (was && now && from === to) return add(Number(from), { was, now });
    if (was) add(Number(from), { was });
    if (now) add(Number(to), { now });
  });
  return () => {
    watchesOf(db).delete(token);
    dropTriggers(db, `${TRIGGER}${token}_`);
    return out;
  };
}

function dropTriggers(db: Db, prefix: string): void {
  try {
    const names = db.prepare(`SELECT name FROM temp.sqlite_master WHERE type = 'trigger' AND substr(name, 1, ?) = ?`).pluck().all(prefix.length, prefix) as string[];
    for (const name of names) db.exec(`DROP TRIGGER IF EXISTS temp.${quoted(name)}`);
  } catch {
    // Busy with a read: one left fires for a watch that is gone, and is not heard.
  }
}

/** Stop watching for a change to a table's columns, which SQLite refuses while a trigger names one: what KOS writes after is not known for its own. */
export function endOwnWatches(db: Db): void {
  dropTriggers(db, TRIGGER);
}

/**
 * Whether anyone but this connection may have written the database since the
 * hook was made. By SQLite's count of the others' commits, and by the main
 * file's change time, for a program that writes it without SQLite. One that
 * edits the `-wal` file in place moves neither; this connection's cache would
 * hide that from a second read as well.
 */
export function watchOthersWrites(db: Db): () => boolean {
  const seen = (): string => `${String(db.pragma("data_version", { simple: true }))}:${statSync(db.name, { bigint: true }).ctimeNs}`;
  const before = seen();
  return () => seen() !== before;
}
