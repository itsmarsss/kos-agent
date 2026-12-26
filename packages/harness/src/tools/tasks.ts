import { inQuotes } from "@kos/shared";

import type { KosModule, ModuleContext } from "../modules/loader.js";
import { requireServices } from "../modules/loader.js";
import { projectTable, slugify } from "../systems/identifiers.js";
import { reachesAll } from "../kernel/caretaker.js";
import { maintains, reachable } from "./fence.js";
import { reachOf } from "./sql.js";
import { dueOf, type TaskMade, TaskMakers, writeDue } from "../calendar/tasks.js";
import { outsideName } from "../kernel/appvoice.js";

/**
 * First-party multi-instance tasks module. Blueprint = this module; each
 * "list" is a project instance with a namespaced `items` table. Tools are
 * instance-parameterized via project slug, and fenced: a list is changed
 * and read by its own project's chats, the turn that made it, Maintenance,
 * and the root (its chats, Discord DMs and its schedules), which reaches
 * every chat and blob as well. Another project's chats, a blob and a
 * guest's words reach none but their own. A new list is made at the root.
 */

function str(input: Record<string, unknown>, key: string): string {
  const v = input[key];
  if (typeof v !== "string" || v === "") throw new Error(`missing arg: ${key}`);
  return v;
}

function itemsTable(slug: string): string {
  return projectTable(slug, "items");
}

function ensureInstanceSchema(
  ctx: ModuleContext,
  slug: string,
): void {
  const { migrator, manifest } = requireServices(ctx);
  if (!migrator || !manifest) {
    throw new Error("tasks module requires migrator and manifest");
  }
  const project = manifest.get(slug);
  if (!project) {
    throw new Error(`unknown project instance: ${slug}`);
  }
  if (project.module !== "tasks") {
    throw new Error(`${slug} is not a tasks list: its tables are its own project's, reached through sql in its chats`);
  }
  // Idempotent: create_table fails if exists — check via sqlite_master.
  const phys = itemsTable(slug);
  const { db } = requireServices(ctx);
  const exists = db
    .prepare(
      `SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`,
    )
    .get(phys);
  if (exists) {
    // Lists made before tasks had due dates get the column, through migrate so it is in the list's history.
    const columns = db.prepare(`SELECT name FROM pragma_table_info(?)`).all(phys) as { name: string }[];
    if (!columns.some((c) => c.name === "due")) migrator.migrate(slug, { op: "add_column", table: "items", column: DUE_COLUMN });
    return;
  }
  migrator.migrate(slug, {
    op: "create_table",
    table: "items",
    columns: [
      { name: "id", type: "INTEGER", primaryKey: true },
      { name: "title", type: "TEXT", notNull: true },
      { name: "done", type: "INTEGER", notNull: true, default: 0 },
      // Computed by the database, so the checklist page can add a row. With
      // no default this column could only be filled by the agent, and adding
      // a task from its own page failed on the NOT NULL constraint.
      { name: "created_at", type: "INTEGER", notNull: true, default: { expr: "now" } },
      DUE_COLUMN,
    ],
  });
}

/**
 * When a task is due, on the owner's clock: a date ("2026-12-03") or a date
 * and time ("2026-12-03T17:00"). A task with one is on the calendar.
 */
const DUE_COLUMN = { name: "due", type: "TEXT" };

/** Whether this chat may read and change the list: its own project's, made this turn, Maintenance's or the root's. */
function inReach(ctx: ModuleContext, slug: string): boolean {
  const reach = reachOf(ctx);
  return maintains(reach) || reachable(reach).includes(slug) || (reachesAll(reach.project, reach.guest) && !reach.blob);
}

function refuseOutsideReach(ctx: ModuleContext, slug: string): void {
  if (inReach(ctx, slug)) return;
  throw new Error(`the ${slug} list is not this chat's to read or change: hand it to the list's own chat with chats.handoff to @project:${slug}, saying what to add or tick off`);
}

/** The slug of a list a call names, refused unless this chat reaches it, with its table there. */
function listIn(ctx: ModuleContext, input: Record<string, unknown>): string {
  const slug = str(input, "instance");
  refuseOutsideReach(ctx, slug);
  ensureInstanceSchema(ctx, slug);
  return slug;
}

function defineTasksTools(ctx: ModuleContext): void {
  const services = requireServices(ctx);
  const { db, manifest, pages } = services;
  if (!manifest) throw new Error("tasks module requires manifest");

  ctx.registerTool(
    {
      name: "tasks.create_list",
      description:
        "Create a new tasks list (or return it if the name already exists). Returns JSON with slug; use that slug as instance for tasks.add/list/complete. Do not call create_list again for the same name.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          description: { type: "string" },
          withPage: { type: "boolean" },
        },
        required: ["name"],
      },
    },
    (input) => {
      const reach = reachOf(ctx);
      if (reach.project || reach.blob || reach.guest) {
        throw new Error("a new list is made at the root, not from a project's or a blob's chat: ask KOS at the root, or keep the items in this project's own tables");
      }
      const name = str(input, "name");
      const wantPage = input.withPage !== false;
      // Idempotent: same display name or slug returns the existing list.
      const existing = manifest
        .list()
        .find(
          (p) =>
            p.module === "tasks" &&
            (p.name.toLowerCase() === name.toLowerCase() ||
              p.slug === slugify(name)),
        );
      if (existing) {
        // Another chat's list is named, not opened: its own chat adds to it.
        if (!inReach(ctx, existing.slug)) return JSON.stringify({ ...existing, alreadyExisted: true });
        ensureInstanceSchema(ctx, existing.slug);
        if (wantPage && pages && pages.list(existing.slug).length === 0) {
          writeTasksPage(pages, existing.slug, existing.name);
        }
        return JSON.stringify({ ...existing, alreadyExisted: true });
      }

      const project = manifest.createProject({
        name,
        type: "tasks",
        module: "tasks",
        instancing: "multi",
        ...(typeof input.description === "string"
          ? { description: input.description }
          : {}),
      });
      // The turn that makes a list may fill it, as the turn that makes a project may.
      ctx.services?.turnMade?.note(project.slug);
      ensureInstanceSchema(ctx, project.slug);
      if (wantPage && pages) {
        writeTasksPage(pages, project.slug, project.name);
      }
      return JSON.stringify(project);
    },
    // A list of the owner's own, like a project: nothing leaves and nothing is lost.
    { floor: "safe" },
    { tags: ["tasks", "systems"] },
  );

  ctx.registerTool(
    {
      name: "tasks.add",
      description:
        "Add a task item to an existing list. instance = project slug (e.g. tonight from create_list). due puts it on the owner's calendar. Safe; no approval needed.",
      inputSchema: {
        type: "object",
        properties: {
          instance: { type: "string", description: "project slug from create_list" },
          title: { type: "string" },
          due: { type: "string", description: "When it is due, on the owner's clock: \"YYYY-MM-DD\" or \"YYYY-MM-DDTHH:MM\"." },
        },
        required: ["instance", "title"],
      },
    },
    (input) => {
      const slug = listIn(ctx, input);
      const title = str(input, "title");
      const due = input.due === undefined ? null : dueOf(input.due);
      const table = itemsTable(slug);
      const at = Date.now();
      const info = db
        .prepare(
          `INSERT INTO ${table} (title, done, created_at, due) VALUES (?, 0, ?, ?)`,
        )
        .run(title, at, due);
      new TaskMakers(db).added(slug, Number(info.lastInsertRowid), at);
      manifest.touchProject(slug);
      return JSON.stringify({ id: Number(info.lastInsertRowid), title, ...(due ? { due } : {}) });
    },
    { floor: "safe" },
    { tags: ["tasks"] },
  );

  ctx.registerTool(
    {
      name: "tasks.list",
      description:
        "List items in a tasks instance by project slug (e.g. tonight). Safe; no approval.",
      inputSchema: {
        type: "object",
        properties: {
          instance: { type: "string" },
          includeDone: { type: "boolean" },
        },
        required: ["instance"],
      },
    },
    (input) => {
      const slug = listIn(ctx, input);
      const table = itemsTable(slug);
      const includeDone = input.includeDone === true;
      const rows = includeDone
        ? db.prepare(`SELECT * FROM ${table} ORDER BY done, id DESC`).all()
        : db
            .prepare(
              `SELECT * FROM ${table} WHERE done = 0 ORDER BY id DESC`,
            )
            .all();
      const makers = new TaskMakers(db);
      return JSON.stringify(
        (rows as TaskMade[]).map((row) => {
          const by = makers.of(slug, row);
          return by === undefined ? row : { ...row, made_by: outsideName(by) };
        }),
      );
    },
    {
      floor: "safe",
      // Only the rows it shows count: a task written after reading outside text, until the owner words it anew.
      untrusted: (input, result, context) => {
        if (result.isError) return undefined;
        const table = itemsTable(str(input, "instance"));
        const outside = context.outsideRows?.(table) ?? [];
        const kept = new Set(outside === "all" ? [] : outside);
        const rows = JSON.parse(result.content) as { id: number; title: string; made_by?: string }[];
        const shown = rows.filter((row) => outside === "all" || kept.has(row.id));
        const first = shown[0];
        // By its title, and the app that made it, which an ask names: so the owner knows which task to tick off or reword.
        const maker = first?.made_by ? `, by ${first.made_by.split(",")[0]!}` : "";
        return first && { kind: "stored", where: shown.length > 1 ? `tasks, one of them ${inQuotes(first.title)}` : `the task ${inQuotes(first.title)}${maker}` };
      },
    },
    { tags: ["tasks"] },
  );

  ctx.registerTool(
    {
      name: "tasks.complete",
      description: "Mark a task done (or reopen if done=false).",
      inputSchema: {
        type: "object",
        properties: {
          instance: { type: "string" },
          id: { type: "number" },
          done: { type: "boolean" },
        },
        required: ["instance", "id"],
      },
    },
    (input) => {
      const slug = listIn(ctx, input);
      const id = Number(input.id);
      if (!Number.isInteger(id)) throw new Error("id must be an integer");
      const done = input.done === false ? 0 : 1;
      const table = itemsTable(slug);
      const info = db
        .prepare(`UPDATE ${table} SET done = ? WHERE id = ?`)
        .run(done, id);
      if (info.changes === 0) throw new Error(`task not found: ${id}`);
      manifest.touchProject(slug);
      return JSON.stringify({ id, done: done === 1 });
    },
    { floor: "safe" },
    { tags: ["tasks"] },
  );
}

function defineDueTool(ctx: ModuleContext): void {
  const { db, manifest } = requireServices(ctx);
  ctx.registerTool(
    {
      name: "tasks.set_due",
      description: "Set or clear when a task is due (due: \"YYYY-MM-DD\" or \"YYYY-MM-DDTHH:MM\" on the owner's clock, or null). A task with a due date is on the owner's calendar.",
      inputSchema: {
        type: "object",
        properties: {
          instance: { type: "string" },
          id: { type: "number" },
          due: { type: ["string", "null"] },
        },
        required: ["instance", "id", "due"],
      },
    },
    (input) => {
      const slug = listIn(ctx, input);
      const id = Number(input.id);
      if (!Number.isInteger(id)) throw new Error("id must be an integer");
      const due = dueOf(input.due);
      if (!writeDue(db, itemsTable(slug), id, due)) throw new Error(`task not found: ${id}`);
      manifest?.touchProject(slug);
      return JSON.stringify({ id, due });
    },
    { floor: "safe" },
    { tags: ["tasks"] },
  );
}

function writeTasksPage(
  pages: NonNullable<ReturnType<typeof requireServices>["pages"]>,
  slug: string,
  title: string,
): void {
  const table = itemsTable(slug);
  const pageId = `tasks_${slug}`.replace(/[^a-z0-9_-]/gi, "_").toLowerCase();
  // A page of that id already there (perhaps rewritten as an artifact since) is the owner's: left as it is.
  if (pages.record(pageId)) return;
  // A list rather than a table. The table rendered `done` as the 0 or 1 it is
  // in SQLite and offered no way to change it, so the one thing a task list
  // exists for -- ticking something off -- could only be done by asking the
  // agent to run a tool. The list widget already had a checkbox, an add row,
  // and a strikethrough for completed items; this page simply never used it.
  pages.write(slug, {
    id: pageId,
    title,
    widgets: [
      {
        type: "stat",
        label: "Open",
        query: `SELECT COUNT(*) AS n FROM ${table} WHERE done = 0`,
        span: "quarter",
      },
      {
        type: "stat",
        label: "Done",
        query: `SELECT COUNT(*) AS n FROM ${table} WHERE done = 1`,
        span: "quarter",
      },
      {
        type: "list",
        title: "Items",
        // done first so the checkbox column is found, then the title as the
        // label. created_at is left out: on a list of four things, the date
        // each was typed is noise.
        query: `SELECT id, done, title FROM ${table} ORDER BY done ASC, id DESC`,
        mutate: {
          table,
          columns: ["title", "done"],
          allow: ["insert", "update", "delete"],
        },
      },
    ],
  });
}

export const tasksModule: KosModule = {
  manifest: {
    name: "tasks",
    version: "1.1.0",
    provides: [
      { kind: "tool", name: "tasks.create_list", version: "1.0.0" },
      { kind: "tool", name: "tasks.add", version: "1.0.0" },
      { kind: "tool", name: "tasks.list", version: "1.0.0" },
      { kind: "tool", name: "tasks.complete", version: "1.0.0" },
      { kind: "tool", name: "tasks.set_due", version: "1.0.0" },
    ],
    riskTier: "safe",
  },
  activate(ctx) {
    defineTasksTools(ctx);
    defineDueTool(ctx);
  },
};
