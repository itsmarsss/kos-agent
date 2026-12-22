import { EmptyState, Figure } from "@kos/kit";
import { providerWord } from "@kos/shared";
import { useCallback, useMemo, type CSSProperties, type ReactElement } from "react";

import { bar } from "../pagelib/chartdraw.js";
import type { SpendRead } from "./api.js";
import { Chart } from "./Chart.js";
import { jobTitle } from "./schedulewords.js";
import {
  amountOf,
  changeWords,
  chartOf,
  dayWords,
  headline,
  jobCostWords,
  measureOf,
  modelKey,
  money,
  nameOf,
  percent,
  PHONE_DAYS,
  rankJobs,
  rankModels,
  shares,
  shareWords,
  tokens,
  unpricedNote,
  unpricedWords,
  type DayChart,
  type Measure,
  type RankedModel,
} from "./usage.js";

/** The least height a sliver of a day's stack is drawn at, so a small model is seen. */
const LEAST_PX = 2;

/**
 * What KOS has spent, drawn as an artifact's dashboard is: a sentence that
 * says the answer, the figures, a chart of each day by model, and two
 * tables. Tokens are as each provider counted them; money is the host's,
 * call by call: a call with no price is counted apart and named, never a
 * guess and never free, and a model with none priced says "price unknown".
 * `onRates` opens the rates, at a model's fields when it names one.
 */
export function SpendPanel({ read, phone, onRates }: { read: SpendRead; phone: boolean; onRates: (key?: string) => void }): ReactElement {
  const days = read.days;
  const measure = measureOf(read.models);
  const ranked = useMemo(() => rankModels(read.models, measure), [read.models, measure]);
  const span = phone ? Math.min(days, PHONE_DAYS) : days;
  const chart = useMemo(() => chartOf(read, ranked, measure, span), [read, ranked, measure, span]);
  const say = measure === "cost" ? money : tokens;
  const data = useMemo(
    () => ({ labels: chart.days.map(dayWords), series: chart.series, slots: chart.series.map((s) => s.slot), least: LEAST_PX, height: phone ? 180 : 220, ...(measure === "cost" ? { format: money } : {}) }),
    [chart, phone, measure],
  );
  const card = useCallback((i: number) => <DayCard chart={chart} i={i} say={say} />, [chart, say]);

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
  const firstUnpriced = ranked.find((r) => r.model.unpricedCalls > 0);
  const charted = ranked.filter((r) => r.charted);
  const jobs = rankJobs(read.byJob);
  const figures = measure === "cost" ? 4 : 3;

  return (
    <article className="usage-report" aria-labelledby="usage-headline">
      <header className="usage-head">
        <h2 id="usage-headline" className="usage-headline">
          {headline(ranked, read.spent, measure, days)}
        </h2>
        <p className="usage-sub">Tokens as each provider counted them; money as the provider priced it, or at the rates you set.</p>
        {read.zoneUnknown && <p className="usage-sub usage-zone">Days in UTC: set your time zone in Settings for your own days.</p>}
      </header>

      <div className="usage-figures" style={{ "--figures": figures } as CSSProperties}>
        {measure === "cost" && <Figure label="Spent" value={money(read.spent)} detail={changeWords(read.spent, read.before, days)} />}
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
        <Chart draw={bar} data={data} card={card} className="usage-chart" />
        <div className="sr-only">
          <DayTable chart={chart} say={say} measure={measure} />
        </div>
      </section>

      <section className="usage-card" aria-labelledby="usage-models-head">
        <h3 id="usage-models-head">By model</h3>
        <p className="usage-card-line">Where every token went.</p>
        <ModelTable ranked={ranked} measure={measure} phone={phone} />
        {unpriced && (
          <p className="usage-warn">
            <span>{unpriced}</span>
            <button type="button" className="link" onClick={() => onRates(firstUnpriced ? modelKey(firstUnpriced.model) : undefined)}>
              Set a rate
            </button>
          </p>
        )}
      </section>

      <section className="usage-card" aria-labelledby="usage-jobs-head">
        <h3 id="usage-jobs-head">By schedule and blob</h3>
        <p className="usage-card-line">What runs cost when you are not there.</p>
        {jobs.spent.length === 0 ? (
          <EmptyState variant="inline">No schedule or blob called a model in the last {days} days.</EmptyState>
        ) : (
          <table className="usage-table">
            <thead>
              <tr>
                <th scope="col">Schedule or blob</th>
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
              {jobs.spent.map((job) => (
                <tr key={job.id}>
                  <th scope="row">
                    <span className="usage-name">{nameOf(jobTitle(job.name), 60)}</span>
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
                  <td className={`num${job.cost === undefined ? " usage-unknown" : ""}`}>
                    {jobCostWords(job)}
                    {job.cost !== undefined && job.unpricedCalls > 0 && <span className="usage-meta">{unpricedNote(job.unpricedCalls)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {jobs.idle.length > 0 && (
          <p className="usage-card-line usage-idle">
            {jobs.idle.length === 1 ? `${nameOf(jobTitle(jobs.idle[0]!.name), 60)} ran` : `${jobs.idle.length} schedules and blobs ran`} without calling a model, so cost nothing.
          </p>
        )}
      </section>
    </article>
  );
}

/** A model's slot as a small square, the chart's legend beside its row. */
function Swatch({ slot }: { slot: number }): ReactElement {
  return <span className="usage-swatch" aria-hidden="true" style={{ "--slot": `var(--chart-${slot})` } as CSSProperties} />;
}

/** One day's column in words: its total, then each model on it, the largest first. */
function DayCard({ chart, i, say }: { chart: DayChart; i: number; say: (n: number) => string }): ReactElement {
  const parts = chart.series.map((s) => ({ s, v: s.values[i] ?? 0 })).filter((p) => p.v > 0).sort((a, b) => b.v - a.v);
  const total = parts.reduce((n, p) => n + p.v, 0);
  return (
    <>
      <div className="chart-card-head">
        <span>{dayWords(chart.days[i] ?? "")}</span>
        <strong>{total > 0 ? say(total) : "Nothing"}</strong>
      </div>
      {parts.map(({ s, v }) => (
        <div className="chart-card-row" key={s.name}>
          <Swatch slot={s.slot} />
          <span className="usage-name">{s.name}</span>
          <span>{say(v)}</span>
        </div>
      ))}
    </>
  );
}

/** Every model: its calls and tokens, its cost or that it has no price, and its share of the whole. */
function ModelTable({ ranked, measure, phone }: { ranked: readonly RankedModel[]; measure: Measure; phone: boolean }): ReactElement {
  const charted = ranked.filter((r) => r.charted);
  const pcts = shares(charted.map((r) => amountOf(r.model, measure)));
  const whole = charted.reduce((n, r) => n + amountOf(r.model, measure), 0);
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
        {ranked.map((r) => {
          const amount = amountOf(r.model, measure);
          const at = charted.indexOf(r);
          return (
            <tr key={modelKey(r.model)}>
              <th scope="row">
                <span className="usage-model">
                  {r.charted ? <Swatch slot={r.slot} /> : <span className="usage-swatch usage-swatch--none" aria-hidden="true" />}
                  <span className="usage-name">{r.name}</span>
                </span>
                <span className="usage-meta">{nameOf(providerWord(r.model.provider), 40)}</span>
              </th>
              {!phone && (
                <>
                  <td className="num">{r.model.calls.toLocaleString()}</td>
                  <td className="num">{tokens(r.model.inputTokens)}</td>
                  <td className="num">{tokens(r.model.outputTokens)}</td>
                </>
              )}
              <td className={`num${r.charted ? "" : " usage-unknown"}`}>
                {measure === "tokens" ? tokens(amount) : r.model.cost === undefined ? "price unknown" : money(r.model.cost)}
                {measure === "cost" && r.model.cost !== undefined && r.model.unpricedCalls > 0 && <span className="usage-meta">{unpricedNote(r.model.unpricedCalls)}</span>}
              </td>
              {!phone && (
                <td className="usage-share">
                  {at >= 0 && whole > 0 && (
                    <>
                      <span className="usage-meter" aria-hidden="true">
                        <span style={{ width: `${(amount / whole) * 100}%`, "--slot": `var(--chart-${r.slot})` } as CSSProperties} />
                      </span>
                      <span className="usage-share-words">{shareWords(pcts[at]!, amount)}</span>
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

/** The chart in words, for a screen reader: each day that had any, by series, and its total. */
function DayTable({ chart, say, measure }: { chart: DayChart; say: (n: number) => string; measure: Measure }): ReactElement {
  const rows = chart.days.flatMap((day, i) => {
    const values = chart.series.map((s) => s.values[i] ?? 0);
    const total = values.reduce((a, b) => a + b, 0);
    return total > 0 ? [{ day, values, total }] : [];
  });
  return (
    <table>
      <caption>{measure === "cost" ? "Cost" : "Tokens"} per day, by model. Days with none are left out.</caption>
      <thead>
        <tr>
          <th scope="col">Day</th>
          {chart.series.map((s) => (
            <th scope="col" key={s.name}>
              {s.name}
            </th>
          ))}
          {chart.series.length > 1 && <th scope="col">Total</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.day}>
            <th scope="row">{dayWords(r.day)}</th>
            {r.values.map((v, i) => (
              <td key={chart.series[i]!.name}>{say(v)}</td>
            ))}
            {chart.series.length > 1 && <td>{say(r.total)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
