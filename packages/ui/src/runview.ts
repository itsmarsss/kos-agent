import { errorWords, kindWord, STATE_WORDS, stateOfRun, type State } from "@kos/shared";

import type { Conversation, CronJob, FaceLook, LooseBucket, LooseOrigin, Project, TimelineRun } from "./api.js";
import { capWords } from "./blobstate.js";
import { jobTitle } from "./schedulewords.js";

/**
 * A run as every place on the Runs pages reads it: what kind of work it was
 * (a chat's reply, a schedule's run, a blob's, KOS's own upkeep), its name in
 * the owner's words, its project, and one state. The row, its pane and the
 * page's counts all read this one view, so they never disagree.
 */

export type RunKind = "chat" | "schedule" | "blob" | "upkeep";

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

/** KOS's own work after a turn and on its own, in words. */
const UPKEEP_WORDS: Readonly<Record<string, string>> = {
  heartbeat: "Looked around",
  "memory.events": "Logged the turn",
  "memory.facts": "Noted claims from the turn",
  "memory.extract": "Read the turn for memory",
  "memory.backfill": "Read older chats for memory",
};

/** A run's kind as a word, for the Inspector and the home page: a chat's reply, a schedule's run, KOS's own work on memory. */
export function runKind(kind: string): string {
  if (kind === "chat") return "Chat";
  if (kind === "heartbeat") return "Check";
  if (kind.startsWith("memory.")) return "Memory";
  return kindWord(kind);
}

/** The kind as a row's meta says it. */
export const KIND_WORDS: Record<RunKind, string> = {
  chat: "Chat reply",
  schedule: "Schedule",
  blob: "Blob",
  upkeep: "KOS's upkeep",
};

const blobName = (c: Conversation | undefined): string | undefined => c?.role ?? c?.blob ?? undefined;

export function viewOfRun(run: TimelineRun, ctx: RunContext): RunView {
  const state = stateOfRun(run.status);
  // The chat its words are in: its own, or for a schedule's run the turn it held.
  const chatOf = (id: string | null | undefined): string | undefined => (id && ctx.chats.has(id) ? id : undefined);
  if (run.kind === "cron") {
    const job = run.ref ? ctx.crons.get(run.ref) : undefined;
    const chat = chatOf(run.inner.find((r) => r.kind === "chat")?.ref) ?? chatOf(job?.conversationId);
    const blob = job?.name.startsWith("blob.") ? job.name.slice(5) : undefined;
    const kind: RunKind = job?.name.startsWith("kos.") ? "upkeep" : blob ? "blob" : "schedule";
    const thread = chat ? ctx.chats.get(chat) : undefined;
    return {
      run,
      kind,
      name: job ? jobTitle(job.name) : "A schedule since removed",
      state,
      project: job?.projectSlug ? ctx.projects.get(job.projectSlug) : undefined,
      job,
      chat,
      face: blob ? { seed: blob, look: thread?.face ?? {} } : undefined,
    };
  }
  if (run.kind === "chat") {
    const conv = run.ref ? ctx.chats.get(run.ref) : undefined;
    const job = run.ref?.startsWith("cron:") ? ctx.crons.get(run.ref.slice(5)) : undefined;
    const slug = conv?.projectSlug ?? (run.ref?.startsWith("project:") ? run.ref.slice(8) : undefined);
    const project = slug ? ctx.projects.get(slug) : undefined;
    const blob = blobName(conv);
    const kind: RunKind = run.ref?.startsWith("heartbeat:") ? "upkeep" : blob ? "blob" : job ? "schedule" : "chat";
    const name = job
      ? jobTitle(job.name)
      : kind === "upkeep"
        ? UPKEEP_WORDS.heartbeat!
        : conv
          ? conv.kind === "orchestrator"
            ? "KOS"
            : conv.title || "Untitled chat"
          : run.ref?.startsWith("project:")
            ? (project?.name ?? "A project's chat")
            : "An archived or deleted chat";
    return { run, kind, name, state, project, job, chat: chatOf(run.ref), face: blob ? { seed: blob, look: conv?.face ?? {} } : undefined };
  }
  return { run, kind: "upkeep", name: UPKEEP_WORDS[run.kind] ?? kindWord(run.kind), state, project: undefined, job: undefined, chat: undefined, face: undefined };
}

export type RunFilter = "all" | "chats" | "schedules" | "blobs" | "failed";

/** Whether a run passes a filter, a project ("" for any) and the words searched for. */
export function runShown(v: RunView, filter: RunFilter, project: string, query: string): boolean {
  if (project && v.project?.slug !== project) return false;
  if (filter === "chats" && v.kind !== "chat") return false;
  if (filter === "schedules" && v.kind !== "schedule") return false;
  if (filter === "blobs" && v.kind !== "blob") return false;
  if (filter === "failed" && v.state !== "failed") return false;
  const words = query.trim().toLowerCase();
  if (!words) return true;
  return [v.name, KIND_WORDS[v.kind], v.project?.name ?? "", v.run.error ? errorWords(v.run.error) : "", STATE_WORDS[v.state].word].join(" ").toLowerCase().includes(words);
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

/** Whether a day's calls outside a run pass a filter, a project and the words: they are no chat's, schedule's or project's. */
export function looseShown(v: LooseView, filter: RunFilter, project: string, query: string): boolean {
  if (project || (filter !== "all" && filter !== "failed")) return false;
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

/** A schedule failing runs in a row, and since when: "2 runs in a row, since yesterday". */
export function failStreak(job: CronJob | undefined, now: number = Date.now()): string | null {
  const n = failingRuns(job);
  if (n < 2) return null;
  const day = dayLabel(job!.lastRuns![n - 1]!.startedAt, now);
  return `${n} runs in a row, since ${day === "Today" || day === "Yesterday" ? day.toLowerCase() : day}`;
}

/** What went wrong, as words a list carries: the error read the way the owner reads one, and cut. */
export function errorLine(error: string | null | undefined, max = 400): string | null {
  return error ? capWords(errorWords(error), max) : null;
}
