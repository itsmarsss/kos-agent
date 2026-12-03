import type { Db } from "../store/db.js";
import { projectTable } from "../systems/identifiers.js";
import type { CalendarItem, CalendarSource, ItemDetail, Range, ReadOptions, SourceResult, Trust } from "./types.js";
import { addDays, formatDate, instantOf, isoInstant, parseDate, parseWall, startOfDate } from "./zone.js";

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
}

interface TaskRow {
  id: number;
  title: string;
  done: number;
  due: string;
}

function hasDue(db: Db, table: string): boolean {
  return (db.prepare(`SELECT name FROM pragma_table_info(?)`).all(table) as { name: string }[]).some((c) => c.name === "due");
}

/** A due date or time as tasks.set_due takes it: "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM" on the owner's clock. */
function checkDue(due: unknown): string {
  if (typeof due === "string" && (parseDate(due) || parseWall(due))) return due;
  throw new Error("due is a date \"YYYY-MM-DD\" or a date and time \"YYYY-MM-DDTHH:MM\" on the owner's clock");
}

export class TasksCalendar implements CalendarSource {
  readonly id = "task" as const;

  constructor(private readonly deps: TasksDeps) {}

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

  /** Moves a task's due date or time, as tasks.set_due does: the owner dragging it on the calendar. */
  setDue(list: string, taskId: number, due: unknown): CalendarItem {
    const { table } = this.table(list);
    const info = this.deps.db.prepare(`UPDATE ${table} SET due = ? WHERE id = ?`).run(checkDue(due), taskId);
    if (info.changes === 0) throw new Error(`no task ${taskId} in ${list}`);
    const row = this.deps.db.prepare(`SELECT id, title, done, due FROM ${table} WHERE id = ?`).get(taskId) as TaskRow;
    return taskItem(row, list, this.deps.trust(table), this.deps.timezone())!;
  }

  read(range: Range, options: ReadOptions = {}): SourceResult {
    const zone = this.deps.timezone();
    const items: CalendarItem[] = [];
    for (const list of this.deps.lists()) {
      if (options.reach && !options.reach.list(list.slug)) continue;
      const table = projectTable(list.slug, "items");
      if (!hasDue(this.deps.db, table)) continue;
      const trust = this.deps.trust(table);
      const rows = this.deps.db.prepare(`SELECT id, title, done, due FROM ${table} WHERE due IS NOT NULL`).all() as TaskRow[];
      for (const row of rows) {
        const item = taskItem(row, list.slug, trust, zone);
        if (!item) continue;
        const start = Date.parse(item.start);
        const end = item.end ? Date.parse(item.end) : start;
        if (item.end ? start < range.to && end > range.from : start >= range.from && start < range.to) items.push(item);
      }
    }
    return { items, status: { ok: true } };
  }
}

function taskItem(row: TaskRow, list: string, trust: Trust, zone: string): CalendarItem | undefined {
  const common = {
    id: `task:${list}/${row.id}`,
    source: "task" as const,
    kind: "task" as const,
    title: String(row.title).slice(0, 300),
    trust,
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
