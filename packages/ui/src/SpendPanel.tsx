import { EmptyState, Figure } from "@kos/kit";
import { providerWord } from "@kos/shared";
import { useMemo, type CSSProperties, type ReactElement } from "react";

import { bar } from "../pagelib/chartdraw.js";
import type { SpendRead } from "./api.js";
import { Chart } from "./Chart.js";
import { clip } from "./chartdata.js";
import { jobTitle } from "./schedulewords.js";
import {
  amountOf,
  changeWords,
  chartOf,
  dayWords,
  headline,
  jobCostWords,
  measureOf,
  money,
  percent,
  PHONE_DAYS,
  rankJobs,
  rankModels,
  slotOf,
  tokens,
  unpricedWords,
  type Measure,
  type RankedModel,
} from "./usage.js";

/**
 * What KOS has spent, drawn as an artifact's dashboard is: a sentence that
 * says the answer, four figures, a chart of each day by model, and two
 * tables. Tokens are as each provider counted them; money is the host's,
 * where a model has a price, and "price unknown" where it has none: never
 * a guess, never counted as free.
 */
export function SpendPanel({ read, phone, onRates }: { read: SpendRead; phone: boolean; onRates: () => void }): ReactElement {
  const days = read.days;
  const measure = measureOf(read.models);
  const ranked = useMemo(() => rankModels(read.models, measure), [read.models, measure]);
  const span = phone ? Math.min(days, PHONE_DAYS) : days;
  const chart = useMemo(() => chartOf(read, ranked, measure, span), [read, ranked, measure, span]);
  const data = useMemo(() => ({ labels: chart.days.map(dayWords), series: chart.series, height: phone ? 180 : 220, ...(measure === "cost" ? { format: money } : {}) }), [chart, phone, measure]);

  if (read.models.length === 0) {
    return (
      <EmptyState title="Nothing spent yet">
        No model has been called in the last {days} days. What each call costs shows here once one is.
      </EmptyState>
    );
  }

  const totalIn = read.models.reduce((n, m) => n + m.inputTokens, 0);
  const totalOut = read.models.reduce((n, m) => n + m.outputTokens, 0);
  const cached = read.models.reduce((n, m) => n + m.cacheReadTokens, 0);
  const calls = read.models.reduce((n, m) => n + m.calls, 0);
  const perDay = calls / days;
  const unpriced = unpricedWords(ranked, measure);
  const charted = ranked.filter((r) => r.charted);

  return (
    <article className="usage-report" aria-labelledby="usage-headline">
      <header className="usage-head">
        <h2 id="usage-headline" className="usage-headline">
          {headline(ranked, read.spent, measure, days)}
        </h2>
        <p className="usage-sub">Tokens as each provider counted them; money as the provider priced it, or at the rates you set.</p>
      </header>

      <div className="usage-figures">
        {measure === "cost" && <Figure label="Spent" value={money(read.spent)} detail={changeWords(read.spent, read.before.cost, days)} />}
        <Figure label="Calls" value={calls.toLocaleString()} detail={perDay >= 1 ? `${Math.round(perDay).toLocaleString()} a day` : "Fewer than one a day"} />
        <Figure label="Tokens in" value={tokens(totalIn)} detail={cached > 0 ? `${percent(cached, totalIn)} read from cache` : undefined} />
        <Figure label="Tokens out" value={tokens(totalOut)} detail={totalIn > 0 ? `${percent(totalOut, totalIn)} of what went in` : undefined} />
      </div>

      <section className="usage-card" aria-labelledby="usage-chart-head">
        <h3 id="usage-chart-head">
          {measure === "cost" ? "Cost" : "Tokens"} per day{charted.length > 1 ? ", by model" : ""}
        </h3>
        <p className="usage-card-line">
          {dayWords(chart.days[0]!)} to {dayWords(chart.days.at(-1)!)}
          {charted.length === 1 ? `, all on ${charted[0]!.name}` : ""}
          {span < days ? `; the tables hold all ${days} days` : ""}.
        </p>
        <Chart draw={bar} data={data} className="usage-chart" />
        <DayTable days={chart.days} series={chart.series} measure={measure} />
      </section>

      <section className="usage-card" aria-labelledby="usage-models-head">
        <h3 id="usage-models-head">By model</h3>
        <p className="usage-card-line">Where every token went.</p>
        <ModelTable ranked={ranked} measure={measure} charted={charted.length} phone={phone} />
        {unpriced && (
          <p className="usage-warn">
            <span>{unpriced}</span>
            <button type="button" className="link" onClick={onRates}>
              Set a rate
            </button>
          </p>
        )}
      </section>

      <section className="usage-card" aria-labelledby="usage-jobs-head">
        <h3 id="usage-jobs-head">By schedule and blob</h3>
        <p className="usage-card-line">What runs cost when you are not there.</p>
        {read.byJob.length === 0 ? (
          <EmptyState variant="inline">No schedule or blob ran in the last {days} days.</EmptyState>
        ) : (
          <table className="usage-table">
            <thead>
              <tr>
                <th scope="col">Schedule</th>
                {!phone && (
                  <>
                    <th scope="col" className="num">
                      Runs
                    </th>
                    <th scope="col" className="num">
                      Calls
                    </th>
                  </>
                )}
                <th scope="col" className="num">
                  Cost
                </th>
              </tr>
            </thead>
            <tbody>
              {rankJobs(read.byJob).map((job) => (
                <tr key={job.id}>
                  <th scope="row">
                    <span className="usage-name">{clip(jobTitle(job.name), 60)}</span>
                    <span className="usage-meta">
                      {job.blob ? "Blob" : "Schedule"}
                      {phone ? ` · ${job.runs.toLocaleString()} ${job.runs === 1 ? "run" : "runs"}` : ""}
                    </span>
                  </th>
                  {!phone && (
                    <>
                      <td className="num">{job.runs.toLocaleString()}</td>
                      <td className="num">{job.calls.toLocaleString()}</td>
                    </>
                  )}
                  <td className={`num${job.cost === undefined && job.calls > 0 ? " usage-unknown" : ""}`}>{jobCostWords(job)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </article>
  );
}

/** A model's slot as a small square, the chart's legend beside its row. */
function Swatch({ slot }: { slot: number }): ReactElement {
  return <span className="usage-swatch" aria-hidden="true" style={{ "--slot": `var(--chart-${slot})` } as CSSProperties} />;
}

/** Every model: its calls and tokens, its cost or that it has no price, and its share of the whole. */
function ModelTable({ ranked, measure, charted, phone }: { ranked: readonly RankedModel[]; measure: Measure; charted: number; phone: boolean }): ReactElement {
  const whole = ranked.reduce((n, r) => n + (r.charted ? amountOf(r.model, measure) : 0), 0);
  return (
    <table className="usage-table">
      <thead>
        <tr>
          <th scope="col">Model</th>
          {!phone && (
            <>
              <th scope="col" className="num">
                Calls
              </th>
              <th scope="col" className="num">
                In
              </th>
              <th scope="col" className="num">
                Out
              </th>
            </>
          )}
          <th scope="col" className="num">
            {measure === "cost" ? "Cost" : "Tokens"}
          </th>
          {!phone && <th scope="col">Share</th>}
        </tr>
      </thead>
      <tbody>
        {ranked.map((r, i) => {
          const amount = amountOf(r.model, measure);
          const share = r.charted && whole > 0 ? amount / whole : undefined;
          return (
            <tr key={`${r.model.provider}:${r.model.model}`}>
              <th scope="row">
                <span className="usage-model">
                  {r.charted ? <Swatch slot={slotOf(i, charted)} /> : <span className="usage-swatch usage-swatch--none" aria-hidden="true" />}
                  <span className="usage-name">{r.name}</span>
                </span>
                <span className="usage-meta">{clip(providerWord(r.model.provider), 40)}</span>
              </th>
              {!phone && (
                <>
                  <td className="num">{r.model.calls.toLocaleString()}</td>
                  <td className="num">{tokens(r.model.inputTokens)}</td>
                  <td className="num">{tokens(r.model.outputTokens)}</td>
                </>
              )}
              <td className={`num${r.charted ? "" : " usage-unknown"}`}>{measure === "tokens" ? tokens(amount) : r.model.cost === undefined ? "price unknown" : money(r.model.cost)}</td>
              {!phone && (
                <td className="usage-share">
                  {share !== undefined && (
                    <>
                      <span className="usage-meter" aria-hidden="true">
                        <span style={{ width: `${share * 100}%` }} />
                      </span>
                      <span className="usage-share-words">{percent(amount, whole)}</span>
                    </>
                  )}
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** The chart in words, for a screen reader: each day that had any, by model, and its total. */
function DayTable({ days, series, measure }: { days: readonly string[]; series: readonly { name: string; values: number[] }[]; measure: Measure }): ReactElement {
  const say = measure === "cost" ? money : tokens;
  const rows = days.flatMap((day, i) => {
    const values = series.map((s) => s.values[i] ?? 0);
    const total = values.reduce((a, b) => a + b, 0);
    return total > 0 ? [{ day, values, total }] : [];
  });
  return (
    <table className="sr-only">
      <caption>{measure === "cost" ? "Cost" : "Tokens"} per day, by model. Days with none are left out.</caption>
      <thead>
        <tr>
          <th scope="col">Day</th>
          {series.map((s) => (
            <th scope="col" key={s.name}>
              {s.name}
            </th>
          ))}
          {series.length > 1 && <th scope="col">Total</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.day}>
            <th scope="row">{dayWords(r.day)}</th>
            {r.values.map((v, i) => (
              <td key={series[i]!.name}>{say(v)}</td>
            ))}
            {series.length > 1 && <td>{say(r.total)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
