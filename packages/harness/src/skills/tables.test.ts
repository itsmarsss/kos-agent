import { fork, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { rowWritesOver, type RowMark } from "../kernel/rowmarks.js";
import { runSandbox, type SandboxResult } from "../sandbox/runner.js";
import { Workspace } from "../store/workspace.js";
import { readTables } from "../undo/rows.js";
import { kosTablesIn, tablesIn } from "./code.js";
import { runSkillLive } from "./run.js";
import { turnStop } from "../kernel/caller.js";
import { inSkillTurn, openTables, sweepTables, turnAt, type OpenedTables, type TablesLimits } from "./tables.js";
import { LANDINGS } from "./tableswork.js";

const jail = { contained: process.platform !== "darwin", ...(process.env.KOS_EXPECT_BWRAP ? {} : { bubblewrap: false as const }) };
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

describe("a skill's tables", { timeout: 60_000 }, () => {
  let root: string;
  let ws: Workspace;
  const OPEN = `import { DatabaseSync } from "node:sqlite"; const db = new DatabaseSync(process.env.KOS_DB);\n`;
  const skill = (code: string, name = "s", manifest: object = {}): string => {
    mkdirSync(join(root, "skills", name), { recursive: true });
    writeFileSync(join(root, "skills", name, "skill.json"), JSON.stringify({ name, description: "d", kind: "script", entry: "run.mjs", ...manifest }));
    writeFileSync(join(root, "skills", name, "run.mjs"), OPEN + code);
    return `skills/${name}/run.mjs`;
  };
  const live = (entry: string, limits?: TablesLimits, timeoutMs?: number): Promise<SandboxResult> => runSkillLive({ workspaceRoot: ws.root, entry, jail, ...(limits ? { limits } : {}), ...(timeoutMs ? { timeoutMs } : {}) });
  const all = (sql: string): unknown[] => ws.db.prepare(sql).all();

  /** Copies of this workspace's still there; other tests' are in folders of their own. */
  const copies = (): string => join(realpathSync(homedir()), ".kos-skills", createHash("sha256").update(root).digest("hex").slice(0, 16));
  const leftBehind = (): string[] => (existsSync(copies()) ? readdirSync(copies()) : []);

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "kos-tables-")));
    ws = Workspace.open(root);
    ws.db.exec(`CREATE TABLE manifest (slug TEXT, name TEXT); INSERT INTO manifest VALUES ('leet', 'Leet'), ('other', 'Other');
      CREATE TABLE crons (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO crons VALUES (1, 'secret job');
      CREATE TABLE leet_board (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT UNIQUE, n INTEGER); INSERT INTO leet_board (day, n) VALUES ('mon', 1), ('tue', 2);
      CREATE TABLE other_items (id INTEGER PRIMARY KEY, title TEXT); INSERT INTO other_items VALUES (1, 'theirs');`);
  });
  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
    expect(leftBehind()).toEqual([]);
  });

  it("keeps what an ordinary skill does: a table made, rows put in, changed on conflict, updated and read back", async () => {
    const entry = skill(`db.exec("CREATE TABLE IF NOT EXISTS leet_sync (id INTEGER PRIMARY KEY, at TEXT, note TEXT DEFAULT 'x'); CREATE INDEX IF NOT EXISTS leet_sync_at ON leet_sync (at)");
db.prepare("INSERT INTO leet_board (day, n) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET n = excluded.n").run("mon", 10);
db.prepare("INSERT INTO leet_board (day, n) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET n = excluded.n").run("wed", 3);
db.prepare("UPDATE leet_board SET n = n + 1 WHERE day = 'tue'").run();
db.prepare("INSERT INTO leet_sync (at) VALUES ('now')").run();
console.log(db.prepare("SELECT sum(n) AS n FROM leet_board").get().n);`);
    expect(await live(entry)).toEqual({ ok: true, exitCode: 0, signal: null, stdout: "16\n", stderr: expect.any(String), timedOut: false });
    expect(await live(entry)).toMatchObject({ ok: true, stdout: "17\n" });
    expect(all("SELECT * FROM leet_board")).toEqual([{ id: 1, day: "mon", n: 10 }, { id: 2, day: "tue", n: 4 }, { id: 4, day: "wed", n: 3 }]);
    expect(all("SELECT * FROM leet_sync")).toEqual([{ id: 1, at: "now", note: "x" }, { id: 2, at: "now", note: "x" }]);
    expect(all("SELECT name FROM sqlite_master WHERE tbl_name = 'leet_sync' ORDER BY name")).toEqual([{ name: "leet_sync" }, { name: "leet_sync_at" }]);
  });

  it("answers for KOS's own tables with why, never with nothing, however the name is made and whatever is asked", async () => {
    const result = await live(skill(`// crons
const said = (sql) => { try { return JSON.stringify(db.prepare(sql).all()); } catch (err) { return err.message; } };
const t = ["cr", "ons"].join("");
for (const sql of ["SELECT * FROM " + t, "SELECT count(*) FROM " + t, "SELECT 1 FROM leet_board WHERE EXISTS (SELECT 1 FROM " + t + ")", "INSERT INTO " + t + " VALUES (2, 'x')", "PRAGMA table_info(" + t + ")"]) console.log(said(sql));
console.log(said("SELECT name FROM " + "man" + "ifest"));`));
    const lines = result.stdout.trim().split("\n");
    expect(lines).toHaveLength(6);
    for (const line of lines.slice(0, 5)) expect(line).toContain("crons: KOS's own table, which no skill reads or writes");
    expect(lines[5]).toBe("no such table: manifest");
    expect(all("SELECT * FROM crons")).toEqual([{ id: 1, name: "secret job" }]);
  });

  it("gives every project's tables to one that says no project, and to one that does its own, those of none, and what it names", async () => {
    ws.db.exec("CREATE TABLE loose (a); CREATE TABLE other_big (a)");
    const listed = `console.log(db.prepare("SELECT group_concat(name) AS n FROM (SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name)").get().n);`;
    expect((await live(skill(listed))).stdout.trim()).toBe("leet_board,loose,other_big,other_items");
    expect((await live(skill(listed, "s", { projects: ["leet"] }))).stdout.trim()).toBe("leet_board,loose");
    expect((await live(skill(`db.prepare("SELECT * FROM other_items").all(); ${listed}`, "s", { projects: ["leet"] }))).stdout.trim()).toBe("leet_board,loose,other_items");
  });

  it("leaves out a large table the code does not name, saying so, and copies one it does", async () => {
    ws.db.exec("CREATE TABLE heavy (a); INSERT INTO heavy WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 200) SELECT hex(zeroblob(4000)) FROM c");
    const limits = { mostUnnamed: 100_000 };
    expect((await live(skill(`console.log(db.prepare("SELECT count(*) AS n FROM heavy").get().n)`), limits)).stdout).toBe("200\n");
    const refused = await live(skill(`db.prepare("SELECT count(*) AS n FROM " + ["hea", "vy"].join("")).get()`), limits);
    expect(refused).toMatchObject({ ok: false, stderr: expect.stringContaining("heavy is over 0 MB, and a table that large is copied for a skill only when its code names it") });
  });

  it("does not run where the disk has no room for the copy", async () => {
    await expect(live(skill("console.log(1)"), { spare: Number.MAX_SAFE_INTEGER })).rejects.toThrow(/the disk has no room for a copy of its tables/);
  });

  it("keeps nothing of a run that failed or ran out of time, and says so", async () => {
    const writes = `db.exec("UPDATE leet_board SET n = 99");`;
    expect(await live(skill(`${writes} process.exit(1);`))).toMatchObject({ ok: false, exitCode: 1, tables: "Nothing it wrote to its tables was kept, as it did not end well." });
    expect(await live(skill(`${writes} setTimeout(() => {}, 60_000);`), {}, 1500)).toMatchObject({ ok: false, timedOut: true, tables: expect.stringContaining("Nothing") });
    // One write left open is no write, as ever.
    expect(await live(skill(`db.exec("BEGIN"); ${writes}`))).toMatchObject({ ok: true });
    expect(await live(skill("process.exit(1);"))).not.toHaveProperty("tables");
    expect(all("SELECT n FROM leet_board")).toEqual([{ n: 1 }, { n: 2 }]);
  });

  /** A run whose skill has ended, before its changes go back. */
  const changed = async (write: string, code = `"leet_board"`, limits?: TablesLimits): Promise<OpenedTables> => {
    const [dir, entry] = [join(root, "skills", "s"), join(root, skill(code))];
    const opened = await inSkillTurn(root, dir, entry, () => openTables(root, dir, entry, "run", limits));
    const { default: Database } = await import("better-sqlite3");
    const db = new Database(opened.db);
    db.exec(write);
    db.close();
    return opened;
  };

  it("keeps nothing where a row it changed was changed meanwhile, and names it; other rows' changes stand beside its own", async () => {
    const lost = await changed("UPDATE leet_board SET n = 50 WHERE id < 3; INSERT INTO leet_board (day, n) VALUES ('thu', 4)");
    ws.db.exec("UPDATE leet_board SET n = 7 WHERE id = 2");
    await expect(lost.land()).rejects.toThrow("leet_board, row 2: something else changed it while the skill ran");
    lost.close();
    expect(all("SELECT n FROM leet_board")).toEqual([{ n: 1 }, { n: 7 }]);

    const both = await changed("UPDATE leet_board SET n = 50 WHERE id = 1");
    ws.db.exec("UPDATE leet_board SET n = 8 WHERE id = 2; INSERT INTO leet_board (day, n) VALUES ('fri', 5)");
    await both.land();
    both.close();
    expect(all("SELECT n FROM leet_board")).toEqual([{ n: 50 }, { n: 8 }, { n: 5 }]);

    const id = await changed("INSERT INTO leet_board (day, n) VALUES ('sat', 6)");
    ws.db.exec("INSERT INTO leet_board (day, n) VALUES ('sun', 7)");
    await expect(id.land()).rejects.toThrow("leet_board, row 4: another row took its id while the skill ran");
    id.close();
  });

  it("carries over triggers, cascades, generated columns, keys with no rowid, large numbers, and rows that swap a value", async () => {
    ws.db.exec(`CREATE TABLE p (id INTEGER PRIMARY KEY, u TEXT UNIQUE, up TEXT GENERATED ALWAYS AS (upper(u)) STORED);
      CREATE TABLE k (id INTEGER PRIMARY KEY, p INTEGER REFERENCES p(id) ON DELETE CASCADE);
      CREATE TABLE log (what TEXT); CREATE TABLE w (a TEXT, b INTEGER, v, PRIMARY KEY (a, b)) WITHOUT ROWID;
      CREATE TRIGGER p_log AFTER UPDATE ON p BEGIN INSERT INTO log VALUES (old.u || '>' || new.u); END;
      INSERT INTO p (id, u) VALUES (1, 'a'), (2, 'b'), (3, 'c'); INSERT INTO k VALUES (1, 3), (2, 1); INSERT INTO w VALUES ('x', 1, 'one'), ('x', 2, 'two');
      CREATE TABLE cased (t TEXT COLLATE NOCASE); INSERT INTO cased VALUES ('Abc');`);
    const result = await live(skill(`db.exec("UPDATE p SET u = 'tmp' WHERE id = 1; UPDATE p SET u = 'a' WHERE id = 2; UPDATE p SET u = 'b' WHERE id = 1; DELETE FROM p WHERE id = 3");
db.exec("UPDATE w SET v = 9007199254740993 WHERE b = 2; DELETE FROM w WHERE b = 1; INSERT INTO w VALUES ('y', 1, x'00ff'); UPDATE cased SET t = 'aBC'");`));
    expect(result).toMatchObject({ ok: true });
    expect(all("SELECT * FROM p")).toEqual([{ id: 1, u: "b", up: "B" }, { id: 2, u: "a", up: "A" }]);
    expect(all("SELECT * FROM k")).toEqual([{ id: 2, p: 1 }]);
    // Once each, as the skill's own copy had them.
    expect(all("SELECT what FROM log")).toEqual([{ what: "a>tmp" }, { what: "b>a" }, { what: "tmp>b" }]);
    expect(all("SELECT a, b, CAST(v AS TEXT) AS v, typeof(v) AS t FROM w WHERE a = 'x'")).toEqual([{ a: "x", b: 2, v: "9007199254740993", t: "integer" }]);
    expect(all("SELECT hex(v) AS v FROM w WHERE a = 'y'")).toEqual([{ v: "00FF" }]);
    expect(all("SELECT t FROM cased")).toEqual([{ t: "aBC" }]);
    ws.db.exec("UPDATE p SET u = 'z' WHERE id = 1");
    expect(all("SELECT count(*) AS n FROM log")).toEqual([{ n: 4 }]);
  });

  it("gives a new row with no id of its own the next one when another took it meanwhile, and never counts back", async () => {
    ws.db.exec("CREATE TABLE notes (t TEXT); INSERT INTO notes VALUES ('one')");
    const opened = await changed("INSERT INTO notes VALUES ('mine'); INSERT INTO leet_board (day, n) VALUES ('x', 1); DELETE FROM leet_board WHERE day = 'x'");
    ws.db.exec("INSERT INTO notes VALUES ('theirs')");
    await opened.land();
    opened.close();
    expect(all("SELECT t FROM notes")).toEqual([{ t: "one" }, { t: "theirs" }, { t: "mine" }]);
    ws.db.exec("INSERT INTO leet_board (day, n) VALUES ('y', 1)");
    expect(all("SELECT id FROM leet_board WHERE day = 'y'")).toEqual([{ id: 4 }]);
  });

  it("gives no row with an id of its own another, however the skill came by the first", async () => {
    ws.db.exec("CREATE TABLE plain (id INTEGER PRIMARY KEY, a TEXT); INSERT INTO plain (a) VALUES ('one'); CREATE TABLE child (p INTEGER, n); CREATE VIEW seen AS SELECT * FROM plain");
    const lands = async (write: string, code = `"plain child"`): Promise<string> => {
      const opened = await changed(write, code);
      ws.db.exec("INSERT INTO plain (a) VALUES ('theirs'); INSERT INTO child VALUES (0, 0)");
      const said = await opened.land().then(() => "kept", (err: Error) => err.message);
      opened.close();
      return said;
    };
    expect(await lands("INSERT INTO plain (a) VALUES ('mine')")).toBe("plain, row 2: another row took its id while the skill ran");
    expect(await lands("INSERT INTO plain (a) VALUES ('mine'); INSERT INTO child SELECT max(id), 1 FROM seen")).toBe("plain, row 3: another row took its id while the skill ran");
    expect(all("SELECT a FROM plain")).toEqual([{ a: "one" }, { a: "theirs" }, { a: "theirs" }]);
    expect(all("SELECT p FROM child")).toEqual([{ p: 0 }, { p: 0 }]);
    // One with none has another only where the code has no word for what SQLite keeps it under; all of them move, in order.
    expect(await lands("INSERT INTO child VALUES (1, 1), (2, 2), (3, 3)", `"rowid"`)).toBe("child, row 3: another row took its id while the skill ran");
    expect(await lands("INSERT INTO child VALUES (1, 1), (2, 2), (3, 3)")).toBe("kept");
    expect(all("SELECT p FROM child")).toEqual([0, 0, 0, 0, 1, 2, 3].map((p) => ({ p })));
  });

  it("moves what only one row may have among those a WHERE picks", async () => {
    ws.db.exec("CREATE TABLE plan (id INTEGER PRIMARY KEY, name TEXT, active INTEGER); CREATE UNIQUE INDEX one_active ON plan (active) WHERE active = 1; INSERT INTO plan VALUES (1, 'a', 0), (2, 'b', 1)");
    expect(await live(skill(`db.exec("UPDATE plan SET active = 0; UPDATE plan SET active = 1 WHERE id = 1")`))).toMatchObject({ ok: true });
    expect(all("SELECT id, active FROM plan")).toEqual([{ id: 1, active: 1 }, { id: 2, active: 0 }]);
    // Which rows it holds can change though none of its own columns does.
    ws.db.exec("CREATE TABLE seat (id INTEGER PRIMARY KEY, n INTEGER, used INTEGER); CREATE UNIQUE INDEX one_used ON seat (n) WHERE used = 1; INSERT INTO seat VALUES (1, 5, 0), (2, 5, 1)");
    expect(await live(skill(`db.exec("UPDATE seat SET used = 0; UPDATE seat SET used = 1 WHERE id = 1")`))).toMatchObject({ ok: true });
    expect(all("SELECT id, used FROM seat")).toEqual([{ id: 1, used: 1 }, { id: 2, used: 0 }]);
  });

  it("keeps the disk's room as it writes down a table that goes whole, not only as it copies it", async () => {
    ws.db.exec("CREATE TABLE wide (a); INSERT INTO wide WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 60) SELECT randomblob(1000000) FROM c");
    const { bavail, bsize } = statfsSync(homedir());
    await expect(live(skill(`"wide"; db.exec("ALTER TABLE wide ADD COLUMN b")`), { spare: Number(bavail) * Number(bsize) - 100_000_000 })).rejects.toThrow(/the disk has no room to write down what it changed/);
    expect(all("SELECT name FROM pragma_table_info('wide')")).toEqual([{ name: "a" }]);
  });

  /** 200,000 rows with two indexes, all of them changed in what is indexed too, while another connection writes all along; the longest of its waits. */
  it("holds the database shortly for a change of 200,000 rows, and takes back one that would hold it long", async () => {
    ws.db.exec(`CREATE TABLE big (id INTEGER PRIMARY KEY, a TEXT UNIQUE, b INTEGER, c TEXT); CREATE INDEX big_b ON big (b);
      INSERT INTO big WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 200000) SELECT i, 'row ' || i, i, hex(randomblob(20)) FROM c; CREATE TABLE beat (n INTEGER)`);
    const beats = join(root, "beats.mjs");
    writeFileSync(beats, `import { DatabaseSync } from "node:sqlite"; const db = new DatabaseSync(${JSON.stringify(join(root, "kos.sqlite"))}); db.exec("PRAGMA busy_timeout = 20000");
let most = 0; process.on("message", () => process.send(most, () => process.exit(0)));
setInterval(() => { const at = performance.now(); db.exec("INSERT INTO beat VALUES (1)"); most = Math.max(most, performance.now() - at); }, 3); process.send("on");`);
    const during = async (work: () => Promise<unknown>): Promise<number> => {
      const child = fork(beats, [], { execArgv: ["--no-warnings"] });
      const heard = (): Promise<unknown> => new Promise((done) => child.once("message", done));
      await heard();
      await work();
      const most = heard();
      child.send("end");
      return (await most) as number;
    };
    for (const [what, write] of [["cells", "UPDATE big SET b = b + 1, c = 'x' || c"], ["what only one may have", "UPDATE big SET a = 'n' || a, b = b + 1"], ["new rows", "INSERT INTO big (a, b, c) SELECT 'k' || a, b, c FROM big"]] as const) {
      const opened = await changed(write, `"big"`);
      const most = await during(() => opened.land());
      opened.close();
      console.log(`held for ${Math.round(most)} ms: ${what}`);
      expect(most).toBeLessThan(2_600);
    }
    expect(all("SELECT count(*) AS n, sum(b) AS b FROM big")).toEqual([{ n: 400_000, b: 2 * (200_001 * 100_000 + 400_000) }]);

    const long = await changed("UPDATE big SET a = 'z' || a", `"big"`, { mostLockedMs: 50 });
    expect(await during(() => expect(long.land()).rejects.toThrow("putting it in held KOS's database for too long, so it was taken back"))).toBeLessThan(1_500);
    long.close();
    expect(all("SELECT count(*) AS n FROM big WHERE a LIKE 'z%'")).toEqual([{ n: 0 }]);
    expect(ws.db.pragma("integrity_check", { simple: true })).toBe("ok");
  }, 120_000);

  it("lists the tables in its turn: two that make the same one both keep what they wrote, in the tool's own turn too", async () => {
    const makes = (name: string): string => skill(`db.exec("CREATE TABLE IF NOT EXISTS log (a TEXT)"); await new Promise((r) => setTimeout(r, 300)); db.prepare("INSERT INTO log (a) VALUES (?)").run("${name}");`, name);
    expect((await Promise.all([live(makes("one")), live(makes("two"))])).map((r) => r.ok)).toEqual([true, true]);
    expect(all("SELECT a FROM log ORDER BY a")).toEqual([{ a: "one" }, { a: "two" }]);
    // One made as it waits, which its code names only by a word.
    const release = await turnAt([`${join(root, "kos.sqlite")}\0log`]);
    const late = live(skill(`const t = "later"; "SELECT a FROM log"; console.log(db.prepare("SELECT count(*) AS n FROM " + t).get().n)`, "late"));
    await pause(300);
    ws.db.exec("CREATE TABLE later (a); INSERT INTO later VALUES (1)");
    release();
    expect(await late).toMatchObject({ ok: true, stdout: "1\n" });
  });

  it("waits only so long, saying for whom, and not past a stop; those behind it wait on", async () => {
    const release = await turnAt(["t"], "slow");
    const second = expect(turnAt(["t"], "second", 60, Date.now() - 3_000)).rejects.toThrow("it waited 3 s for slow, which has the same tables and is still running, so it did not run");
    const third = expect(turnAt(["t"], "third", 80)).rejects.toThrow("for slow, which");
    let went = false;
    const fourth = turnAt(["t"], "fourth").then((next) => ((went = true), next()));
    const stop = new AbortController();
    const stopped = expect(turnStop.run(stop.signal, () => turnAt(["t"], "stopped"))).rejects.toThrow("stopped as it waited");
    stop.abort();
    await Promise.all([second, third, stopped]);
    expect(went).toBe(false);
    release();
    await fourth;
  });

  it("tells names apart as SQLite does, by the case of A to Z alone", async () => {
    ws.db.exec("CREATE TABLE É (a); CREATE TABLE é (a); INSERT INTO É VALUES (1); INSERT INTO é VALUES (1)");
    expect(await live(skill(`db.exec("UPDATE É SET a = 2; UPDATE é SET a = 3")`))).toMatchObject({ ok: true });
    expect(all("SELECT (SELECT a FROM É) AS big, (SELECT a FROM é) AS small")).toEqual([{ big: 2, small: 3 }]);
  });

  it("says plainly that a name changed by case alone is not kept, nor one KOS may want later", async () => {
    await expect(live(skill(`db.exec("ALTER TABLE leet_board RENAME TO x; ALTER TABLE x RENAME TO Leet_Board")`))).rejects.toThrow("it renamed leet_board to Leet_Board, and a name changed by case alone is the same name to SQLite: give it another");
    await expect(live(skill(`db.exec("CREATE TABLE kos_mine (a)")`))).rejects.toThrow("kos_mine, which is KOS's own name");
  });

  it("puts in no row over another by what its table says of a clash, and none that points at nothing", async () => {
    ws.db.exec("CREATE TABLE only (id INTEGER PRIMARY KEY, u TEXT UNIQUE ON CONFLICT REPLACE); CREATE TABLE kid (id INTEGER PRIMARY KEY, p INTEGER REFERENCES leet_board(id), n)");
    const clash = await changed("INSERT INTO only VALUES (10, 'same')");
    ws.db.exec("INSERT INTO only VALUES (20, 'same')");
    await expect(clash.land()).rejects.toThrow(/UNIQUE constraint failed/);
    clash.close();
    const lone = await changed("INSERT INTO kid VALUES (1, 2, 0)");
    ws.db.exec("DELETE FROM leet_board WHERE id = 2");
    await expect(lone.land()).rejects.toThrow("kid would point at rows that are not there");
    lone.close();
    // One that already did is no fault of a run that changed something else of it.
    ws.db.pragma("foreign_keys = OFF");
    ws.db.exec("INSERT INTO kid VALUES (2, 77, 0)");
    expect(await live(skill(`db.exec("UPDATE kid SET n = 1; INSERT INTO leet_board (day, n) VALUES ('new', 1); INSERT INTO kid (p, n) SELECT max(id), 5 FROM leet_board")`))).toMatchObject({ ok: true });
    expect(all("SELECT n FROM kid")).toEqual([{ n: 1 }, { n: 5 }]);
  });

  it("names KOS_DB to one that opens the database by its own path", async () => {
    const failed = await live(skill(`import { join } from "node:path"; new DatabaseSync(join(${JSON.stringify(root)}, "kos.sqlite")).prepare("SELECT 1 FROM leet_board").all();`));
    expect(failed).toMatchObject({ ok: false, tables: expect.stringContaining("open the file process.env.KOS_DB names") });
  });

  it("carries over a column added, a table renamed and one dropped, but not over rows changed meanwhile", async () => {
    ws.db.exec("CREATE TABLE old (a); INSERT INTO old VALUES (1); CREATE TABLE gone (a)");
    expect(await live(skill(`db.exec("ALTER TABLE leet_board ADD COLUMN extra TEXT; UPDATE leet_board SET extra = day; ALTER TABLE old RENAME TO newer; DROP TABLE gone")`))).toMatchObject({ ok: true });
    expect(all("SELECT extra FROM leet_board")).toEqual([{ extra: "mon" }, { extra: "tue" }]);
    expect(all("SELECT * FROM newer")).toEqual([{ a: 1 }]);
    expect(all("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('old', 'gone')")).toEqual([{ n: 0 }]);
    const lost = await changed("ALTER TABLE leet_board ADD COLUMN again");
    ws.db.exec("UPDATE leet_board SET n = 5");
    await expect(lost.land()).rejects.toThrow("rows of leet_board were changed while the skill ran");
    lost.close();
  });

  it("keeps nothing of one that makes what would run or read as KOS, on a test too", async () => {
    const no: [string, RegExp][] = [
      ["CREATE TRIGGER t AFTER INSERT ON leet_board BEGIN DELETE FROM leet_board; END", /made or changed the trigger t/],
      ["CREATE VIEW v AS SELECT * FROM crons", /made or changed the view v/],
      ["CREATE VIRTUAL TABLE f USING fts5(a)", /made the virtual table f/],
      ["CREATE TABLE memory_mine (a)", /memory_mine, which is KOS's own name/],
      ["CREATE TABLE bad (a REFERENCES crons(id))", /points at crons, KOS's own table/],
      // SQLite's list written by hand: what is made of it is only what SQLite says.
      ["PRAGMA writable_schema = ON; INSERT INTO sqlite_master VALUES ('table', 'copied', 'copied', 0, 'CREATE TABLE copied AS SELECT * FROM crons')", /cannot be kept|malformed/],
    ];
    for (const [sql, why] of no) {
      const entry = skill(`db.enableDefensive?.(false); db.exec(${JSON.stringify(sql)});`);
      await expect(live(entry), sql).rejects.toThrow(why);
      expect(await runSandbox({ workspaceRoot: ws.root, entry, jail }), sql).toMatchObject({ ok: false, tables: expect.stringMatching(why) });
    }
    expect(all("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('t', 'v', 'f', 'memory_mine', 'bad', 'copied')")).toEqual([{ n: 0 }]);
  });

  it("takes no link, nor another file's journal, for what the skill wrote", async () => {
    const elsewhere = join(root, "elsewhere.sqlite");
    writeFileSync(elsewhere, "");
    const swap = (how: string): string => skill(`import fs from "node:fs"; db.close(); ${how}`);
    await expect(live(swap(`fs.rmSync(process.env.KOS_DB); fs.symlinkSync(${JSON.stringify(elsewhere)}, process.env.KOS_DB);`))).rejects.toThrow(/not where it was given them/);
    await expect(live(swap(`fs.linkSync(process.env.KOS_DB, process.env.KOS_DB + "2"); fs.appendFileSync(process.env.KOS_DB, "x");`))).rejects.toThrow(/not where it was given them/);
    await expect(live(swap(`fs.appendFileSync(process.env.KOS_DB, "x"); fs.writeFileSync(process.env.KOS_DB + "-journal", "planted");`))).rejects.toThrow(/in the middle of a write/);
  });

  it("is the owner's alone, in a folder of its own that goes with the run", async () => {
    const opened = await changed("SELECT 1");
    for (const [path, mode] of [[opened.db, 0o600], [opened.folder, 0o700], [dirname(opened.folder), 0o700]] as const) expect(statSync(path).mode & 0o777).toBe(mode);
    expect(opened.db.startsWith(copies())).toBe(true);
    opened.close();
  });

  it("lets two that name the same table take turns in the order they came, and others go at once", async () => {
    const order: string[] = [];
    const run = async (name: string, tables: string[], ms: number): Promise<void> => {
      const next = await turnAt(tables);
      order.push(`${name}+`);
      await pause(ms);
      order.push(`${name}-`);
      next();
    };
    // b waits for a, c for b (which holds x while it waits), and the daily one for none after it.
    await Promise.all([run("a", ["y"], 60), run("b", ["x", "y"], 10), run("c", ["x"], 10), run("free", ["z"], 5), run("daily", ["y", "x"], 5), run("late", ["y"], 5)]);
    expect(order).toEqual(["a+", "free+", "free-", "a-", "b+", "b-", "c+", "c-", "daily+", "daily-", "late+", "late-"]);

    const adds = (name: string): string => skill(`const { n } = db.prepare("SELECT max(n) AS n FROM leet_board").get(); await new Promise((r) => setTimeout(r, 300)); db.prepare("INSERT INTO leet_board (day, n) VALUES (?, ?)").run("${name}", n + 1);`, name);
    const both = await Promise.all([live(adds("one")), live(adds("two")), live(adds("three"))]);
    expect(both.map((r) => r.ok)).toEqual([true, true, true]);
    expect(all("SELECT max(n) AS n FROM leet_board")).toEqual([{ n: 5 }]);
  });

  it("is whole or not there when KOS stops between a run's end and its changes, removed at the next start, which says which", async () => {
    // A process that is KOS as far as this goes: it makes a run's changes and is killed at one of its steps.
    const driver = join(root, "driver.mjs");
    const here = dirname(fileURLToPath(import.meta.url));
    const dist = here.replace(/src(?=[\\/]skills$)/, "dist");
    writeFileSync(driver, `import { inSkillTurn, openTables } from ${JSON.stringify(join(dist, "tables.js"))};
import { DatabaseSync } from "node:sqlite";
const at = [${JSON.stringify(root)}, ${JSON.stringify(join(root, "skills", "s"))}, ${JSON.stringify(join(root, "skills", "s", "run.mjs"))}];
const opened = await inSkillTurn(...at, () => openTables(...at, "run"));
const db = new DatabaseSync(opened.db);
db.exec("UPDATE leet_board SET n = n + 100");
db.close();
if (process.argv[2] === "landed") await opened.land(); else if (process.argv[2] === "landing") void opened.land();
if (process.argv[2] === "landing") setTimeout(() => process.kill(process.pid, "SIGKILL"), Number(process.argv[3])); else process.kill(process.pid, "SIGKILL");
setTimeout(() => {}, 60_000);`);
    skill(`"leet_board"`);
    const cut = async (...args: string[]): Promise<void> => new Promise((done) => spawn(process.execPath, ["--no-warnings", driver, ...args], { stdio: "inherit" }).on("exit", () => done()));
    const sum = (): number => (all("SELECT sum(n) AS n FROM leet_board")[0] as { n: number }).n;

    await cut("ended");
    expect(leftBehind()).toHaveLength(1);
    expect(sweepTables(ws)).toEqual([{ skill: "s", landed: false }]);
    expect([sum(), leftBehind()]).toEqual([3, []]);

    await cut("landed");
    expect(sweepTables(ws)).toEqual([{ skill: "s", landed: true }]);
    expect([sum(), leftBehind(), all(`SELECT * FROM ${LANDINGS}`)]).toEqual([203, [], []]);

    let now = 203;
    for (const ms of ["0", "2", "5", "10", "20", "40"]) {
      await cut("landing", ms);
      const [said] = sweepTables(ws);
      // What outlived KOS is given time to do harm.
      await pause(200);
      if (said!.landed) now += 200;
      expect(sum(), `${ms} ms`).toBe(now);
    }
    expect(sweepTables(ws)).toEqual([]);
  });

  it("counts neither the wait nor the copy as the run's time, and says when the copy was long", async () => {
    const release = await turnAt([`${join(root, "kos.sqlite")}\0leet_board`]);
    const waiting = live(skill(`db.prepare("SELECT 1 FROM leet_board").all(); console.log("ran")`), {}, 2500);
    await pause(3000);
    release();
    expect(await waiting).toMatchObject({ ok: true, stdout: "ran\n" });
    expect(await live(skill(""), { longCopyMs: -1 })).toMatchObject({ ok: true, tables: expect.stringMatching(/^Copying its tables \(\d+ MB\) took \d+ s\.$/) });
  });

  it("leaves the rows it wrote to the marks of what came from outside, and to undo", async () => {
    const marks: RowMark[] = [];
    const watching = rowWritesOver(() => ws.db, { marks: { get: () => marks, set: () => undefined }, keepOutside: (cells) => void marks.push(...cells) }).watch("skills.run", { name: "s" }, false)!;
    const before = readTables(ws.db, ["leet_board"]);
    expect(await live(skill(`db.exec("UPDATE leet_board SET n = 9 WHERE id = 2; INSERT INTO leet_board (day, n) VALUES ('wed', 3)")`))).toMatchObject({ ok: true });
    watching();
    expect(marks).toEqual([{ table: "leet_board", rowid: 2, columns: ["n"] }, { table: "leet_board", rowid: 3, columns: "*" }]);
    expect([...readTables(ws.db, ["leet_board"]).get("leet_board") as Map<number, unknown>].map(([id]) => id)).toEqual([...before.get("leet_board") as Map<number, unknown>].map(([id]) => id).concat(3));
  });
});

describe("the tables a skill's code names", () => {
  it("are those SQL names, not words that look like them", () => {
    expect(tablesIn(["SELECT a FROM one JOIN \"two\" t", "insert or replace into main.three values (1)", "UPDATE OR IGNORE four SET a = 1", "create table if not exists five (a)", " -- x\n delete from [six]", "WITH seven AS (SELECT 1) SELECT * FROM seven"]).sort()).toEqual(["five", "four", "one", "six", "three", "two"]);
    expect(kosTablesIn(["SELECT * FROM crons, x", "SELECT 1 FROM sqlite_master WHERE name = 'chat_sessions'", "UPDATE runs_log SET a = 1", "SELECT name FROM sqlite_master WHERE name = 'my_table'"])).toEqual(["chat_sessions", "crons", "runs_log"]);
    expect(kosTablesIn(["Settings from devices", "update settings", "Failed to update settings from devices", "delete the pages", "from crons"])).toEqual([]);
    // A project's column by one of KOS's names, or a table of its own named in its own subquery, is its own.
    expect(kosTablesIn(["SELECT pages, settings FROM books", "WITH pages(n) AS (SELECT 1) SELECT * FROM pages"])).toEqual([]);
  });
});
