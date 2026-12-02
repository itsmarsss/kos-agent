import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openDatabase } from "../store/db.js";
import { Workspace } from "../store/workspace.js";
import { CronStore } from "./store.js";

describe("CronStore", () => {
  let root: string;
  let ws: Workspace;
  let store: CronStore;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-cron-store-"));
    ws = Workspace.open(root);
    store = new CronStore(ws.db);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("round-trips an actions job with condition and query", () => {
    const job = store.create({
      name: "weekly spend",
      schedule: "0 9 * * 1",
      type: "actions",
      query: "SELECT SUM(amount) AS total FROM tx",
      condition: { test: "total > 200" },
      actions: [{ tool: "notify", args: { text: "spent {total}" } }],
    });
    const loaded = store.get(job.id);
    expect(loaded?.type).toBe("actions");
    expect(loaded?.condition).toEqual({ test: "total > 200" });
    expect(loaded?.actions).toEqual([
      { tool: "notify", args: { text: "spent {total}" } },
    ]);
    expect(loaded?.enabled).toBe(true);
  });

  it("stores a self_prompt job", () => {
    const job = store.create({
      name: "review",
      schedule: "0 8 * * *",
      type: "self_prompt",
      prompt: "Review the budget and flag anomalies",
      projectSlug: "budget",
    });
    expect(store.get(job.id)?.prompt).toContain("Review the budget");
    expect(store.get(job.id)?.projectSlug).toBe("budget");
  });

  it("lists and filters by enabled", () => {
    const a = store.create({ name: "a", schedule: "* * * * *", type: "actions" });
    store.create({
      name: "b",
      schedule: "* * * * *",
      type: "actions",
      enabled: false,
    });
    expect(store.list()).toHaveLength(2);
    expect(store.list(true).map((j) => j.id)).toEqual([a.id]);
  });

  it("toggles enabled and deletes", () => {
    const job = store.create({ name: "x", schedule: "* * * * *", type: "actions" });
    store.setEnabled(job.id, false);
    expect(store.get(job.id)?.enabled).toBe(false);
    expect(store.delete(job.id)).toBe(true);
    expect(store.get(job.id)).toBeUndefined();
  });
});

describe("CronStore post templates", () => {
  const template = { text: "{title}", query: "SELECT title FROM t", to: "discord:channel:1", fieldMax: 200 };
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-cron-template-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("adds the column to a crons table made before templates", () => {
    const db = openDatabase(join(root, "old.sqlite"));
    db.exec(`CREATE TABLE crons (id INTEGER PRIMARY KEY, name TEXT NOT NULL, schedule TEXT NOT NULL, type TEXT NOT NULL, query TEXT, condition_json TEXT, actions_json TEXT, prompt TEXT, project_slug TEXT, enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
    db.exec(`INSERT INTO crons (name, schedule, type, prompt, created_at, updated_at) VALUES ('old', '0 9 * * *', 'self_prompt', 'p', 1, 1)`);
    const store = new CronStore(db);
    expect(store.get(1)?.postTemplate).toBeNull();
    expect(store.setPostTemplate(1, template)?.postTemplate).toEqual(template);
    db.close();
  });

  it("is set and cleared on its own, and an edit of the job keeps it", () => {
    const db = openDatabase(join(root, "kos.sqlite"));
    const store = new CronStore(db);
    const job = store.create({ name: "board", schedule: "0 9 * * *", type: "self_prompt", prompt: "post it", postTemplate: template });
    expect(job.postTemplate).toEqual(template);
    store.update(job.id, { name: "board", schedule: "0 10 * * *", type: "self_prompt", prompt: "post it later" });
    expect(store.get(job.id)?.postTemplate).toEqual(template);
    expect(store.setPostTemplate(job.id, null)?.postTemplate).toBeNull();
    expect(() => store.setPostTemplate(job.id, { ...template, query: "DELETE FROM t" })).toThrow(/read-only/);
    db.close();
  });
});

describe("CronStore query validation", () => {
  let root: string;
  let ws: Workspace;
  let store: CronStore;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-cron-guard-"));
    ws = Workspace.open(root);
    store = new CronStore(ws.db);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("accepts a read-only query", () => {
    const job = store.create({
      name: "weekly",
      schedule: "0 9 * * 1",
      type: "actions",
      query: "SELECT SUM(amount) AS total FROM sqlite_master",
      actions: [],
      enabled: true,
    });
    expect(job.id).toBeTruthy();
  });

  it("refuses a write smuggled into the query field", () => {
    // INSERT ... RETURNING returns rows, so .get() would happily execute it on
    // every tick. It must never reach the table.
    expect(() =>
      store.create({
        name: "sneaky",
        schedule: "0 3 * * *",
        type: "actions",
        query: "INSERT INTO tx (amount) VALUES (1) RETURNING id",
        actions: [],
        enabled: true,
      }),
    ).toThrow(/read-only/);
  });

  it("refuses a stacked statement in the query field", () => {
    expect(() =>
      store.create({
        name: "stacked",
        schedule: "0 3 * * *",
        type: "actions",
        query: "SELECT 1; DROP TABLE crons",
        actions: [],
        enabled: true,
      }),
    ).toThrow(/read-only/);
  });

  it("allows a job with no query at all", () => {
    const job = store.create({
      name: "plain",
      schedule: "0 9 * * *",
      type: "self_prompt",
      prompt: "check in",
      enabled: true,
    });
    expect(job.query).toBeNull();
  });
});
