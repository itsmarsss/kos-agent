import type { CronJob } from "../cron/types.js";
import type { RunRecord } from "../ops/runs.js";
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
/** The most past runs a range reads; past it the oldest day read is marked as more than counted. */
export const PAST_MAX = 50_000;
const ERROR_MAX = 200;
/** How long one job's upcoming runs are kept before the scheduler is asked again. */
const UPCOMING_KEEP_MS = 10 * 60_000;
/** Asked first, to see how often a job fires before asking for as many as a range needs. */
const PROBE = 64;
/** Outcomes worth seeing one by one even on a folded day. */
const NOTEWORTHY: ReadonlySet<RunState> = new Set(["error", "partial", "interrupted", "running"]);
/** Worst first: a folded day takes the first of these any of its runs has. */
const WORST: readonly RunState[] = ["error", "interrupted", "partial", "running", "ok", "skipped", "scheduled"];

export interface RunsDeps {
  jobs: () => CronJob[];
  /** When a job fires next, soonest first, epoch ms: as many as asked for. */
  upcoming: (jobId: number, count: number) => number[];
  /** Cron runs started in a range, newest first, at most `limit`, without the refs named (KOS's own jobs). */
  runs: (from: number, to: number, limit: number, without: readonly string[]) => RunRecord[];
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

/** One schedule's runs on one of the owner's days, counted. */
interface Day {
  ref: string;
  title: string;
  jobId?: number;
  day: string;
  states: Partial<Record<RunState, number>>;
  /** The first run still to come that day. */
  next?: number;
  /** More ran or will run that day than were read. */
  more?: true;
}

const total = (d: Day): number => Object.values(d.states).reduce((n, c) => n + (c ?? 0), 0);

export class RunsCalendar implements CalendarSource {
  readonly id = "cron" as const;
  /** Each job's upcoming runs as last asked; `all` when the scheduler had no more. */
  private readonly kept = new Map<number, { key: string; at: number; runs: number[]; all: boolean }>();

  constructor(private readonly deps: RunsDeps) {}

  read(range: Range, options: ReadOptions = {}): SourceResult {
    const now = (this.deps.now ?? Date.now)();
    const zone = this.deps.timezone();
    const dayOf = (at: number): string => formatDate(dateAt(at, zone));
    const jobs = this.deps.jobs();
    const byId = new Map(jobs.map((j) => [j.id, j]));
    const reaches = (job: CronJob | undefined): boolean => !options.reach || options.reach.job(job);
    const truncated: number[] = [];
    const days = new Map<string, Day>();
    const count = (ref: string, title: string, jobId: number | undefined, at: number, state: RunState): Day => {
      const day = dayOf(at);
      const key = `${ref}|${day}`;
      let d = days.get(key);
      if (!d) days.set(key, (d = { ref, title, ...(jobId !== undefined ? { jobId } : {}), day, states: {} }));
      d.states[state] = (d.states[state] ?? 0) + 1;
      return d;
    };

    // Newest first, so a range past the cap keeps its latest runs; KOS's own upkeep is left out by the query.
    const past = this.deps.runs(range.from, range.to, PAST_MAX, jobs.filter((j) => !own(j)).map((j) => String(j.id)));
    const ran: { run: RunRecord; title: string; jobId?: number; day: Day }[] = [];
    for (const run of past) {
      const jobId = Number(run.ref);
      const job = Number.isInteger(jobId) ? byId.get(jobId) : undefined;
      if (!reaches(job)) continue;
      const title = job?.name ?? `Schedule ${run.ref ?? "?"} (removed)`;
      const id = Number.isInteger(jobId) ? jobId : undefined;
      ran.push({ run, title, ...(id !== undefined ? { jobId: id } : {}), day: count(run.ref ?? "?", title, id, run.startedAt, run.status as RunState) });
    }
    // Past the cap, the oldest day read holds only its latest runs.
    const oldest = past.length >= PAST_MAX ? dayOf(past.at(-1)!.startedAt) : undefined;
    for (const r of ran) if (r.day.day === oldest) r.day.more = true;

    const toCome: { job: CronJob; at: number; day: Day }[] = [];
    if (range.to > now) {
      for (const job of jobs) {
        if (!job.enabled || !own(job) || !reaches(job)) continue;
        const { runs, cut } = this.upcoming(job, range.to, now);
        if (cut) truncated.push(job.id);
        let last: Day | undefined;
        for (const at of runs) {
          if (at < range.from || at < now) continue;
          if (at >= range.to) break;
          last = count(String(job.id), job.name, job.id, at, "scheduled");
          last.next ??= at;
          toCome.push({ job, at, day: last });
        }
        // The scheduler was asked no further: the last day counted may hold more.
        if (cut && last) last.more = true;
      }
    }

    const folded = (d: Day): boolean => total(d) > FOLD_AT || d.more === true;
    const items: CalendarItem[] = [];
    for (const d of days.values()) if (folded(d)) items.push(foldItem(d, zone));
    for (const { run, title, jobId, day } of ran) {
      if (folded(day) && !NOTEWORTHY.has(run.status as RunState)) continue;
      items.push({
        id: `cron:run/${run.id}`,
        source: "cron",
        kind: "run",
        title,
        start: isoInstant(run.startedAt),
        end: run.finishedAt !== null && run.finishedAt > run.startedAt ? isoInstant(run.finishedAt) : null,
        allDay: false,
        trust: "owner",
        editable: false,
        ...(jobId !== undefined ? { jobId } : {}),
        runId: run.id,
        state: run.status as RunState,
        ...(run.error ? { error: errorLine(run.error) } : {}),
      });
    }
    for (const { job, at, day } of toCome) {
      if (folded(day)) continue;
      items.push({ id: `cron:${job.id}@${isoInstant(at)}`, source: "cron", kind: "run", title: job.name, start: isoInstant(at), end: null, allDay: false, trust: "owner", editable: false, jobId: job.id, state: "scheduled" });
    }
    return { items, status: { ok: true, ...(truncated.length ? { truncated } : {}), ...(past.length >= PAST_MAX ? { pastTruncated: true } : {}) } };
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
    state: WORST.find((s) => d.states[s]) ?? "scheduled",
    tally: { total: total(d), states: d.states, ...(d.more ? { more: true as const } : {}) },
    ...(d.next !== undefined ? { nextRun: isoInstant(d.next) } : {}),
  };
}
