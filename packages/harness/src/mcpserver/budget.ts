import { addDays, dateAt, startOfDate } from "../calendar/zone.js";
import type { Caller } from "../memory/callers.js";
import { sumSpend, type Rates, type SpendStore } from "../ops/spend.js";
import { ownerZone } from "../ops/spendwindow.js";
import type { CallerLedger } from "./ledger.js";

/**
 * A caller's daily budget: so many turns and so many dollars, whichever is
 * reached first, counted over the owner's own day. Inside it a job starts
 * unasked; past it, starting one or saying more in one waits for the owner.
 *
 * A turn is anything of the caller's that sets the model going: a job
 * started, more said in a job, a run of a schedule it made, a repair of
 * one. Counting turns is what bounds a caller whose model has no price:
 * the dollars are what its chats cost today as Usage prices them
 * (ops/spend.ts), and a call with no price adds nothing to them.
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
  rates: Rates;
  timezone: string | undefined;
  now?: number;
}

/** A caller with no grant (revoked, or its grant taken away) has no budget: everything of its is past it. */
export function budgetUse(caller: Pick<Caller, "id" | "grant">, deps: BudgetDeps): BudgetUse {
  const now = deps.now ?? Date.now();
  const zone = ownerZone(deps.timezone);
  const today = dateAt(now, zone);
  const since = startOfDate(today, zone);
  const until = startOfDate(addDays(today, 1), zone);
  const turns = deps.ledger.turns(caller.id, since, until);
  const usd = turns.chats.reduce((sum, chat) => sum + (sumSpend(deps.spend.slices(since, until, { in: chat }), deps.rates).cost ?? 0), 0);
  const dailyJobs = caller.grant?.dailyJobs ?? 0;
  const dailyUsd = caller.grant?.dailyUsd ?? 0;
  const over = turns.count >= dailyJobs ? `${turns.count} of ${dailyJobs} jobs today` : usd >= dailyUsd ? `$${usd.toFixed(2)} of $${dailyUsd.toFixed(2)} today` : undefined;
  return { jobs: turns.count, usd: Math.round(usd * 10000) / 10000, dailyJobs, dailyUsd, resetsAt: until, ...(over ? { over } : {}) };
}
