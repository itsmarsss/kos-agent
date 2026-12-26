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
 * the dollars are what its work cost today as Usage prices it
 * (ops/spend.ts), by when each call was paid for and not by when its turn
 * began, and a call with no price adds nothing to them.
 *
 * A turn holds a share of what is left before it starts, and may spend no
 * more than that (`turnShare`), so turns side by side cannot each spend the
 * same dollars.
 */

export interface BudgetUse {
  jobs: number;
  usd: number;
  /** Held by turns under way, whose cost is not known yet. */
  heldUsd: number;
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

const rounded = (usd: number): number => Math.round(usd * 10000) / 10000;

/** A caller with no grant (revoked, or its grant taken away) has no budget: everything of its is past it. */
export function budgetUse(caller: Pick<Caller, "id" | "grant">, deps: BudgetDeps): BudgetUse {
  const now = deps.now ?? Date.now();
  const zone = ownerZone(deps.timezone);
  const today = dateAt(now, zone);
  const since = startOfDate(today, zone);
  const until = startOfDate(addDays(today, 1), zone);
  const jobs = deps.ledger.turns(caller.id, since, until);
  const usd = rounded(sumSpend(deps.spend.slices(since, until, { caller: caller.id }), deps.rates).cost ?? 0);
  const heldUsd = rounded(deps.ledger.heldBy(caller.id));
  const dailyJobs = caller.grant?.dailyJobs ?? 0;
  const dailyUsd = caller.grant?.dailyUsd ?? 0;
  const over =
    jobs >= dailyJobs
      ? `${jobs} of ${dailyJobs} jobs today`
      : usd + heldUsd >= dailyUsd
        ? `$${usd.toFixed(2)} of $${dailyUsd.toFixed(2)} today${heldUsd > 0 ? `, and $${heldUsd.toFixed(2)} held for work under way` : ""}`
        : undefined;
  return { jobs, usd, heldUsd, dailyJobs, dailyUsd, resetsAt: until, ...(over ? { over } : {}) };
}

/** What the owner's yes to an ask of a caller's opens beside the call itself, for its card (Kernel.letPast); undefined for a caller given no dollars. */
export function yesPast(dailyUsd: number): string | undefined {
  return dailyUsd > 0 ? `If its $${dailyUsd} a day is spent, a yes lets this chat go on for up to $${dailyUsd} more today` : undefined;
}

/** Below this, what is left goes to one turn whole: half of a few cents is a turn that cannot finish. */
const SMALL_USD = 0.25;

/** What one turn may spend: half of what is left and not held by another, so the shares of any number of turns side by side never pass the day. */
export function turnShare(budget: BudgetUse): number {
  const left = Math.max(0, budget.dailyUsd - budget.usd - budget.heldUsd);
  return Math.max(left / 2, Math.min(left, SMALL_USD));
}
