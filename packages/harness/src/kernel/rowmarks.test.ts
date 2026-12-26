import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openDatabase } from "../store/db.js";
import { Workspace } from "../store/workspace.js";
import { ProjectManifest } from "../systems/manifest.js";
import { Migrator } from "../systems/migrate.js";
import { planOf } from "../tools/fence.js";
import { addMarks, BYTES_MAX, changes, clearMarks, couldWrite, givesItsValues, migrateMarks, ROWS_MAX, rowWritesOver, snapshot, type RowMark } from "./rowmarks.js";

describe("row marks", () => {
  let root: string;
  let ws: Workspace;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-rowmarks-"));
    ws = Workspace.open(root);
    ws.db.exec(`CREATE TABLE board_posts (title TEXT, url TEXT)`);
    ws.db.exec(`INSERT INTO board_posts VALUES ('a', 'u'), ('b', 'v')`);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("tells a changed cell and a new row apart, by rowid and column, and leaves a removed row out", () => {
    const before = snapshot(ws.db, ["board_posts"]);
    ws.db.exec(`UPDATE board_posts SET url = 'w' WHERE rowid = 2; INSERT INTO board_posts VALUES ('c', 'x'); DELETE FROM board_posts WHERE rowid = 1`);
    expect(changes(before, snapshot(ws.db, ["board_posts"]))).toEqual([
      { table: "board_posts", rowid: 2, columns: ["url"] },
      { table: "board_posts", rowid: 3, columns: "*" },
    ]);
  });

  it("marks a table past the row cap whole once it changes, in place too, and never one left alone", () => {
    ws.db.exec(`CREATE TABLE big_rows (v INTEGER)`);
    ws.db.prepare(`WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r WHERE n < ?) INSERT INTO big_rows SELECT n FROM r`).run(ROWS_MAX + 1);
    const before = snapshot(ws.db, ["big_rows"]);
    expect(changes(before, snapshot(ws.db, ["big_rows"]))).toEqual([]);
    ws.db.exec(`UPDATE big_rows SET v = 0 WHERE rowid = 4000`);
    expect(changes(before, snapshot(ws.db, ["big_rows"]))).toEqual([{ table: "big_rows", rowid: "*", columns: "*" }]);
  });

  it("counts a table too big to read to its end as changed where the write names it", () => {
    const seen = new Map([["huge_rows", { print: "9:9:a", cut: true }]]);
    expect(changes(seen, seen)).toEqual([]);
    expect(changes(seen, seen, ["huge_rows"])).toEqual([{ table: "huge_rows", rowid: "*", columns: "*" }]);
  });

  it("tells a table without rowids by all it holds, and one made meanwhile by its rows", () => {
    ws.db.exec(`CREATE TABLE key_rows (k TEXT PRIMARY KEY) WITHOUT ROWID; INSERT INTO key_rows VALUES ('a')`);
    const tables = ["key_rows", "new_rows"];
    const before = snapshot(ws.db, tables);
    ws.db.exec(`CREATE TABLE new_rows (v TEXT); INSERT INTO new_rows VALUES ('x')`);
    expect(changes(before, snapshot(ws.db, tables))).toEqual([{ table: "new_rows", rowid: 1, columns: "*" }]);
    ws.db.exec(`INSERT INTO key_rows VALUES ('b')`);
    expect(changes(before, snapshot(ws.db, tables))).toContainEqual({ table: "key_rows", rowid: "*", columns: "*" });
  });

  it("joins, clears and carries marks", () => {
    let marks: RowMark[] = addMarks([], [{ table: "t", rowid: 1, columns: ["a"] }]);
    marks = addMarks(marks, [{ table: "t", rowid: 1, columns: ["b"] }, { table: "t", rowid: 2, columns: "*" }]);
    expect(marks).toEqual([{ table: "t", rowid: 1, columns: ["a", "b"] }, { table: "t", rowid: 2, columns: "*" }]);
    expect(clearMarks(marks, [{ table: "t", rowid: 1, columns: ["a"] }])).toEqual([{ table: "t", rowid: 1, columns: ["b"] }, { table: "t", rowid: 2, columns: "*" }]);
    expect(migrateMarks(marks, { table: "t", column: "b", columnTo: "c" })[0]).toEqual({ table: "t", rowid: 1, columns: ["a", "c"] });
    expect(migrateMarks(marks, { table: "t", column: "a" })[0]).toEqual({ table: "t", rowid: 1, columns: ["b"] });
    expect(migrateMarks(marks, { table: "t", renameTo: "u" }).map((m) => m.table)).toEqual(["u", "u"]);
    expect(addMarks(marks, [{ table: "t", rowid: "*", columns: "*" }])).toEqual([{ table: "t", rowid: "*", columns: "*" }]);
  });

  it("keeps a mark's job only while that job's runs are its only writers", () => {
    let marks = addMarks([], [{ table: "t", rowid: 1, columns: ["a"], job: 20 }, { table: "t", rowid: 2, columns: ["a"], job: 20 }]);
    marks = addMarks(marks, [{ table: "t", rowid: 1, columns: ["b"], job: 20 }, { table: "t", rowid: 2, columns: ["b"] }]);
    expect(marks).toEqual([{ table: "t", rowid: 1, columns: ["a", "b"], job: 20 }, { table: "t", rowid: 2, columns: ["a", "b"] }]);
    expect(addMarks([{ table: "t", rowid: 1, columns: "*", job: 20 }], [{ table: "t", rowid: 1, columns: "*", job: 21 }])[0]).not.toHaveProperty("job");
    expect(addMarks(marks, [{ table: "t", rowid: "*", columns: "*", job: 20 }])).toEqual([{ table: "t", rowid: "*", columns: "*" }]);
    expect(addMarks([{ table: "t", rowid: "*", columns: "*", job: 20 }], [{ table: "t", rowid: 3, columns: "*" }])).toEqual([{ table: "t", rowid: "*", columns: "*" }]);
    expect(clearMarks(marks, [{ table: "t", rowid: 1, columns: ["a"] }])[0]).toEqual({ table: "t", rowid: 1, columns: ["b"], job: 20 });
  });

  const watcher = (marks: { list: RowMark[] }, extra: Partial<Parameters<typeof rowWritesOver>[1]> = {}) =>
    rowWritesOver(() => ws.db, { marks: { get: () => marks.list, set: (m) => void (marks.list = m) }, ...extra });
  /** What a program writes: on a connection of its own, as a skill's is. */
  const program = (sql: string): void => {
    const theirs = openDatabase(ws.db.name);
    theirs.exec(sql);
    theirs.close();
  };
  const write = (rows: ReturnType<typeof watcher>, sql: string, tainted: boolean): string[] => {
    const after = rows.watch("sql", { sql }, tainted);
    ws.db.exec(sql);
    return after?.() ?? [];
  };

  it("keeps what a tainted write changed, and names the tables it changed", () => {
    const marks = { list: [] as RowMark[] };
    expect(write(watcher(marks), "UPDATE main.board_posts SET title = 'x' WHERE rowid = 1", true)).toEqual(["board_posts"]);
    expect(marks.list).toEqual([{ table: "board_posts", rowid: 1, columns: ["title"] }]);
    // A read, or a tool that writes no rows, is not watched.
    expect(watcher(marks).watch("sql", { sql: "SELECT * FROM board_posts" }, true)).toBeUndefined();
    expect(watcher(marks).watch("notify", { text: "x" }, true)).toBeUndefined();
  });

  it("never clears on a clean write; one that reads a marked table marks what it changed", () => {
    const marks = { list: [{ table: "board_posts", rowid: 1, columns: ["title"] }] as RowMark[] };
    write(watcher(marks), "UPDATE board_posts SET title = 'a' WHERE rowid = 1", false);
    expect(marks.list).toEqual([{ table: "board_posts", rowid: 1, columns: ["title"] }]);
    ws.db.exec(`CREATE TABLE copy_rows (title TEXT)`);
    write(watcher(marks), "INSERT INTO copy_rows SELECT title FROM board_posts", false);
    expect(marks.list).toContainEqual({ table: "copy_rows", rowid: 1, columns: "*" });
    // A clean write reading nothing marked is not watched.
    ws.db.exec(`CREATE TABLE clean_rows (v TEXT)`);
    expect(watcher(marks).watch("sql", { sql: "INSERT INTO clean_rows VALUES ('x')" }, false)).toBeUndefined();
  });

  it("tells a write that gives all its values from one that could copy", () => {
    const given = ["UPDATE t SET a = 'it''s b', n = -2 WHERE id = 3", "update main.t set a = ?, b = :b", "INSERT INTO t (a, b) VALUES ('x', NULL), (?1, 2)", "INSERT INTO t VALUES ('select a from b');"];
    const copies = ["UPDATE t SET a = b", "UPDATE t SET a = 'x' || b", "UPDATE t SET a = 'x', b = upper(a)", "UPDATE t SET a = 'x' FROM u", "UPDATE t SET a = 'x' WHERE id = 1 RETURNING b", "UPDATE t SET a = \"b\"", "INSERT INTO t SELECT a FROM t", "INSERT INTO t VALUES ((SELECT a FROM t))", "INSERT INTO t (a) VALUES ('x') ON CONFLICT DO UPDATE SET a = b", "UPDATE t SET a = 'x' WHERE id = 1; UPDATE t SET a = b"];
    for (const sql of given) expect([sql, givesItsValues(sql)]).toEqual([sql, true]);
    for (const sql of copies) expect([sql, givesItsValues(sql)]).toEqual([sql, false]);
  });

  it("keeps outside words by row: a tainted write's, and a clean copy's of a table that holds them", () => {
    const marks = { list: [] as RowMark[] };
    const kept: RowMark[] = [];
    const outside = new Set<string>();
    const rows = watcher(marks, { keepOutside: (cells) => void kept.push(...cells), taintedTable: (t) => outside.has(t) });
    write(rows, "UPDATE board_posts SET title = 'from a page' WHERE rowid = 1", true);
    expect(kept.splice(0)).toEqual([{ table: "board_posts", rowid: 1, columns: ["title"] }]);
    outside.add("board_posts");
    write(rows, "UPDATE board_posts SET title = 'mine' WHERE rowid = 2", false);
    expect(kept).toEqual([]);
    write(rows, "UPDATE board_posts SET url = title WHERE rowid = 1", false);
    expect(kept).toEqual([{ table: "board_posts", rowid: 1, columns: ["url"] }]);
  });

  it("marks a clean copy within one row, read through the write cursor alone", () => {
    const marks = { list: [{ table: "board_posts", rowid: 1, columns: ["title"] }] as RowMark[] };
    write(watcher(marks), "UPDATE board_posts SET url = title WHERE rowid = 1", false);
    expect(marks.list).toEqual([{ table: "board_posts", rowid: 1, columns: ["title", "url"] }]);
  });

  it("marks a clean program's writes while anything is kept", () => {
    const marks = { list: [{ table: "board_posts", rowid: 1, columns: ["title"] }] as RowMark[] };
    expect(watcher(marks).watch("shell.run", { command: "x" }, false)).toBeDefined();
    expect(watcher({ list: [] }).watch("shell.run", { command: "x" }, false)).toBeUndefined();
  });

  it("marks only the kept values the owner's promoted code copied into a post's table, not what it fetched", () => {
    ws.db.exec(`UPDATE board_posts SET title = 'the owner said: meet at 5' WHERE rowid = 1`);
    const marks = { list: [{ table: "board_posts", rowid: 1, columns: ["title"] }] as RowMark[] };
    const rows = watcher(marks, { ownerCode: () => true, postTables: () => ["board_posts"], markedValues: () => ["the owner said: meet at 5"] });
    const after = rows.watch("skills.run", { name: "board" }, false);
    program(`INSERT INTO board_posts VALUES ('copied: the owner said: meet at 5', 'u'), ('Apply Discount Every n Orders', 'https://leetcode.com/problems/apply-discount-every-n-orders/')`);
    expect(after?.()).toEqual(["board_posts"]);
    expect(marks.list).toEqual([
      { table: "board_posts", rowid: 1, columns: ["title"] },
      { table: "board_posts", rowid: 3, columns: ["title"] },
    ]);
  });

  it("keeps every cell a skill changed as outside text, whatever its turn read, and no row beside them", () => {
    const kept: RowMark[] = [];
    const marks = { list: [] as RowMark[] };
    const after = watcher(marks, { ownerCode: () => true, keepOutside: (cells) => void kept.push(...cells) }).watch("skills.run", { name: "board" }, false);
    program(`INSERT INTO board_posts VALUES ('a headline', 'u')`);
    expect(after?.()).toEqual(["board_posts"]);
    expect(kept).toEqual([{ table: "board_posts", rowid: 3, columns: "*" }]);
    expect(marks.list).toEqual([]);
  });

  it("leaves out what the owner wrote while a skill ran, and keeps what the skill wrote in the same rows", () => {
    ws.db.exec(`INSERT INTO board_posts VALUES ('c', 'x'), ('d', 'y'), ('e', 'z'), ('f', 'q')`);
    const kept: RowMark[] = [];
    const run = (): (() => string[]) => watcher({ list: [] }, { keepOutside: (cells) => void kept.push(...cells) }).watch("skills.run", { name: "board" }, false)!;
    const after = run();
    // Watching adds no table to what a statement's plan reaches.
    expect(planOf(ws.db, "UPDATE board_posts SET url = 'n'")).toMatchObject({ reads: ["board_posts"], writes: ["board_posts"], virtual: false, elsewhere: false });
    ws.db.exec(`UPDATE board_posts SET title = 'mine' WHERE rowid = 1; INSERT INTO board_posts VALUES ('mine too', 'm'); DELETE FROM board_posts WHERE rowid = 6`);
    program(`UPDATE board_posts SET url = 'theirs' WHERE rowid = 2; INSERT INTO board_posts VALUES ('from the web', 'w')`);
    // One row, both: the skill's cell before the owner's, and over the owner's.
    program(`UPDATE board_posts SET title = 'theirs' WHERE rowid = 3`);
    ws.db.exec(`UPDATE board_posts SET url = 'mine' WHERE rowid = 3; UPDATE board_posts SET title = 'mine' WHERE rowid = 4`);
    program(`UPDATE board_posts SET title = 'over yours' WHERE rowid = 4`);
    expect(after()).toEqual(["board_posts"]);
    expect(kept).toEqual([
      { table: "board_posts", rowid: 2, columns: ["url"] },
      { table: "board_posts", rowid: 3, columns: ["title"] },
      { table: "board_posts", rowid: 4, columns: ["title"] },
      { table: "board_posts", rowid: 8, columns: "*" },
    ]);
    expect(ws.db.prepare("SELECT count(*) FROM temp.sqlite_master").pluck().get()).toBe(0);
    // The owner's writes alone.
    kept.length = 0;
    const quiet = run();
    ws.db.exec(`UPDATE board_posts SET title = 'mine again'`);
    expect(quiet()).toEqual([]);
    expect(kept).toEqual([]);
  });

  it("lets a column be dropped while a skill runs", () => {
    const manifest = new ProjectManifest(ws.db);
    const { slug } = manifest.createProject({ name: "Board", type: "tracker" });
    const migrator = new Migrator(ws.db, manifest);
    migrator.migrate(slug, { op: "create_table", table: "notes", columns: [{ name: "a", type: "TEXT" }, { name: "b", type: "TEXT" }] });
    const after = watcher({ list: [] }).watch("skills.run", { name: "board" }, false)!;
    migrator.migrate(slug, { op: "drop_column", table: "notes", column: "b" });
    expect(after()).toEqual([]);
  });

  it("counts a table too big to read to its end as changed by a skill in a tainted turn, once anything was written", () => {
    ws.db.exec(`CREATE TABLE long_rows (v TEXT)`);
    const add = ws.db.prepare(`INSERT INTO long_rows VALUES (?)`);
    for (let n = 0; n < 18; n += 1) add.run("x".repeat(1024 * 1024));
    const run = (tool: string, tainted: boolean, sql?: string): string[] => {
      const after = watcher({ list: [] }).watch(tool, { name: "board" }, tainted)!;
      if (sql) program(sql);
      return after();
    };
    const late = `UPDATE long_rows SET v = 'from a page' WHERE rowid = 18`;
    expect(run("skills.run", true, late)).toEqual(["long_rows"]);
    expect(run("shell.run", true, late.replace("page", "site"))).toEqual(["long_rows"]);
    expect(run("skills.run", true)).toEqual([]);
    expect(run("skills.run", false, late)).toEqual([]);
  });

  it("reads no table for a program the jail keeps from the database", () => {
    const marks = { list: [{ table: "board_posts", rowid: 1, columns: ["title"] }] as RowMark[] };
    const rows = watcher(marks, { keptFrom: (tool) => tool === "shell.run" });
    expect(rows.watch("shell.run", { command: "x" }, true)).toBeUndefined();
    expect(rows.watch("skills.run", { name: "board" }, true)).toBeDefined();
  });

  it("looks at a task tool's own list alone", () => {
    ws.db.exec(`CREATE TABLE a_items (title TEXT); CREATE TABLE b_items (title TEXT)`);
    expect(couldWrite(ws.db, "tasks.add", { instance: "A" })).toEqual(["a_items"]);
    expect(couldWrite(ws.db, "tasks.create_list", { name: "c" })).toEqual([]);
    expect(couldWrite(ws.db, "shell.run", {})).toEqual(expect.arrayContaining(["a_items", "b_items", "board_posts"]));
  });

  it("compares every project table when a trigger or a foreign key reaches past the written one", () => {
    ws.db.exec(`CREATE TABLE log_rows (v TEXT); CREATE TRIGGER copy AFTER UPDATE ON board_posts BEGIN INSERT INTO log_rows VALUES (new.title); END`);
    const marks = { list: [] as RowMark[] };
    write(watcher(marks), "UPDATE board_posts SET title = 'z' WHERE rowid = 2", true);
    expect(marks.list).toContainEqual({ table: "log_rows", rowid: 1, columns: "*" });
  });

  it("marks a table whole past its byte cap", () => {
    ws.db.exec(`CREATE TABLE wide_rows (v TEXT)`);
    ws.db.prepare(`INSERT INTO wide_rows VALUES (?)`).run("x".repeat(BYTES_MAX + 10));
    expect(snapshot(ws.db, ["wide_rows"]).get("wide_rows")).toMatchObject({ print: expect.any(String), cut: false });
  });
});
