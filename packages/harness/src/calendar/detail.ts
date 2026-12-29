import { NOTHING_NEW } from "@kos/shared";

import type { CronJob } from "../cron/types.js";
import type { RunRecord } from "../ops/runs.js";
import { scrubShapes } from "../secrets/shapes.js";
import { own } from "./runs.js";
import type { RunDetail, RunState, ScheduleDetail } from "./types.js";
import { isoInstant } from "./zone.js";

/**
 * A schedule's run in full, for an item's detail: what the schedule is and
 * does, how its last runs went and when it runs next, and a past run's own
 * record. Every word is KOS's or the owner's (a job's name and prompt),
 * key-shaped text masked; a run's error is cut to its first lines.
 */

const ABOUT_MAX = 140;
const INSTRUCTIONS_MAX = 4000;
const ERROR_LINES = 4;
const ERROR_MAX = 600;
const RECENT = 5;

export interface RunDetailDeps {
  jobs: () => CronJob[];
  upcoming: (jobId: number, count: number) => number[];
  run: (runId: number) => RunRecord | undefined;
  /** A job's finished runs, newest first. */
  recent: (jobId: number, limit: number) => RunRecord[];
  now?: () => number;
}

/** What a schedule does, in a line: its prompt's first sentence, or the tools its actions call; key-shaped text masked. */
export function aboutOf(job: Pick<CronJob, "type" | "prompt" | "actions">): string {
  const text = job.type === "self_prompt" ? (job.prompt ?? "") : `Calls ${(job.actions ?? []).map((a) => a.tool).join(", ") || "nothing"}`;
  const line = scrubShapes(text.replace(/\s+/g, " ").trim()).text;
  const first = /^.*?[.!?](?=\s|$)/.exec(line)?.[0] ?? line;
  return first.length > ABOUT_MAX ? `${first.slice(0, ABOUT_MAX - 1).trimEnd()}…` : first;
}

/** A self-prompt job's whole prompt, its lines kept, key-shaped text masked, cut long; none for an actions job. */
export function instructionsOf(job: Pick<CronJob, "type" | "prompt">): string | null {
  if (job.type !== "self_prompt" || !job.prompt?.trim()) return null;
  const text = scrubShapes(job.prompt.trim()).text;
  return text.length > INSTRUCTIONS_MAX ? `${text.slice(0, INSTRUCTIONS_MAX - 1)}…` : text;
}

function errorLines(error: string): string {
  const lines = error.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim()).slice(0, ERROR_LINES);
  const text = scrubShapes(lines.join("\n")).text;
  return text.length > ERROR_MAX ? `${text.slice(0, ERROR_MAX - 1)}…` : text;
}

/** The schedule and, for a past run, the run a `cron:` item id names; undefined for one KOS does not have (or its own upkeep). */
export function runDetail(deps: RunDetailDeps, id: string): { schedule?: ScheduleDetail; run?: RunDetail } | undefined {
  const now = (deps.now ?? Date.now)();
  let jobId: number | undefined;
  let record: RunRecord | undefined;
  const past = /^cron:run\/(\d+)$/.exec(id);
  if (past) {
    record = deps.run(Number(past[1]));
    if (!record || record.kind !== "cron") return undefined;
    jobId = Number(record.ref);
  } else {
    const named = /^cron:(?:day\/)?(\d+)@/.exec(id);
    if (!named) return undefined;
    jobId = Number(named[1]);
  }
  const job = deps.jobs().find((j) => j.id === jobId);
  if (job && !own(job)) return undefined;
  const run: RunDetail | undefined = record && {
    runId: record.id,
    state: record.status as RunState,
    start: isoInstant(record.startedAt),
    end: record.finishedAt !== null ? isoInstant(record.finishedAt) : null,
    durationMs: record.durationMs,
    ...(record.error ? { error: errorLines(record.error) } : {}),
  };
  if (!job) return run ? { run } : undefined;
  const next = job.enabled ? deps.upcoming(job.id, 1).find((at) => at > now) : undefined;
  const schedule: ScheduleDetail = {
    id: job.id,
    name: job.name,
    schedule: job.schedule,
    enabled: job.enabled,
    type: job.type,
    project: job.projectSlug,
    blob: job.agent,
    about: aboutOf(job),
    instructions: instructionsOf(job),
    nextRun: next !== undefined ? isoInstant(next) : null,
    recent: deps.recent(job.id, RECENT).map((r) => ({
      runId: r.id,
      state: r.status as RunState,
      start: isoInstant(r.startedAt),
      durationMs: r.durationMs,
      // The one error a mark is told apart by; the rest are read on the run.
      ...(r.error === NOTHING_NEW ? { error: r.error } : {}),
    })),
  };
  return { schedule, ...(run ? { run } : {}) };
}
