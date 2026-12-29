import type { CalendarItem, CalendarRunState, CalendarRunTally } from "./item.js";

/**
 * How schedules' runs are drawn, so a job that runs every hour does not
 * bury the calendar (docs/calendar.md, Drawing runs). KOS sends a busy day
 * of one schedule as one all-day item with its runs counted (`tally`); this
 * says it in words, and leaves quiet runs out. The same rule is KOS for
 * Mac's and KOS for iPhone's (DeviceCore, CalendarRuns.swift).
 *
 * A past run that went well (`ok`, `skipped`) is quiet: left out unless the
 * owner asks for every run. One that failed, partly failed, was cut off or
 * is running is always shown, as is one still to come.
 */

/** A schedule's busy day, counted. */
export type RunFold = CalendarItem & { tally: CalendarRunTally };

export const isFold = (item: CalendarItem): item is RunFold => item.tally !== undefined;

const QUIET: ReadonlySet<CalendarRunState | undefined> = new Set(["ok", "skipped"]);

/** A past run that went well. */
export const isQuietRun = (item: CalendarItem): boolean => item.source === "cron" && !isFold(item) && QUIET.has(item.state);

/** The items as the calendar draws them: quiet runs left out unless `everyRun`. */
export function shownRuns(items: readonly CalendarItem[], { everyRun = false }: { everyRun?: boolean } = {}): CalendarItem[] {
  return everyRun ? [...items] : items.filter((i) => !isQuietRun(i));
}

/** The order a fold's runs are said in, worst first. */
const TALLY: readonly { states: readonly CalendarRunState[]; words: string }[] = [
  { states: ["error", "interrupted"], words: "failed" },
  { states: ["partial"], words: "partly done" },
  { states: ["running"], words: "running" },
  { states: ["ok"], words: "done" },
  { states: ["skipped"], words: "skipped" },
  { states: ["scheduled"], words: "to come" },
];

/** How many runs a fold holds, as its chip says it: "24", or "1440+" when there were more than KOS counted. */
export const foldCount = (fold: RunFold): string => `${fold.tally.total}${fold.tally.more ? "+" : ""}`;

/** How a fold's runs went: "24 runs, all done", "24 runs: 1 failed, 9 done, 14 to come", "1440+ runs, all to come". */
export function foldWords(fold: RunFold): string {
  const nothingNew = fold.tally.nothingNew ?? 0;
  const counts = TALLY.flatMap((t) => {
    const n = t.states.reduce((sum, s) => sum + (fold.tally.states[s] ?? 0), 0);
    return t.words === "skipped" ? [{ words: "with nothing new", n: nothingNew }, { words: t.words, n: n - nothingNew }] : [{ words: t.words, n }];
  }).filter((c) => c.n > 0);
  const total = `${foldCount(fold)} ${fold.tally.total === 1 && !fold.tally.more ? "run" : "runs"}`;
  if (counts.length === 1) return `${total}, all ${counts[0]!.words}`;
  return `${total}: ${counts.map((c) => `${c.n} ${c.words}`).join(", ")}`;
}
