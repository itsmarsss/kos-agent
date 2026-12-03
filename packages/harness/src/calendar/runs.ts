import type { CronJob } from "../cron/types.js";
import type { RunRecord } from "../ops/runs.js";
import { scrubShapes } from "../secrets/shapes.js";
import type { CalendarItem, CalendarSource, Range, RunState, SourceResult } from "./types.js";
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
  /** Cron runs started in a range, oldest first. */
  runs: (from: number, to: number, limit: number) => RunRecord[];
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

  read(range: Range): SourceResult {
    const now = (this.deps.now ?? Date.now)();
    const jobs = this.deps.jobs();
    const byId = new Map(jobs.map((j) => [j.id, j]));
    const items: CalendarItem[] = [];
    const truncated: number[] = [];

    for (const run of this.deps.runs(range.from, range.to, PAST_MAX)) {
      const jobId = Number(run.ref);
      const job = Number.isInteger(jobId) ? byId.get(jobId) : undefined;
      if (job && !own(job)) continue;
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
        if (!job.enabled || !own(job)) continue;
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
    return { items, status: { ok: true, ...(truncated.length ? { truncated } : {}) } };
  }
}
