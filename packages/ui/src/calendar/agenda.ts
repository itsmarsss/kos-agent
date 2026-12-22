import type { CalendarItem } from "../api.js";
import { isFold } from "./runs.js";

/**
 * A day of the list as rows, light enough for a phone with seventy
 * schedules: a schedule's quiet and upcoming runs on one day are one row
 * ("3 runs"); one that failed, partly failed or is running is its own row,
 * so its time, state and press are its own. Past
 * the first few schedules' rows the rest of the day's runs fold into one
 * row that opens them. A run that failed, partly failed or is running is
 * never folded away. KOS's events, tasks and accounts' events are always
 * their own rows.
 */

/** How many schedules' rows a day shows before the rest fold into one. */
export const RUNS_SHOWN = 5;

export type AgendaEntry =
  | { kind: "item"; key: string; item: CalendarItem }
  /** One schedule's runs that day, in time order; the first stands for them. */
  | { kind: "runs"; key: string; items: CalendarItem[] }
  /** The day's other schedules' rows, folded. */
  | { kind: "more"; key: string; entries: AgendaEntry[] };

const ASKS = new Set(["error", "interrupted", "partial", "running"]);
/** A run the owner should see whatever else is folded. */
const asks = (entry: AgendaEntry): boolean => entry.kind !== "more" && (entry.kind === "item" ? [entry.item] : entry.items).some((i) => ASKS.has(i.state ?? ""));
const isRuns = (entry: AgendaEntry): boolean => entry.kind === "runs" || (entry.kind === "item" && entry.item.source === "cron");

/** A day's items (in the order the day shows them) as its rows. */
export function agendaEntries(items: readonly CalendarItem[], day: string): AgendaEntry[] {
  const entries: AgendaEntry[] = [];
  const byJob = new Map<number, CalendarItem[]>();
  for (const item of items) {
    if (item.source === "cron" && !isFold(item) && item.jobId !== undefined && !ASKS.has(item.state ?? "")) {
      const runs = byJob.get(item.jobId);
      if (runs) {
        runs.push(item);
        continue;
      }
      const fresh = [item];
      byJob.set(item.jobId, fresh);
      entries.push({ kind: "runs", key: `${day}/job:${item.jobId}`, items: fresh });
      continue;
    }
    entries.push({ kind: "item", key: `${day}/${item.id}`, item });
  }
  // A schedule that ran once that day is its run's own row.
  const rows = entries.map((e): AgendaEntry => (e.kind === "runs" && e.items.length === 1 ? { kind: "item", key: e.key, item: e.items[0]! } : e));
  let shown = 0;
  const kept: AgendaEntry[] = [];
  const folded: AgendaEntry[] = [];
  for (const row of rows) {
    if (!isRuns(row) || asks(row) || shown < RUNS_SHOWN) {
      if (isRuns(row) && !asks(row)) shown += 1;
      kept.push(row);
    } else folded.push(row);
  }
  if (folded.length > 0) kept.push({ kind: "more", key: `${day}/more`, entries: folded });
  return kept;
}
