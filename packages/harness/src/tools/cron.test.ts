import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ToolRegistry } from "../agent/registry.js";
import { CronStore } from "../cron/store.js";
import { ModuleLoader, toolRegistryContext } from "../modules/loader.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Workspace } from "../store/workspace.js";
import { caller, toolScope } from "../kernel/caller.js";
import { createCronModule, cronModule } from "./cron.js";

describe("cronModule", () => {
  let root: string;
  let ws: Workspace;
  let registry: ToolRegistry;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-crontool-"));
    ws = Workspace.open(root);
    registry = new ToolRegistry();
    const ctx = toolRegistryContext(registry, {
      workspace: ws,
      db: ws.db,
      secrets: new SecretsRegistry(),
    });
    await new ModuleLoader(ctx).load([cronModule]);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("schedules an actions job without asking, and persists it", async () => {
    // A job is the owner's standing instruction; what a run does is gated when it runs.
    expect(registry.classify("cron.schedule", {}).tier).toBe("safe");
    const res = await registry.execute("cron.schedule", {
      name: "weekly",
      schedule: "0 9 * * 1",
      type: "actions",
      actions: [{ tool: "notify", args: { text: "hi" } }],
    });
    expect(res.isError).toBe(false);
    const store = new CronStore(ws.db);
    expect(store.list()).toHaveLength(1);
    expect(store.list()[0]?.name).toBe("weekly");
  });

  it("refuses a kos. name, kept for KOS's own upkeep", async () => {
    expect(await registry.refusal("cron.schedule", { name: "kos.memory", schedule: "0 * * * *", type: "self_prompt", prompt: "x" })).toMatch(/KOS's own upkeep/);
    expect(await registry.refusal("cron.schedule", { name: "daily", schedule: "0 * * * *", type: "self_prompt", prompt: "x" })).toBeFalsy();
  });

  it("rejects an invalid schedule", async () => {
    const res = await registry.execute("cron.schedule", {
      name: "bad",
      schedule: "not-a-cron",
      type: "actions",
      actions: [],
    });
    expect(res.isError).toBe(true);
    expect(res.content).toMatch(/invalid cron schedule/);
  });

  it("lists and removes jobs (safe tier)", async () => {
    expect(registry.classify("cron.list", {}).tier).toBe("safe");
    await registry.execute("cron.schedule", {
      name: "j",
      schedule: "* * * * *",
      type: "self_prompt",
      prompt: "review",
    });
    const listed = JSON.parse((await registry.execute("cron.list", {})).content);
    expect(listed).toHaveLength(1);
    const id = listed[0].id;
    expect((await registry.execute("cron.remove", { id })).content).toBe("removed");
    expect(JSON.parse((await registry.execute("cron.list", {})).content)).toHaveLength(0);
  });
});

describe("cron action validation", () => {
  let root: string;
  let ws: Workspace;
  let registry: ToolRegistry;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-cronval-"));
    ws = Workspace.open(root);
    registry = new ToolRegistry();
    const ctx = toolRegistryContext(registry, {
      workspace: ws,
      db: ws.db,
      secrets: new SecretsRegistry(),
    });
    await new ModuleLoader(ctx).load([cronModule]);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  const schedule = (actions: unknown): Promise<{ isError: boolean; content: string }> =>
    registry.execute("cron.schedule", {
      name: "job",
      schedule: "0 9 * * 1-5",
      type: "actions",
      actions,
    });

  it("refuses an action that is not a tool call", async () => {
    // A model wrote {recipient_name, parameters}. Cast rather than checked, it
    // stored fine, was approved by the owner, and then failed every weekday at
    // nine with nobody watching.
    const res = await schedule([
      { recipient_name: "functions.notify", parameters: { text: "hi" } },
    ]);
    expect(res.isError).toBe(true);
    expect(res.content).toMatch(/actions\[0\] needs "tool"/);
    expect(res.content).toContain("recipient_name");
    expect(new CronStore(ws.db).list()).toHaveLength(0);
  });

  it("refuses an empty action list", async () => {
    const res = await schedule([]);
    expect(res.isError).toBe(true);
    expect(res.content).toMatch(/non-empty/);
  });

  it("refuses args that are not an object", async () => {
    const res = await schedule([{ tool: "notify", args: "hi" }]);
    expect(res.isError).toBe(true);
    expect(res.content).toMatch(/"args" must be an object/);
  });

  it("defaults a missing args to an empty object", async () => {
    const res = await schedule([{ tool: "cron.list" }]);
    expect(res.isError).toBe(false);
    expect(new CronStore(ws.db).list()[0]?.actions).toEqual([
      { tool: "cron.list", args: {} },
    ]);
  });
});

describe("a job scheduled from a project's thread", () => {
  let root: string;
  let ws: Workspace;
  let registry: ToolRegistry;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-crontool-project-"));
    ws = Workspace.open(root);
    registry = new ToolRegistry();
    const ctx = toolRegistryContext(registry, { workspace: ws, db: ws.db, secrets: new SecretsRegistry() });
    await new ModuleLoader(ctx).load([createCronModule({ projectOf: (id) => (id === "c-garden" ? "garden" : null) })]);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  const schedule = async (input: Record<string, unknown>): Promise<string> =>
    (await registry.execute("cron.schedule", { name: "water", schedule: "0 7 * * *", type: "actions", actions: [{ tool: "notify", args: { text: "water" } }], ...input })).content;

  it("is the project's job unless it names another, and nobody's outside a project", async () => {
    const inGarden = JSON.parse(await caller.run("c-garden", () => schedule({}))) as { projectSlug?: string };
    expect(inGarden.projectSlug).toBe("garden");
    const elsewhere = JSON.parse(await caller.run("c-garden", () => schedule({ projectSlug: "orchard" }))) as { projectSlug?: string };
    expect(elsewhere.projectSlug).toBe("orchard");
    const root = JSON.parse(await caller.run("c-root", () => schedule({}))) as { projectSlug?: string };
    expect(root.projectSlug).toBeUndefined();
    expect(JSON.parse(await schedule({})).projectSlug).toBeUndefined();
    expect(new CronStore(ws.db).list().map((j) => j.projectSlug)).toEqual(["garden", "orchard", null, null]);
  });

  it("asks the owner, and never under Auto, to schedule as a project other than the chat's own", () => {
    const judged = (from: string, input: Record<string, unknown>) => caller.run(from, () => registry.classify("cron.schedule", { name: "x", schedule: "0 7 * * *", ...input }));
    expect(judged("c-garden", {}).tier).toBe("safe");
    expect(judged("c-garden", { projectSlug: "garden" }).tier).toBe("safe");
    expect(judged("c-garden", { projectSlug: "orchard" })).toMatchObject({ tier: "risky", reason: "schedules work to run as the orchard project, not this chat's own" });
    expect(judged("c-root", { projectSlug: "maintenance" }).tier).toBe("risky");
  });

  it("refuses an action the chat's own allow-list withholds, and keeps the list on the job", async () => {
    const scoped = (actions: unknown) => toolScope.run({ allow: ["notify"] }, () => registry.execute("cron.schedule", { name: "w", schedule: "0 7 * * *", type: "actions", actions }));
    const refused = await scoped([{ tool: "files.rm", args: { path: "x" } }]);
    expect(refused.isError).toBe(true);
    expect(refused.content).toMatch(/files.rm is not a tool this chat has/);
    expect((await scoped([{ tool: "notify", args: { text: "hi" } }])).isError).toBe(false);
    expect(new CronStore(ws.db).list().map((j) => j.toolAllow)).toEqual([["notify"]]);
  });

  it("refuses a query or condition the sql fence would: KOS's own tables, another project's", async () => {
    ws.db.exec("CREATE TABLE garden_beds (name TEXT); CREATE TABLE orchard_trees (name TEXT)");
    const asGarden = (input: Record<string, unknown>) => caller.run("c-garden", () => registry.execute("cron.schedule", { name: "q", schedule: "0 7 * * *", type: "actions", actions: [{ tool: "notify", args: { text: "{n}" } }], ...input }));
    expect((await asGarden({ query: "SELECT count(*) AS n FROM garden_beds" })).isError).toBe(false);
    for (const input of [
      { query: "SELECT group_concat(name) AS n FROM crons" },
      { query: "SELECT count(*) AS n FROM orchard_trees" },
      { condition: { test: "(SELECT count(*) FROM crons) > 0" } },
      { query: "SELECT count(*) AS n FROM garden_beds", condition: { test: "n > (SELECT count(*) FROM orchard_trees)" } },
    ]) {
      const res = await asGarden(input);
      expect(res.isError, JSON.stringify(input)).toBe(true);
      expect(res.content).toMatch(/refused/);
    }
    expect(new CronStore(ws.db).list()).toHaveLength(1);
  });
});
