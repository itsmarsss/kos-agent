import { errorWords, kindWord, momentWords, NO_PROJECT, placeRun, RUN_KIND_WORDS, runPasses, stateOfRun, type RunFilter, type RunKind, type State } from "@kos/shared";

import type { Conversation, CronJob, FaceLook, LooseBucket, LooseOrigin, Project, RunRecord, TimelineRun } from "./api.js";
import { capWords } from "./blobstate.js";

/**
 * A run as every place on the Runs pages reads it: what kind of work it was
 * (a chat's reply, a schedule's run, a blob's, KOS's own upkeep), its name in
 * the owner's words, its project, and one state. The row, its pane and the
 * page's counts all read this one view, so they never disagree.
 */

export type { RunFilter, RunKind };

export interface RunView {
  run: TimelineRun;
  kind: RunKind;
  /** In words, never an id: a chat's title, a schedule's name. */
  name: string;
  state: State;
  project: Project | undefined;
  /** The schedule behind it, when one ran it. */
  job: CronJob | undefined;
  /** The chat its words are in, while it is still there. */
  chat: string | undefined;
  /** A fix chat's own run: fixing it again would be a fix of a fix, so the pane offers its chat. */
  fix: boolean;
  /** A blob's face, by its name. */
  face: { seed: string; look: FaceLook } | undefined;
}

/** What the runs are read against: the schedules, chats and projects the app already holds. */
export interface RunContext {
  crons: ReadonlyMap<string, CronJob>;
  chats: ReadonlyMap<string, Conversation>;
  projects: ReadonlyMap<string, Project>;
}

export function runContext(crons: readonly CronJob[], chats: readonly Conversation[], projects: readonly Project[]): RunContext {
  return {
    crons: new Map(crons.map((c) => [String(c.id), c])),
    chats: new Map(chats.map((c) => [c.id, c])),
    projects: new Map(projects.map((p) => [p.slug, p])),
  };
}

/** A run's kind as a word, for the Inspector and the home page: a chat's reply, a schedule's run, KOS's own work on memory. */
export function runKind(kind: string): string {
  if (kind === "chat") return "Chat";
  if (kind === "heartbeat") return "Check";
  if (kind.startsWith("memory.")) return "Memory";
  return kindWord(kind);
}

/** The kind as a row's meta says it: the host's words, so a filter there and a row here agree. */
export const KIND_WORDS = RUN_KIND_WORDS;

export function viewOfRun(run: TimelineRun, ctx: RunContext): RunView {
  const place = placeRun(run, { job: (id) => ctx.crons.get(id), chat: (id) => ctx.chats.get(id), projectName: (slug) => ctx.projects.get(slug)?.name });
  const chat = place.chat;
  return {
    run,
    kind: place.kind,
    name: place.name,
    state: stateOfRun(run.status, run.error),
    project: place.projectSlug ? ctx.projects.get(place.projectSlug) : undefined,
    job: place.job,
    chat: chat?.id,
    fix: chat !== undefined && chat.is.projectSlug === "maintenance" && chat.is.title.startsWith("Fix: "),
    face: place.blob ? { seed: place.blob, look: chat?.is.face ?? {} } : undefined,
  };
}

/**
 * Whether a run passes a filter and a project ("" any, NO_PROJECT none). The
 * words searched for are the host's to match (a run's steps too), so the
 * runs it sends are the ones that match.
 */
export function runShown(v: RunView, filter: RunFilter, project: string): boolean {
  return runPasses({ kind: v.kind, projectSlug: v.project?.slug }, v.run.status, filter, project);
}

const DAY = 86_400_000;

/** Midnight local, so "today" means the calendar day and not 24 hours. */
function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const DATE = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** "Today", "Yesterday", "Tuesday", then a date once the weekday repeats. */
export function dayLabel(ts: number, now: number = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(ts)) / DAY);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return WEEKDAY.format(ts);
  return DATE.format(ts);
}

/** Items by the day of their moment, newest first, the newest first within each day. */
export function byDay<T>(items: readonly T[], at: (item: T) => number, now: number = Date.now()): { day: string; views: T[] }[] {
  const days: { day: string; views: T[] }[] = [];
  for (const v of [...items].sort((a, b) => at(b) - at(a))) {
    const day = dayLabel(at(v), now);
    const last = days[days.length - 1];
    if (last?.day === day) last.views.push(v);
    else days.push({ day, views: [v] });
  }
  return days;
}

/**
 * What ran outside any run on one day, from one origin: the owner's own acts
 * on the dashboard, a yes carried out after its run had gone, KOS on its
 * own. One row a day and origin, so nothing in the audit goes unseen.
 */
export interface LooseView {
  id: string;
  origin: LooseOrigin;
  /** The day's bounds, local midnight to the next. */
  from: number;
  to: number;
  n: number;
  failed: number;
  last: number;
}

export const LOOSE_WORDS: Record<LooseOrigin, string> = {
  you: "You, from the dashboard",
  approval: "An approval, carried out",
  kos: "KOS's upkeep",
};

/** The quarter hours outside a run as one row a day and origin. */
export function looseViews(buckets: readonly LooseBucket[]): LooseView[] {
  const by = new Map<string, LooseView>();
  for (const b of buckets) {
    const from = startOfDay(b.at);
    const id = `loose:${from}:${b.origin}`;
    const had = by.get(id);
    if (had) by.set(id, { ...had, n: had.n + b.n, failed: had.failed + b.failed, last: Math.max(had.last, b.last) });
    else {
      const next = new Date(from);
      next.setDate(next.getDate() + 1);
      by.set(id, { id, origin: b.origin, from, to: next.getTime(), n: b.n, failed: b.failed, last: b.last });
    }
  }
  return [...by.values()];
}

/** Why these calls are no run's, in plain words. */
export const LOOSE_WHY: Record<LooseOrigin, string> = {
  you: "Done by you on the dashboard.",
  approval: "Approved by you; ran after its chat had finished.",
  kos: "Done by KOS outside any chat or schedule.",
};

/** Whether a day's calls outside a run pass a filter, a project and the words: they are no chat's, schedule's or project's, so in no project. */
export function looseShown(v: LooseView, filter: RunFilter, project: string, query: string): boolean {
  if ((project && project !== NO_PROJECT) || (filter !== "all" && filter !== "failed")) return false;
  if (filter === "failed" && v.failed === 0) return false;
  const words = query.trim().toLowerCase();
  return !words || `${LOOSE_WORDS[v.origin]} outside a run`.toLowerCase().includes(words);
}

/** Steps in words: "6 steps", "1 step", "6 steps, 1 failed". */
export function stepsWords(steps: number, failed = 0): string {
  const n = `${steps} ${steps === 1 ? "step" : "steps"}`;
  return failed > 0 ? `${n}, ${failed} failed` : n;
}

/** How many of a schedule's last runs in a row failed: 0 for one whose last run went. */
export function failingRuns(job: CronJob | undefined): number {
  const runs = job?.lastRuns ?? [];
  let n = 0;
  while (n < runs.length && stateOfRun(runs[n]!.status) === "failed") n += 1;
  return n;
}

const ordinal = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

/** The words for a schedule's failures in a row, the one count History and Schedules both say: "3rd failure in a row (different errors)". */
export function streakWords(job: CronJob | undefined): string | null {
  const n = failingRuns(job);
  if (n < 2) return null;
  const errors = new Set(job!.lastRuns!.slice(0, n).map((r) => errorWords(r.error ?? "")));
  return `${ordinal(n)} failure in a row${errors.size > 1 ? " (different errors)" : ""}`;
}

/**
 * A failed run's place among its schedule's failures: the count of its
 * failed runs in a row (a Run now counts), said on the latest of them only,
 * as the schedule's row says it.
 */
export function failStreak(run: Pick<RunRecord, "id" | "status">, job: CronJob | undefined): string | null {
  if (stateOfRun(run.status) !== "failed" || job?.lastRuns?.[0]?.id !== run.id) return null;
  return streakWords(job);
}

/** A moment inside a line of words, as every Runs list says one: "yesterday 6:00 PM", "Tue 8:00 AM", "8:00 AM". */
export function momentInLine(at: number, now: number = Date.now()): string {
  const words = momentWords(at, now);
  return /^(Today|Yesterday|Tomorrow)\b/.test(words) ? words[0]!.toLowerCase() + words.slice(1) : words;
}

/** Checks in a row with news before it is said: a script that always has some saves nothing. */
const ALWAYS_NEWS = 8;

/** How a schedule's check has gone: "Checked 11:59 AM, last news Dec 9". Null for a schedule with none. */
export function checkedWords({ check, checked }: Pick<CronJob, "check" | "checked">, now: number = Date.now()): string | null {
  if (!check || !checked?.lookedAt) return null;
  const { lookedAt, foundAt, inARow } = checked;
  if (inARow >= ALWAYS_NEWS) return `News ${inARow} times in a row`;
  if (foundAt === lookedAt) return `News ${momentInLine(lookedAt, now)}`;
  const day = foundAt && dayLabel(foundAt, now);
  return `Checked ${momentInLine(lookedAt, now)}, ${!foundAt ? "no news yet" : `last news ${day === "Today" ? momentInLine(foundAt, now) : day === "Yesterday" ? "yesterday" : day}`}`;
}

/** What went wrong, as words a list carries: the error read the way the owner reads one, and cut. */
export function errorLine(error: string | null | undefined, max = 400): string | null {
  return error ? capWords(errorWords(error), max) : null;
}
