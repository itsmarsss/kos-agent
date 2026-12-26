import { createHash } from "node:crypto";

import { isSqlWrite } from "../risk/rules.js";
import type { Db } from "../store/db.js";
import { cellText, watchOthersWrites, watchOwnWrites, type Cells, type OwnWrites } from "../store/ownwrites.js";
import { ROWID_NAMES } from "../systems/identifiers.js";
import { codeOf, isKernelTable, planOf, tableNames } from "../tools/fence.js";

/**
 * What a write made in a tainted turn changed, cell by cell, so a job's
 * fixed post can tell its own rows from ones a run that read outside text
 * wrote (kernel/jobposts.ts). Told by SQLite itself: each table a write can
 * touch is read before and after it runs, and compared by rowid and column,
 * never guessed from the statement's words. A table past ROWS_MAX rows, or
 * one without rowids, is compared as one thing, and marked whole if it changed.
 */

/** A change kept: a row's columns, or a whole table ("*" for both). */
export interface RowMark {
  table: string;
  rowid: number | "*";
  columns: string[] | "*";
  /** The scheduled job whose own runs alone wrote it; absent once any other turn did (a chat, a guest's, another job's). */
  job?: number;
}

/** The job behind every one of these marks, or undefined when any of them had another writer. */
function jointJob(marks: readonly RowMark[]): number | undefined {
  const job = marks[0]?.job;
  return job !== undefined && marks.every((m) => m.job === job) ? job : undefined;
}

/** A mark with its writer set to `job`, or to none. */
function writtenBy(mark: RowMark, job: number | undefined): RowMark {
  const { job: _was, ...rest } = mark;
  return job === undefined ? rest : { ...rest, job };
}

/** What a call could write, read before it runs: the returned hook compares after and names the tables whose cells changed. Undefined for a call not watched. */
export interface RowWrites {
  /**
   * `job` is the scheduled job whose run makes the call, when one does: the
   * marks it leaves are that job's own. `conversationId` is the chat that
   * makes it, never whichever turn started last.
   */
  watch(tool: string, input: Record<string, unknown>, tainted: boolean, job?: number, conversationId?: string): (() => string[]) | undefined;
}

/** The most rows a table is compared by; past it, a write to it marks it whole. */
export const ROWS_MAX = 5000;
/** The most bytes of cells a table is compared by; past it, a write to it marks it whole. */
export const BYTES_MAX = 8 * 1024 * 1024;
/** The most marks kept; past it, a table's rows collapse into one whole-table mark. */
const MARKS_MAX = 5000;
const ROWID = "__kos_rowid";
/** The most bytes of a large table read to tell whether it changed; past it, its count of rows and last rowid tell for the rest. */
const PRINT_MAX = 16 * 1024 * 1024;

/** A table's rows by rowid, each cell as comparable text; past either cap or without rowids, one print of all it holds, `cut` when not all was read. */
export type TableRows = Map<number, Cells> | { print: string; cut: boolean };
export type Snapshot = Map<string, TableRows>;

/** The project tables a write could change: every table but KOS's own. */
export function projectTables(db: Db): string[] {
  return tableNames(db).filter((t) => !isKernelTable(t));
}

/** One print of a table too big to keep by row: the same for as long as nothing in it changed. */
function printOf(db: Db, quoted: string, rowids: boolean): { print: string; cut: boolean } {
  const hash = createHash("sha256");
  const { n, last } = db.prepare(`SELECT count(*) AS n, ${rowids ? "max(rowid)" : "NULL"} AS last FROM ${quoted}`).get() as { n: number; last: number | null };
  let bytes = 0;
  for (const row of db.prepare(`SELECT * FROM ${quoted}`).raw().iterate() as IterableIterator<unknown[]>) {
    const text = row.map((value) => { const at = cellText(value); return `${at.length}:${at}`; }).join("");
    hash.update(text);
    bytes += text.length;
    if (bytes > PRINT_MAX) break;
  }
  return { print: `${n}:${last}:${hash.digest("hex")}`, cut: bytes > PRINT_MAX };
}

/** Read these tables as they are now, each by rowid or as one print; one not there is left out. */
export function snapshot(db: Db, tables: readonly string[]): Snapshot {
  const out: Snapshot = new Map();
  for (const table of new Set(tables.map((t) => t.toLowerCase()))) {
    if (isKernelTable(table)) continue;
    const kind = db.prepare(`SELECT wr FROM pragma_table_list(?) WHERE schema = 'main'`).get(table) as { wr: number } | undefined;
    if (kind) out.set(table, look(db, table, kind.wr === 0));
  }
  return out;
}

function look(db: Db, table: string, rowids: boolean): TableRows {
  const quoted = `"${table.replace(/"/g, '""')}"`;
  // A column named for the rowid hides it: such a table is told as one thing.
  const byRow = rowids && !(db.prepare(`SELECT name FROM pragma_table_xinfo(?)`).all(table) as { name: string }[]).some((c) => ROWID_NAMES.has(c.name.toLowerCase()));
  const { n } = db.prepare(`SELECT count(*) AS n FROM ${quoted}`).get() as { n: number };
  if (!byRow || n > ROWS_MAX) return printOf(db, quoted, byRow);
  const rows = new Map<number, Cells>();
  let bytes = 0;
  for (const row of db.prepare(`SELECT rowid AS ${ROWID}, * FROM ${quoted}`).iterate() as IterableIterator<Record<string, unknown>>) {
    const cells: Cells = new Map();
    for (const [column, value] of Object.entries(row)) {
      if (column === ROWID) continue;
      const text = cellText(value);
      bytes += column.length + text.length;
      cells.set(column.toLowerCase(), text);
    }
    rows.set(Number(row[ROWID]), cells);
    if (bytes > BYTES_MAX) break;
  }
  return bytes > BYTES_MAX ? printOf(db, quoted, true) : rows;
}

/** The columns that differ in a row between two moments, all of them for a new one; undefined where none do, or the row went. */
function differ(old: Cells | undefined, now: Cells | undefined): string[] | "*" | undefined {
  if (!now) return undefined;
  if (!old) return "*";
  const columns = [...now].filter(([column, value]) => old.get(column) !== value).map(([column]) => column);
  return columns.length ? columns : undefined;
}

/**
 * What changed between two reads: each row added or changed, by the columns
 * that differ (all of them for a new row), and each large table that
 * changed, whole. A row removed is not kept: what is left was there before
 * the write. A table `written` names, too big to read to its end, counts as
 * changed. What `own` says KOS wrote meanwhile is left out: a row is
 * compared up to each of those writes, and on from it.
 */
export function changes(before: Snapshot, after: Snapshot, written: readonly string[] = [], own?: OwnWrites): RowMark[] {
  const out: RowMark[] = [];
  for (const [table, now] of after) {
    const was = before.get(table);
    if ("print" in now || (was && "print" in was)) {
      const same = "print" in now && was && "print" in was && now.print === was.print && !(now.cut && written.includes(table));
      if (!same) out.push({ table, rowid: "*", columns: "*" });
      continue;
    }
    for (const [rowid, cells] of now) {
      let columns: string[] | "*" | undefined;
      let held = was?.get(rowid);
      for (const write of [...(own?.get(table)?.get(rowid) ?? []), { was: cells }]) {
        const changed = differ(held, write.was);
        if (changed) columns = union(columns ?? [], changed);
        held = write.now;
      }
      if (columns) out.push({ table, rowid, columns });
    }
  }
  return out;
}

const union = (a: string[] | "*", b: string[] | "*"): string[] | "*" => (a === "*" || b === "*" ? "*" : [...new Set([...a, ...b])]);

/**
 * Marks with these added: a row's columns joined, a whole table taking its
 * rows, the oldest tables made whole past the cap. A mark keeps its job
 * only while that job's runs are its only writers.
 */
export function addMarks(kept: readonly RowMark[], added: readonly RowMark[]): RowMark[] {
  let out = kept.map((m) => ({ ...m }));
  for (const mark of added) {
    const whole = out.findIndex((m) => m.table === mark.table && m.rowid === "*" && m.columns === "*");
    if (whole >= 0) {
      out[whole] = writtenBy(out[whole]!, jointJob([out[whole]!, mark]));
      continue;
    }
    if (mark.rowid === "*") {
      const table = out.filter((m) => m.table === mark.table);
      out = [...out.filter((m) => m.table !== mark.table), writtenBy(mark, jointJob([...table, mark]))];
      continue;
    }
    const at = out.findIndex((m) => m.table === mark.table && m.rowid === mark.rowid);
    if (at >= 0) out[at] = writtenBy({ ...out[at]!, columns: union(out[at]!.columns, mark.columns) }, jointJob([out[at]!, mark]));
    else out.push({ ...mark });
  }
  while (out.length > MARKS_MAX) {
    const table = out[0]!.table;
    const job = jointJob(out.filter((m) => m.table === table));
    out = [...out.filter((m) => m.table !== table), writtenBy({ table, rowid: "*", columns: "*" }, job)];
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
    (v.columns === "*" || (Array.isArray(v.columns) && v.columns.every((c) => typeof c === "string"))) &&
    (v.job === undefined || typeof v.job === "number")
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

/** Task tools: they write a project's list from the call's own words, reading no other row. */
const TASK_WRITERS = new Set(["tasks.add", "tasks.complete", "tasks.create_list"]);
/** Programs: they can read and write any table. */
const PROGRAMS = new Set(["skills.run", "skills.test", "shell.run", "python.run"]);

/** The project tables a call other than sql could write: a task tool's own list, any of them for a program. */
export function couldWrite(db: Db, tool: string, input: Record<string, unknown>): string[] {
  if (PROGRAMS.has(tool)) return projectTables(db);
  if (!TASK_WRITERS.has(tool) || typeof input["instance"] !== "string") return [];
  const list = input["instance"].toLowerCase();
  return projectTables(db).filter((t) => t.toLowerCase() === `${list}_items`);
}

/**
 * Read these tables before a program runs, and compare after: the changes it
 * made, not KOS's own meanwhile. Undefined where nothing but KOS wrote, so
 * there is nothing to read again. In a tainted turn a table too big to read
 * to its end counts as changed, as it cannot be told that it was not.
 */
function besideProgram(db: Db, tablesOf: () => string[], tainted: boolean): () => { after: Snapshot; changed: RowMark[] } | undefined {
  const others = watchOthersWrites(db);
  const before = snapshot(db, tablesOf());
  const own = watchOwnWrites(db, [...before].filter(([, rows]) => !("print" in rows)).map(([table]) => table));
  return () => {
    const mine = own();
    if (!others()) return undefined;
    const after = snapshot(db, tablesOf());
    return { after, changed: changes(before, after, tainted ? [...after.keys()] : [], mine) };
  };
}

/** What a row watcher is told by the kernel. */
export interface RowWatchDeps {
  marks: { get(): RowMark[]; set(marks: RowMark[]): void };
  /** Whether the jail keeps the database from the program this call runs: nothing it does reaches a row, so no table is read. */
  keptFrom?: (tool: string, input: Record<string, unknown>, conversationId: string | undefined) => boolean;
  /** Tables a turn reading them is tainted by, beside the marked ones: a guest project's, or one a tainted program wrote. */
  taintedTable?: (table: string) => boolean;
  /** A promoted script skill whose files are as approved: in a clean turn, its fixed code is the owner's, not the model's. */
  ownerCode?: (tool: string, input: Record<string, unknown>) => boolean;
  /** The tables jobs' fixed posts read: where the owner's code is checked for a kept value it copied. */
  postTables?: () => string[];
  /** The text of every kept cell now, for spotting a copy of one. */
  markedValues?: () => string[];
  /** Keeps the cells whose words came from outside, for whoever reads them back (outsiderows.ts). */
  keepOutside?: (cells: readonly RowMark[]) => void;
}

/** A value given outright: a literal (each string already a `?`), a parameter or NULL. */
const GIVEN = String.raw`(?:\?\d*|[:@$]\w+|[+-]?\d+(?:\.\d+)?|null)`;
const LITERAL_UPDATE = new RegExp(String.raw`^\s*update\s+(?:main\.)?\w+\s+set\s+\w+\s*=\s*${GIVEN}(?:\s*,\s*\w+\s*=\s*${GIVEN})*\s*(?:where\b(?!.*\breturning\b)[^;]*)?;?\s*$`, "is");
const LITERAL_INSERT = new RegExp(String.raw`^\s*insert\s+into\s+(?:main\.)?\w+\s*(?:\([\w\s,]*\)\s*)?values\s*\(\s*${GIVEN}(?:\s*,\s*${GIVEN})*\s*\)(?:\s*,\s*\(\s*${GIVEN}(?:\s*,\s*${GIVEN})*\s*\))*\s*;?\s*$`, "i");

/** Whether a write puts only values given in it: it copies no cell, whatever its table holds. A quoted name is not judged. */
export function givesItsValues(sql: string): boolean {
  const code = codeOf(sql, "keep").replace(/'(?:[^']|'')*'/g, "?");
  return !/["`[]/.test(code) && (LITERAL_UPDATE.test(code) || LITERAL_INSERT.test(code));
}

/** Whether an update sets its rows' key: the row moves away from its marks, all it holds copied to another. */
function movesRows(db: Db, sql: string, tables: readonly string[]): boolean {
  const set = /\bset\b(.*?)(?:\bwhere\b|$)/is.exec(codeOf(sql, "keep").replace(/'(?:[^']|'')*'/g, "?"))?.[1];
  if (set === undefined) return false;
  const columns = [...set.matchAll(/(\w+)\s*=/g)].map((m) => m[1]!.toLowerCase());
  const keys = tables.flatMap((t) => (db.prepare(`SELECT name FROM pragma_table_xinfo(?) WHERE pk > 0`).all(t) as { name: string }[]).map((c) => c.name.toLowerCase()));
  return columns.some((c) => ROWID_NAMES.has(c) || keys.includes(c));
}

/** The shortest kept value a copy of is looked for: shorter ones turn up in ordinary text. */
export const COPY_MIN = 8;

/** The value a snapshot's cell text holds. */
function valueOf(text: string): string {
  return text.slice(text.indexOf(":") + 1);
}

/**
 * The changed cells whose new value holds a kept value whole: what the
 * owner's own code copied from a kept row, which its other writes (a
 * fetched title, a date) do not.
 */
export function copiedCells(changed: readonly RowMark[], after: Snapshot, values: readonly string[]): RowMark[] {
  const kept = values.filter((v) => v.length >= COPY_MIN);
  if (!kept.length) return [];
  const out: RowMark[] = [];
  for (const mark of changed) {
    const now = after.get(mark.table);
    if (!now || "print" in now) continue;
    for (const [rowid, cells] of mark.rowid === "*" ? now : [[mark.rowid, now.get(mark.rowid) ?? new Map<string, string>()] as const]) {
      const columns = [...cells]
        .filter(([column, text]) => (mark.columns === "*" || mark.columns.includes(column)) && kept.some((v) => valueOf(text).includes(v)))
        .map(([column]) => column);
      if (columns.length) out.push({ table: mark.table, rowid, columns });
    }
  }
  return out;
}

/** Whether a table has a trigger, or another table a foreign key to it: a write to it can change rows elsewhere. */
export function reachesFurther(db: Db, tables: readonly string[]): boolean {
  const lower = new Set(tables.map((t) => t.toLowerCase()));
  const triggers = db.prepare(`SELECT tbl_name FROM sqlite_master WHERE type = 'trigger'`).all() as { tbl_name: string }[];
  if (triggers.some((t) => lower.has(t.tbl_name.toLowerCase()))) return true;
  return projectTables(db).some((t) => {
    try {
      return (db.prepare(`SELECT "table" AS target FROM pragma_foreign_key_list(?)`).all(t) as { target: string }[]).some((k) => lower.has(k.target.toLowerCase()));
    } catch {
      return false;
    }
  });
}

/**
 * What a call could write, read before it runs, and the hook that compares
 * after and gives back the tables whose cells changed.
 *
 * Its changes are kept when the turn read outside text before it, or when
 * the call can read a kept or tainted table and so could copy one: a sql
 * write whose plan reads one, or a program while anything is kept (a
 * promoted skill as approved, in a clean turn, aside), not when all it puts
 * is given in the statement. A clean write never clears a mark; only the owner's yes to a post of the row, or the
 * schedule's panel, does. A write to a table with a trigger, or one another
 * table's foreign key points at, is compared over every project table.
 */
export function rowWritesOver(dbOf: () => Db, deps: RowWatchDeps): RowWrites {
  const { marks } = deps;
  /** The kept values the owner's promoted code copied into a table a fixed post reads, marked where they landed. */
  const markCopies = (changed: readonly RowMark[], after: Snapshot): void => {
    const posts = new Set((deps.postTables?.() ?? []).map((t) => t.toLowerCase()));
    if (!posts.size) return;
    const copied = copiedCells(changed, after, deps.markedValues?.() ?? []).filter((m) => posts.has(m.table));
    if (copied.length) marks.set(addMarks(marks.get(), copied));
  };
  /**
   * A skill may have fetched what it writes, whatever its turn read, so
   * every cell it changed is outside text; the rows beside them are not. To
   * a fixed post, the owner's promoted code in a clean turn is the owner's:
   * its writes are its own, and only a kept value it copied is marked.
   */
  const skillWrites = (db: Db, input: Record<string, unknown>, tainted: boolean, job: number | undefined): (() => string[]) => {
    const kept = marks.get().length > 0;
    const owners = !tainted && deps.ownerCode?.("skills.run", input) === true;
    const compare = besideProgram(db, () => projectTables(db), tainted);
    return () => {
      const seen = compare();
      if (!seen) return [];
      const changed = seen.changed.map((m) => writtenBy(m, job));
      if (changed.length) deps.keepOutside?.(changed);
      if (owners && kept) markCopies(changed, seen.after);
      else if (changed.length && (tainted || (kept && !owners))) marks.set(addMarks(marks.get(), changed));
      return [...new Set(changed.map((m) => m.table))];
    };
  };
  const tainting = (table: string): boolean => marks.get().some((m) => m.table === table.toLowerCase()) || deps.taintedTable?.(table) === true;
  return {
    watch: (tool, input, tainted, job, conversationId) => {
      if (deps.keptFrom?.(tool, input, conversationId)) return undefined;
      const db = dbOf();
      let tables: string[];
      let written: string[] = [];
      let copies: boolean;
      // A clean program's changes are outside text only where they hold a kept value; a statement's, where it read a table that does.
      let copiesOutside = false;
      const keep = (found: readonly RowMark[], after: Snapshot): string[] => {
        // Which job's own run wrote them, so the owner's trust in that job's rows (PostTemplate.trustRows) covers its writes alone.
        const changed = found.map((m) => writtenBy(m, job));
        const outside = tainted || copiesOutside ? changed : copiedCells(changed, after, changed.length ? (deps.markedValues?.() ?? []) : []);
        if (changed.length) marks.set(addMarks(marks.get(), changed));
        if (outside.length) deps.keepOutside?.(outside);
        return [...new Set(changed.map((m) => m.table))];
      };
      if (tool === "sql") {
        const sql = typeof input["sql"] === "string" ? input["sql"] : "";
        if (!sql || !isSqlWrite(sql)) return undefined;
        const params = Array.isArray(input["params"]) ? (input["params"] as unknown[]) : [];
        const plan = planOf(db, sql, params);
        tables = plan?.writes ?? projectTables(db);
        written = tables.map((t) => t.toLowerCase());
        // A write's own table counts: UPDATE t SET a = b copies within the row, through the write cursor alone.
        const reached = plan ? [...plan.reads, ...plan.writes] : undefined;
        const given = plan !== undefined && givesItsValues(sql) && !movesRows(db, sql, plan.writes) && !reachesFurther(db, plan.writes);
        copies = !given && (reached ? reached.some(tainting) : marks.get().length > 0);
        copiesOutside = copies && (reached?.some((table) => deps.taintedTable?.(table) === true) ?? true);
      } else if (tool === "skills.run") {
        return skillWrites(db, input, tainted, job);
      } else if (TASK_WRITERS.has(tool) || PROGRAMS.has(tool)) {
        tables = couldWrite(db, tool, input);
        copies = PROGRAMS.has(tool) && marks.get().length > 0;
      } else {
        return undefined;
      }
      if (!tainted && !copies) return undefined;
      if (PROGRAMS.has(tool)) {
        const compare = besideProgram(db, () => projectTables(db), tainted);
        return () => {
          const seen = compare();
          return seen ? keep(seen.changed, seen.after) : [];
        };
      }
      if (tables.length && reachesFurther(db, tables)) tables = projectTables(db);
      if (!tables.length) return undefined;
      const before = snapshot(db, tables);
      return () => {
        const after = snapshot(db, tables);
        return keep(changes(before, after, written), after);
      };
    },
  };
}
