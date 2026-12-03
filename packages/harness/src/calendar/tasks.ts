import type { Db } from "../store/db.js";
import { projectTable } from "../systems/identifiers.js";
import type { CalendarItem, CalendarSource, Range, ReadOptions, SourceResult, Trust } from "./types.js";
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

export class TasksCalendar implements CalendarSource {
  readonly id = "task" as const;

  constructor(private readonly deps: TasksDeps) {}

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
