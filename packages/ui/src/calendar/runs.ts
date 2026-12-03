import type { CalendarItem, CalendarRunState } from "../api.js";
import { addDays, instantOf, wallOf, type Day } from "./time.js";

/**
 * How schedules' runs are drawn, so a job that runs every hour does not
 * bury the calendar (docs/calendar.md, Drawing runs). The same rule is
 * KOS for Mac's and KOS for iPhone's (DeviceCore, CalendarRuns.swift):
 *
 * - A schedule with more than `FOLD_AT` runs on one day is folded into one
 *   all-day item for that day, which says how its runs went and lists them.
 * - A past run that went well (`ok`, `skipped`) is quiet: left out unless
 *   the owner asks for every run. One that failed, partly failed, was cut
 *   off or is running is always shown, as is one still to come.
 */

/** More runs than this of one schedule on one day, and that day's runs are one item. */
export const FOLD_AT = 3;

/** A day's runs of one schedule as one all-day item. Made here, never sent by KOS. */
export interface RunFold extends CalendarItem {
  runs: CalendarItem[];
}

export const isFold = (item: CalendarItem): item is RunFold => Array.isArray((item as Partial<RunFold>).runs);

const QUIET: ReadonlySet<CalendarRunState | undefined> = new Set(["ok", "skipped"]);

/** A past run that went well. */
export const isQuietRun = (item: CalendarItem): boolean => item.source === "cron" && QUIET.has(item.state);

/** The items as the calendar draws them: frequent schedules folded per day, quiet runs left out unless `everyRun`. */
export function foldRuns(items: readonly CalendarItem[], zone: string, { everyRun = false }: { everyRun?: boolean } = {}): CalendarItem[] {
  const groups = new Map<string, CalendarItem[]>();
  for (const item of items) {
    if (item.source !== "cron") continue;
    const key = `${item.jobId ?? item.title}|${wallOf(Date.parse(item.start), zone).day}`;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  const folded = new Map<CalendarItem, RunFold | null>();
  for (const [key, runs] of groups) {
    if (runs.length <= FOLD_AT) continue;
    const day = key.slice(key.lastIndexOf("|") + 1);
    runs.forEach((run, i) => folded.set(run, i === 0 ? foldOf(runs, day, zone) : null));
  }
  const out: CalendarItem[] = [];
  for (const item of items) {
    const fold = folded.get(item);
    if (fold) out.push(fold);
    else if (fold === undefined && (everyRun || !isQuietRun(item))) out.push(item);
  }
  // A fold is all day: it goes first on its day, as the feed orders all-day items.
  return out.sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || Number(b.allDay) - Number(a.allDay));
}

/** The order a fold's runs are said in, worst first. */
const TALLY: readonly { states: readonly (CalendarRunState | undefined)[]; words: string }[] = [
  { states: ["error", "interrupted"], words: "failed" },
  { states: ["partial"], words: "partly done" },
  { states: ["running"], words: "running" },
  { states: ["ok"], words: "done" },
  { states: ["skipped"], words: "skipped" },
  { states: ["scheduled", undefined], words: "to come" },
];

function foldOf(runs: CalendarItem[], day: Day, zone: string): RunFold {
  const first = runs[0]!;
  const worst = TALLY.find((t) => runs.some((r) => t.states.includes(r.state)))!;
  return {
    id: `cron:day/${first.jobId ?? first.title}@${day}`,
    source: "cron",
    kind: "run",
    title: first.title,
    start: new Date(instantOf(day, 0, zone)).toISOString(),
    end: new Date(instantOf(addDays(day, 1), 0, zone)).toISOString(),
    allDay: true,
    date: day,
    endDate: addDays(day, 1),
    trust: runs.some((r) => r.trust === "external") ? "external" : "owner",
    editable: false,
    ...(first.jobId !== undefined ? { jobId: first.jobId } : {}),
    state: worst.states[0] ?? "scheduled",
    runs: [...runs].sort((a, b) => Date.parse(a.start) - Date.parse(b.start)),
  };
}

/** How a fold's runs went: "24 runs, all done", "24 runs: 2 failed, 22 done", "12 runs: 5 done, 7 to come". */
export function foldWords(fold: RunFold): string {
  const counts = TALLY.map((t) => ({ words: t.words, n: fold.runs.filter((r) => t.states.includes(r.state)).length })).filter((c) => c.n > 0);
  const total = `${fold.runs.length} runs`;
  if (counts.length === 1) return `${total}, all ${counts[0]!.words}`;
  return `${total}: ${counts.map((c) => `${c.n} ${c.words}`).join(", ")}`;
}
