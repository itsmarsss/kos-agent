import { createHash } from "node:crypto";
import { existsSync, statfsSync, statSync } from "node:fs";
import { dirname } from "node:path";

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
 * length still shows. Then one transaction puts the changed rows in, or
 * nothing: a row that is no longer as it was copied fails it.
 */

/** The table that says which runs' changes are in, written with them. KOS's own: see tools/fence.ts. */
export const LANDINGS = "skill_landings";

export interface CopyPlan {
  live: string;
  /** An empty file, the copy's. */
  copy: string;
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
type Key = (bigint | number | string | Buffer | null)[];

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

interface Changed {
  table: string;
  shape: Shape;
  put: { key: Key; fresh: boolean }[];
  gone: Key[];
}

interface Verdict {
  rows: Changed[];
  /** Made, or of another shape than they were copied: put in whole. */
  whole: { table: string; sql: string; was: boolean }[];
  dropped: string[];
  indexes: { drop: string[]; make: { table: string; sql: string }[] };
}

const quoted = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const idOf = (item: { type: string; name: string }): string => `${item.type} ${item.name.toLowerCase()}`;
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
  const rowid = ["rowid", "_rowid_", "oid"].find((name) => !cols.some((c) => c.name.toLowerCase() === name));
  if (!rowid) throw new Error(`${table} hides its rows' ids behind columns named rowid, _rowid_ and oid, so a skill cannot use it`);
  return { columns, key: [rowid], loose: !(keys.length === 1 && keys[0]!.type.toUpperCase() === "INTEGER") };
}

const listed = (names: readonly string[], of = ""): string => names.map((n) => `${of}${quoted(n)}`).join(", ");
/** The columns a row is copied by, its key among them once. */
const writtenBy = (shape: Shape): string[] => [...shape.key.filter((k) => !shape.columns.includes(k)), ...shape.columns];
const at = (shape: Shape, of = ""): string => shape.key.map((k) => `${of}${quoted(k)} IS ?`).join(" AND ");

export class TablesWork {
  private base?: Db;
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
    const lower = name.toLowerCase();
    return this.plan.kos.names.includes(lower) || this.plan.kos.prefixes.some((p) => lower.startsWith(p));
  }

  /** Makes the copy, and keeps the database as it was then in view. */
  copy(): Copied {
    const started = performance.now();
    const { live, copy } = this.plan;
    const base = (this.base = new Database(live, { readonly: true, fileMustExist: true }));
    base.pragma("busy_timeout = 5000");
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
    const shadows = new Set((base.prepare("SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'shadow'").all() as { name: string }[]).map((r) => r.name.toLowerCase()));
    for (const { name, named } of this.plan.tables) {
      const item = items.find((i) => i.type === "table" && i.name === name);
      if (!item) continue;
      if (isVirtual(item.sql) || shadows.has(name.toLowerCase())) shut.push({ name, why: `${name} is a virtual table, which a skill is not given` });
      else if (!named && this.tooBig(base, name)) shut.push({ name, why: `${name} is over ${Math.round(this.plan.most / 1e6)} MB, and a table that large is copied for a skill only when its code names it` });
      else {
        to.exec(item.sql);
        const cols = listed(writtenBy(shapeOf(base, name)));
        to.exec(`INSERT INTO main.${quoted(name)} (${cols}) SELECT ${cols} FROM live.${quoted(name)}`);
        this.copied.set(name.toLowerCase(), name);
      }
    }
    const counted = "SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'";
    if (base.prepare(counted).get() && to.prepare(counted).get()) {
      to.exec("DELETE FROM main.sqlite_sequence");
      to.exec("INSERT INTO main.sqlite_sequence (name, seq) SELECT name, seq FROM live.sqlite_sequence WHERE name IN (SELECT name FROM main.sqlite_master WHERE type = 'table')");
    }
    // After the rows: an index is made faster over them, and no trigger fires for the copy.
    for (const item of items) if ((item.type === "index" || item.type === "trigger") && this.copied.has(item.table.toLowerCase())) to.exec(item.sql);
    for (const item of items) if (item.type === "view" && !this.kos(item.name)) to.exec(item.sql);
    // SQLite looks for a view's table whenever the view is named, so the words are what any use of it answers.
    for (const { name, why } of shut) {
      to.exec(`CREATE VIEW ${quoted(name)} AS SELECT * FROM ${quoted(why)}`);
      this.shutNames.add(name.toLowerCase());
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
    base.prepare("ATTACH ? AS s").run(kept);

    const before = new Map(this.was.map((i) => [idOf(i), i]));
    const after = new Map(now.map((i) => [idOf(i), i]));
    const out: Verdict = { rows: [], whole: [], dropped: [], indexes: { drop: [], make: [] } };
    const same = (i: Item): boolean => before.get(idOf(i))?.sql === i.sql;
    const tableNow = (name: string): Item | undefined => after.get(idOf({ type: "table", name }));
    for (const item of now) {
      if (same(item)) continue;
      if (item.type === "trigger" || item.type === "view") throw new Error(`it made or changed the ${item.type} ${item.name}, and only tables and indexes a skill makes are kept`);
      if (item.type !== "table") continue;
      if (isVirtual(item.sql)) throw new Error(`it made the virtual table ${item.name}, and only plain tables a skill makes are kept`);
      if (this.kos(item.name)) throw new Error(`it made a table named ${item.name}, which is KOS's own name`);
      if (this.shutNames.has(item.name.toLowerCase())) throw new Error(`it made a table named ${item.name}, and there is one it was not given`);
      out.whole.push({ table: item.name, sql: item.sql, was: before.has(idOf(item)) });
    }
    const whole = new Set(out.whole.map((w) => w.table.toLowerCase()));
    for (const item of this.was) {
      if (after.has(idOf(item))) continue;
      if (item.type === "table") out.dropped.push(item.name);
      else if (item.type === "index" && tableNow(item.table) && !whole.has(item.table.toLowerCase())) out.indexes.drop.push(item.name);
      else if ((item.type === "trigger" && tableNow(item.table)) || (item.type === "view" && !this.shutNames.has(item.name.toLowerCase()))) throw new Error(`it dropped the ${item.type} ${item.name}, which a skill may not`);
    }
    for (const item of now) {
      if (item.type !== "index" || (same(item) && !whole.has(item.table.toLowerCase()))) continue;
      if (before.has(idOf(item)) && !whole.has(item.table.toLowerCase())) out.indexes.drop.push(item.name);
      out.indexes.make.push({ table: item.table, sql: item.sql });
    }
    for (const [lower, table] of this.copied) if (tableNow(table) && !whole.has(lower)) out.rows.push(this.rowsChanged(table));
    out.rows = out.rows.filter((r) => r.put.length || r.gone.length);
    // Made again here in an empty database, so what goes into KOS's is SQLite's own words for one plain table or index.
    const sqlOf = new Map<string, string>();
    for (const w of out.whole) sqlOf.set(w.table.toLowerCase(), (w.sql = this.plain(w.sql, "table", w.table)));
    for (const i of out.indexes.make) i.sql = this.plain(i.sql, "index", undefined, sqlOf.get(i.table.toLowerCase()) ?? tableNow(i.table)?.sql);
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
  private rowsChanged(table: string): Changed {
    const base = this.base!;
    const shape = shapeOf(base, table);
    const on = shape.key.map((k) => `b.${quoted(k)} = s.${quoted(k)}`).join(" AND ");
    const first = quoted(shape.key[0]!);
    const differs = shape.columns.map((c) => `s.${quoted(c)} COLLATE BINARY IS NOT b.${quoted(c)} OR typeof(s.${quoted(c)}) <> typeof(b.${quoted(c)})`).join(" OR ");
    const rows = (sql: string): unknown[][] => base.prepare(sql).safeIntegers().raw().all() as unknown[][];
    const put = rows(`SELECT b.${first} IS NULL, ${listed(shape.key, "s.")} FROM s.${quoted(table)} s LEFT JOIN main.${quoted(table)} b ON ${on} WHERE b.${first} IS NULL OR ${differs}`);
    const gone = rows(`SELECT ${listed(shape.key, "b.")} FROM main.${quoted(table)} b WHERE NOT EXISTS (SELECT 1 FROM s.${quoted(table)} s WHERE ${on})`);
    return { table, shape, put: put.map(([fresh, ...key]) => ({ key: key as Key, fresh: fresh === 1n })), gone: gone as Key[] };
  }

  /**
   * Puts the changes in, all of them or none, in one transaction that also
   * says so by the run's id. `note` is the run's own file: gone, KOS has
   * started again and told the owner that nothing was kept, so nothing is.
   */
  land(kept: string, id: string, note: string): Landed {
    const verdict = this.judge(kept);
    const landed: Landed = {
      rows: Object.fromEntries(verdict.rows.map((r) => [r.table, r.put.length + r.gone.length])),
      tables: [...verdict.whole.map((w) => w.table), ...verdict.dropped],
    };
    if (!verdict.rows.length && !landed.tables.length && !verdict.indexes.drop.length && !verdict.indexes.make.length) return landed;
    const live = new Database(this.plan.live, { fileMustExist: true });
    try {
      live.pragma("busy_timeout = 20000");
      live.pragma("trusted_schema = OFF");
      // Neither cascades nor triggers run again here: what they did in the copy is among the rows.
      live.pragma("foreign_keys = OFF");
      live.prepare("ATTACH ? AS s").run(kept);
      live.exec(`CREATE TABLE IF NOT EXISTS main.${LANDINGS} (id TEXT PRIMARY KEY, at INTEGER NOT NULL)`);
      // Its first write takes the database's write lock; BEGIN IMMEDIATE would lock the copy too, which is being read.
      live.exec("BEGIN");
      try {
        live.prepare(`INSERT INTO main.${LANDINGS} (id, at) VALUES (?, ?)`).run(id, Date.now());
        this.putIn(live, verdict);
        if (!existsSync(note)) throw new Error("KOS stopped meanwhile");
        live.exec("COMMIT");
      } catch (err) {
        if (live.inTransaction) live.exec("ROLLBACK");
        throw err;
      }
    } finally {
      live.close();
    }
    return landed;
  }

  private putIn(live: Db, verdict: Verdict): void {
    const base = this.base!;
    const touched = [...verdict.rows.map((r) => r.table), ...verdict.whole.filter((w) => w.was).map((w) => w.table), ...verdict.dropped];
    const lower = new Set(touched.map((t) => t.toLowerCase()));
    const items = itemsOf(live);
    for (const table of touched) {
      const was = this.was.find((i) => i.type === "table" && i.name === table)!;
      if (items.find((i) => i.type === "table" && i.name === table)?.sql !== was.sql) throw new Error(`the table ${table} was changed while the skill ran`);
    }
    const triggers = items.filter((i) => i.type === "trigger" && lower.has(i.table.toLowerCase()));
    for (const t of triggers) live.exec(`DROP TRIGGER main.${quoted(t.name)}`);
    const astray = this.astray(base, lower);

    for (const r of verdict.rows) this.putRows(live, r);
    for (const table of [...verdict.dropped, ...verdict.whole.filter((w) => w.was).map((w) => w.table)]) {
      const shape = shapeOf(base, table);
      if (digest(base, table, shape) !== digest(live, table, shape)) throw new Error(`rows of ${table} were changed while the skill ran`);
      live.exec(`DROP TABLE main.${quoted(table)}`);
    }
    for (const { table, sql } of verdict.whole) {
      live.exec(sql);
      const cols = listed(writtenBy(shapeOf(live, table)));
      live.exec(`INSERT INTO main.${quoted(table)} (${cols}) SELECT ${cols} FROM s.${quoted(table)}`);
    }
    for (const name of verdict.indexes.drop) live.exec(`DROP INDEX main.${quoted(name)}`);
    for (const { sql } of verdict.indexes.make) live.exec(sql);
    // The next number of a table that counts up never goes back.
    if (live.prepare("SELECT 1 FROM main.sqlite_master WHERE name = 'sqlite_sequence'").get() && live.prepare("SELECT 1 FROM s.sqlite_master WHERE name = 'sqlite_sequence'").get()) {
      for (const table of [...this.copied.values(), ...verdict.whole.map((w) => w.table)]) {
        live.prepare("UPDATE main.sqlite_sequence SET seq = max(seq, coalesce((SELECT max(seq) FROM s.sqlite_sequence WHERE name = main.sqlite_sequence.name), 0)) WHERE name = ?").run(table);
      }
    }
    const dropped = new Set(verdict.dropped.map((t) => t.toLowerCase()));
    for (const t of triggers) if (!dropped.has(t.table.toLowerCase())) live.exec(t.sql);
    for (const w of verdict.whole) lower.add(w.table.toLowerCase());
    for (const [table, n] of this.astray(live, lower)) if (n > (astray.get(table) ?? 0)) throw new Error(`${table} would point at rows that are not there`);
  }

  private putRows(live: Db, { table, shape, put, gone }: Changed): void {
    const base = this.base!;
    const name = quoted(table);
    const cols = listed(shape.columns);
    const read = (db: Db): ((key: Key) => string | undefined) => {
      const one = db.prepare(`SELECT ${cols} FROM main.${name} WHERE ${at(shape)}`).safeIntegers().raw();
      return (key) => {
        const row = one.get(...key) as unknown[] | undefined;
        return row && textOf(row);
      };
    };
    const [then, now] = [read(base), read(live)];
    const put1 = live.prepare(`SELECT ${cols} FROM s.${name} WHERE ${at(shape)}`).safeIntegers().raw();
    const changed = (key: Key): Error => new Error(`${table}, row ${key.map(String).join(", ")}: something else changed it while the skill ran`);
    // Every row is looked at first, then taken out, then put in, so two rows may swap a value only one may have.
    for (const key of gone) if (now(key) !== undefined && now(key) !== then(key)) throw changed(key);
    const taken = new Set<Key>();
    for (const { key, fresh } of put) {
      const there = now(key);
      if (!fresh && there !== then(key)) throw changed(key);
      if (fresh && there !== undefined) {
        if (!shape.loose && there !== textOf(put1.get(...key) as unknown[])) throw changed(key);
        taken.add(key);
      }
    }
    const out = live.prepare(`DELETE FROM main.${name} WHERE ${at(shape)}`);
    for (const key of [...gone, ...put.filter((p) => !p.fresh).map((p) => p.key)]) out.run(...key);
    const all = listed(writtenBy(shape));
    const inAsIs = live.prepare(`INSERT INTO main.${name} (${all}) SELECT ${all} FROM s.${name} WHERE ${at(shape)}`);
    const inAnew = live.prepare(`INSERT INTO main.${name} (${cols}) SELECT ${cols} FROM s.${name} WHERE ${at(shape)}`);
    for (const { key } of put) {
      if (!taken.has(key)) inAsIs.run(...key);
      // Its rowid went to another new row meanwhile: it takes the next, or is that very row where the id is the row's own.
      else if (shape.loose) inAnew.run(...key);
    }
  }

  /** Rows that point at none, by table, over these tables and those that point at them. */
  private astray(db: Db, tables: ReadonlySet<string>): Map<string, number> {
    const out = new Map<string, number>();
    for (const { name } of db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table'").all() as { name: string }[]) {
      const to = (db.prepare(`SELECT "table" AS name FROM pragma_foreign_key_list(?, 'main')`).all(name) as { name: string }[]).map((k) => k.name.toLowerCase());
      if (!to.length || !(tables.has(name.toLowerCase()) || to.some((t) => tables.has(t)))) continue;
      out.set(name, (db.prepare(`PRAGMA main.foreign_key_check(${quoted(name)})`).all() as unknown[]).length);
    }
    return out;
  }

  close(): void {
    this.base?.close();
  }
}

/** A row's cells as text two reads of it compare equal by. */
function textOf(row: readonly unknown[]): string {
  return JSON.stringify(row.map((v) => (Buffer.isBuffer(v) ? ["x", v.toString("base64")] : v === null ? null : [typeof v, Object.is(v, -0) ? "-0" : String(v)])));
}

function digest(db: Db, table: string, shape: Shape): string {
  const hash = createHash("sha256");
  const rows = db.prepare(`SELECT ${listed(writtenBy(shape))} FROM main.${quoted(table)} ORDER BY ${listed(shape.key)}`).safeIntegers().raw();
  for (const row of rows.iterate() as IterableIterator<unknown[]>) hash.update(textOf(row)).update("\n");
  return hash.digest("hex");
}

const said = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** What this process is asked, one at a time. */
export type Ask = { copy: CopyPlan } | { judge: string } | { land: { kept: string; id: string; note: string } };
export type Answer = { ok: Copied | Landed | null } | { error: string };

/** Set by skills/tables.ts for the process it starts, and nothing else. */
export const WORK_ENV = "KOS_TABLES_WORK";

if (process.env[WORK_ENV] === "1" && process.send) {
  let work: TablesWork | undefined;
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
