import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Workspace } from "../store/workspace.js";
import { CallerStore, grantOf, mayRead } from "./callers.js";

describe("callers", () => {
  let root: string;
  let ws: Workspace;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-callers-"));
    ws = Workspace.open(root);
  });
  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("hands the token over once and keeps only a hash of it", () => {
    const store = new CallerStore(ws.db, () => 42);
    const { caller, token } = store.create("resume-ops", { readTags: ["career", " resume "], writeGlobal: false });
    expect(token.startsWith("kosc_")).toBe(true);
    expect(caller).toMatchObject({ name: "resume-ops", readTags: ["career", "resume"], writeGlobal: false, lastSeenAt: null });
    const raw = ws.db.prepare(`SELECT token_hash FROM memory_callers WHERE id = ?`).get(caller.id) as { token_hash: string };
    expect(raw.token_hash).not.toContain(token);
    expect(store.authenticate(token)?.name).toBe("resume-ops");
    expect(store.get(caller.id)?.lastSeenAt).toBe(42);
    expect(store.authenticate("kosc_wrong")).toBeUndefined();
    expect(store.authenticate("")).toBeUndefined();
  });

  it("refuses a bad or taken name, updates a grant, and revokes", () => {
    const store = new CallerStore(ws.db);
    expect(() => store.create("Bad Name")).toThrow(/not a caller name/);
    const { caller, token } = store.create("one");
    expect(() => store.create("one")).toThrow(/already exists/);
    expect(store.update(caller.id, { readTags: ["*"], writeGlobal: true })).toMatchObject({ readTags: ["*"], writeGlobal: true });
    expect(store.list().map((c) => c.name)).toEqual(["one"]);
    expect(store.revoke(caller.id)).toBe(true);
    expect(store.authenticate(token)).toBeUndefined();
    expect(store.revoke(caller.id)).toBe(false);
  });

  it("reads global only within its tags", () => {
    const narrow = { id: 1, name: "n", readTags: ["career"], writeGlobal: false, grant: null, createdAt: 0, lastSeenAt: null };
    expect(mayRead(narrow, ["career", "x"])).toBe(true);
    expect(mayRead(narrow, ["home"])).toBe(false);
    expect(mayRead(narrow, [])).toBe(false);
    expect(mayRead({ ...narrow, readTags: ["*"] }, [])).toBe(true);
  });
  it("adds the grants column to a table made before grants, leaving its rows as they were", () => {
    ws.db.exec(`CREATE TABLE memory_callers (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, token_hash TEXT NOT NULL, read_tags TEXT NOT NULL, write_global INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_seen_at INTEGER)`);
    ws.db.prepare(`INSERT INTO memory_callers (name, token_hash, read_tags, write_global, created_at, last_seen_at) VALUES ('old', 'abc', '["career"]', 1, 7, 9)`).run();
    const before = ws.db.prepare(`SELECT id, name, token_hash, read_tags, write_global, created_at, last_seen_at FROM memory_callers`).all();
    const store = new CallerStore(ws.db);
    expect(ws.db.prepare(`SELECT id, name, token_hash, read_tags, write_global, created_at, last_seen_at FROM memory_callers`).all()).toEqual(before);
    expect(store.byName("old")).toEqual({ id: 1, name: "old", readTags: ["career"], writeGlobal: true, grant: null, createdAt: 7, lastSeenAt: 9 });
    // Opened again, the column is there already and nothing changes.
    expect(new CallerStore(ws.db).list()).toHaveLength(1);
    expect((ws.db.prepare(`PRAGMA table_info(memory_callers)`).all() as { name: string }[]).filter((c) => c.name === "grants")).toHaveLength(1);
  });

  it("keeps a grant, changes it, and takes it away; a caller made without one has none", () => {
    const store = new CallerStore(ws.db);
    expect(store.create("memory-only").caller.grant).toBeNull();
    const { caller } = store.create("helper", { grant: grantOf({ mode: "read" }) });
    expect(caller.grant).toEqual({ mode: "read", accounts: [], dailyJobs: 20, dailyUsd: 5 });
    expect(store.update(caller.id, { grant: grantOf({ mode: "act", accounts: ["g1"], dailyJobs: 3, dailyUsd: 0.5, self: "helper-mcp" }) })?.grant).toEqual({ mode: "act", accounts: ["g1"], dailyJobs: 3, dailyUsd: 0.5, self: "helper-mcp" });
    // A change to its tags leaves the grant alone.
    expect(store.update(caller.id, { readTags: ["*"] })?.grant?.mode).toBe("act");
    expect(store.update(caller.id, { grant: null })?.grant).toBeNull();
  });

  it("refuses a grant that is not one, and reads a stored one that no longer is as none", () => {
    expect(() => grantOf(null)).toThrow(/object/);
    expect(() => grantOf({ mode: "admin" })).toThrow(/"read" or "act"/);
    expect(() => grantOf({ mode: "act", accounts: "all" })).toThrow(/accounts/);
    expect(() => grantOf({ mode: "act", dailyJobs: 1.5 })).toThrow(/whole number/);
    expect(() => grantOf({ mode: "act", dailyUsd: -1 })).toThrow(/daily dollars/);
    expect(() => grantOf({ mode: "act", self: "no spaces" })).toThrow(/self/);
    const store = new CallerStore(ws.db);
    const { caller } = store.create("odd", { grant: grantOf({ mode: "act" }) });
    ws.db.prepare(`UPDATE memory_callers SET grants = '{"mode":"everything"}' WHERE id = ?`).run(caller.id);
    expect(store.get(caller.id)?.grant).toBeNull();
  });
});
