import type { CronJob } from "../cron/types.js";
import type { RunRecord, RunTallyRow, RunWindow } from "../ops/runs.js";
import { scrubShapes } from "../secrets/shapes.js";
import { runDetail } from "./detail.js";
import type { CalendarItem, CalendarSource, ItemDetail, Range, ReadOptions, RunState, SourceResult } from "./types.js";
import { addDays, dateAt, formatDate, isoInstant, parseDate, startOfDate } from "./zone.js";

/**
 * Schedules on the calendar: each job's runs still to come, from the
 * scheduler, and the runs that happened, from the runs log, with how each
 * went. KOS's own upkeep (jobs named kos.*) is left out: it is KOS's
 * housekeeping, not the owner's day.
 *
 * A schedule with more than `FOLD_AT` runs on one of the owner's days is
 * sent as one all-day item for that day, its runs counted by outcome
 * (`tally`), rather than run by run: an hourly job would otherwise be most
 * of the calendar, and the counts stay true however many there are. A run
 * of such a day that failed, partly failed, was cut off or is running is
 * still sent on its own as well.
 */

/** More runs than this of one schedule on one day, and that day is sent as one counted item. */
export const FOLD_AT = 3;
/** The most upcoming runs one job is counted to in a range; a job that fires more often is listed in `truncated`. */
export const UPCOMING_MAX = 10_000;
/** The most past runs a range lists one by one (each read: the noteworthy, and the quiet days' runs); past runs are counted whatever their number. */
export const LIST_MAX = 2000;
const ERROR_MAX = 200;
/** How long one job's upcoming runs are kept before the scheduler is asked again. */
const UPCOMING_KEEP_MS = 10 * 60_000;
/** Asked first, to see how often a job fires before asking for as many as a range needs. */
const PROBE = 64;
/** Outcomes worth seeing one by one even on a folded day. */
const NOTEWORTHY: readonly RunState[] = ["error", "partial", "interrupted", "running"];
/** Worst first: a folded day takes the first of these any of its runs has. */
const WORST: readonly RunState[] = ["error", "interrupted", "partial", "running", "ok", "skipped", "scheduled"];

export interface RunsDeps {
  jobs: () => CronJob[];
  /** When a job fires next, soonest first, epoch ms: as many as asked for. */
  upcoming: (jobId: number, count: number) => number[];
  /** Cron runs started in a range counted by ref, outcome and quarter hour, without the refs named (KOS's own jobs). */
  tally: (from: number, to: number, without: readonly string[]) => RunTallyRow[];
  /** Cron runs in a range with one of the outcomes named, newest first, at most `limit`, without the refs named. */
  withStatus: (from: number, to: number, statuses: readonly string[], limit: number, without: readonly string[]) => RunRecord[];
  /** Cron runs in any of the windows, newest first, at most `limit`. */
  inWindows: (windows: readonly RunWindow[], limit: number) => RunRecord[];
  /** The owner's zone: a day is theirs. */
  timezone: () => string;
  /** One run by its id, and a job's finished runs newest first: an item's detail. */
  run: (runId: number) => RunRecord | undefined;
  recent: (jobId: number, limit: number) => RunRecord[];
  now?: () => number;
}

/** A run's error as kos.status gives it: its first line, key- and card-shaped text masked, cut short. */
export function errorLine(error: string): string {
  const first = error.split("\n").find((line) => line.trim())?.trim() ?? "unknown error";
  const line = scrubShapes(first).text;
  return line.length > ERROR_MAX ? `${line.slice(0, ERROR_MAX - 1)}…` : line;
}

export function own(job: Pick<CronJob, "name">): boolean {
  return !job.name.startsWith("kos.");
}

/** Whose work a job's runs are: the blob whose schedule it is, and its project. */
export function jobWork(job: Pick<CronJob, "agent" | "projectSlug"> | undefined): Pick<CalendarItem, "blob" | "project"> {
  return { ...(job?.agent ? { blob: job.agent } : {}), ...(job?.projectSlug ? { project: job.projectSlug } : {}) };
}

/** One schedule's runs on one of the owner's days, counted. */
interface Day {
  ref: string;
  title: string;
  jobId?: number;
  work: Pick<CalendarItem, "blob" | "project">;
  day: string;
  states: Partial<Record<RunState, number>>;
  nothingNew: number;
  /** The first run still to come that day. */
  next?: number;
  /** More will run that day than were counted. */
  more?: true;
}

const total = (d: Day): number => Object.values(d.states).reduce((n, c) => n + (c ?? 0), 0);

export class RunsCalendar implements CalendarSource {
  readonly id = "cron" as const;
  /** Each job's upcoming runs as last asked; `all` when the scheduler had no more. */
  private readonly kept = new Map<number, { key: string; at: number; runs: number[]; all: boolean }>();

  constructor(private readonly deps: RunsDeps) {}

  /**
   * Whole days are counted, whatever hour the range starts or ends at, so a
   * day is folded (and its id the same) on Home's read as on the page's.
   */
  read(range: Range, options: ReadOptions = {}): SourceResult {
    const now = (this.deps.now ?? Date.now)();
    const zone = this.deps.timezone();
    const dayOf = (at: number): string => formatDate(dateAt(at, zone));
    const days = { from: startOfDate(dateAt(range.from, zone), zone), to: startOfDate(addDays(dateAt(range.to - 1, zone), 1), zone) };
    const jobs = this.deps.jobs();
    const byId = new Map(jobs.map((j) => [j.id, j]));
    for (const id of this.kept.keys()) if (!byId.has(id)) this.kept.delete(id);
    const without = jobs.filter((j) => !own(j)).map((j) => String(j.id));
    const reaches = (job: CronJob | undefined): boolean => !options.reach || options.reach.job(job);
    const named = (ref: string | null): { job?: CronJob; title: string; jobId?: number } | undefined => {
      const jobId = Number(ref);
      const job = Number.isInteger(jobId) ? byId.get(jobId) : undefined;
      if (!reaches(job)) return undefined;
      return { ...(job ? { job } : {}), title: job?.name ?? `Schedule ${ref ?? "?"} (removed)`, ...(Number.isInteger(jobId) ? { jobId } : {}) };
    };
    const truncated: number[] = [];
    const counted = new Map<string, Day>();
    const count = (ref: string, title: string, job: CronJob | undefined, jobId: number | undefined, at: number, state: RunState, n = 1): Day => {
      const day = dayOf(at);
      const key = `${ref}|${day}`;
      let d = counted.get(key);
      if (!d) counted.set(key, (d = { ref, title, ...(jobId !== undefined ? { jobId } : {}), work: jobWork(job), day, states: {}, nothingNew: 0 }));
      d.states[state] = (d.states[state] ?? 0) + n;
      return d;
    };

    // Every past run of the whole days, counted where it is kept: no row is read to count it.
    for (const row of this.deps.tally(days.from, days.to, without)) {
      const who = named(row.ref);
      if (who) count(row.ref ?? "?", who.title, who.job, who.jobId, row.at, row.status as RunState, row.n).nothingNew += row.nothingNew;
    }

    const toCome: { job: CronJob; at: number; day: Day }[] = [];
    if (days.to > now) {
      for (const job of jobs) {
        if (!job.enabled || !own(job) || !reaches(job)) continue;
        const { runs, cut } = this.upcoming(job, days.to, now);
        if (cut) truncated.push(job.id);
        let last: Day | undefined;
        for (const at of runs) {
          if (at < days.from || at < now) continue;
          if (at >= days.to) break;
          last = count(String(job.id), job.name, job, job.id, at, "scheduled");
          last.next ??= at;
          toCome.push({ job, at, day: last });
        }
        // The scheduler was asked no further: the last day counted may hold more.
        if (cut && last) last.more = true;
      }
    }

    const folded = (d: Day): boolean => total(d) > FOLD_AT || d.more === true;
    const items: CalendarItem[] = [];
    for (const d of counted.values()) if (folded(d)) items.push(foldItem(d, zone));

    // Listed one by one: what failed or runs, whatever the day, and every run of a day that is not busy.
    const quietDays: RunWindow[] = [];
    for (const d of counted.values()) {
      if (folded(d) || !(d.states.ok || d.states.skipped)) continue;
      const start = startOfDate(parseDate(d.day)!, zone);
      const end = startOfDate(addDays(parseDate(d.day)!, 1), zone);
      quietDays.push({ ref: d.ref, from: Math.max(start, range.from), to: Math.min(end, range.to) });
    }
    const noteworthy = this.deps.withStatus(range.from, range.to, NOTEWORTHY, LIST_MAX, without);
    const quiet = this.deps.inWindows(quietDays, LIST_MAX);
    const seen = new Set<number>();
    for (const run of [...noteworthy, ...quiet]) {
      if (seen.has(run.id) || run.startedAt < range.from || run.startedAt >= range.to) continue;
      seen.add(run.id);
      const who = named(run.ref);
      if (!who) continue;
      items.push({
        id: `cron:run/${run.id}`,
        source: "cron",
        kind: "run",
        title: who.title,
        start: isoInstant(run.startedAt),
        end: run.finishedAt !== null && run.finishedAt > run.startedAt ? isoInstant(run.finishedAt) : null,
        allDay: false,
        trust: "owner",
        editable: false,
        ...(who.jobId !== undefined ? { jobId: who.jobId } : {}),
        ...jobWork(who.job),
        runId: run.id,
        state: run.status as RunState,
        ...(run.error ? { error: errorLine(run.error) } : {}),
      });
    }
    for (const { job, at, day } of toCome) {
      if (folded(day) || at < range.from || at >= range.to) continue;
      items.push({ id: `cron:${job.id}@${isoInstant(at)}`, source: "cron", kind: "run", title: job.name, start: isoInstant(at), end: null, allDay: false, trust: "owner", editable: false, jobId: job.id, ...jobWork(job), state: "scheduled" });
    }
    const listedAll = noteworthy.length < LIST_MAX && quiet.length < LIST_MAX;
    return { items, status: { ok: true, ...(truncated.length ? { truncated } : {}), ...(listedAll ? {} : { pastTruncated: true }) } };
  }

  /** A `cron:` item's schedule and run in full (detail.ts). */
  detail(id: string): ItemDetail | undefined {
    return runDetail(this.deps, id);
  }

  /**
   * A job's runs from now to `until`, as many as that takes up to the cap:
   * a few first, to see how often it fires, then enough for the range. Kept
   * a while per job, so a calendar read again each minute does not walk an
   * hourly schedule through a year each time.
   */
  private upcoming(job: CronJob, until: number, now: number): { runs: number[]; cut: boolean } {
    const key = `${job.schedule}|${job.updatedAt}`;
    let kept = this.kept.get(job.id);
    if (!kept || kept.key !== key || now - kept.at >= UPCOMING_KEEP_MS || (!kept.all && (kept.runs.at(-1) ?? 0) < until)) {
      let asked = PROBE;
      let runs = this.deps.upcoming(job.id, asked);
      const probed = runs.at(-1);
      if (runs.length === asked && probed !== undefined && probed < until && probed > now) {
        asked = Math.min(UPCOMING_MAX, Math.ceil((PROBE * (until - now)) / (probed - now)) + PROBE);
        runs = this.deps.upcoming(job.id, asked);
      }
      kept = { key, at: now, runs, all: runs.length < asked };
      this.kept.set(job.id, kept);
    }
    return { runs: kept.runs, cut: !kept.all && (kept.runs.at(-1) ?? 0) < until };
  }
}

/** A schedule's day of runs as one all-day item, counted by outcome. */
function foldItem(d: Day, zone: string): CalendarItem {
  const date = parseDate(d.day)!;
  const after = addDays(date, 1);
  return {
    id: `cron:day/${d.ref}@${d.day}`,
    source: "cron",
    kind: "run",
    title: d.title,
    start: isoInstant(startOfDate(date, zone)),
    end: isoInstant(startOfDate(after, zone)),
    allDay: true,
    date: d.day,
    endDate: formatDate(after),
    trust: "owner",
    editable: false,
    ...(d.jobId !== undefined ? { jobId: d.jobId } : {}),
    ...d.work,
    state: WORST.find((s) => d.states[s]) ?? "scheduled",
    tally: { total: total(d), states: d.states, ...(d.nothingNew ? { nothingNew: d.nothingNew } : {}), ...(d.more ? { more: true as const } : {}) },
    ...(d.next !== undefined ? { nextRun: isoInstant(d.next) } : {}),
  };
}
