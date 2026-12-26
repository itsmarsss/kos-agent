import { createHash } from "node:crypto";

import type { Db } from "../store/db.js";
import { isKernelTable } from "../tools/fence.js";
import { snapshot, type RowMark } from "./rowmarks.js";

/**
 * The rows whose words came from outside: written in a turn that had read
 * outside text, or copied from such a row. A turn that reads one is tainted
 * by it; the table's other rows are not outside text for standing beside it.
 *
 * Each cell is kept by a digest of the letters and digits left in it, so it
 * counts for as long as it says that, however it is spaced, cased or marked
 * up: worded anew by the owner, in a chat, on a page or by hand, the row is
 * clean, and put back by an undo it is not. Numbers, dates and ticks say
 * nothing, and are not kept. This is apart from the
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

/** A trim, a change of case or of punctuation is no rewrite: letters and digits alone are compared, where there are any. */
function digest(text: string): string {
  const said = text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return createHash("sha256").update(said || text).digest("hex").slice(0, 24);
}

type Row = Record<string, unknown>;
type Statement = ReturnType<Db["prepare"]>;

export class OutsideRows {
  /** What could not be written down, held until it can be: counted meanwhile as if it had been. */
  private unsaved: RowMark[] = [];

  /**
   * `failed` is told when the store cannot be written; `unsaved` marks are
   * tried again at each save. `before` gives the rows known from before
   * this store was, kept as it is made and never again: worded anew since,
   * they are clean.
   */
  constructor(
    private readonly db: Db,
    private readonly failed: (err: unknown) => void,
    before: () => readonly RowMark[],
  ) {
    if (this.db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'outside_cells'`).get()) return;
    this.db.transaction(() => {
      this.db.exec(`CREATE TABLE outside_cells (tbl TEXT NOT NULL, row TEXT NOT NULL, col TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY (tbl, row, col, digest)) WITHOUT ROWID`);
      for (const mark of before()) if (mark.rowid !== WHOLE) this.write(mark);
    })();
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

  /**
   * Keep all these tables' cells as they stand, where a call could have
   * written any of them: by row, and whole where a table is too big for
   * that, or without rowids.
   */
  keepTables(tables: readonly string[]): void {
    this.keep([...snapshot(this.db, tables)].flatMap(([table, rows]): RowMark[] => ("print" in rows ? [{ table, rowid: WHOLE, columns: WHOLE }] : [...rows.keys()].map((rowid) => ({ table, rowid, columns: WHOLE })))));
  }

  /** Tables kept whole that are small enough now, kept by the rows they hold instead, which the owner can clear. */
  wholeToRows(): void {
    const whole = this.db.prepare(`SELECT tbl FROM outside_cells WHERE row = ?`).pluck().all(WHOLE) as string[];
    for (const [table, rows] of snapshot(this.db, whole)) {
      if ("print" in rows) continue;
      this.db.transaction(() => {
        this.db.prepare(`DELETE FROM outside_cells WHERE tbl = ? AND row = ?`).run(table, WHOLE);
        for (const rowid of rows.keys()) this.write({ table, rowid, columns: WHOLE });
      })();
    }
  }

  private write({ table, rowid, columns }: RowMark): void {
    const put = this.db.prepare(`INSERT OR IGNORE INTO outside_cells (tbl, row, col, digest) VALUES (?, ?, ?, ?)`);
    if (rowid === WHOLE) {
      put.run(table, WHOLE, WHOLE, "");
      return;
    }
    for (const [column, value] of Object.entries(this.rowAt(this.rowsOf(table), rowid))) {
      const col = column.toLowerCase();
      if (columns !== "*" && !columns.includes(col)) continue;
      const words = wordsOf(value);
      if (words !== undefined) put.run(table, String(rowid), col, digest(words));
    }
  }

  /** Reads a row of the table; undefined when the table is gone, and its words with it. */
  private rowsOf(table: string): Statement | undefined {
    try {
      return this.db.prepare(`SELECT * FROM "${table.replace(/"/g, '""')}" WHERE rowid = ?`);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("no such table")) return undefined;
      throw err;
    }
  }

  private rowAt(rows: Statement | undefined, rowid: number): Row {
    return (rows?.get(rowid) as Row | undefined) ?? {};
  }

  /** The table's rows that hold outside words now. */
  of(table: string): OutsideRowids {
    const at = table.toLowerCase();
    return this.whole(at) ? "all" : [...this.holding(at)];
  }

  /** Whether any of the table's rows holds outside words now: looks no further than the first. */
  has(table: string): boolean {
    const at = table.toLowerCase();
    return this.whole(at) || this.holding(at).next().done !== true;
  }

  private whole(table: string): boolean {
    return this.unsaved.some((m) => m.table === table && m.rowid === WHOLE) || this.db.prepare(`SELECT 1 FROM outside_cells WHERE tbl = ? AND row = ?`).get(table, WHOLE) !== undefined;
  }

  private *holding(table: string): Generator<number, void> {
    const held = new Set(this.unsaved.flatMap((m) => (m.table === table && m.rowid !== WHOLE ? [m.rowid] : [])));
    yield* held;
    const kept = new Map<number, Map<string, Set<string>>>();
    for (const { row, col, digest: left } of this.db.prepare(`SELECT row, col, digest FROM outside_cells WHERE tbl = ?`).all(table) as { row: string; col: string; digest: string }[]) {
      const cells = kept.get(Number(row)) ?? new Map<string, Set<string>>();
      cells.set(col, (cells.get(col) ?? new Set()).add(left));
      kept.set(Number(row), cells);
    }
    if (!kept.size) return;
    const rows = this.rowsOf(table);
    for (const [rowid, cells] of kept) {
      if (held.has(rowid)) continue;
      const says = Object.entries(this.rowAt(rows, rowid)).some(([column, value]) => {
        const words = wordsOf(value);
        return words !== undefined && cells.get(column.toLowerCase())?.has(digest(words)) === true;
      });
      if (says) yield rowid;
    }
  }

  /** Tables that are gone take their marks with them: one made later by the same name starts clean. */
  dropped(tables: readonly string[]): void {
    const gone = new Set(tables.map((t) => t.toLowerCase()));
    this.unsaved = this.unsaved.filter((m) => !gone.has(m.table));
    for (const table of gone) this.db.prepare(`DELETE FROM outside_cells WHERE tbl = ?`).run(table);
  }

  /** A table or a column renamed takes its rows with it. */
  renamed(change: { table: string; renameTo?: string; column?: string; columnTo?: string }): void {
    const table = change.table.toLowerCase();
    if (change.column && change.columnTo) this.db.prepare(`UPDATE OR REPLACE outside_cells SET col = ? WHERE tbl = ? AND col = ?`).run(change.columnTo.toLowerCase(), table, change.column.toLowerCase());
    else if (change.renameTo) this.db.prepare(`UPDATE OR REPLACE outside_cells SET tbl = ? WHERE tbl = ?`).run(change.renameTo.toLowerCase(), table);
  }
}
