import { addDays, dateAt, startOfDate } from "../calendar/zone.js";
import type { Caller } from "../memory/callers.js";
import type { RunsLog } from "../ops/runs.js";
import { sumSpend, type Rates, type SpendStore } from "../ops/spend.js";
import { ownerZone } from "../ops/spendwindow.js";
import type { CallerLedger } from "./ledger.js";

/**
 * A caller's daily budget: so many jobs and so many dollars, whichever is
 * reached first, counted over the owner's own day. Inside it a job starts
 * unasked; past it, starting one waits for the owner.
 *
 * Jobs are the ones it started today, and today's runs of schedules it
 * made. Dollars are what its jobs' chats cost today, as Usage prices them
 * (ops/spend.ts): a call with no price counts toward the jobs, never the
 * dollars.
 */

export interface BudgetUse {
  jobs: number;
  usd: number;
  dailyJobs: number;
  dailyUsd: number;
  /** When the day's count starts again, epoch ms. */
  resetsAt: number;
  /** Why the budget is spent, in words; absent while there is room. */
  over?: string;
}

export interface BudgetDeps {
  ledger: CallerLedger;
  spend: SpendStore;
  runs: RunsLog;
  rates: Rates;
  timezone: string | undefined;
  now?: number;
}

/** The thread a schedule's runs are kept in is named for its job (kernel/session.ts). */
const SCHEDULE_THREAD = /^cron:(\d+)$/;
/** More runs of one schedule in a day than any budget allows: enough to know it is spent. */
const RUNS_READ = 1001;

/** The schedule a job's chat belongs to, when the job is a schedule a caller made. */
export function scheduleOf(conversationId: string): number | undefined {
  const id = SCHEDULE_THREAD.exec(conversationId)?.[1];
  return id === undefined ? undefined : Number(id);
}

export function budgetUse(caller: Pick<Caller, "id" | "grant">, deps: BudgetDeps): BudgetUse {
  const now = deps.now ?? Date.now();
  const zone = ownerZone(deps.timezone);
  const today = dateAt(now, zone);
  const since = startOfDate(today, zone);
  const until = startOfDate(addDays(today, 1), zone);
  let jobs = 0;
  let usd = 0;
  for (const job of deps.ledger.jobsOf(caller.id)) {
    const schedule = scheduleOf(job.conversationId);
    if (schedule !== undefined) jobs += deps.runs.finishedFor("cron", String(schedule), RUNS_READ, since).filter((r) => r.status !== "skipped").length;
    else if (job.startedAt >= since && job.startedAt < until) jobs += 1;
    usd += sumSpend(deps.spend.slices(since, until, { in: job.conversationId }), deps.rates).cost ?? 0;
  }
  const dailyJobs = caller.grant?.dailyJobs ?? 0;
  const dailyUsd = caller.grant?.dailyUsd ?? 0;
  const over = jobs >= dailyJobs ? `${jobs} of ${dailyJobs} jobs today` : usd >= dailyUsd ? `$${usd.toFixed(2)} of $${dailyUsd.toFixed(2)} today` : undefined;
  return { jobs, usd: Math.round(usd * 10000) / 10000, dailyJobs, dailyUsd, resetsAt: until, ...(over ? { over } : {}) };
}
