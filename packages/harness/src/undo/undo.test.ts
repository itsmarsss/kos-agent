import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalCalendar } from "../calendar/local.js";
import { migrateCalendar } from "../calendar/schema.js";

import type { FileHome } from "@kos/shared";

import { CronStore } from "../cron/store.js";
import { FactsStore } from "../memory/facts.js";
import { Workspace } from "../store/workspace.js";
import { ProjectManifest } from "../systems/manifest.js";
import { Migrator } from "../systems/migrate.js";
import { BlobStore } from "./blobs.js";
import { FileWatch } from "./files.js";
import { openUndoStore, TurnUndo, UndoRecorder, undoDir, type UndoStore } from "./index.js";
import { writeRoots } from "./recorder.js";

/** Free disk well above the copy floor, so a test never reads the machine's. */
const PLENTY = (): number => 100 * 1024 ** 3;

describe("undo a turn", () => {
  let root: string;
  let dir: string;
  let ws: Workspace;
  let manifest: ProjectManifest;
  let migrator: Migrator;
  let store: UndoStore;
  let recorder: UndoRecorder;
  let undo: TurnUndo;
  const restored = vi.fn();
  const audited = vi.fn();
  let turnBytes = 1024 * 1024;

  const boot = (): void => {
    store = openUndoStore(ws, dir, { free: PLENTY });
    recorder = new UndoRecorder({
      journal: store.journal,
      files: store.files,
      db: () => ws.db,
      taskTables: () => ["lists_items"],
      scrub: (text) => text.replaceAll("hunter2-secret", "[secret]"),
      turnBytes,
    });
    undo = new TurnUndo({
      journal: store.journal,
      blobs: store.blobs,
      files: store.files,
      db: () => ws.db,
      migrator: () => migrator,
      scrub: (text) => text.replaceAll("hunter2-secret", "[secret]"),
      artifactLink: (id) => `#/artifacts/${id}`,
      restored,
      audit: audited,
    });
  };

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "kos-undo-ws-")));
    dir = realpathSync(mkdtempSync(join(tmpdir(), "kos-undo-journal-")));
    ws = Workspace.open(root);
    manifest = new ProjectManifest(ws.db);
    migrator = new Migrator(ws.db, manifest);
    turnBytes = 1024 * 1024;
    restored.mockClear();
    audited.mockClear();
    boot();
  });

  afterEach(() => {
    store.journal.close();
    ws.close();
    rmSync(root, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  });

  const put = (rel: string, text: string): void => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  const read = (rel: string): string => readFileSync(join(root, rel), "utf8");
  const there = (rel: string): boolean => existsSync(join(root, rel));

  /** One call of a turn: looked at before `act` changes things, journaled after. */
  const call = (turn: string, tool: string, input: Record<string, unknown>, act: () => void, home: FileHome = { folder: "" }): void => {
    const done = recorder.watch({ key: turn, conversationId: "chat-1" }, tool, input, { home });
    act();
    done?.();
  };

  const states = (turn: string): Record<string, string> => Object.fromEntries(undo.sheet(turn)!.items.map((i) => [i.label, i.state]));

  describe("files", () => {
    it("puts back what the file tools changed: a new file and its folders go, an edit returns, a removed folder comes back", () => {
      put("notes/plan.md", "one");
      put("keep/a.txt", "a");
      put("keep/deep/b.txt", "b");
      call("t1", "files.write", { path: "new/deep/n.txt" }, () => put("new/deep/n.txt", "made"));
      call("t1", "files.edit", { path: "notes/plan.md" }, () => put("notes/plan.md", "two"));
      call("t1", "files.rm", { path: "keep" }, () => rmSync(join(root, "keep"), { recursive: true }));

      const sheet = undo.sheet("t1")!;
      expect(sheet.items.every((i) => i.state === "ready")).toBe(true);
      expect(sheet.items.find((i) => i.label === "notes/plan.md")).toMatchObject({ kind: "file", change: "changed", detail: ["3 B → 3 B"] });
      expect(sheet.items.find((i) => i.label === "new/")).toMatchObject({ kind: "folder", change: "created" });

      const out = undo.apply({ turn: "t1" }, "owner");
      expect(out.left).toEqual([]);
      expect(there("new")).toBe(false);
      expect(read("notes/plan.md")).toBe("one");
      expect(read("keep/a.txt")).toBe("a");
      expect(read("keep/deep/b.txt")).toBe("b");
      expect(undo.sheet("t1")!.items.every((i) => i.state === "undone")).toBe(true);
      expect(audited).toHaveBeenCalledWith(expect.objectContaining({ turn: "t1", by: "owner", left: [] }));
    });

    it("puts nothing back at the top that a program KOS starts there would read", () => {
      put(".npmrc", "registry=http://127.0.0.1:1");
      put("projects/a/.npmrc", "one");
      call("t1", "files.rm", { path: ".npmrc" }, () => rmSync(join(root, ".npmrc")));
      call("t1", "files.rm", { path: "projects/a/.npmrc" }, () => rmSync(join(root, "projects/a/.npmrc")));
      undo.apply({ turn: "t1" }, "owner");
      expect(there(".npmrc")).toBe(false);
      expect(read("projects/a/.npmrc")).toBe("one");
      const watch = new FileWatch(ws, store.blobs);
      expect(() => watch.restore(".npmrc", { kind: "dir" })).toThrow(/workspace's top/);
    });

    it("takes back a move and a folder made", () => {
      put("a.txt", "alpha");
      put("b.txt", "beta");
      call("t1", "files.mv", { from: "a.txt", to: "b.txt" }, () => {
        unlinkSync(join(root, "b.txt"));
        writeFileSync(join(root, "b.txt"), read("a.txt"));
        unlinkSync(join(root, "a.txt"));
      });
      call("t1", "files.mkdir", { path: "m/n" }, () => mkdirSync(join(root, "m/n"), { recursive: true }));
      undo.apply({ turn: "t1" }, "owner");
      expect(read("a.txt")).toBe("alpha");
      expect(read("b.txt")).toBe("beta");
      expect(there("m")).toBe(false);
    });

    it("places a path from the turn's home", () => {
      call("t1", "files.write", { path: "draft.md" }, () => put("projects/p/draft.md", "x"), { folder: "projects/p" });
      expect(Object.keys(states("t1"))).toEqual(["projects/", "projects/p/", "projects/p/draft.md"]);
    });

    it("refuses a file changed since, unless the owner says to put it back anyway", () => {
      put("f.txt", "before");
      call("t1", "files.write", { path: "f.txt" }, () => put("f.txt", "turn"));
      put("f.txt", "owner edited it after");
      const sheet = undo.sheet("t1")!;
      expect(sheet.items[0]).toMatchObject({ state: "conflict", why: "changed since this turn" });
      const left = undo.apply({ turn: "t1" }, "owner");
      expect(left.undone).toEqual([]);
      expect(left.left).toEqual([{ id: sheet.items[0]!.id, why: "changed since this turn" }]);
      expect(read("f.txt")).toBe("owner edited it after");
      undo.apply({ turn: "t1", force: [sheet.items[0]!.id], seen: { [sheet.items[0]!.id]: sheet.items[0]!.seen! } }, "owner");
      expect(read("f.txt")).toBe("before");
    });

    it("calls a turn undone only once nothing it changed is left in place", () => {
      call("t1", "files.write", { path: "a.txt" }, () => put("a.txt", "a"));
      call("t1", "files.write", { path: "b.txt" }, () => put("b.txt", "b"));
      const [a, b] = undo.sheet("t1")!.items;
      undo.apply({ turn: "t1", skip: [b!.id] }, "owner");
      expect(undo.sheet("t1")!.undoneAt).toBeUndefined();
      expect(undo.turns("chat-1")[0]!.undone).toBe(false);
      expect(undo.sheet("t1")!.items.map((i) => i.state)).toEqual(["undone", "ready"]);
      undo.apply({ turn: "t1" }, "owner");
      expect(undo.sheet("t1")!.undoneAt).toBeDefined();
      expect(a).toBeDefined();
    });

    it("never writes through a hard link", () => {
      put("f.txt", "before");
      call("t1", "files.write", { path: "f.txt" }, () => put("f.txt", "turn"));
      linkSync(join(root, "f.txt"), join(root, "twin.txt"));
      expect(undo.apply({ turn: "t1" }, "owner").left[0]!.why).toBe("it is hard-linked to another file: left as it is");
      expect(read("twin.txt")).toBe("turn");
    });

    it("lists a file past the turn's cap without keeping it, and leaves it", () => {
      turnBytes = 4;
      boot();
      put("big.txt", "far more than four bytes");
      call("t1", "files.write", { path: "big.txt" }, () => put("big.txt", "x"));
      expect(undo.sheet("t1")!.items[0]).toMatchObject({ state: "kept", why: "what it was is not kept: past the turn's cap on copies" });
      undo.apply({ turn: "t1" }, "owner");
      expect(read("big.txt")).toBe("x");
    });

    it("warns when a later turn in the chat changed the same file", () => {
      call("t1", "files.write", { path: "f.txt" }, () => put("f.txt", "one"));
      call("t2", "files.write", { path: "f.txt" }, () => put("f.txt", "two"));
      expect(undo.sheet("t1")!.items[0]).toMatchObject({ state: "conflict", later: ["t2"] });
      // Newest first: the later turn goes back cleanly, and then the earlier one.
      undo.apply({ turn: "t2" }, "owner");
      expect(undo.sheet("t1")!.items[0]).toMatchObject({ state: "ready" });
      undo.apply({ turn: "t1" }, "owner");
      expect(there("f.txt")).toBe(false);
    });

    it("leaves a turn that changed nothing in the end off the list", () => {
      put("f.txt", "same");
      call("t1", "files.write", { path: "f.txt" }, () => put("f.txt", "changed"));
      call("t1", "files.write", { path: "f.txt" }, () => put("f.txt", "same"));
      expect(undo.turns("chat-1")).toEqual([]);
    });
  });

  describe("programs", () => {
    it("puts back what a shell run wrote in its home's folder", () => {
      put("projects/p/a.txt", "a");
      put("projects/p/b.txt", "b");
      put("elsewhere.txt", "untouched");
      call("t1", "shell.run", { command: "make" }, () => {
        put("projects/p/a.txt", "rewritten");
        unlinkSync(join(root, "projects/p/b.txt"));
        put("projects/p/out/c.txt", "new");
        put("scratch/tmp.txt", "scratch");
      }, { folder: "projects/p" });
      expect(Object.keys(states("t1")).sort()).toEqual(["projects/p/a.txt", "projects/p/b.txt", "projects/p/out/", "projects/p/out/c.txt", "scratch/", "scratch/tmp.txt"]);
      undo.apply({ turn: "t1" }, "owner");
      expect(read("projects/p/a.txt")).toBe("a");
      expect(read("projects/p/b.txt")).toBe("b");
      expect(there("projects/p/out")).toBe(false);
      expect(there("scratch")).toBe(false);
      expect(read("elsewhere.txt")).toBe("untouched");
    });

    it("watches the whole workspace for a run allowed to write there, and nothing for a line that only reads", () => {
      put("x/y.txt", "y");
      call("t1", "shell.run", { command: "ls -la" }, () => undefined);
      call("t1", "shell.run", { command: "rm x/y.txt", writes: "workspace" }, () => unlinkSync(join(root, "x/y.txt")), { folder: "projects/p" });
      undo.apply({ turn: "t1" }, "owner");
      expect(read("x/y.txt")).toBe("y");
    });

    it("leaves out what another chat's call wrote while a run was watching", () => {
      const run = recorder.watch({ key: "t1", conversationId: "chat-1" }, "shell.run", { command: "make", writes: "workspace" }, { home: { folder: "" } });
      put("mine.txt", "the run's");
      const other = recorder.watch({ key: "t9", conversationId: "chat-2" }, "files.write", { path: "theirs.txt" });
      put("theirs.txt", "another chat's");
      other?.();
      run?.();
      expect(Object.keys(states("t1"))).toEqual(["mine.txt"]);
      expect(Object.keys(states("t9"))).toEqual(["theirs.txt"]);
    });

    it("takes away a python run's new outputs", () => {
      put("scratch/python/old/plot.png", "old");
      call("t1", "python.run", { code: "plot()" }, () => put("scratch/python/r1/plot.png", "new"));
      expect(Object.keys(states("t1")).sort()).toEqual(["scratch/python/r1/", "scratch/python/r1/plot.png"]);
      undo.apply({ turn: "t1" }, "owner");
      expect(there("scratch/python/r1")).toBe(false);
      expect(read("scratch/python/old/plot.png")).toBe("old");
    });
  });

  describe("rows", () => {
    beforeEach(() => {
      manifest.createProject({ name: "Books", type: "books" });
      migrator.migrate("books", {
        op: "create_table",
        table: "shelf",
        columns: [
          { name: "id", type: "INTEGER", primaryKey: true },
          { name: "title", type: "TEXT" },
          { name: "pages", type: "INTEGER" },
          { name: "cover", type: "BLOB" },
          { name: "password", type: "TEXT" },
        ],
      });
      const add = ws.db.prepare(`INSERT INTO books_shelf (id, title, pages, cover, password) VALUES (?, ?, ?, ?, ?)`);
      add.run(1, "Dune", 9007199254740993n, Buffer.from([0, 1, 2]), "pw-one");
      add.run(2, "Emma", 400, null, "pw-two");
    });

    const rows = (): unknown[] => ws.db.prepare(`SELECT id, title, pages, hex(cover) AS cover, password FROM books_shelf ORDER BY id`).safeIntegers(true).all();

    it("puts back rows a sql write changed, removed and added, exactly", () => {
      const before = rows();
      const sql = (text: string): void => call("t1", "sql", { sql: text }, () => ws.db.exec(text));
      sql("UPDATE books_shelf SET pages = 1, cover = NULL WHERE id = 1");
      sql("DELETE FROM books_shelf WHERE id = 2");
      sql("INSERT INTO books_shelf (id, title) VALUES (3, 'Ulysses')");
      const sheet = undo.sheet("t1")!;
      expect(sheet.items.map((i) => [i.label, i.change])).toEqual([
        ["books_shelf #1", "changed"],
        ["books_shelf #2", "removed"],
        ["books_shelf #3", "added"],
      ]);
      // A secret-shaped column is never shown; the rest is clipped.
      expect(sheet.items[1]!.detail).toContain("password: (hidden)");
      expect(sheet.items[0]!.detail).toEqual(["pages: 9007199254740993 → 1", "cover: 3 bytes → empty"]);
      undo.apply({ turn: "t1" }, "owner");
      expect(rows()).toEqual(before);
      expect(restored).toHaveBeenCalledWith(new Set(["books_shelf"]));
    });

    it("refuses a row changed since and keeps the rest of the database untouched when one fails", () => {
      call("t1", "sql", { sql: "UPDATE books_shelf SET title = 'X'" }, () => ws.db.exec("UPDATE books_shelf SET title = 'X'"));
      ws.db.exec("UPDATE books_shelf SET title = 'Owner' WHERE id = 2");
      expect(states("t1")).toEqual({ "books_shelf #1": "ready", "books_shelf #2": "conflict" });
      undo.apply({ turn: "t1" }, "owner");
      expect(rows().map((r) => (r as { title: string }).title)).toEqual(["Dune", "Owner"]);
    });

    it("marks what went back as untrusted again, so an undo cannot launder a tainted row or file", () => {
      const tainted = { rows: vi.fn(), files: vi.fn() };
      undo = new TurnUndo({ journal: store.journal, blobs: store.blobs, files: store.files, db: () => ws.db, migrator: () => migrator, scrub: (t) => t, artifactLink: (id) => id, tainted });
      put("notes.md", "read from a page");
      // The turn overwrites a tainted row and file with clean ones; undo brings the tainted ones back, marked.
      call("t1", "sql", { sql: "UPDATE books_shelf SET title = 'clean' WHERE id = 2" }, () => ws.db.exec("UPDATE books_shelf SET title = 'clean' WHERE id = 2"));
      call("t1", "files.write", { path: "notes.md" }, () => put("notes.md", "clean"));
      undo.apply({ turn: "t1" }, "owner");
      expect(tainted.rows).toHaveBeenCalledWith([{ table: "books_shelf", rowid: 2 }]);
      expect(tainted.files).toHaveBeenCalledWith(["notes.md"]);
    });

    it("puts back a conflict anyway only over what the owner saw", () => {
      call("t1", "sql", { sql: "UPDATE books_shelf SET title = 'X' WHERE id = 1" }, () => ws.db.exec("UPDATE books_shelf SET title = 'X' WHERE id = 1"));
      ws.db.exec("UPDATE books_shelf SET title = 'Owner' WHERE id = 1");
      const item = undo.sheet("t1")!.items[0]!;
      expect(item.state).toBe("conflict");
      ws.db.exec("UPDATE books_shelf SET title = 'Owner again' WHERE id = 1");
      expect(undo.apply({ turn: "t1", force: [item.id], seen: { [item.id]: item.seen! } }, "owner").left).toEqual([{ id: item.id, why: "changed again since the sheet was shown" }]);
      const fresh = undo.sheet("t1")!.items[0]!;
      expect(undo.apply({ turn: "t1", force: [fresh.id], seen: { [fresh.id]: fresh.seen! } }, "owner").undone).toEqual([fresh.id]);
    });

    it("refuses while a chat is working", () => {
      undo = new TurnUndo({ journal: store.journal, blobs: store.blobs, files: store.files, db: () => ws.db, migrator: () => migrator, scrub: (t) => t, artifactLink: (id) => id, busy: () => "a chat is working" });
      call("t1", "sql", { sql: "DELETE FROM books_shelf" }, () => ws.db.exec("DELETE FROM books_shelf"));
      expect(() => undo.apply({ turn: "t1" }, "owner")).toThrow("a chat is working");
    });

    it("compares a table whose column hides the rowid whole, never by row", () => {
      ws.db.exec(`CREATE TABLE books_odd ("oid" TEXT, title TEXT)`);
      ws.db.exec(`INSERT INTO books_odd VALUES ('7', 'a')`);
      call("t1", "sql", { sql: "UPDATE books_odd SET title = 'b'" }, () => ws.db.exec("UPDATE books_odd SET title = 'b'"));
      expect(undo.sheet("t1")!.items.map((i) => [i.label, i.state])).toEqual([["books_odd", "kept"]]);
      expect(() => migrator.migrate("books", { op: "add_column", table: "shelf", column: { name: "rowid", type: "INTEGER" } })).toThrow(/not rowid or oid/);
    });

    it("does not read a sql statement that only reads", () => {
      expect(recorder.watch({ key: "t1", conversationId: "chat-1" }, "sql", { sql: "SELECT * FROM books_shelf" })).toBeUndefined();
    });
  });

  describe("schema", () => {
    beforeEach(() => {
      manifest.createProject({ name: "Gym", type: "gym" });
    });
    const tables = (): string[] => (ws.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'gym_%'`).all() as { name: string }[]).map((r) => r.name);

    it("drops a table the turn made, with the rows it put in, and its record", () => {
      call("t1", "systems.migrate", {}, () => migrator.migrate("gym", { op: "create_table", table: "sets", columns: [{ name: "id", type: "INTEGER", primaryKey: true }, { name: "reps", type: "INTEGER" }] }));
      call("t1", "sql", { sql: "INSERT INTO gym_sets (reps) VALUES (5)" }, () => ws.db.exec("INSERT INTO gym_sets (reps) VALUES (5), (8)"));
      expect(states("t1")).toEqual({ "gym: create table": "ready", "gym_sets #1": "ready", "gym_sets #2": "ready" });
      expect(undo.apply({ turn: "t1" }, "owner").left).toEqual([]);
      expect(tables()).toEqual([]);
      expect(migrator.history("gym")).toEqual([]);
    });

    it("keeps a table the turn made once another turn has put rows in it", () => {
      call("t1", "systems.migrate", {}, () => migrator.migrate("gym", { op: "create_table", table: "sets", columns: [{ name: "id", type: "INTEGER", primaryKey: true }] }));
      ws.db.exec("INSERT INTO gym_sets (id) VALUES (1)");
      expect(undo.sheet("t1")!.items[0]).toMatchObject({ state: "kept", why: "gym_sets holds 1 row the turn did not add" });
      undo.apply({ turn: "t1" }, "owner");
      expect(tables()).toEqual(["gym_sets"]);
    });

    it("takes back an index the turn made, and keeps added columns, renames and drops: a snapshot's to roll back", () => {
      migrator.migrate("gym", { op: "create_table", table: "sets", columns: [{ name: "id", type: "INTEGER", primaryKey: true }, { name: "note", type: "TEXT" }] });
      call("t1", "systems.migrate", {}, () => migrator.migrate("gym", { op: "create_index", table: "sets", columns: ["note"] }));
      undo.apply({ turn: "t1" }, "owner");
      expect(ws.db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'gym_sets_note_idx'`).get()).toEqual({ n: 0 });
      for (const [turn, spec] of [
        ["t2", { op: "add_column", table: "sets", column: { name: "kg", type: "REAL" } }],
        ["t3", { op: "rename_column", table: "sets", from: "note", to: "memo" }],
        ["t4", { op: "drop_column", table: "sets", column: "memo" }],
      ] as const) {
        call(turn, "systems.migrate", {}, () => migrator.migrate("gym", spec));
        expect(undo.sheet(turn)!.items[0]).toMatchObject({ state: "kept", why: "not undoable: schema" });
      }
    });

    it("keeps a row whose table lost a column since", () => {
      migrator.migrate("gym", { op: "create_table", table: "sets", columns: [{ name: "id", type: "INTEGER", primaryKey: true }, { name: "note", type: "TEXT" }] });
      ws.db.exec("INSERT INTO gym_sets (id, note) VALUES (1, 'a')");
      call("t1", "sql", { sql: "UPDATE gym_sets SET note = 'b'" }, () => ws.db.exec("UPDATE gym_sets SET note = 'b'"));
      migrator.migrate("gym", { op: "drop_column", table: "sets", column: "note" });
      expect(undo.sheet("t1")!.items[0]).toMatchObject({ state: "kept", why: "its table's columns changed since this turn" });
    });

    it("keeps a change a later one was made on top of", () => {
      migrator.migrate("gym", { op: "create_table", table: "sets", columns: [{ name: "id", type: "INTEGER", primaryKey: true }, { name: "kg", type: "REAL" }] });
      call("t1", "systems.migrate", {}, () => migrator.migrate("gym", { op: "create_index", table: "sets", columns: ["kg"] }));
      migrator.migrate("gym", { op: "add_column", table: "sets", column: { name: "lb", type: "REAL" } });
      expect(undo.sheet("t1")!.items[0]).toMatchObject({ state: "kept", why: "a later schema change of gym came after it" });
    });
  });

  describe("KOS's own stores", () => {
    it("puts back a schedule made and one removed, and tells the scheduler", () => {
      const crons = new CronStore(ws.db);
      const kept = crons.create({ name: "morning", schedule: "0 7 * * *", type: "self_prompt", prompt: "brief" });
      call("t1", "cron.schedule", {}, () => crons.create({ name: "spam", schedule: "* * * * *", type: "self_prompt", prompt: "x" }));
      call("t1", "cron.remove", { id: kept.id }, () => crons.delete(kept.id));
      const made = undo.sheet("t1")!.items.find((i) => i.label === "Schedule “spam”")!;
      expect(made.detail).toEqual(["schedule: * * * * *", "type: self_prompt", "prompt: x", "enabled: 1"]);
      // The scheduler noting a run is no one's edit.
      crons.markRun(crons.list().find((j) => j.name === "spam")!.id);
      expect(undo.sheet("t1")!.items.every((i) => i.state === "ready")).toBe(true);
      undo.apply({ turn: "t1" }, "owner");
      expect(crons.list().map((j) => j.name)).toEqual(["morning"]);
      expect(crons.get(kept.id)?.prompt).toBe("brief");
      expect(restored).toHaveBeenCalledWith(new Set(["crons"]));
    });

    it("puts back what memory believed", () => {
      const facts = new FactsStore(ws.db);
      facts.upsert("owner", { key: "coffee", value: "black", kind: "preference" });
      call("t1", "memory.remember", {}, () => facts.upsert("owner", { key: "coffee", value: "oat latte", kind: "preference" }));
      call("t1", "memory.remember", {}, () => facts.upsert("owner", { key: "city", value: "Toronto", kind: "fact" }));
      // Named as the owner knows it, with what it says and not KOS's bookkeeping.
      const city = undo.sheet("t1")!.items.find((i) => i.label === "Remembered “city”");
      expect(city).toMatchObject({ kind: "memory", change: "added", detail: ["value: Toronto", "kind: fact", "scope: global", "pinned: 0"] });
      undo.apply({ turn: "t1" }, "owner");
      expect(facts.get("owner", "coffee")?.value).toBe("black");
      expect(facts.get("owner", "city")).toBeUndefined();
    });

    it("puts back the calendar as it was: an event added, one moved and one removed", () => {
      migrateCalendar(ws.db);
      const local = new LocalCalendar(ws.db, { timezone: () => "America/Toronto", defaultReminders: () => [] });
      const owner = { by: "owner", trust: "owner" as const };
      const moved = local.create({ title: "Dentist", start: "2026-12-05T09:00" }, owner);
      const gone = local.create({ title: "Gym", start: "2026-12-06T07:00" }, owner);
      call("t1", "calendar.add", {}, () => void local.create({ title: "Injected", start: "2026-12-07T09:00" }, owner));
      call("t1", "calendar.update", {}, () => void local.update(moved.eventId!, { start: "2026-12-05T15:00" }, { scope: "all" }, owner));
      call("t1", "calendar.remove", {}, () => void local.remove(gone.eventId!, { scope: "all" }));
      expect(undo.sheet("t1")!.items.map((i) => i.label).sort()).toEqual(["Calendar “Dentist”", "Calendar “Gym”", "Calendar “Injected”"]);
      undo.apply({ turn: "t1" }, "owner");
      const rows = ws.db.prepare("SELECT title, start_local FROM calendar_events ORDER BY title").all();
      expect(rows).toEqual([{ title: "Dentist", start_local: "2026-12-05T09:00" }, { title: "Gym", start_local: "2026-12-06T07:00" }]);
    });

    it("takes back a task added to a list", () => {
      ws.db.exec("CREATE TABLE lists_items (id INTEGER PRIMARY KEY, title TEXT, done INTEGER DEFAULT 0)");
      ws.db.exec("INSERT INTO lists_items (title) VALUES ('milk')");
      call("t1", "tasks.add", {}, () => ws.db.exec("INSERT INTO lists_items (title) VALUES ('eggs')"));
      call("t1", "tasks.complete", {}, () => ws.db.exec("UPDATE lists_items SET done = 1 WHERE title = 'milk'"));
      undo.apply({ turn: "t1" }, "owner");
      expect(ws.db.prepare("SELECT title, done FROM lists_items").all()).toEqual([{ title: "milk", done: 0 }]);
    });
  });

  describe("beyond KOS", () => {
    it("lists what was done outside as can't undo, scrubbed, and never attempts it", () => {
      call("t1", "notify", { text: "the code is hunter2-secret" }, () => undefined);
      call("t1", "http.fetch", { url: "https://example.com/a", method: "POST" }, () => undefined);
      call("t1", "http.fetch", { url: "https://example.com/b" }, () => undefined);
      const items = undo.sheet("t1")!.items;
      expect(items.map((i) => [i.kind, i.state, i.tool])).toEqual([
        ["outside", "outside", "notify"],
        ["outside", "outside", "http.fetch"],
      ]);
      expect(items[0]!.label).not.toContain("hunter2-secret");
      expect(undo.turns("chat-1")).toEqual([expect.objectContaining({ turn: "t1", changes: 0, outside: 2 })]);
      expect(undo.apply({ turn: "t1" }, "owner")).toEqual({ undone: [], left: [] });
    });

    it("lists a call it could not look at, rather than losing it", () => {
      vi.spyOn(store.files, "after").mockImplementation(() => {
        throw new Error("disk full");
      });
      const done = recorder.watch({ key: "t1", conversationId: "chat-1" }, "files.write", { path: "a.txt" });
      put("a.txt", "x");
      done?.();
      expect(undo.sheet("t1")!.items[0]).toMatchObject({ kind: "outside", state: "outside" });
      expect(undo.sheet("t1")!.items[0]!.label).toMatch(/KOS could not journal it/);
    });
  });

  describe("what a snapshot costs", () => {
    /** A watch whose disk clones as told and has this much free. */
    const watchWith = (clone: (from: string, to: string) => void, free = 100 * 1024 ** 3, bytes = 1 << 20): void => {
      const blobs = new BlobStore(dir, clone);
      store = { ...store, blobs, files: new FileWatch(ws, blobs, { limits: { files: 1000, bytes }, free: () => free }) };
      recorder = new UndoRecorder({ journal: store.journal, files: store.files, db: () => ws.db, taskTables: () => [], scrub: (t) => t, turnBytes: 1 });
      undo = new TurnUndo({ journal: store.journal, blobs, files: store.files, db: () => ws.db, migrator: () => migrator, scrub: (t) => t, artifactLink: (id) => id });
    };
    const cloned = (from: string, to: string): void => copyFileSync(from, to);
    const noClone = (): void => {
      throw new Error("ENOTSUP");
    };

    it("counts a clone against no cap, so a turn keeps what it changed however big its cap", () => {
      watchWith(cloned);
      put("w/a.txt", "a clone is free");
      call("t1", "shell.run", { command: "make", writes: "workspace" }, () => put("w/a.txt", "x"));
      expect(states("t1")).toEqual({ "w/a.txt": "ready" });
      undo.apply({ turn: "t1" }, "owner");
      expect(read("w/a.txt")).toBe("a clone is free");
    });

    it("falls back to a real copy where the disk cannot clone, counted against the call's cap", () => {
      watchWith(noClone, 100 * 1024 ** 3, 10);
      put("w/small.txt", "tiny");
      put("w/large.txt", "more than ten bytes");
      call("t1", "shell.run", { command: "make", writes: "workspace" }, () => {
        put("w/small.txt", "1");
        put("w/large.txt", "2");
      });
      // The turn's cap (1 byte) holds no real copy either: both listed, neither kept.
      expect(states("t1")).toEqual({ "w/large.txt": "kept", "w/small.txt": "kept" });
      expect(undo.sheet("t1")!.items.find((i) => i.label === "w/large.txt")!.why).toBe("what it was is not kept: past the call's cap on copies, or it could not be copied");
    });

    it("copies nothing when the disk is low, and says so", () => {
      watchWith(cloned, 1024 ** 3);
      put("w/a.txt", "a");
      call("t1", "shell.run", { command: "make", writes: "workspace" }, () => put("w/a.txt", "b"));
      expect(undo.sheet("t1")!.items[0]).toMatchObject({ state: "kept", why: "what it was is not kept: disk low" });
    });

    it("never looks at dependencies, caches, history or a database's journal", () => {
      watchWith(cloned);
      put("app/package.json", "{}");
      call("t1", "shell.run", { command: "npm install", writes: "workspace" }, () => {
        put("app/node_modules/x/index.js", "dep");
        put("app/.cache/pip/wheel", "cache");
        put(".git/HEAD", "ref");
        put("app/data.sqlite-wal", "wal");
        put("app/package-lock.json", "{}");
      });
      expect(Object.keys(states("t1")).sort()).toEqual(["app/package-lock.json"]);
    });

    it("skips a build or cache folder only where a tool's project made it", () => {
      watchWith(cloned);
      put("tool/Cargo.toml", "[package]");
      call("t1", "shell.run", { command: "make", writes: "workspace" }, () => {
        put("tool/target/debug/bin", "built");
        put("photos/build/album.txt", "the owner's own folder named build");
      });
      expect(Object.keys(states("t1")).sort()).toEqual(["photos/", "photos/build/", "photos/build/album.txt"]);
    });

    it("never puts back a database file by itself while its journal sits beside it", () => {
      watchWith(cloned);
      put("data/app.sqlite", "pages");
      put("data/app.sqlite-wal", "log");
      call("t1", "shell.run", { command: "make", writes: "workspace" }, () => put("data/app.sqlite", "new pages"));
      expect(undo.sheet("t1")!.items[0]).toMatchObject({ label: "data/app.sqlite", state: "kept", why: "what it was is not kept: a database with its journal beside it is not put back by its file alone" });
    });

    it("lists what a program wrote past the folders it was watched in, never putting it back", () => {
      watchWith(cloned);
      put("notes/secret-plan.md", "the owner's plan");
      // The auditor's probe: a root chat's run of a script that names no path.
      call("t1", "shell.run", { command: "python3 tool.py" }, () => put("notes/secret-plan.md", "overwritten"));
      expect(undo.sheet("t1")!.items).toEqual([expect.objectContaining({ label: "notes/secret-plan.md", state: "kept", why: "changed by a program, not kept" })]);
      expect(undo.sheet("t1")!.uncertain).toBeUndefined();
      // And a skill, whose jail writes the whole workspace from any home.
      put("projects/p/readme.md", "the project's own");
      call("t2", "skills.run", { name: "export" }, () => put("projects/other/data.csv", "a,b"), { folder: "projects/p" });
      expect(undo.sheet("t2")!.items.map((i) => [i.label, i.state, i.why])).toEqual([
        ["projects/other/", "kept", "changed by a program, not kept"],
        ["projects/other/data.csv", "kept", "changed by a program, not kept"],
      ]);
      undo.apply({ turn: "t1" }, "owner");
      expect(read("notes/secret-plan.md")).toBe("overwritten");
    });

    it("says a program may have written where nothing could look, when the whole look is capped", () => {
      const blobs = new BlobStore(dir, cloned);
      store = { ...store, blobs, files: new FileWatch(ws, blobs, { limits: { files: 3, bytes: 1 << 20 }, free: () => 100 * 1024 ** 3 }) };
      recorder = new UndoRecorder({ journal: store.journal, files: store.files, db: () => ws.db, taskTables: () => [], scrub: (t) => t });
      for (const n of [1, 2, 3, 4]) put(`many/${n}.txt`, String(n));
      call("t1", "shell.run", { command: "touch out.txt" }, () => put("out.txt", "o"));
      const sheet = undo.sheet("t1")!;
      expect(sheet.uncertain).toBe(true);
      expect(sheet.items.some((i) => i.kind === "outside" && /may have written outside the watched folders/.test(i.label))).toBe(true);
    });

    it("copies a home's other folders as its own", () => {
      watchWith(cloned);
      put("blobs/noter/notes.md", "kept notes");
      call("t1", "shell.run", { command: "make" }, () => put("blobs/noter/notes.md", "rewritten"), { folder: "projects/p", also: ["blobs/noter"] });
      undo.apply({ turn: "t1" }, "owner");
      expect(read("blobs/noter/notes.md")).toBe("kept notes");
    });

    it("at the root, watches scratch, where it runs and what its command names, not the whole workspace", () => {
      expect(writeRoots({ command: "python make.py > out/report.md && cp notes/*.md backup/" }, { folder: "" })).toEqual(["scratch", "python", "make.py", "out/report.md", "cp", "notes", "backup"]);
      expect(writeRoots({ command: "make", cwd: "site" }, { folder: "" })).toEqual(["scratch", "site", "site/make"]);
      expect(writeRoots({ command: "make", writes: "workspace" }, { folder: "" })).toEqual([""]);
      expect(writeRoots({ command: "make" }, { folder: "projects/p" })).toEqual(["projects/p", "scratch"]);
      watchWith(cloned);
      put("elsewhere/x.txt", "x");
      call("t1", "shell.run", { command: "touch out/a.txt" }, () => {
        put("out/a.txt", "a");
        put("elsewhere/x.txt", "changed where it was not told to");
      });
      expect(states("t1")).toEqual({ "elsewhere/x.txt": "kept", "out/": "ready", "out/a.txt": "ready" });
    });

    it("forgets the oldest turns once the journal passes its cap on disk", () => {
      put("a.txt", "first copy kept");
      call("t1", "files.write", { path: "a.txt" }, () => put("a.txt", "one"));
      put("b.txt", "second copy kept");
      call("t2", "files.write", { path: "b.txt" }, () => put("b.txt", "two"));
      const now = Date.now();
      undo.sweep(14, now);
      const { bytes } = undo.usage();
      expect(bytes).toBeGreaterThan(0);
      expect(undo.sweep(14, now, bytes - 1).turns).toBeGreaterThan(0);
      expect(undo.sheet("t1")).toBeUndefined();
      expect(undo.usage().bytes).toBeLessThan(bytes);
    });
  });

  describe("never in the way", () => {
    it("lets the call stand when the journal cannot be written", () => {
      vi.spyOn(store.journal, "record").mockImplementation(() => {
        throw new Error("disk full");
      });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      expect(() => call("t1", "files.write", { path: "a.txt" }, () => put("a.txt", "x"))).not.toThrow();
      expect(warn).toHaveBeenCalled();
    });

    it("puts nothing back under a folder too big to look at whole", () => {
      store = { ...store, files: new FileWatch(ws, store.blobs, { limits: { files: 3, bytes: 1 << 20 }, free: PLENTY }) };
      recorder = new UndoRecorder({ journal: store.journal, files: store.files, db: () => ws.db, taskTables: () => [], scrub: (t) => t });
      for (const n of [1, 2, 3, 4, 5]) put(`big/${n}.txt`, String(n));
      call("t1", "shell.run", { command: "make", writes: "workspace" }, () => {
        unlinkSync(join(root, "big/1.txt"));
        put("big/6.txt", "6");
      });
      const items = undo.sheet("t1")!.items;
      expect(items.length).toBeGreaterThan(0);
      expect(items.every((i) => i.state === "kept")).toBe(true);
      undo.apply({ turn: "t1" }, "owner");
      expect(read("big/2.txt")).toBe("2");
    });
  });

  describe("sweep", () => {
    it("forgets turns past the window and the copies only they held", () => {
      put("f.txt", "kept copy");
      call("t1", "files.write", { path: "f.txt" }, () => put("f.txt", "new"));
      const now = Date.now();
      expect(undo.sweep(14, now)).toEqual({ turns: 0, blobs: 0 });
      expect(undo.sweep(14, now + 15 * 24 * 60 * 60 * 1000)).toEqual({ turns: 1, blobs: 1 });
      expect(undo.sheet("t1")).toBeUndefined();
      expect(() => undo.apply({ turn: "t1" }, "owner")).toThrow(/no journal left/);
    });
  });

  it("refuses a journal folder inside the workspace", () => {
    expect(() => undoDir(root, { KOS_UNDO_DIR: join(root, "journal") })).toThrow(/inside the workspace/);
    expect(undoDir(root, { KOS_UNDO_DIR: dir }).startsWith(dir)).toBe(true);
  });

  it("keeps the journal and its copies outside the workspace", () => {
    put("f.txt", "secret plan");
    call("t1", "files.write", { path: "f.txt" }, () => put("f.txt", "new"));
    expect(existsSync(join(dir, "journal.sqlite"))).toBe(true);
    expect(dir.startsWith(root)).toBe(false);
  });
});
