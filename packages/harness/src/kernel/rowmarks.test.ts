import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Workspace } from "../store/workspace.js";
import { addMarks, changes, clearMarks, migrateMarks, ROWS_MAX, rowWritesOver, snapshot, type RowMark } from "./rowmarks.js";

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

  it("marks a table past the row cap whole", () => {
    ws.db.exec(`CREATE TABLE big_rows (v INTEGER)`);
    ws.db.prepare(`WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r WHERE n < ?) INSERT INTO big_rows SELECT n FROM r`).run(ROWS_MAX + 1);
    const before = snapshot(ws.db, ["big_rows"]);
    expect(changes(before, snapshot(ws.db, ["big_rows"]))).toEqual([{ table: "big_rows", rowid: "*", columns: "*" }]);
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

  it("keeps what a tainted write changed, and clears what a clean one rewrote", () => {
    let marks: RowMark[] = [];
    const rows = rowWritesOver(() => ws.db, { get: () => marks, set: (m) => void (marks = m) });
    const tainted = rows.watch("sql", { sql: "UPDATE main.board_posts SET title = 'x' WHERE rowid = 1" }, true);
    ws.db.exec(`UPDATE board_posts SET title = 'x' WHERE rowid = 1`);
    tainted?.();
    expect(marks).toEqual([{ table: "board_posts", rowid: 1, columns: ["title"] }]);
    // A clean write elsewhere in the table clears nothing; one to the cell clears it.
    const other = rows.watch("sql", { sql: "UPDATE board_posts SET title = 'y' WHERE rowid = 2" }, false);
    ws.db.exec(`UPDATE board_posts SET title = 'y' WHERE rowid = 2`);
    other?.();
    expect(marks).toHaveLength(1);
    const clean = rows.watch("sql", { sql: "UPDATE board_posts SET title = 'a' WHERE rowid = 1" }, false);
    ws.db.exec(`UPDATE board_posts SET title = 'a' WHERE rowid = 1`);
    clean?.();
    expect(marks).toEqual([]);
    // A read, or a tool that writes no rows, is not watched.
    expect(rows.watch("sql", { sql: "SELECT * FROM board_posts" }, true)).toBeUndefined();
    expect(rows.watch("notify", { text: "x" }, true)).toBeUndefined();
  });
});
