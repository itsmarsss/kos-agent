import type { Db } from "../store/db.js";
import { Origins } from "../store/origins.js";
import { projectTable } from "../systems/identifiers.js";
import type { CalendarItem, CalendarSource, ItemDetail, Range, ReadOptions, SourceResult, Trust } from "./types.js";
import { addDays, formatDate, formatWall, instantOf, isoInstant, parseDate, parseWall, startOfDate } from "./zone.js";

/**
 * Tasks with a due date or time (tasks.add or tasks.set_due), from every
 * tasks list. A due date is an all-day item; a due time a moment in the
 * owner's zone. A list whose rows a guest or a tainted turn wrote shows its
 * titles as outside text.
 */

export interface TasksDeps {
  db: Db;
  /** The tasks lists, by project slug. */
  lists: () => { slug: string; name: string }[];
  /** Whether a table's rows are outside text's (a guest's, or written after an untrusted read). */
  trust: (table: string) => Trust;
  timezone: () => string;
  /** A list just changed, as tasks.set_due marks it (the manifest's last touched). */
  touch?: (slug: string) => void;
}

interface TaskRow extends TaskMade {
  id: number;
  title: string;
  done: number;
  due: string;
}

function hasDue(db: Db, table: string): boolean {
  return (db.prepare(`SELECT name FROM pragma_table_info(?)`).all(table) as { name: string }[]).some((c) => c.name === "due");
}

/** A due date or time as given, checked and normalised: "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM" on the owner's clock; null clears it. */
export function dueOf(value: unknown): string | null {
  if (value === null || value === "") return null;
  const text = typeof value === "string" ? value.trim() : "";
  const date = parseDate(text);
  if (date) return formatDate(date);
  const wall = parseWall(text);
  if (wall) return formatWall(wall);
  throw new Error("due is a date \"YYYY-MM-DD\" or a date and time \"YYYY-MM-DDTHH:MM\" on the owner's clock, or null to clear it");
}

/** Writes a task's due, as tasks.set_due and the calendar's drag both do; false when there is no such task. */
export function writeDue(db: Db, table: string, id: number, due: string | null): boolean {
  return db.prepare(`UPDATE ${table} SET due = ? WHERE id = ?`).run(due, id).changes > 0;
}

/** A task as its maker is found by: its id is given again once it is deleted, so with when it was added. */
export interface TaskMade {
  id: number;
  created_at?: number | null;
}

/** Which tasks an outside app's work added. */
export class TaskMakers {
  private readonly origins: Origins;

  constructor(db: Db) {
    this.origins = new Origins(db);
  }

  added(list: string, id: number, at: number): void {
    this.origins.drop("task", `${list}/${id}`);
    this.origins.mark("task", `${list}/${id}`, at);
  }

  of(list: string, task: TaskMade): string | undefined {
    const made = this.origins.of("task", `${list}/${task.id}`);
    return made && made.stamp === task.created_at ? made.name : undefined;
  }
}

export class TasksCalendar implements CalendarSource {
  readonly id = "task" as const;

  private readonly makers: TaskMakers;

  constructor(private readonly deps: TasksDeps) {
    this.makers = new TaskMakers(deps.db);
  }

  /** The tasks list a slug names and its table, or why it is not one. */
  private table(list: string): { name: string; table: string } {
    const found = this.deps.lists().find((l) => l.slug === list);
    if (!found) throw new Error(`no tasks list ${list}`);
    return { name: found.name, table: projectTable(list, "items") };
  }

  /** A task's list, due, done and when it was added. */
  detail(list: string, taskId: number): ItemDetail | undefined {
    const { name, table } = this.table(list);
    if (!hasDue(this.deps.db, table)) return undefined;
    const row = this.deps.db.prepare(`SELECT done, due, created_at FROM ${table} WHERE id = ?`).get(taskId) as { done: number; due: string | null; created_at: number | null } | undefined;
    if (!row?.due) return undefined;
    return { task: { list, listName: name, due: row.due, done: row.done === 1, createdAt: typeof row.created_at === "number" ? isoInstant(row.created_at) : null } };
  }

  /** Moves a task's due date or time, as tasks.set_due does: the owner dragging it on the calendar. A done task stays. */
  setDue(list: string, taskId: number, due: unknown): CalendarItem {
    const { table } = this.table(list);
    const when = dueOf(due);
    if (!when) throw new Error("a dragged task needs a due date or time");
    // A list made before tasks had due dates has none on the calendar, so nothing of it is dragged.
    const row = hasDue(this.deps.db, table) ? (this.deps.db.prepare(`SELECT id, title, done, due, created_at FROM ${table} WHERE id = ?`).get(taskId) as TaskRow | undefined) : undefined;
    if (!row) throw new Error(`no task ${taskId} in ${list}`);
    if (row.done === 1) throw new Error("a done task is not moved; open it in its list");
    writeDue(this.deps.db, table, taskId, when);
    this.deps.touch?.(list);
    return taskItem({ ...row, due: when }, list, this.deps.trust(table), this.deps.timezone(), this.makers.of(list, row))!;
  }

  read(range: Range, options: ReadOptions = {}): SourceResult {
    const zone = this.deps.timezone();
    const items: CalendarItem[] = [];
    for (const list of this.deps.lists()) {
      if (options.reach && !options.reach.list(list.slug)) continue;
      const table = projectTable(list.slug, "items");
      if (!hasDue(this.deps.db, table)) continue;
      const trust = this.deps.trust(table);
      const rows = this.deps.db.prepare(`SELECT id, title, done, due, created_at FROM ${table} WHERE due IS NOT NULL`).all() as TaskRow[];
      for (const row of rows) {
        const item = taskItem(row, list.slug, trust, zone, this.makers.of(list.slug, row));
        if (!item) continue;
        const start = Date.parse(item.start);
        const end = item.end ? Date.parse(item.end) : start;
        if (item.end ? start < range.to && end > range.from : start >= range.from && start < range.to) items.push(item);
      }
    }
    return { items, status: { ok: true } };
  }
}

function taskItem(row: TaskRow, list: string, trust: Trust, zone: string, by?: string): CalendarItem | undefined {
  const common = {
    id: `task:${list}/${row.id}`,
    source: "task" as const,
    kind: "task" as const,
    title: String(row.title).slice(0, 300),
    // An app's words are outside text, whoever else writes in the list.
    trust: by === undefined ? trust : ("external" as const),
    ...(by === undefined ? {} : { by }),
    editable: false,
    list,
    taskId: row.id,
    done: row.done === 1,
  };
  const date = parseDate(row.due);
  if (date) {
    const next = addDays(date, 1);
    return { ...common, allDay: true, date: formatDate(date), endDate: formatDate(next), start: isoInstant(startOfDate(date, zone)), end: isoInstant(startOfDate(next, zone)) };
  }
  const wall = parseWall(row.due);
  if (!wall) return undefined;
  return { ...common, allDay: false, start: isoInstant(instantOf(wall, zone)), end: null };
}
