import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { taintLine, type TaintSource } from "@kos/shared";

import { openDatabase } from "../store/db.js";
import type { ToolExecution } from "../agent/registry.js";
import type { Inference } from "../agent/loop.js";
import { Taint } from "../risk/taint.js";
import { ownJailHolds } from "../sandbox/jail.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { MAINTENANCE } from "./caretaker.js";
import { Kernel } from "./kernel.js";
import { OutsideRows } from "./outsiderows.js";

const usage = { inputTokens: 0, outputTokens: 0 };
const quiet: Inference = { generate: async () => ({ content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage, model: "stub" }) };
const PAGE: TaintSource = { kind: "page", where: "site.example" };

interface Handed {
  conversationId?: string;
  taint?: Taint;
}
interface Inside {
  guardedTools(opts: Handed & { owner?: boolean; attended?: boolean }): { execute(tool: string, input: Record<string, unknown>): Promise<ToolExecution> };
  keepTaintedFiles(paths: readonly string[]): void;
  keepTaintedTables(tables: readonly string[]): void;
  chatTaints: { add(chat: string, sources: readonly TaintSource[]): void };
}

/** What a call that ran leaves: the same whether its turn made it or the owner approved it after that turn had gone on. */
describe("what a call leaves behind it", () => {
  const open: Kernel[] = [];
  let kernel: Kernel;
  let inside: Inside;
  let slug: string;
  let handed: Map<string, Taint>;

  const fresh = async (): Promise<void> => {
    const root = mkdtempSync(join(tmpdir(), "kos-aftercall-"));
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: quiet, chrome: { port: 1, exists: () => false } });
    open.push(kernel);
    inside = kernel as unknown as Inside;
    slug = kernel.manifest.createProject({ name: "Reading", type: "notes" }).slug;
    kernel.workspace.db.exec(`CREATE TABLE ${slug}_list (id INTEGER PRIMARY KEY, title TEXT)`);
    handed = new Map();
    const real = inside.guardedTools.bind(kernel);
    vi.spyOn(inside, "guardedTools").mockImplementation((opts) => {
      if (opts.conversationId && opts.taint) handed.set(opts.conversationId, opts.taint);
      return real(opts);
    });
  };

  beforeEach(fresh);
  afterEach(() => {
    vi.restoreAllMocks();
    for (const k of open.splice(0)) {
      const root = k.workspace.root;
      k.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  const chatIn = (project?: string): string => kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Chat", ...(project ? { projectSlug: project } : {}) }).id;
  const put = (path: string, text: string): void => {
    mkdirSync(dirname(join(kernel.workspace.root, path)), { recursive: true });
    writeFileSync(join(kernel.workspace.root, path), text);
  };

  /** The owner's yes to whatever this call asks for, given while its turn waits. */
  async function inTurn(tool: string, input: Record<string, unknown>, taint: Taint, chat = chatIn(slug)): Promise<ToolExecution> {
    const running = inside.guardedTools({ conversationId: chat, owner: true, attended: true, taint }).execute(tool, input);
    let done = false;
    void running.finally(() => (done = true)).catch(() => undefined);
    await vi.waitFor(async () => {
      const ask = kernel.approvals.pending().find((a) => a.conversationId === chat);
      if (ask) await kernel.approve(ask.id, "owner", { surface: "dashboard" });
      expect(done).toBe(true);
    });
    return running;
  }

  /** The same call, approved once its turn had gone on; the taint is the resumed turn's. */
  async function approvedLater(tool: string, input: Record<string, unknown>, read: TaintSource[], chat = chatIn(slug)): Promise<{ done: Awaited<ReturnType<Kernel["approve"]>>; taint: Taint; chat: string }> {
    const ask = kernel.approvals.enqueue({ tool, args: input, riskTier: "risky", userId: "owner", owner: true, attended: true, conversationId: chat, taint: read });
    const done = await kernel.approve(ask.id, "owner", { surface: "dashboard" });
    return { done, taint: handed.get(chat) ?? new Taint(), chat };
  }

  /** What a clean turn is tainted with by one call of its own. */
  async function readBack(tool: string, input: Record<string, unknown>, project: string | null = slug): Promise<string[]> {
    const taint = new Taint();
    const out = await inside.guardedTools({ conversationId: chatIn(project ?? undefined), owner: true, attended: true, taint }).execute(tool, input);
    expect(out.isError, out.content).toBe(false);
    return taint.sources.map((s) => s.kind);
  }

  const CALLS: Record<string, { before?: () => void; call: () => [string, Record<string, unknown>]; reads: () => [string, Record<string, unknown>][] }> = {
    "a row": {
      call: () => ["sql", { sql: `INSERT INTO ${slug}_list (title) VALUES ('open https://site.example')` }],
      reads: () => [["sql", { sql: `SELECT * FROM ${slug}_list` }]],
    },
    "a file": {
      call: () => ["files.write", { path: "left.md", content: "from a page" }],
      reads: () => [["files.read", { path: "left.md" }]],
    },
    "a copy of an inbound file": {
      before: () => put(`projects/${slug}/uploads/bill.md`, "sent"),
      call: () => ["files.cp", { from: "uploads/bill.md", to: "bill.md" }],
      reads: () => [["files.read", { path: "bill.md" }]],
    },
    "a file moved": {
      before: () => put(`projects/${slug}/uploads/bill.md`, "sent"),
      call: () => ["files.mv", { from: "uploads/bill.md", to: "moved.md" }],
      reads: () => [["files.read", { path: "moved.md" }]],
    },
    "the owner's own rows read": {
      call: () => ["sql", { sql: `SELECT 'kingfisher' AS bird` }],
      reads: () => [],
    },
  };

  for (const [name, { before, call, reads }] of Object.entries(CALLS)) {
    for (const read of [[], [PAGE]]) {
      it(`is the same for an approved call: ${name}, in a ${read.length ? "tainted" : "clean"} turn`, async () => {
        const left = async (run: () => Promise<Taint>): Promise<unknown> => {
          await fresh();
          before?.();
          const taint = await run();
          const back = [];
          for (const [tool, input] of reads()) back.push([tool, await readBack(tool, input)]);
          return { sources: taint.sources, private: taint.private, bird: taint.privateWord("kingfisher"), back };
        };
        const turn = await left(async () => {
          const taint = new Taint(read);
          expect(await inTurn(...call(), taint)).toMatchObject({ isError: false });
          return taint;
        });
        const later = await left(async () => {
          const { done, taint } = await approvedLater(...call(), read);
          expect(done).toMatchObject({ ok: true, isError: false });
          return taint;
        });
        expect(later).toEqual(turn);
      });
    }
  }

  it("keeps the files an approved program changed", async () => {
    put(`projects/${slug}/there.md`, "the owner's");
    vi.spyOn(kernel.registry, "execute").mockImplementationOnce(async () => {
      put(`projects/${slug}/left.md`, "from a page");
      return { content: "done", isError: false };
    });
    await approvedLater("shell.run", { command: "echo x > left.md" }, [PAGE]);
    expect(await readBack("files.read", { path: "left.md" })).toEqual(["file"]);
    expect(await readBack("files.read", { path: "there.md" })).toEqual([]);
  });

  it("carries what one approved call read into the turn that another's decision resumes", async () => {
    const chat = chatIn(slug);
    inside.keepTaintedFiles([`projects/${slug}/mail.md`]);
    put(`projects/${slug}/mail.md`, "outside words");
    const ask = (tool: string, args: Record<string, unknown>): number => kernel.approvals.enqueue({ tool, args, riskTier: "risky", userId: "owner", owner: true, attended: true, conversationId: chat }).id;
    const first = ask("files.read", { path: "mail.md" });
    const second = ask("files.write", { path: "x.md", content: "x" });
    await kernel.approve(first, "owner", { surface: "dashboard" });
    expect(handed.has(chat)).toBe(false);
    await kernel.deny(second, "owner", { surface: "dashboard" });
    expect(handed.get(chat)?.sources).toEqual([{ kind: "file", where: "mail.md" }]);
    expect(kernel.chatTaint(chat)).toEqual([{ kind: "file", where: "mail.md" }]);
  });

  describe("when the marking fails", () => {
    let logged: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    });
    const full = (): { mockRestore(): void } =>
      vi.spyOn(kernel.settings, "set").mockImplementation((key) => {
        if (key.startsWith("taint.")) throw new Error("the disk is full");
      });

    it("counts what was written as outside text, says so in health, and never tells the call as failed", async () => {
      const broken = full();
      const { done, chat } = await approvedLater("files.write", { path: "left.md", content: "from a page" }, [PAGE]);
      expect(done).toMatchObject({ ok: true, isError: false });
      expect(kernel.audit.recent(20).find((r) => r.tool === "files.write" && r.conversationId === chat)).toMatchObject({ isError: false });
      expect(readFileSync(join(kernel.workspace.root, "projects", slug, "left.md"), "utf8")).toBe("from a page");
      expect(logged.mock.calls.join()).toContain("the disk is full");
      expect(await readBack("files.read", { path: "left.md" })).toEqual(["file"]);
      expect(kernel.health.report().failing).toMatchObject([{ key: "marks", error: "the disk is full" }]);
      broken.mockRestore();
      // The next call writes down what was held, and health is well again.
      await readBack("sql", { sql: "SELECT 1" });
      expect(kernel.settings.get("taint.files")).toEqual([`projects/${slug}/left.md`]);
      expect(kernel.health.report().ok).toBe(true);
    });

    it("counts the result as tainted where what it read cannot be told", async () => {
      vi.spyOn(kernel.registry, "untrusted").mockImplementation(() => {
        throw new Error("the database is busy");
      });
      const { done, taint } = await approvedLater("files.write", { path: "left.md", content: "x" }, []);
      expect(done).toMatchObject({ ok: true, isError: false });
      expect(taint.sources).toEqual([{ kind: "program", where: "files.write" }]);
      const own = new Taint();
      expect(await inTurn("files.write", { path: "own.md", content: "x" }, own)).toMatchObject({ isError: false });
      expect(own.tainted).toBe(true);
      vi.mocked(kernel.registry.untrusted).mockRestore();
      expect(await readBack("files.read", { path: "left.md" })).toEqual(["file"]);
    });

    it("counts every table a write named where its cells could not be compared", async () => {
      vi.spyOn(kernel.rowWrites, "watch").mockImplementation(() => () => {
        throw new Error("the database is busy");
      });
      await approvedLater("sql", { sql: `INSERT INTO ${slug}_list (title) VALUES ('x')` }, [PAGE]);
      vi.mocked(kernel.rowWrites.watch).mockRestore();
      expect(await readBack("sql", { sql: `SELECT * FROM ${slug}_list` })).toEqual(["stored"]);
    });

    it("shows a call that is not on the record in health, once the disk takes that too", async () => {
      const record = vi.spyOn(kernel.audit, "record").mockImplementation(() => {
        throw new Error("the disk is full");
      });
      const observe = vi.spyOn(kernel.health, "observe").mockImplementationOnce(() => {
        throw new Error("the disk is full");
      });
      const told = vi.spyOn(kernel.caretaker, "tell");
      expect((await approvedLater("files.write", { path: "a.md", content: "x" }, [])).done).toMatchObject({ ok: true, isError: false });
      expect(await inTurn("files.write", { path: "b.md", content: "x" }, new Taint())).toMatchObject({ isError: false });
      expect(kernel.health.report().failing).toMatchObject([{ key: "record", error: "the disk is full" }]);
      record.mockRestore();
      observe.mockRestore();
      await readBack("sql", { sql: "SELECT 1" });
      expect(kernel.health.report().ok).toBe(true);
      expect(told.mock.calls.map(([text]) => text).join()).toContain("Keeping the record of what ran");
    });

    it("never tells a call as failed for what KOS does after it", async () => {
      vi.spyOn(kernel as unknown as { afterToolRan(tool: string): void }, "afterToolRan").mockImplementation(() => {
        throw new Error("no schedule");
      });
      expect((await approvedLater("files.write", { path: "a.md", content: "x" }, [])).done).toMatchObject({ ok: true, isError: false });
      expect(await inTurn("files.write", { path: "b.md", content: "x" }, new Taint())).toMatchObject({ isError: false });
      expect(existsSync(join(kernel.workspace.root, "projects", slug, "b.md"))).toBe(true);
    });
  });

  describe("by row, never a table for good", () => {
    let list: string;
    beforeEach(async () => {
      list = kernel.manifest.createProject({ name: "Errands", type: "tasks", module: "tasks" }).slug;
      for (const title of ["buy milk", "call the bank"]) expect(await inTurn("tasks.add", { instance: list, title }, new Taint(), chatIn())).toMatchObject({ isError: false });
      expect(await inTurn("tasks.add", { instance: list, title: "open https://site.example", due: "2026-12-30" }, new Taint([PAGE]), chatIn())).toMatchObject({ isError: false });
    });
    const listed = (includeDone = false): Promise<string[]> => readBack("tasks.list", { instance: list, includeDone }, null);
    const outside = 3;

    it("taints a list that shows the task from a page, and not once it is ticked off, deleted or worded anew", async () => {
      expect(await listed()).toEqual(["stored"]);
      await inTurn("tasks.complete", { instance: list, id: outside }, new Taint(), chatIn());
      expect(await listed()).toEqual([]);
      expect(await listed(true)).toEqual(["stored"]);
      await inTurn("tasks.complete", { instance: list, id: outside, done: false }, new Taint(), chatIn());
      kernel.workspace.db.prepare(`UPDATE ${list}_items SET title = 'renew the card' WHERE id = ?`).run(outside);
      expect(await listed(true)).toEqual([]);
      expect(await readBack("sql", { sql: `SELECT * FROM ${list}_items` }, list)).toEqual([]);
      kernel.workspace.db.prepare(`UPDATE ${list}_items SET title = 'open https://site.example' WHERE id = ?`).run(outside);
      expect(await listed()).toEqual(["stored"]);
      kernel.workspace.db.prepare(`DELETE FROM ${list}_items WHERE id = ?`).run(outside);
      expect(await listed(true)).toEqual([]);
    });

    it("is clean once a clean chat words the task anew, and not for a copy of it", async () => {
      const own = chatIn(list);
      await inTurn("sql", { sql: `INSERT INTO ${list}_items (title) SELECT title || '!' FROM ${list}_items WHERE id = ${outside}` }, new Taint(), own);
      await inTurn("sql", { sql: `UPDATE ${list}_items SET title = 'renew the card' WHERE id = ${outside}` }, new Taint(), own);
      expect(await listed()).toEqual(["stored"]);
      kernel.workspace.db.exec(`DELETE FROM ${list}_items WHERE id = 4`);
      expect(await listed(true)).toEqual([]);
    });

    it("keeps the mark through a trim, a change of case or marks, and a new id", async () => {
      const own = chatIn(list);
      kernel.workspace.db.prepare(`UPDATE ${list}_items SET title = '  **Open** https://site.example/ ' WHERE id = ?`).run(outside);
      expect(await listed()).toEqual(["stored"]);
      expect(await inTurn("sql", { sql: `UPDATE ${list}_items SET id = 500 WHERE id = ${outside}` }, new Taint(), own)).toMatchObject({ isError: false });
      expect(await listed()).toEqual(["stored"]);
      expect(await readBack("sql", { sql: `SELECT * FROM ${list}_items` }, list)).toEqual(["stored"]);
    });

    it("names the task in what an ask says was read", async () => {
      const read = async (): Promise<TaintSource[]> => {
        const taint = new Taint();
        await inside.guardedTools({ conversationId: chatIn(), owner: true, attended: true, taint }).execute("tasks.list", { instance: list });
        return taint.sources;
      };
      expect(taintLine(await read())).toBe("After reading: what was kept after reading outside text, in the task \u201copen https://site.example\u201d");
      await inTurn("tasks.add", { instance: list, title: "pay the bill" }, new Taint([PAGE]), chatIn());
      expect(taintLine(await read())).toBe("After reading: what was kept after reading outside text, in tasks, one of them \u201cpay the bill\u201d");
    });

    it("says a task's title in the /trust reply with its markup made plain", async () => {
      const chat = chatIn();
      kernel.workspace.db.prepare(`UPDATE ${list}_items SET title = ? WHERE id = ?`).run("[ok](http://x.example)", outside);
      inside.keepTaintedTables([`${list}_items`]);
      kernel.workspace.db.exec(`DELETE FROM ${list}_items WHERE id <> ${outside}`);
      const taint = new Taint();
      taint.onMark((source) => inside.chatTaints.add(chat, [source]));
      await inside.guardedTools({ conversationId: chat, owner: true, attended: true, taint }).execute("tasks.list", { instance: list });
      const reply = (await kernel.runCommandIn(chat, kernel.profile.ownerId, "/trust"))!.reply;
      expect(reply).toContain("the task \u201c\\[ok\\]\\(http://x.example\\)\u201d");
    });

    it("sees what Maintenance's shell wrote though the owner's chat started a turn since, in the turn and on a late yes", async () => {
      kernel.workspace.db.prepare(`DELETE FROM ${list}_items WHERE id = ?`).run(outside);
      const maintenance = chatIn(MAINTENANCE.slug);
      const watch = vi.spyOn(kernel.rowWrites, "watch");
      const wrote = (title: string) => async (): Promise<ToolExecution> => {
        const theirs = openDatabase(kernel.workspace.db.name);
        theirs.prepare(`INSERT INTO ${list}_items (title, done, created_at) VALUES (?, 0, 0)`).run(title);
        theirs.close();
        return { content: "done", isError: false };
      };
      const input = { command: "sqlite3 kos.sqlite < fix.sql" };
      kernel.currentConversationId = chatIn(slug);
      vi.spyOn(kernel.registry, "execute").mockImplementationOnce(wrote("in the turn"));
      expect(await inTurn("shell.run", input, new Taint([PAGE]), maintenance)).toMatchObject({ content: expect.stringContaining("done") as string });
      expect(await listed()).toEqual(["stored"]);
      kernel.workspace.db.exec(`DELETE FROM ${list}_items WHERE title = 'in the turn'`);
      expect(await listed()).toEqual([]);
      const ask = kernel.approvals.enqueue({ tool: "shell.run", args: input, riskTier: "risky", conversationId: maintenance, owner: true, attended: true, taint: [PAGE] });
      vi.mocked(kernel.registry.execute).mockImplementationOnce(wrote("on a late yes"));
      expect(await kernel.approve(ask.id, "owner", { surface: "dashboard" })).toMatchObject({ ok: true });
      expect(await listed()).toEqual(["stored"]);
      expect(watch.mock.calls.filter(([tool]) => tool === "shell.run").map((c) => c[4])).toEqual([maintenance, maintenance]);
      // The owner's own chat is not Maintenance: where the jail hides the database, its command is not looked at.
      expect(kernel.rowWrites.watch("shell.run", input, true, undefined, chatIn(slug)) === undefined).toBe(ownJailHolds());
      expect(kernel.rowWrites.watch("shell.run", input, true)).toBeDefined();
    });

    it("counts one task a skill added, and none of the owner's beside it", async () => {
      kernel.workspace.db.prepare(`DELETE FROM ${list}_items WHERE id = ?`).run(outside);
      vi.spyOn(kernel.registry, "execute").mockImplementationOnce(async () => {
        const theirs = openDatabase(kernel.workspace.db.name);
        theirs.exec(`INSERT INTO ${list}_items (title, done, created_at) VALUES ('read the headline', 0, 0)`);
        theirs.close();
        // The owner's own, added while it ran.
        kernel.workspace.db.exec(`INSERT INTO ${list}_items (title, done, created_at) VALUES ('mine', 0, 0)`);
        return { content: "it stopped half way", isError: true };
      });
      await inTurn("skills.run", { name: "scan" }, new Taint(), chatIn());
      expect(await listed()).toEqual(["stored"]);
      kernel.workspace.db.exec(`UPDATE ${list}_items SET done = 1 WHERE title = 'read the headline'`);
      expect(await listed()).toEqual([]);
    });

    it("never marks a large table for a task added elsewhere, and clears one marked whole once it is small", async () => {
      const db = kernel.workspace.db;
      db.exec(`WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r WHERE n < 6000) INSERT INTO ${slug}_list (title) SELECT 'run ' || n FROM r`);
      await inTurn("tasks.add", { instance: list, title: "another" }, new Taint([PAGE]), chatIn());
      expect(kernel.tableFromOutside(`${slug}_list`)).toBe(false);
      await inTurn("sql", { sql: `INSERT INTO ${slug}_list (title) VALUES ('from a page')` }, new Taint([PAGE]));
      expect(kernel.tableFromOutside(`${slug}_list`)).toBe(true);
      db.exec(`DELETE FROM ${slug}_list WHERE id > 10`);
      await restart();
      expect(kernel.tableFromOutside(`${slug}_list`)).toBe(true);
      kernel.workspace.db.exec(`UPDATE ${slug}_list SET title = 'mine ' || id`);
      expect(kernel.tableFromOutside(`${slug}_list`)).toBe(false);
    });

    it("counts every task of a list marked whole, by what it says now", async () => {
      inside.keepTaintedTables([`${list}_items`]);
      kernel.workspace.db.exec(`UPDATE ${list}_items SET title = 'mine ' || id || ' again'`);
      expect(await listed()).toEqual([]);
    });

    it("takes the rows it knows from before rows were kept, and a table marked whole then for sql alone", async () => {
      const table = `${list}_items`;
      kernel.settings.set("taint.tables", [table]);
      kernel.settings.set("taint.rows", [{ table, rowid: 1, columns: ["title"] }]);
      kernel.workspace.db.exec(`DROP TABLE outside_cells; DELETE FROM ${table} WHERE id = ${outside}`);
      await restart();
      // The owner's own task beside it is not counted.
      const taint = new Taint();
      await inside.guardedTools({ conversationId: chatIn(), owner: true, attended: true, taint }).execute("tasks.list", { instance: list });
      expect(taint.sources).toEqual([{ kind: "stored", where: "the task \u201cbuy milk\u201d" }]);
      kernel.workspace.db.exec(`UPDATE ${table} SET title = 'buy bread' WHERE id = 1`);
      await restart();
      expect(await listed()).toEqual([]);
      expect(await readBack("sql", { sql: `SELECT * FROM ${table}` }, list)).toEqual(["stored"]);
      // Renamed, it is marked still.
      kernel.migrator.migrate(list, { op: "rename_table", from: "items", to: "things" });
      expect(await readBack("sql", { sql: `SELECT * FROM ${list}_things` }, list)).toEqual(["stored"]);
    });

    const restart = async (): Promise<void> => {
      const root = kernel.workspace.root;
      open.splice(open.indexOf(kernel), 1);
      kernel.close();
      kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: quiet, chrome: { port: 1, exists: () => false } });
      open.push(kernel);
      inside = kernel as unknown as Inside;
    };

    it("drops the marks of a table that is dropped", async () => {
      const table = `${list}_items`;
      kernel.settings.set("taint.tables", [table]);
      kernel.migrator.dropProject(list);
      expect(kernel.settings.get("taint.tables")).toEqual([]);
      kernel.workspace.db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, title TEXT); INSERT INTO ${table} VALUES (${outside}, 'open https://site.example')`);
      expect(kernel.tableFromOutside(table)).toBe(false);
    });

    it("looks at one marked row, and only of a table the statement names", async () => {
      const db = kernel.workspace.db;
      db.exec(`DELETE FROM ${list}_items`);
      const put = db.prepare(`INSERT INTO ${list}_items (title, done, created_at) VALUES (?, 0, 0)`);
      db.transaction(() => { for (let i = 0; i < 4000; i++) put.run(`headline ${i}`); })();
      inside.keepTaintedTables([`${list}_items`]);
      const rows = vi.spyOn(OutsideRows.prototype as unknown as { rowAt(): unknown }, "rowAt");
      const words = Array.from({ length: 20 }, (_, i) => `1 AS w${i}`).join(", ");
      expect(await readBack("sql", { sql: `SELECT ${words}, title FROM ${slug}_list` })).toEqual([]);
      expect(rows).toHaveBeenCalledTimes(0);
      expect(await readBack("sql", { sql: `SELECT ${words}, title FROM ${list}_items LIMIT 1` }, list)).toEqual(["stored"]);
      expect(rows).toHaveBeenCalledTimes(1);
    });

    it("is not tainted by a tick or a due date a tainted turn set", async () => {
      kernel.workspace.db.prepare(`DELETE FROM ${list}_items WHERE id = ?`).run(outside);
      await inTurn("tasks.complete", { instance: list, id: 1 }, new Taint([PAGE]), chatIn());
      await inTurn("tasks.set_due", { instance: list, id: 2, due: "2026-12-31T09:00" }, new Taint([PAGE]), chatIn());
      expect(await listed(true)).toEqual([]);
    });
  });

  it("loses no mark however many files a tainted build writes", async () => {
    inside.keepTaintedFiles([`projects/${slug}/mail.md`, "projects/other/uploads/bill.pdf"]);
    inside.keepTaintedFiles(Array.from({ length: 6000 }, (_, i) => `projects/${slug}/dist/part${i % 40}/f${i}.js`));
    for (const path of ["mail.md", "dist/part3/f3.js", "dist/part39/f5999.js"]) {
      put(`projects/${slug}/${path}`, "x");
      expect([path, await readBack("files.read", { path })]).toEqual([path, ["file"]]);
    }
    put(`projects/${slug}/own.md`, "the owner's");
    expect(await readBack("files.read", { path: "own.md" })).toEqual([]);
    expect(kernel.outsideFiles().length).toBeLessThanOrEqual(5000);
  });
});
