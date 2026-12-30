import { StatusPill, When } from "@kos/kit";
import { errorWords, formatDuration, NOTHING_NEW, stateOfRun } from "@kos/shared";
import type { ReactElement } from "react";

import type { CronJob, JobSpend, RunRecord } from "./api.js";
import { LeaveButton } from "./DraftDrawer.js";
import { money, tokens } from "./usage.js";

/** How a schedule's runs went and what they cost, as its sheet says it. */

/**
 * What a job's runs have cost, in one line: over its life, per run, and
 * the last run on its own, priced call by call as Usage prices them. A job that runs a script makes no model call,
 * and the line says so: that is the saving over a job that thinks.
 */
export function spendWords(spend: JobSpend, thinks = false): string {
  const runs = `${spend.runs} run${spend.runs === 1 ? "" : "s"}`;
  // A job that asks KOS thinks on every run: none on record is a gap in the record, not a saving.
  if (spend.calls === 0) return thinks ? `${runs}, no model use on record.` : `${runs}, no tokens.`;
  const each = (s: { inputTokens: number; outputTokens: number; cost?: number }): string =>
    `${tokens(s.inputTokens)} in, ${tokens(s.outputTokens)} out${s.cost !== undefined ? `, ${money(s.cost)}` : ""}`;
  const perRun = spend.cost !== undefined ? `, about ${money(spend.cost / spend.runs)} a run` : "";
  const last = spend.last && spend.last.calls > 0 ? ` Last run: ${each(spend.last)}.` : "";
  const unpriced =
    spend.cost === undefined
      ? " No rate set in Usage."
      : spend.unpricedCalls
        ? ` ${spend.unpricedCalls} call${spend.unpricedCalls === 1 ? " has" : "s have"} no price and ${spend.unpricedCalls === 1 ? "is" : "are"} left out.`
        : "";
  return `${runs}: ${each(spend)}${perRun}.${last}${unpriced}`;
}

/** A run's line on its sheet: why it did not run, or what went wrong, in words. */
export function runWhy(run: RunRecord): string | null {
  // The pill says all there is to say of a check that found nothing.
  if (run.error === NOTHING_NEW) return null;
  // A skip with a reason is a missed run left for the next; one without is its condition saying not now.
  if (run.status === "skipped") return run.error ? errorWords(run.error) : "Its condition said not now.";
  return run.error ? errorWords(run.error) : null;
}

/** A schedule's last runs, newest first: when, how each went, and why. */
export function JobRuns({ job, onOpenChat }: { job: CronJob; onOpenChat: (conversationId: string) => void }): ReactElement {
  const chat = job.conversationId;
  return (
    <>
      <ul className="cron-runs-list">
        {(job.lastRuns ?? []).map((r) => {
          const why = runWhy(r);
          return (
            <li key={r.id} className="cron-run">
              <StatusPill state={stateOfRun(r.status, r.error)} />
              <span className="cron-run-when">
                <When at={r.startedAt} />
                {r.durationMs ? ` · took ${formatDuration(r.durationMs)}` : ""}
              </span>
              {why && <span className="cron-run-why">{why}</span>}
            </li>
          );
        })}
      </ul>
      {job.spend && <p className="cron-spend">{spendWords(job.spend, job.type === "self_prompt")}</p>}
      {chat && <LeaveButton label="Open its chat" to={() => onOpenChat(chat)} />}
    </>
  );
}
