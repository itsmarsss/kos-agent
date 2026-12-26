import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MAINTENANCE } from "../kernel/caretaker.js";
import type { Db } from "../store/db.js";
import { codeOf, explainable, fence, isKernelTable, ownedBy, ownerOf, planOf, readsSchema, reachable, removesRows, writesKernelTable, type Reach } from "./fence.js";

/**
 * The sql tool is for the calling project's tables. KOS's own, another
 * project's and the schema itself are refused outside Maintenance, and the
 * trust tables are written by nobody. What a statement reaches is judged by
 * SQLite's plan for it, so the database here is a real one.
 */
describe("the fence around the tables", () => {
  let db: Db;
  const projects = [
    { slug: "books", name: "Books" },
    { slug: "pantry", name: "Pantry" },
    { slug: "pantry_2", name: "Second pantry" },
    { slug: "maintenance", name: "Maintenance" },
  ];
  const reach = (project: string | undefined): Reach => ({ project, projects });

  beforeEach(() => {
    db = new Database(":memory:");
    db.exec(`
      CREATE TABLE books_items (id INTEGER PRIMARY KEY, title TEXT, pages INTEGER, settings TEXT, tags TEXT);
      CREATE INDEX books_items_title ON books_items (title);
      CREATE TABLE books_notes (id INTEGER PRIMARY KEY, text TEXT);
      CREATE TABLE pantry_items (id INTEGER PRIMARY KEY);
      CREATE TABLE pantry_2_items (id INTEGER PRIMARY KEY);
      CREATE TABLE tx (id INTEGER PRIMARY KEY);
      CREATE TABLE conversations (id TEXT PRIMARY KEY, title TEXT);
      CREATE TABLE chat_sessions (id TEXT PRIMARY KEY, messages TEXT);
      CREATE INDEX chat_sessions_messages ON chat_sessions (messages);
      CREATE TABLE crons (id INTEGER PRIMARY KEY);
      CREATE TABLE pages (id TEXT PRIMARY KEY);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE pending_actions (id INTEGER PRIMARY KEY, status TEXT);
      CREATE TABLE runs_log (id INTEGER PRIMARY KEY, parent_id INTEGER);
      CREATE TABLE pending_messages (id INTEGER PRIMARY KEY, conversation_id TEXT, text TEXT);
      CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT, platform TEXT, public_key TEXT, paired_at INTEGER);
      CREATE VIRTUAL TABLE memory_facts_fts USING fts5(value);
      CREATE VIEW books_recent AS SELECT id, messages FROM chat_sessions;
    `);
  });

  afterEach(() => db.close());

  it("knows KOS's tables by name and by family", () => {
    expect(isKernelTable("conversations")).toBe(true);
    expect(isKernelTable("memory_vec_256_chunks")).toBe(true);
    expect(isKernelTable("sqlite_master")).toBe(true);
    expect(isKernelTable("books_items")).toBe(false);
    expect(isKernelTable("tx")).toBe(false);
  });

  it("finds the tables a statement reaches by its plan, not its words", () => {
    expect(planOf(db, "SELECT * FROM books_items WHERE pages > 1 AND settings = 'conversations'")?.reads).toEqual(["books_items"]);
    expect(planOf(db, "SELECT title FROM books_items WHERE title = ?", ["x"])?.reads).toEqual(["books_items"]);
    expect(planOf(db, "insert into Books_Notes (text) values ('crons')")?.writes).toEqual(["books_notes"]);
    expect(planOf(db, "select name from sqlite_master")?.reads).toEqual(["sqlite_master"]);
    expect(planOf(db, "SELECT * FROM temp.sqlite_master")?.elsewhere).toBe(true);
    // Nothing to judge in a statement that does not compile.
    expect(planOf(db, "SELECT * FROM books_missing")).toBeUndefined();
    expect(planOf(db, "SELECT * FROM books_items WHERE id = ?")).toBeUndefined();
  });

  it("blanks values and comments, keeping quoted names", () => {
    expect(codeOf(`SELECT 'it''s' -- crons\nFROM "books items" /* pages */`).replace(/\s+/g, " ").trim()).toBe(`SELECT FROM "books items"`);
    expect(codeOf("SELECT * FROM 'crons'", "keep")).toBe("SELECT * FROM 'crons'");
  });

  it("knows whose a table is by its prefix, the longest slug winning", () => {
    expect(ownedBy("books_items", "books", ["books", "pantry", "pantry_2"])).toBe(true);
    expect(ownedBy("pantry_items", "pantry", ["books", "pantry", "pantry_2"])).toBe(true);
    expect(ownedBy("pantry_2_items", "pantry", ["books", "pantry", "pantry_2"])).toBe(false);
    expect(ownedBy("pantry_2_items", "pantry_2", ["books", "pantry", "pantry_2"])).toBe(true);
    expect(ownedBy("tx", "books", [])).toBe(false);
    expect(ownerOf("pantry_2_items", projects)?.name).toBe("Second pantry");
    expect(ownerOf("tx", projects)).toBeUndefined();
    expect(readsSchema("SELECT name FROM sqlite_master")).toBe(true);
    expect(readsSchema("  PRAGMA table_info(books_items)")).toBe(true);
    expect(readsSchema("SELECT * FROM books_items")).toBe(false);
    // The catalogue by its table-valued functions and page stats, unnamed.
    expect(readsSchema("SELECT name FROM pragma_table_list()")).toBe(true);
    expect(readsSchema("SELECT * FROM PRAGMA_TABLE_INFO('cr'||'ons')")).toBe(true);
    expect(readsSchema("SELECT name FROM dbstat")).toBe(true);
  });

  it("compiles only the statements a plan is read for, and refuses the rest", () => {
    const keys = ["foreign_keys", "query_only", "ignore_check_constraints", "trusted_schema", "recursive_triggers"];
    const now = (): unknown[] => keys.map((k) => db.prepare(`PRAGMA ${k}`).get());
    const before = now();
    for (const sql of ["PRAGMA foreign_keys=OFF -- insert", "PRAGMA ignore_check_constraints=1", "PRAGMA query_only=1 /* update */", "PRAGMA trusted_schema=0", "PRAGMA recursive_triggers=1"]) {
      expect(explainable(sql), sql).toBe(false);
      expect(planOf(db, sql), sql).toBeUndefined();
      expect(removesRows(db, sql), sql).toBe(true);
      expect(fence(db, sql, reach("maintenance")).ok, sql).toBe(false);
    }
    expect(now()).toEqual(before);
    expect(fence(db, "ANALYZE", reach("books")).reason).toMatch(/one SELECT, INSERT, UPDATE or DELETE/);
    for (const sql of ["SELECT 1", " with t as (select 1) select * from t", "/* x */ INSERT INTO books_notes (text) VALUES ('a')", "VALUES (1)"]) expect(explainable(sql), sql).toBe(true);
  });

  it("refuses a project's chat the catalogue by pragma functions and dbstat", () => {
    for (const sql of ["SELECT name FROM pragma_table_list()", "SELECT name FROM pragma_table_info('crons')", "SELECT name FROM dbstat", "SELECT * FROM 'dbstat'", "PRAGMA table_info(books_items)", "/* hi */ PRAGMA table_list"]) {
      expect(fence(db, sql, reach("books")).ok, sql).toBe(false);
    }
  });

  it("lets a project's own columns and values be named like KOS's tables", () => {
    expect(fence(db, "INSERT INTO books_items (title, pages, settings) VALUES ('settings', ?, 'crons')", reach("books"), [320])).toEqual({ ok: true });
    expect(fence(db, "SELECT pages, settings FROM books_items WHERE title = 'pages' -- not crons", reach("books"))).toEqual({ ok: true });
    expect(fence(db, "UPDATE books_items SET pages = pages + 1 WHERE settings LIKE '%sqlite_master%'", reach("books"))).toEqual({ ok: true });
  });

  it("still refuses KOS's tables named in quotes or behind a comment", () => {
    for (const sql of ["SELECT * FROM 'crons'", 'SELECT * FROM "crons"', "SELECT * FROM [chat_sessions]", "SELECT * FROM/* books_items */crons", "SELECT * FROM 'sqlite_master'", "SELECT * FROM main.chat_sessions"]) {
      expect(fence(db, sql, reach("books")).ok, sql).toBe(false);
    }
  });

  it("judges CTEs, subqueries and joins by every table they open", () => {
    expect(fence(db, "WITH b AS (SELECT * FROM books_items) SELECT * FROM b JOIN books_notes USING (id)", reach("books"))).toEqual({ ok: true });
    expect(fence(db, "SELECT * FROM main.books_items", reach("books"))).toEqual({ ok: true });
    const hidden = fence(db, "WITH c AS (SELECT id FROM chat_sessions) SELECT * FROM books_items WHERE id IN (SELECT id FROM c)", reach("books"));
    expect(hidden.reason).toMatch(/chat_sessions: that table is KOS's own/);
    expect(fence(db, "SELECT * FROM books_items WHERE EXISTS (SELECT 1 FROM settings)", reach("books")).ok).toBe(false);
    expect(fence(db, "SELECT * FROM books_items JOIN pantry_items USING (id)", reach("books")).reason).toMatch(/pantry_items is the Pantry project's/);
    // Read through an index alone, the table is still the one reached.
    expect(fence(db, "SELECT messages FROM chat_sessions WHERE messages > ''", reach("books")).ok).toBe(false);
  });

  it("refuses a view over KOS's tables by what it reads", () => {
    const view = fence(db, "SELECT * FROM books_recent", reach("books"));
    expect(view.ok).toBe(false);
    expect(view.reason).toMatch(/chat_sessions/);
  });

  it("lets JSON be taken apart, and no other virtual table", () => {
    expect(fence(db, "SELECT b.id, j.value FROM books_items b, json_each(b.tags) j", reach("books"))).toEqual({ ok: true });
    expect(fence(db, "SELECT * FROM json_each(?)", reach("books"), ["[1]"])).toEqual({ ok: true });
    expect(fence(db, "SELECT * FROM memory_facts_fts", reach("books")).ok).toBe(false);
    expect(fence(db, "SELECT * FROM json_each('[]'), 'memory_facts_fts'", reach("books")).ok).toBe(false);
    // A call that never runs does not cover a virtual table that does.
    expect(fence(db, "SELECT * FROM 'dbstat' WHERE 0 AND EXISTS (SELECT 1 FROM json_each('[]'))", reach("books")).ok).toBe(false);
    expect(fence(db, "SELECT * FROM 'memory_facts_fts' WHERE 0 AND EXISTS (SELECT 1 FROM json_each('[]'))", reach("books")).ok).toBe(false);
  });

  it("knows every virtual table module the JSON allowance is judged against", () => {
    // The allowance counts json_each and json_tree calls and refuses any
    // other virtual cursor it cannot account for. A module an upgrade adds
    // may be one a statement can open by name alone: judge it, then pin it.
    const kos = new Database(":memory:");
    sqliteVec.load(kos);
    const modules = (kos.prepare("SELECT name FROM pragma_module_list ORDER BY name").all() as { name: string }[]).map((r) => r.name);
    expect(modules).toEqual(["dbstat", "fts3", "fts3tokenize", "fts4", "fts4aux", "fts5", "fts5vocab", "geopoly", "json_each", "json_tree", "pragma_module_list", "rtree", "rtree_i32", "vec0", "vec_each"]);
    // vec_each takes only its arguments apart, but is not counted: refused, the safe way.
    expect(fence(kos, "SELECT * FROM vec_each(?)", reach("books"), ["[1]"]).ok).toBe(false);
    kos.close();
  });

  it("refuses everyone the function that says which rows KOS wrote, however it is named", () => {
    for (const project of ["books", MAINTENANCE.slug]) {
      for (const sql of ["SELECT kos_own_write('t', 0)", 'SELECT "KOS_Own_Write" /* x */ (1)', "EXPLAIN SELECT kos_own_write(1)", "UPDATE books_items SET title = [kos_own_write](1)"]) {
        expect([sql, fence(db, sql, { project, projects: [{ slug: "books", name: "Books" }] } as Reach)]).toMatchObject([sql, { ok: false }]);
      }
    }
    // A value is no call.
    expect(fence(db, "SELECT * FROM books_items WHERE title = 'kos_own_write'", { project: "books", projects: [{ slug: "books", name: "Books" }] } as Reach).ok).toBe(true);
  });

  it("keeps EXPLAIN for Maintenance", () => {
    expect(fence(db, "EXPLAIN SELECT * FROM chat_sessions", reach("books")).ok).toBe(false);
    expect(fence(db, "EXPLAIN SELECT * FROM chat_sessions", reach("maintenance"))).toEqual({ ok: true });
  });

  it("lets a statement that does not compile through, for SQLite to say why", () => {
    expect(fence(db, "SELECT * FROM books_missing", reach("books"))).toEqual({ ok: true });
  });

  it("lets a chat build the project it made, rows and all, and nothing else", () => {
    const loose = { ...reach(undefined), made: ["books"] };
    expect(fence(db, "INSERT INTO books_items (title) VALUES ('x')", loose)).toEqual({ ok: true });
    const theirs = fence(db, "SELECT * FROM pantry_items", loose);
    expect(theirs.ok).toBe(false);
    expect(theirs.reason).toMatch(/reaches only the tables of Books/);
    // A project chat that made another reaches both.
    expect(fence(db, "SELECT * FROM books_items JOIN pantry_items USING (id)", { ...reach("pantry"), made: ["books"] })).toEqual({ ok: true });
  });

  it("lets a project read and write its own tables, and nothing it does not own", () => {
    expect(fence(db, "SELECT * FROM books_items JOIN books_notes USING (id)", reach("books"))).toEqual({ ok: true });
    expect(fence(db, "INSERT INTO books_items (title) VALUES ('x')", reach("books"))).toEqual({ ok: true });
    expect(fence(db, "SELECT 1", reach("books"))).toEqual({ ok: true });
    const theirs = fence(db, "SELECT * FROM pantry_items", reach("books"));
    expect(theirs.ok).toBe(false);
    expect(theirs.reason).toMatch(/pantry_items is the Pantry project's, not this project's/);
    expect(theirs.reason).toMatch(/reaches only the tables of Books/);
    expect(theirs.reason).toMatch(/@project:maintenance/);
    expect(fence(db, "SELECT * FROM tx", reach("books")).reason).toMatch(/tx belongs to no project/);
    // A longer sibling's table is the sibling's.
    expect(fence(db, "SELECT * FROM pantry_2_items", reach("pantry")).ok).toBe(false);
    expect(fence(db, "SELECT * FROM pantry_items", reach("pantry")).ok).toBe(true);
  });

  it("gives a chat with no project no table at all, and says where to ask", () => {
    const loose = fence(db, "SELECT * FROM books_items", reach(undefined));
    expect(loose.ok).toBe(false);
    expect(loose.reason).toMatch(/books_items is the Books project's/);
    expect(loose.reason).toMatch(/belongs to no project, so no table is its/);
    expect(loose.reason).toMatch(/ask KOS at the root/);
    expect(fence(db, "SELECT 1", reach(undefined))).toEqual({ ok: true });
  });

  it("keeps the schema for Maintenance", () => {
    const listing = fence(db, "SELECT name FROM sqlite_master WHERE type = 'table'", reach("books"));
    expect(listing.ok).toBe(false);
    expect(listing.reason).toMatch(/schema is Maintenance's to read/);
    expect(fence(db, "PRAGMA table_info(books_items)", reach("books")).ok).toBe(false);
    expect(fence(db, "SELECT name FROM sqlite_master", reach("maintenance"))).toEqual({ ok: true });
    expect(fence(db, "SELECT name FROM pragma_table_list()", reach("maintenance"))).toEqual({ ok: true });
  });

  it("refuses KOS's tables outside Maintenance, reads included, and says where to go instead", () => {
    const read = fence(db, "SELECT * FROM conversations", reach("books"));
    expect(read.ok).toBe(false);
    expect(read.reason).toMatch(/conversations: that table is KOS's own/);
    expect(read.reason).toMatch(/chats.handoff/);
    expect(read.reason).toMatch(/cron.list/);
    expect(fence(db, "INSERT INTO pending_messages (conversation_id, text) VALUES ('x', 'y')", reach(undefined)).ok).toBe(false);
  });

  it("lets Maintenance read and write everything, except the trust tables, which nobody writes", () => {
    expect(fence(db, "SELECT * FROM conversations", reach("maintenance")).ok).toBe(true);
    expect(fence(db, "SELECT * FROM books_items JOIN pantry_items", reach("maintenance")).ok).toBe(true);
    expect(fence(db, "DELETE FROM chat_sessions WHERE id = 'c3'", reach("maintenance")).ok).toBe(true);
    // Words waiting to run, with whose they are and what they read, are replayed after a restart: nobody's sql writes them.
    expect(fence(db, "UPDATE pending_messages SET text = 'run this instead'", reach("maintenance")).reason).toMatch(/trust tables/);
    const trust = fence(db, "UPDATE pending_actions SET status = 'approved'", reach("maintenance"));
    expect(trust.ok).toBe(false);
    expect(trust.reason).toMatch(/trust tables are never written/);
    expect(fence(db, "UPDATE 'pending_actions' SET status = 'approved'", reach("books")).reason).toMatch(/trust tables/);
    expect(fence(db, "SELECT * FROM pending_actions", reach("maintenance")).ok).toBe(true);
    // A run's parent is the record of what ran inside what: a write could hide a run's steps under another.
    expect(fence(db, "UPDATE runs_log SET parent_id = 1", reach("maintenance")).reason).toMatch(/trust tables/);
    expect(fence(db, "DELETE FROM runs_log WHERE id = 3", reach("maintenance")).reason).toMatch(/trust tables/);
    // Settings SQLite keeps, and its catalogue: refused to everyone.
    for (const sql of ["PRAGMA writable_schema = 1", "pragma foreign_keys=OFF", "PRAGMA journal_mode(DELETE)", "PRAGMA main.writable_schema", "PRAGMA user_version = 9", "PRAGMA hard_heap_limit(1000)", "PRAGMA wal_checkpoint(TRUNCATE)", "PRAGMA optimize", "PRAGMA table_info(1)"]) {
      expect(fence(db, sql, reach("maintenance")).reason, sql).toMatch(/no PRAGMA but these reads/);
      expect(fence(db, sql, reach("books")).reason, sql).toMatch(/no PRAGMA but these reads/);
    }
    expect(fence(db, "PRAGMA table_info(books_notes)", reach("maintenance")).ok).toBe(true);
    expect(fence(db, "PRAGMA table_list", reach("maintenance")).ok).toBe(true);
    // A chat's mode, what runs unattended, and the record of what ran: no statement widens its own reach.
    for (const sql of ["UPDATE settings SET value = '{}' WHERE key = 'chat.modes'", "DELETE FROM crons", "INSERT INTO crons (id) VALUES (9)", "DELETE FROM pending_actions"]) {
      expect(fence(db, sql, reach("maintenance")).reason, sql).toMatch(/trust tables/);
    }
    // Read into a project's table, a trust table is only read.
    expect(fence(db, "INSERT INTO books_notes (text) SELECT status FROM pending_actions", reach("maintenance")).ok).toBe(true);
  });

  it("never lets a chat pair a computer by writing its key in", () => {
    const pair = fence(db, "INSERT INTO devices (id, name, platform, public_key, paired_at) VALUES ('dev_x', 'x', 'macos', 'k', 0)", reach("maintenance"));
    expect(pair.ok).toBe(false);
    expect(pair.reason).toMatch(/trust tables/);
    expect(fence(db, "SELECT name FROM devices", reach("books")).ok).toBe(false);
  });

  it("knows a write to KOS's tables from a project's, by the plan", () => {
    expect(writesKernelTable(db, "INSERT INTO books_items (pages, settings) VALUES (?, 'crons')", [1])).toBe(false);
    expect(writesKernelTable(db, "INSERT INTO 'crons' (id) VALUES (1)")).toBe(true);
    expect(writesKernelTable(db, "INSERT INTO memory_facts_fts (value) VALUES ('x')")).toBe(true);
    expect(writesKernelTable(db, "INSERT INTO books_missing (x) VALUES (1)")).toBe(false);
  });

  describe("a guest's words", () => {
    const guest = (project: string | undefined, room: string | undefined): Reach => ({ ...reach(project), guest: { project: room, chat: `project:${room}` } });

    it("reach the tables of their room's project, and only in its chats", () => {
      expect(fence(db, "INSERT INTO books_items (title) VALUES (?)", guest("books", "books"), ["x"])).toEqual({ ok: true });
      expect(fence(db, "SELECT * FROM chat_sessions", guest("books", "books")).ok).toBe(false);
      expect(reachable({ ...guest("pantry", "books"), made: ["pantry"] })).toEqual([]);
      const elsewhere = fence(db, "SELECT * FROM pantry_items", guest("pantry", "books"));
      expect(elsewhere.ok).toBe(false);
      expect(elsewhere.reason).toMatch(/a guest's words started this work/);
    });

    it("reach nothing of Maintenance's, in its channel or handed to it", () => {
      for (const sql of ["SELECT * FROM chat_sessions", "SELECT name FROM sqlite_master", "SELECT * FROM books_items", "PRAGMA table_list"]) {
        const refused = fence(db, sql, guest("maintenance", "maintenance"));
        expect(refused.ok, sql).toBe(false);
        expect(refused.reason).toMatch(/a guest's words started this work/);
        expect(fence(db, sql, guest("maintenance", "books")).ok, sql).toBe(false);
      }
      expect(fence(db, "SELECT 1", guest("maintenance", "maintenance"))).toEqual({ ok: true });
      expect(fence(db, "EXPLAIN SELECT * FROM chat_sessions", guest("maintenance", "maintenance")).ok).toBe(false);
    });
  });
});
