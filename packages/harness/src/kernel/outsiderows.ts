import { createHash } from "node:crypto";

import type { Db } from "../store/db.js";
import { isKernelTable } from "../tools/fence.js";
import type { RowMark } from "./rowmarks.js";

/**
 * The rows whose words came from outside: written in a turn that had read
 * outside text, or copied from such a row. A turn that reads one is tainted
 * by it; the table's other rows are not outside text for standing beside it.
 *
 * Each cell is kept by a digest of all that was left in it, so it counts for as
 * long as it says any of that: rewritten by the owner, in a chat, on a page
 * or by hand, the row is clean, and put back by an undo it is not. Numbers,
 * dates and ticks say nothing, and are not kept. This is apart from the
 * marks a job's fixed post asks by (rowmarks.ts), which only the owner
 * clears.
 */

/** Which of a table's rows hold outside words now. */
export type OutsideRowids = readonly number[] | "all";

const WHOLE = "*";

/** A cell's text where it could hold words; undefined for a number, a date, a tick or nothing. */
function wordsOf(value: unknown): string | undefined {
  if (Buffer.isBuffer(value)) return `x:${value.toString("hex")}`;
  if (typeof value !== "string") return undefined;
  return /[^\d\s:.,+\-/TZ]/.test(value) ? value : undefined;
}

function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 24);
}

export class OutsideRows {
  /** What could not be written down, held until it can be: counted meanwhile as if it had been. */
  private unsaved: RowMark[] = [];

  /** `failed` is told when the store cannot be written; `unsaved` marks are tried again at each save. */
  constructor(
    private readonly db: Db,
    private readonly failed: (err: unknown) => void,
  ) {
    this.db.exec(`CREATE TABLE IF NOT EXISTS outside_cells (tbl TEXT NOT NULL, row TEXT NOT NULL, col TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY (tbl, row, col, digest)) WITHOUT ROWID`);
  }

  /** Keep the cells these marks name as they stand now. */
  keep(marks: readonly RowMark[]): void {
    this.unsaved.push(...marks.filter((m) => !isKernelTable(m.table)));
    this.save();
  }

  /** Write down what is held; whether nothing is left to. */
  save(): boolean {
    if (!this.unsaved.length) return true;
    try {
      this.db.transaction(() => this.unsaved.forEach((mark) => this.write(mark)))();
      this.unsaved = [];
      return true;
    } catch (err) {
      this.failed(err);
      return false;
    }
  }

  private write({ table, rowid, columns }: RowMark): void {
    const put = this.db.prepare(`INSERT OR IGNORE INTO outside_cells (tbl, row, col, digest) VALUES (?, ?, ?, ?)`);
    if (rowid === WHOLE) {
      put.run(table, WHOLE, WHOLE, "");
      return;
    }
    for (const [column, value] of Object.entries(this.rowAt(table, rowid) ?? {})) {
      const col = column.toLowerCase();
      if (columns !== "*" && !columns.includes(col)) continue;
      const words = wordsOf(value);
      if (words !== undefined) put.run(table, String(rowid), col, digest(words));
    }
  }

  private rowAt(table: string, rowid: number): Record<string, unknown> | undefined {
    try {
      return this.db.prepare(`SELECT * FROM "${table.replace(/"/g, '""')}" WHERE rowid = ?`).get(rowid) as Record<string, unknown> | undefined;
    } catch (err) {
      // Its table is gone, and its words with it; anything else is a read that failed, not an answer.
      if (err instanceof Error && err.message.startsWith("no such table")) return undefined;
      throw err;
    }
  }

  /** The table's rows that hold outside words now. */
  of(table: string): OutsideRowids {
    const at = table.toLowerCase();
    const held = this.unsaved.filter((m) => m.table === at);
    if (held.some((m) => m.rowid === WHOLE)) return "all";
    const cells = this.db.prepare(`SELECT row, col, digest FROM outside_cells WHERE tbl = ?`).all(at) as { row: string; col: string; digest: string }[];
    if (cells.some((c) => c.row === WHOLE)) return "all";
    const out = new Set(held.flatMap((m) => (m.rowid === WHOLE ? [] : [m.rowid])));
    const rows = new Map<number, Record<string, unknown>>();
    for (const cell of cells) {
      const rowid = Number(cell.row);
      if (out.has(rowid)) continue;
      if (!rows.has(rowid)) rows.set(rowid, Object.fromEntries(Object.entries(this.rowAt(at, rowid) ?? {}).map(([k, v]) => [k.toLowerCase(), v])));
      const words = wordsOf(rows.get(rowid)![cell.col]);
      if (words !== undefined && digest(words) === cell.digest) out.add(rowid);
    }
    return [...out];
  }

  /** Whether any of the table's rows holds outside words now. */
  has(table: string): boolean {
    return this.of(table).length > 0;
  }

  /** The tables that hold such a row now. */
  tables(): string[] {
    const kept = this.db.prepare(`SELECT DISTINCT tbl FROM outside_cells`).pluck().all() as string[];
    return [...new Set([...kept, ...this.unsaved.map((m) => m.table)])].filter((table) => this.has(table));
  }

  /** A table or a column renamed takes its rows with it. */
  renamed(change: { table: string; renameTo?: string; column?: string; columnTo?: string }): void {
    const table = change.table.toLowerCase();
    if (change.column && change.columnTo) this.db.prepare(`UPDATE OR REPLACE outside_cells SET col = ? WHERE tbl = ? AND col = ?`).run(change.columnTo.toLowerCase(), table, change.column.toLowerCase());
    else if (change.renameTo) this.db.prepare(`UPDATE OR REPLACE outside_cells SET tbl = ? WHERE tbl = ?`).run(change.renameTo.toLowerCase(), table);
  }
}
