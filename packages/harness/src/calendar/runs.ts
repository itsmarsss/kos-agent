import type { CronJob } from "../cron/types.js";
import type { RunRecord } from "../ops/runs.js";
import { scrubShapes } from "../secrets/shapes.js";
import type { CalendarItem, CalendarSource, Range, ReadOptions, RunState, SourceResult } from "./types.js";
import { isoInstant } from "./zone.js";

/**
 * Schedules on the calendar: each job's runs still to come, from the
 * scheduler, and the runs that happened, from the runs log, with how each
 * went. KOS's own upkeep (jobs named kos.*) is left out: it is KOS's
 * housekeeping, not the owner's day.
 */

/** The most upcoming runs one job shows in a range; a job that fires more often is listed in `truncated`. */
export const UPCOMING_PER_JOB = 100;
/** The most past runs a range shows. */
const PAST_MAX = 2000;
const ERROR_MAX = 200;

export interface RunsDeps {
  jobs: () => CronJob[];
  /** When a job fires next, soonest first, epoch ms: as many as asked for. */
  upcoming: (jobId: number, count: number) => number[];
  /** Cron runs started in a range, newest first, at most `limit`, without the refs named (KOS's own jobs). */
  runs: (from: number, to: number, limit: number, without: readonly string[]) => RunRecord[];
  now?: () => number;
}

/** A run's error as kos.status gives it: its first line, key- and card-shaped text masked, cut short. */
function errorLine(error: string): string {
  const first = error.split("\n").find((line) => line.trim())?.trim() ?? "unknown error";
  const line = scrubShapes(first).text;
  return line.length > ERROR_MAX ? `${line.slice(0, ERROR_MAX - 1)}…` : line;
}

function own(job: Pick<CronJob, "name">): boolean {
  return !job.name.startsWith("kos.");
}

export class RunsCalendar implements CalendarSource {
  readonly id = "cron" as const;

  constructor(private readonly deps: RunsDeps) {}

  read(range: Range, options: ReadOptions = {}): SourceResult {
    const now = (this.deps.now ?? Date.now)();
    const jobs = this.deps.jobs();
    const byId = new Map(jobs.map((j) => [j.id, j]));
    const reaches = (job: CronJob | undefined): boolean => !options.reach || options.reach.job(job);
    const items: CalendarItem[] = [];
    const truncated: number[] = [];

    // Newest first, so a busy range keeps its latest runs; KOS's own upkeep is left out by the query.
    const past = this.deps.runs(range.from, range.to, PAST_MAX, jobs.filter((j) => !own(j)).map((j) => String(j.id)));
    for (const run of past) {
      const jobId = Number(run.ref);
      const job = Number.isInteger(jobId) ? byId.get(jobId) : undefined;
      if (!reaches(job)) continue;
      items.push({
        id: `cron:run/${run.id}`,
        source: "cron",
        kind: "run",
        title: job?.name ?? `Schedule ${run.ref ?? "?"} (removed)`,
        start: isoInstant(run.startedAt),
        end: run.finishedAt !== null && run.finishedAt > run.startedAt ? isoInstant(run.finishedAt) : null,
        allDay: false,
        trust: "owner",
        editable: false,
        ...(Number.isInteger(jobId) ? { jobId } : {}),
        runId: run.id,
        state: run.status as RunState,
        ...(run.error ? { error: errorLine(run.error) } : {}),
      });
    }

    if (range.to > now) {
      for (const job of jobs) {
        if (!job.enabled || !own(job) || !reaches(job)) continue;
        const next = this.deps.upcoming(job.id, UPCOMING_PER_JOB);
        if (next.length === UPCOMING_PER_JOB && (next.at(-1) ?? 0) < range.to) truncated.push(job.id);
        for (const at of next) {
          if (at < range.from || at < now) continue;
          if (at >= range.to) break;
          items.push({
            id: `cron:${job.id}@${isoInstant(at)}`,
            source: "cron",
            kind: "run",
            title: job.name,
            start: isoInstant(at),
            end: null,
            allDay: false,
            trust: "owner",
            editable: false,
            jobId: job.id,
            state: "scheduled",
          });
        }
      }
    }
    return { items, status: { ok: true, ...(truncated.length ? { truncated } : {}), ...(past.length >= PAST_MAX ? { pastTruncated: true } : {}) } };
  }
}
