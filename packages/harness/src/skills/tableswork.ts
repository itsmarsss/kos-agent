import { existsSync, statfsSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { Worker as Thread } from "node:worker_threads";

import Database from "better-sqlite3";

/**
 * The work on a skill's copy of the project tables, in a process of its own
 * (skills/tables.ts starts it): the copy made before a run, and what the
 * run changed in it put back after. Apart from KOS, as a large table takes
 * seconds, and as the file it reads back is one a skill wrote.
 *
 * This file loads nothing of KOS's, so it runs from its source under the
 * tests; what it must know (which names are KOS's) it is told.
 *
 * What the skill changed is told by comparing its copy with the database as
 * it was when the copy was made, which a read held open for the run's
 * length still shows. All of that is written down beside the copy first, so
 * the one transaction that puts the changed rows in, or nothing, holds the
 * database as short as it can: a row that is no longer as it was copied
 * fails it, and so does holding KOS up for too long.
 */

/** The table that says which runs' changes are in, written with them. KOS's own: see tools/fence.ts. */
export const LANDINGS = "skill_landings";

/** A name as SQLite tells names apart: A to Z alone have two forms, so É and é are two tables. */
export const fold = (name: string): string => name.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** What a table KOS adds later may be named by: no skill makes one. */
const LATER = "kos_";

/** How this process ends when its transaction held the database too long: a signal nothing else sends it. */
export const TOO_LONG = "SIGALRM";

export interface CopyPlan {
  live: string;
  /** An empty file, the copy's. */
  copy: string;
  /** Where what the run changed is written down, out of the skill's reach. */
  changes: string;
  /** Tables, by folded name, whose new rows' ids the skill's code neither gives nor asks for. */
  unnamed: string[];
  /** Longest the changes may hold the database. */
  mostLockedMs: number;
  /** The project tables the skill may have; one its code does not name only up to `most` bytes. */
  tables: { name: string; named: boolean }[];
  most: number;
  /** Names that answer with why instead: KOS's tables, by what the skill's code names. */
  shut: { name: string; why: string }[];
  /** KOS's own names, which no skill makes. */
  kos: { names: string[]; prefixes: string[] };
  /** Bytes the disk must have left once the copy is made. */
  spare: number;
}

/** What a copy came to. */
export interface Copied {
  bytes: number;
  ms: number;
}

/** What went back: rows put in or taken out by table, and tables made or dropped. */
export interface Landed {
  rows: Record<string, number>;
  tables: string[];
}

type Db = Database.Database;

interface Item {
  type: string;
  name: string;
  table: string;
  sql: string;
}

interface Shape {
  /** The columns a row is written by: generated ones are worked out again. */
  columns: string[];
  /** What names a row: its rowid by a name no column hides, or its primary key. */
  key: string[];
  /** Its rowid is nobody's to see, so a new row may take another. */
  loose: boolean;
}

/**
 * What a run did to one table's rows, written down in a table of the
 * changes' file: a row for each, its key (k0, k1...) and, but for a new one,
 * its cells as they were copied (w0, w1...). `op` is new, put (changed),
 * gone, or all: every row of a table that goes whole.
 */
interface Changed {
  table: string;
  shape: Shape;
  /** The table of the changes' file. */
  at: string;
  count: number;
  gone: boolean;
  /** Columns that differ in some changed row. */
  set: string[];
  /** One of those is in a UNIQUE index, so two rows may have swapped: they are taken out before they are put in. */
  swaps: boolean;
}

interface Verdict {
  rows: Changed[];
  /** Tables dropped or put in whole over one that was there. */
  over: Changed[];
  /** Rows that pointed at none before, by table. */
  astray: Map<string, number>;
  /** Made, or of another shape than they were copied: put in whole. */
  whole: { table: string; sql: string; was: boolean }[];
  dropped: string[];
  indexes: { drop: string[]; make: { table: string; sql: string }[] };
}

const quoted = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const idOf = (item: { type: string; name: string }): string => `${item.type} ${fold(item.name)}`;
const isVirtual = (sql: string): boolean => /^\s*create\s+virtual\b/i.test(sql);

/** Everything named in a database but SQLite's own and the indexes it makes for itself. */
function itemsOf(db: Db, schema = "main"): Item[] {
  return db.prepare(`SELECT type, name, tbl_name AS "table", sql FROM ${schema}.sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY rowid`).all() as Item[];
}

function shapeOf(db: Db, table: string, schema = "main"): Shape {
  const cols = db.prepare(`SELECT name, type, pk, hidden FROM pragma_table_xinfo(?, ?) ORDER BY cid`).all(table, schema) as { name: string; type: string; pk: number; hidden: number }[];
  const keys = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk);
  const { wr } = db.prepare(`SELECT wr FROM pragma_table_list(?) WHERE schema = ?`).get(table, schema) as { wr: number };
  const columns = cols.filter((c) => c.hidden === 0).map((c) => c.name);
  if (wr) return { columns, key: keys.map((c) => c.name), loose: false };
  const rowid = ["rowid", "_rowid_", "oid"].find((name) => !cols.some((c) => fold(c.name) === name));
  if (!rowid) throw new Error(`${table} hides its rows' ids behind columns named rowid, _rowid_ and oid, so a skill cannot use it`);
  return { columns, key: [rowid], loose: !(keys.length === 1 && keys[0]!.type.toUpperCase() === "INTEGER") };
}

const same = (a: string, b: string): string => `${a} COLLATE BINARY IS NOT ${b} OR typeof(${a}) <> typeof(${b})`;
/** The columns of a table of the changes' file. */
const numbered = (of: string, names: readonly unknown[], alias = "r"): string => names.map((_, i) => `${alias}.${of}${i}`).join(", ");
const listed = (names: readonly string[], of = ""): string => names.map((n) => `${of}${quoted(n)}`).join(", ");
/** The columns a row is copied by, its key among them once. */
const writtenBy = (shape: Shape): string[] => [...shape.key.filter((k) => !shape.columns.includes(k)), ...shape.columns];
/** One table's row by its key as it is written down. */
const keyed = (shape: Shape, of: string): string => shape.key.map((k, i) => `${of}.${quoted(k)} = r.k${i}`).join(" AND ");

export class TablesWork {
  private base: Db | undefined;
  private was: Item[] = [];
  /** Tables whose rows were copied, by folded name. */
  private readonly copied = new Map<string, string>();
  private readonly shutNames = new Set<string>();

  private readonly plan: CopyPlan;

  constructor(plan: CopyPlan) {
    this.plan = plan;
  }

  /** Whether a name is KOS's own. */
  private kos(name: string): boolean {
    const lower = fold(name);
    return this.plan.kos.names.includes(lower) || this.plan.kos.prefixes.some((p) => lower.startsWith(p));
  }

  /** Makes the copy, and keeps the database as it was then in view. */
  copy(): Copied {
    const started = performance.now();
    const { live, copy } = this.plan;
    const base = (this.base = new Database(live, { fileMustExist: true }));
    base.pragma("busy_timeout = 5000");
    base.prepare("ATTACH ? AS x").run(this.plan.changes);
    base.pragma("x.journal_mode = OFF");
    base.pragma("x.synchronous = OFF");
    // The database itself is only read here: what is written is the changes' file, once the run ended.
    base.pragma("query_only = ON");
    this.needsRoom(base);
    const to = new Database(copy, { fileMustExist: true });
    const probe = new Database(live, { readonly: true, fileMustExist: true });
    try {
      to.pragma(`page_size = ${String(base.pragma("page_size", { simple: true }))}`);
      to.pragma("journal_mode = OFF");
      to.pragma("synchronous = OFF");
      to.pragma("foreign_keys = OFF");
      to.prepare("ATTACH ? AS live").run(live);
      // Both reads of the same moment: taken again when a write fell between them.
      const moment = (): unknown => probe.pragma("data_version", { simple: true });
      for (let seen = moment(), same = false; !same; ) {
        base.exec("BEGIN");
        base.prepare("SELECT count(*) FROM sqlite_master").get();
        to.exec("BEGIN");
        to.prepare("SELECT count(*) FROM live.sqlite_master").get();
        const now = moment();
        same = now === seen;
        seen = now;
        if (!same) for (const db of [base, to]) db.exec("ROLLBACK");
      }
      this.fill(base, to);
      to.exec("COMMIT");
      this.was = itemsOf(to);
      to.exec("DETACH live");
      // As the database itself is, so a skill that reads on one connection and writes on another goes on working.
      to.pragma("journal_mode = WAL");
    } finally {
      probe.close();
      to.close();
    }
    return { bytes: statSync(copy).size, ms: Math.round(performance.now() - started) };
  }

  /** Throws where the disk has no room for the tables; looked at closely only when the whole database would not fit. */
  private needsRoom(base: Db): void {
    const { bavail, bsize } = statfsSync(dirname(this.plan.copy));
    const free = Number(bavail) * Number(bsize);
    if (free - this.plan.spare > statSync(this.plan.live).size) return;
    const sum = base.prepare("SELECT coalesce(sum(pgsize), 0) AS bytes FROM dbstat WHERE aggregate = 1 AND name IN (SELECT name FROM sqlite_master WHERE tbl_name = ? COLLATE NOCASE)");
    const needs = this.plan.tables.reduce((n, t) => n + (t.named || !this.tooBig(base, t.name) ? (sum.get(t.name) as { bytes: number }).bytes : 0), 0);
    const mb = (bytes: number): string => `${Math.max(0, Math.round(bytes / 1e6))} MB`;
    if (free - this.plan.spare < needs) throw new Error(`the disk has no room for a copy of its tables: ${mb(needs)} is needed, with ${mb(this.plan.spare)} left over, and ${mb(free)} is free`);
  }

  /** Whether a table's own pages pass the most a table the code does not name is copied by; read no further than that. */
  private tooBig(db: Db, table: string): boolean {
    const pages = Math.ceil(this.plan.most / Number(db.pragma("page_size", { simple: true })));
    const { n } = db.prepare("SELECT count(*) AS n FROM (SELECT 1 FROM dbstat WHERE name = ? LIMIT ?)").get(table, pages + 1) as { n: number };
    return n > pages;
  }

  private fill(base: Db, to: Db): void {
    const items = itemsOf(base);
    const shut = [...this.plan.shut];
    const shadows = new Set((base.prepare("SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'shadow'").all() as { name: string }[]).map((r) => fold(r.name)));
    for (const { name, named } of this.plan.tables) {
      const item = items.find((i) => i.type === "table" && i.name === name);
      if (!item) continue;
      if (isVirtual(item.sql) || shadows.has(fold(name))) shut.push({ name, why: `${name} is a virtual table, which a skill is not given` });
      else if (!named && this.tooBig(base, name)) shut.push({ name, why: `${name} is over ${Math.round(this.plan.most / 1e6)} MB, and a table that large is copied for a skill only when its code names it` });
      else {
        to.exec(item.sql);
        const cols = listed(writtenBy(shapeOf(base, name)));
        to.exec(`INSERT INTO main.${quoted(name)} (${cols}) SELECT ${cols} FROM live.${quoted(name)}`);
        this.copied.set(fold(name), name);
      }
    }
    const counted = "SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'";
    if (base.prepare(counted).get() && to.prepare(counted).get()) {
      to.exec("DELETE FROM main.sqlite_sequence");
      to.exec("INSERT INTO main.sqlite_sequence (name, seq) SELECT name, seq FROM live.sqlite_sequence WHERE name IN (SELECT name FROM main.sqlite_master WHERE type = 'table')");
    }
    // After the rows: an index is made faster over them, and no trigger fires for the copy.
    for (const item of items) if ((item.type === "index" || item.type === "trigger") && this.copied.has(fold(item.table))) to.exec(item.sql);
    for (const item of items) if (item.type === "view" && !this.kos(item.name)) to.exec(item.sql);
    // SQLite looks for a view's table whenever the view is named, so the words are what any use of it answers.
    for (const { name, why } of shut) {
      to.exec(`CREATE VIEW ${quoted(name)} AS SELECT * FROM ${quoted(why)}`);
      this.shutNames.add(fold(name));
    }
  }

  /** What the run changed in its copy, now at `kept`; throws for what may not go back. */
  judge(kept: string): Verdict {
    const base = this.base!;
    const settled = new Database(kept, { fileMustExist: true });
    let now: Item[];
    try {
      settled.pragma("trusted_schema = OFF");
      settled.pragma("cell_size_check = ON");
      if (settled.pragma("journal_mode = DELETE", { simple: true }) !== "delete") throw new Error("something it started still has its tables open");
      now = itemsOf(settled);
    } finally {
      settled.close();
    }
    base.pragma("trusted_schema = OFF");
    base.pragma("query_only = OFF");
    base.prepare("ATTACH ? AS s").run(kept);

    const before = new Map(this.was.map((i) => [idOf(i), i]));
    const after = new Map(now.map((i) => [idOf(i), i]));
    const out: Verdict = { rows: [], over: [], astray: new Map(), whole: [], dropped: [], indexes: { drop: [], make: [] } };
    const unchanged = (i: Item): boolean => before.get(idOf(i))?.sql === i.sql;
    const tableNow = (name: string): Item | undefined => after.get(idOf({ type: "table", name }));
    for (const item of now) {
      const old = before.get(idOf(item))?.name;
      if (item.type === "table" && old !== undefined && old !== item.name) throw new Error(`it renamed ${old} to ${item.name}, and a name changed by case alone is the same name to SQLite: give it another`);
    }
    for (const item of now) {
      if (unchanged(item)) continue;
      if (item.type === "trigger" || item.type === "view") throw new Error(`it made or changed the ${item.type} ${item.name}, and only tables and indexes a skill makes are kept`);
      if (item.type !== "table") continue;
      if (isVirtual(item.sql)) throw new Error(`it made the virtual table ${item.name}, and only plain tables a skill makes are kept`);
      if (this.kos(item.name) || (!before.has(idOf(item)) && fold(item.name).startsWith(LATER))) throw new Error(`it made a table named ${item.name}, which is KOS's own name`);
      if (this.shutNames.has(fold(item.name))) throw new Error(`it made a table named ${item.name}, and there is one it was not given`);
      out.whole.push({ table: item.name, sql: item.sql, was: before.has(idOf(item)) });
    }
    const whole = new Set(out.whole.map((w) => fold(w.table)));
    for (const item of this.was) {
      if (after.has(idOf(item))) continue;
      if (item.type === "table") out.dropped.push(item.name);
      else if (item.type === "index" && tableNow(item.table) && !whole.has(fold(item.table))) out.indexes.drop.push(item.name);
      else if ((item.type === "trigger" && tableNow(item.table)) || (item.type === "view" && !this.shutNames.has(fold(item.name)))) throw new Error(`it dropped the ${item.type} ${item.name}, which a skill may not`);
    }
    for (const item of now) {
      if (item.type !== "index" || (unchanged(item) && !whole.has(fold(item.table)))) continue;
      if (before.has(idOf(item)) && !whole.has(fold(item.table))) out.indexes.drop.push(item.name);
      out.indexes.make.push({ table: item.table, sql: item.sql });
    }
    for (const [lower, table] of this.copied) if (tableNow(table) && !whole.has(lower)) out.rows.push(this.rowsChanged(table, out.rows.length));
    out.rows = out.rows.filter((r) => r.count);
    for (const table of [...out.whole.filter((w) => w.was).map((w) => w.table), ...out.dropped]) out.over.push(this.rowsOf(table, out.over.length));
    this.hold(out);
    out.astray = this.astray(base, out);
    // Made again here in an empty database, so what goes into KOS's is SQLite's own words for one plain table or index.
    const sqlOf = new Map<string, string>();
    for (const w of out.whole) sqlOf.set(fold(w.table), (w.sql = this.plain(w.sql, "table", w.table)));
    for (const i of out.indexes.make) i.sql = this.plain(i.sql, "index", undefined, sqlOf.get(fold(i.table)) ?? tableNow(i.table)?.sql);
    return out;
  }

  /** One statement as SQLite keeps it once it has made what it says: never one that reads another table or makes anything else. */
  private plain(sql: string, type: "table" | "index", name?: string, table?: string): string {
    const db = new Database(":memory:");
    try {
      if (table) db.prepare(table).run();
      const had = itemsOf(db).length;
      db.prepare(sql).run();
      const made = itemsOf(db).slice(had);
      if (made.length !== 1 || made[0]!.type !== type || (name !== undefined && made[0]!.name !== name)) throw new Error("it is not what it says");
      const to = type === "table" ? (db.prepare(`SELECT "table" AS name FROM pragma_foreign_key_list(?)`).all(made[0]!.name) as { name: string }[]).find((k) => this.kos(k.name)) : undefined;
      if (to) throw new Error(`it points at ${to.name}, KOS's own table`);
      return made[0]!.sql;
    } catch (err) {
      throw new Error(`the ${type} ${name ?? ""} it made cannot be kept: ${said(err)}`);
    } finally {
      db.close();
    }
  }

  /** The rows of a table that are not as they were copied, compared by SQLite, byte for byte and type for type. */
  private rowsChanged(table: string, n: number): Changed {
    const base = this.base!;
    const shape = shapeOf(base, table);
    const at = `x.r${n}`;
    const on = shape.key.map((k) => `b.${quoted(k)} = s.${quoted(k)}`).join(" AND ");
    const first = quoted(shape.key[0]!);
    const [ours, theirs] = [`s.${quoted(table)}`, `main.${quoted(table)}`];
    base.exec(`CREATE TABLE ${at} (op, ${[...shape.key.map((_, i) => `k${i}`), ...shape.columns.map((_, i) => `w${i}`)].join(", ")}, held DEFAULT 0)`);
    const into = `INSERT INTO ${at} (op, ${[...shape.key.map((_, i) => `k${i}`), ...shape.columns.map((_, i) => `w${i}`)].join(", ")})`;
    base.exec(`${into} SELECT iif(b.${first} IS NULL, 'new', 'put'), ${listed(shape.key, "s.")}, ${listed(shape.columns, "b.")} FROM ${ours} s LEFT JOIN ${theirs} b ON ${on} WHERE b.${first} IS NULL OR ${shape.columns.map((c) => same(`s.${quoted(c)}`, `b.${quoted(c)}`)).join(" OR ")}`);
    const gone = base.prepare(`${into} SELECT 'gone', ${listed(shape.key, "b.")}, ${listed(shape.columns, "b.")} FROM ${theirs} b WHERE NOT EXISTS (SELECT 1 FROM ${ours} s WHERE ${on})`).run().changes > 0;
    const { count } = base.prepare(`SELECT count(*) AS count FROM ${at}`).get() as { count: number };
    const differ = count ? (base.prepare(`SELECT ${shape.columns.map((c, i) => `max(${same(`s.${quoted(c)}`, `r.w${i}`)})`).join(", ")} FROM ${at} r CROSS JOIN ${ours} s WHERE ${keyed(shape, "s")} AND r.op = 'put'`).raw().get() as unknown[]) : [];
    const set = shape.columns.filter((_, i) => differ[i] === 1);
    return { table, shape, at, count, gone, set, swaps: inUnique(base, table, shape, set) };
  }

  /** Every row of a table that goes whole, as it was copied. */
  private rowsOf(table: string, n: number): Changed {
    const base = this.base!;
    const shape = shapeOf(base, table);
    const at = `x.o${n}`;
    base.exec(`CREATE TABLE ${at} (op, ${[...shape.key.map((_, i) => `k${i}`), ...shape.columns.map((_, i) => `w${i}`)].join(", ")})`);
    const { changes } = base.prepare(`INSERT INTO ${at} SELECT 'all', ${listed(shape.key)}, ${listed(shape.columns)} FROM main.${quoted(table)}`).run();
    return { table, shape, at, count: changes, gone: false, set: [], swaps: false };
  }

  /**
   * Puts the changes in, all of them or none, in one transaction that also
   * says so by the run's id. `note` is the run's own file: gone, KOS has
   * started again and told the owner that nothing was kept, so nothing is.
   */
  land(kept: string, id: string, note: string): Landed {
    const verdict = this.judge(kept);
    const landed: Landed = {
      rows: Object.fromEntries(verdict.rows.map((r) => [r.table, r.count])),
      tables: [...verdict.whole.map((w) => w.table), ...verdict.dropped],
    };
    if (!verdict.rows.length && !landed.tables.length && !verdict.indexes.drop.length && !verdict.indexes.make.length) return landed;
    // What it was compared with is let go, and what differed is there for another connection to read.
    this.base!.exec("COMMIT");
    this.close();
    const live = new Database(this.plan.live, { fileMustExist: true });
    const watch = new LockWatch(this.plan.mostLockedMs);
    try {
      live.pragma("busy_timeout = 20000");
      live.pragma("trusted_schema = OFF");
      // Neither cascades nor triggers run again here: what they did in the copy is among the rows.
      live.pragma("foreign_keys = OFF");
      live.pragma("cache_size = -64000");
      live.pragma("temp_store = MEMORY");
      // Copied back into the database once the lock is let go, not under it.
      live.pragma("wal_autocheckpoint = 0");
      live.prepare("ATTACH ? AS s").run(kept);
      live.prepare("ATTACH ? AS x").run(this.plan.changes);
      live.exec(`CREATE TABLE IF NOT EXISTS main.${LANDINGS} (id TEXT PRIMARY KEY, at INTEGER NOT NULL)`);
      // Looked at before the lock, and again under it only when something wrote to the database since.
      const moment = (): unknown => live.pragma("main.data_version", { simple: true });
      let seen: unknown;
      for (let tries = 0; tries < 5 && seen !== moment(); tries++) {
        seen = moment();
        this.stands(live, verdict);
      }
      // Its first write takes the database's write lock; BEGIN IMMEDIATE would lock the copy too, which is being read.
      live.exec("BEGIN");
      try {
        live.prepare(`INSERT INTO main.${LANDINGS} (id, at) VALUES (?, ?)`).run(id, Date.now());
        watch.start();
        if (seen !== moment()) this.stands(live, verdict);
        this.putIn(live, verdict);
        if (!existsSync(note)) throw new Error("KOS stopped meanwhile");
        live.exec("COMMIT");
      } catch (err) {
        if (live.inTransaction) live.exec("ROLLBACK");
        throw err;
      }
      watch.stop();
      live.pragma("main.wal_checkpoint(PASSIVE)");
    } finally {
      watch.stop();
      live.close();
    }
    return landed;
  }

  /** Throws where what the run changed is no longer as it was copied. */
  private stands(live: Db, verdict: Verdict): void {
    const items = itemsOf(live);
    for (const { table } of [...verdict.rows, ...verdict.over]) {
      const was = this.was.find((i) => i.type === "table" && i.name === table)!;
      if (items.find((i) => i.type === "table" && i.name === table)?.sql !== was.sql) throw new Error(`the table ${table} was changed while the skill ran`);
    }
    for (const r of [...verdict.rows, ...verdict.over]) {
      const first = `t.${quoted(r.shape.key[0]!)}`;
      const differs = r.shape.columns.map((c, i) => same(`t.${quoted(c)}`, `r.w${i}`)).join(" OR ");
      // One it took out that someone else took out too is as it wants it.
      const moved = live.prepare(`SELECT ${numbered("k", r.shape.key)} FROM ${r.at} r LEFT JOIN main.${quoted(r.table)} t ON ${keyed(r.shape, "t")} WHERE r.op <> 'new' AND iif(${first} IS NULL, r.op <> 'gone', ${differs}) LIMIT 1`).safeIntegers().raw().get() as unknown[] | undefined;
      const whole = verdict.over.includes(r);
      if (moved && !whole) throw new Error(`${r.table}, row ${moved.map(String).join(", ")}: something else changed it while the skill ran`);
      if (moved || (whole && (live.prepare(`SELECT count(*) AS n FROM main.${quoted(r.table)}`).get() as { n: number }).n !== r.count)) throw new Error(`rows of ${r.table} were changed while the skill ran`);
    }
  }

  private putIn(live: Db, verdict: Verdict): void {
    const over = new Set([...verdict.rows, ...verdict.over].map((r) => fold(r.table)));
    const triggers = itemsOf(live).filter((i) => i.type === "trigger" && over.has(fold(i.table)));
    for (const t of triggers) live.exec(`DROP TRIGGER main.${quoted(t.name)}`);

    for (const [n, r] of verdict.rows.entries()) this.putRows(live, r, n);
    for (const { table } of verdict.over) live.exec(`DROP TABLE main.${quoted(table)}`);
    for (const { table, sql } of verdict.whole) {
      live.exec(sql);
      const cols = listed(writtenBy(shapeOf(live, table)));
      live.exec(`INSERT OR ABORT INTO main.${quoted(table)} (${cols}) SELECT ${cols} FROM s.${quoted(table)}`);
    }
    for (const name of verdict.indexes.drop) live.exec(`DROP INDEX main.${quoted(name)}`);
    for (const { sql } of verdict.indexes.make) live.exec(sql);
    // The next number of a table that counts up never goes back.
    if (live.prepare("SELECT 1 FROM main.sqlite_master WHERE name = 'sqlite_sequence'").get() && live.prepare("SELECT 1 FROM s.sqlite_master WHERE name = 'sqlite_sequence'").get()) {
      for (const table of [...this.copied.values(), ...verdict.whole.map((w) => w.table)]) {
        live.prepare("UPDATE main.sqlite_sequence SET seq = max(seq, coalesce((SELECT max(seq) FROM s.sqlite_sequence WHERE name = main.sqlite_sequence.name), 0)) WHERE name = ?").run(table);
      }
    }
    const dropped = new Set(verdict.dropped.map(fold));
    for (const t of triggers) if (!dropped.has(fold(t.table))) live.exec(t.sql);
    for (const [table, n] of this.astray(live, verdict)) if (n > (verdict.astray.get(table) ?? 0)) throw new Error(`${table} would point at rows that are not there`);
  }

  private putRows(live: Db, r: Changed, n: number): void {
    const { table, shape, at } = r;
    const [ours, theirs] = [`s.${quoted(table)}`, `main.${quoted(table)}`];
    // New rows whose key another new row took meanwhile.
    const taken = `temp.taken${n}`;
    const ks = shape.key.map((_, i) => `k${i}`).join(", ");
    live.exec(`CREATE TABLE ${taken} (${ks}, PRIMARY KEY (${ks}))`);
    const some = live.prepare(`INSERT INTO ${taken} SELECT ${numbered("k", shape.key)} FROM ${at} r CROSS JOIN ${theirs} t WHERE ${keyed(shape, "t")} AND r.op = 'new'`).run().changes > 0;
    // Its id is nobody's to see, or, by the skill's code, nobody asked for it.
    const free = shape.loose || this.plan.unnamed.includes(fold(table));
    if (some) {
      const of = `${at} r WHERE r.op = 'new' AND EXISTS (SELECT 1 FROM ${taken} g WHERE ${shape.key.map((_, i) => `g.k${i} = r.k${i}`).join(" AND ")})`;
      const lost = free
        ? live.prepare(`SELECT ${numbered("k", shape.key)} FROM ${of} AND r.held LIMIT 1`)
        : live.prepare(`SELECT ${numbered("k", shape.key)} FROM ${at} r CROSS JOIN ${theirs} t CROSS JOIN ${ours} s WHERE r.op = 'new' AND ${keyed(shape, "t")} AND ${keyed(shape, "s")} AND (${shape.columns.map((c) => same(`t.${quoted(c)}`, `s.${quoted(c)}`)).join(" OR ")}) LIMIT 1`);
      const row = lost.safeIntegers().raw().get() as unknown[] | undefined;
      if (row) throw new Error(`${table}, row ${row.map(String).join(", ")}: another row took its id while the skill ran`);
    }
    // All that goes is out before anything is put in, so two rows may swap a value only one may have.
    const inPlace = r.set.length > 0 && !r.swaps;
    const those = (ops: string): string => `(${listed(shape.key)}) IN (SELECT ${numbered("k", shape.key)} FROM ${at} r WHERE r.op IN (${ops}))`;
    live.exec(`DELETE FROM ${theirs} WHERE ${those(inPlace ? "'gone'" : "'gone', 'put'")}`);
    if (inPlace) {
      const where = shape.key.map((k) => `s.${quoted(k)} = ${quoted(table)}.${quoted(k)}`).join(" AND ");
      live.exec(`UPDATE OR ABORT ${theirs} SET (${listed(r.set)}) = (SELECT ${listed(r.set, "s.")} FROM ${ours} s WHERE ${where}) WHERE ${those("'put'")}`);
    }
    const all = writtenBy(shape);
    const free1 = some ? ` AND NOT EXISTS (SELECT 1 FROM ${taken} g WHERE ${shape.key.map((_, i) => `g.k${i} = r.k${i}`).join(" AND ")})` : "";
    live.exec(`INSERT OR ABORT INTO ${theirs} (${listed(all)}) SELECT ${listed(all, "s.")} FROM ${at} r CROSS JOIN ${ours} s WHERE ${keyed(shape, "s")} AND r.op IN (${inPlace ? "'new'" : "'new', 'put'"})${free1} ORDER BY r.rowid`);
    // It takes the next id; where the id is the row's own, what is there is that very row.
    if (some && free) {
      const cols = shape.columns.filter((c) => !shape.key.includes(c) && !this.isKey(live, table, c));
      const into = cols.length ? `(${listed(cols)}) SELECT ${listed(cols, "s.")}` : `(${listed(shape.key)}) SELECT NULL`;
      live.exec(`INSERT OR ABORT INTO ${theirs} ${into} FROM ${taken} r CROSS JOIN ${ours} s WHERE ${keyed(shape, "s")} ORDER BY r.k0`);
    }
    live.exec(`DROP TABLE ${taken}`);
  }

  /** Whether a column is the table's own id, another name of its rowid. */
  private isKey(db: Db, table: string, column: string): boolean {
    return !shapeOf(db, table).loose && db.prepare("SELECT 1 FROM pragma_table_xinfo(?, 'main') WHERE name = ? AND pk > 0").get(table, column) !== undefined;
  }

  /**
   * Rows that point at none, by table. Only those the run wrote are looked
   * at, unless rows others point at went or changed what they are pointed at
   * by: then all of them are, before (in `base`) and after.
   */
  private astray(db: Db, verdict: Verdict): Map<string, number> {
    const out = new Map<string, number>();
    const before = db === this.base;
    const rows = new Map(verdict.rows.map((r) => [fold(r.table), r]));
    const whole = new Set([...verdict.over, ...verdict.whole].map((r) => fold(r.table)));
    const tables = (db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    for (const child of tables) {
      const keys = new Map<number, { to: string; from: string[]; at: (string | null)[] }>();
      for (const k of db.prepare(`SELECT id, "table" AS "to", "from", "to" AS at FROM pragma_foreign_key_list(?, 'main') ORDER BY id, seq`).all(child) as { id: number; to: string; from: string; at: string | null }[]) {
        const key = keys.get(k.id) ?? { to: k.to, from: [], at: [] };
        key.from.push(k.from);
        key.at.push(k.at);
        keys.set(k.id, key);
      }
      const mine = rows.get(fold(child));
      let n = 0;
      let every = whole.has(fold(child));
      const looks: string[] = [];
      for (const { to, from, at } of keys.values()) {
        const parent = tables.find((t) => fold(t) === fold(to));
        const pks = parent ? (db.prepare("SELECT name FROM pragma_table_xinfo(?, 'main') WHERE pk > 0 ORDER BY pk").all(parent) as { name: string }[]).map((c) => c.name) : [];
        const names = at.map((name, i) => name ?? pks[i]);
        const moved = rows.get(fold(to));
        if (whole.has(fold(to)) || moved?.gone || moved?.set.some((c) => names.some((p) => p !== undefined && fold(p) === fold(c)))) every = true;
        else if (mine && (!parent || names.includes(undefined))) every = true;
        else if (mine) {
          const had = from.map((c) => `r.w${mine.shape.columns.findIndex((w) => fold(w) === fold(c))} IS s.${quoted(c)}`);
          const known = had.some((h) => h.startsWith("r.w-1")) ? "0" : had.join(" AND ");
          looks.push(`SELECT count(*) AS n FROM ${mine.at} r CROSS JOIN s.${quoted(mine.table)} s WHERE ${keyed(mine.shape, "s")} AND r.op IN ('new', 'put') AND ${from.map((c) => `s.${quoted(c)} IS NOT NULL`).join(" AND ")} AND NOT (r.op = 'put' AND ${known}) AND NOT EXISTS (SELECT 1 FROM main.${quoted(parent!)} p WHERE ${from.map((c, i) => `p.${quoted(names[i]!)} = s.${quoted(c)}`).join(" AND ")})`);
        }
      }
      if (every) n = (db.prepare(`PRAGMA main.foreign_key_check(${quoted(child)})`).all() as unknown[]).length;
      // New children of rows that are new too are at home only once both are in.
      else if (!before) for (const look of looks) n += (db.prepare(look).get() as { n: number }).n;
      if (n) out.set(child, n);
    }
    return out;
  }

  /** Marks new rows that a row of the copy points at by a foreign key: such a one keeps its id or fails. */
  private hold(verdict: Verdict): void {
    const base = this.base!;
    const rows = verdict.rows.filter((r) => !r.shape.loose && this.plan.unnamed.includes(fold(r.table)));
    if (!rows.length) return;
    for (const { name } of base.prepare("SELECT name FROM s.sqlite_master WHERE type = 'table'").all() as { name: string }[]) {
      for (const k of base.prepare(`SELECT "table" AS "to", "from" FROM pragma_foreign_key_list(?, 's')`).all(name) as { to: string; from: string }[]) {
        const r = rows.find((row) => fold(row.table) === fold(k.to));
        if (r) base.exec(`UPDATE ${r.at} SET held = 1 WHERE op = 'new' AND k0 IN (SELECT ${quoted(k.from)} FROM s.${quoted(name)})`);
      }
    }
  }

  close(): void {
    this.base?.close();
    this.base = undefined;
  }
}

/** Whether one of these columns is in a UNIQUE index, or could be by an expression or a generated column in one. */
function inUnique(db: Db, table: string, shape: Shape, set: readonly string[]): boolean {
  if (!set.length) return false;
  const indexes = db.prepare(`SELECT name FROM pragma_index_list(?, 'main') WHERE "unique" = 1`).all(table) as { name: string }[];
  return indexes.some(({ name }) => (db.prepare("SELECT name FROM pragma_index_info(?, 'main')").all(name) as { name: string | null }[]).some((c) => c.name === null || set.includes(c.name) || !shape.columns.includes(c.name)));
}

/**
 * Ends this process when a transaction holds the database past its time: a
 * thread of its own, as one statement of SQLite's may be all that is going
 * on in this one. Ended so, nothing it wrote is in.
 */
class LockWatch {
  private readonly state = new Int32Array(new SharedArrayBuffer(4));
  private readonly thread: Thread;

  constructor(ms: number) {
    this.thread = new Thread(
      `const { state, ms, signal } = require("node:worker_threads").workerData;
Atomics.store(state, 0, 1);
Atomics.notify(state, 0);
Atomics.wait(state, 0, 1);
if (Atomics.load(state, 0) === 2 && Atomics.wait(state, 0, 2, ms) === "timed-out") process.kill(process.pid, signal);`,
      { eval: true, execArgv: [], workerData: { state: this.state, ms, signal: TOO_LONG } },
    );
    this.thread.on("error", () => undefined);
    if (Atomics.wait(this.state, 0, 0, 10_000) === "timed-out") throw new Error("the watch over the database's lock did not start");
  }

  private to(state: number): void {
    Atomics.store(this.state, 0, state);
    Atomics.notify(this.state, 0);
  }

  start(): void {
    this.to(2);
  }

  stop(): void {
    this.to(3);
  }
}

const said = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** What this process is asked, one at a time. */
export type Ask = { copy: CopyPlan } | { judge: string } | { land: { kept: string; id: string; note: string } };
export type Answer = { ok: Copied | Landed | null } | { error: string };

/** Set by skills/tables.ts for the process it starts, and nothing else. */
export const WORK_ENV = "KOS_TABLES_WORK";

if (process.env[WORK_ENV] === "1" && process.send) {
  let work: TablesWork | undefined;
  // What it makes is the owner's alone.
  process.umask(0o077);
  process.on("SIGUSR1", () => undefined);
  // KOS gone, there is no one to tell: a transaction going on ends first, as this is heard only between asks.
  process.on("disconnect", () => process.exit(0));
  process.on("message", (ask: Ask) => {
    const answer = ((): Answer => {
      try {
        if ("copy" in ask) return { ok: (work = new TablesWork(ask.copy)).copy() };
        if ("judge" in ask) return { ok: (work!.judge(ask.judge), null) };
        return { ok: work!.land(ask.land.kept, ask.land.id, ask.land.note) };
      } catch (err) {
        return { error: said(err) };
      }
    })();
    process.send!(answer, () => undefined);
  });
}
