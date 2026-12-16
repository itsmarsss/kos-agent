import type { StatusTone } from "@kos/kit";
import { errorWords, stateOfRun, timeWords } from "@kos/shared";

import type { AgentInfo, CronJob } from "./api.js";

/**
 * How a blob is doing, read one way for every place that says it: its row's
 * chip, its pane's head, the Now line, the Last run fact, its page's bar.
 * Its last run is its schedule's newest run on record, so a run that failed
 * (which leaves the job's own last-run time unset) is still its last run.
 */

export interface LastRun {
  /** When it started; null when all that is known is how it went. */
  at: number | null;
  failed: boolean;
  error: string | null;
  durationMs: number | null;
}

export function lastRunOf(a: AgentInfo, job?: CronJob): LastRun | null {
  const run = job?.lastRuns?.[0];
  if (run) return { at: run.startedAt, failed: stateOfRun(run.status) === "failed", error: run.error, durationMs: run.durationMs ?? null };
  const outcome = a.job?.lastOutcome;
  const at = a.job?.lastRunAt ?? job?.lastRunAt ?? null;
  if (at === null && !outcome) return null;
  return { at, failed: Boolean(outcome && stateOfRun(outcome.status) === "failed"), error: outcome?.error ?? null, durationMs: null };
}

export type BlobState = "working" | "needs" | "failed" | "paused" | "idle";

export function blobStateOf(a: AgentInfo, last: LastRun | null, job?: CronJob): BlobState {
  const activity = a.thread?.activity;
  if (activity === "working" || job?.running) return "working";
  if (activity === "needs-you") return "needs";
  if (activity === "error" || last?.failed) return "failed";
  if (a.job && !a.job.enabled) return "paused";
  return "idle";
}

const CHIPS: Record<Exclude<BlobState, "idle">, { tone: StatusTone; word: string }> = {
  working: { tone: "working", word: "Working" },
  needs: { tone: "needs", word: "Needs you" },
  failed: { tone: "failed", word: "Failed" },
  paused: { tone: "off", word: "Paused" },
};

/** The chip a state draws; idle draws none. */
export function blobChip(state: BlobState): { tone: StatusTone; word: string } | null {
  return state === "idle" ? null : CHIPS[state];
}

/** The order a list shows them in: working, then waiting on the owner, then failed, then the rest. */
export const STATE_RANK: Record<BlobState, number> = { working: 0, needs: 1, failed: 2, idle: 3, paused: 3 };

/** A line of markdown as the words alone: no emphasis marks, no code ticks, no heading hashes. */
function plain(text: string): string {
  return text.replace(/[*_`]+/g, "").replace(/^#+\s*/gm, "").replace(/\s+/g, " ").trim();
}

/** One line on what it is up to, by the same state its chip says. */
export function nowLine(a: AgentInfo, state: BlobState, last: LastRun | null): string {
  const t = a.thread;
  if (state === "working") return "Working now…";
  if (state === "needs") return "Waiting on you";
  if (state === "failed") {
    if (t?.activity === "error") return `Its last turn failed${t.lastError ? `: ${errorWords(t.lastError)}` : ""}`;
    return `Its last run failed${last?.error ? `: ${errorWords(last.error)}` : ""}`;
  }
  // A reply over steps some of which failed says so first.
  if (t?.lastSaid) return `${a.job?.lastOutcome?.status === "partial" ? "With errors: " : ""}“${plain(t.lastSaid)}” · ${timeWords(t.updatedAt)}`;
  if (state === "paused") return "Its schedule is paused";
  return "Nothing said yet";
}

/** How long a run took, in a few words: "took 0.5 s", "took 2 min 4 s". */
export function tookWords(ms: number): string {
  if (ms < 60_000) return `took ${ms < 10_000 ? (Math.round(ms / 100) / 10).toString() : Math.round(ms / 1000).toString()} s`;
  const s = Math.round(ms / 1000);
  const rest = s % 60;
  return `took ${Math.floor(s / 60)} min${rest ? ` ${rest} s` : ""}`;
}
