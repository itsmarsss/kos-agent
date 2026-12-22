import { providerWord } from "@kos/shared";

import type { JobWindowSpend, ModelRate, ModelSpend, SpendRead } from "./api.js";
import { clip, padDays } from "./chartdata.js";

/**
 * The Usage page's readings of what the host said: no figure is added up
 * differently here. The host prices every model (a cost the provider
 * reported, else the owner's rate, else none) and adds up the headline; the
 * page orders, labels and shares out what it was given.
 */

/** The windows the page offers, in days. */
export const RANGES = [7, 30, 90] as const;
export type Range = (typeof RANGES)[number];

/** The most days the chart draws on a phone: the rest is in the tables. */
export const PHONE_DAYS = 14;

/** How long a name from outside (a model's, a schedule's) may run before it is cut. */
const NAME_MAX = 48;

export function tokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

export function money(n: number): string {
  return n < 0.01 && n > 0 ? "<$0.01" : `$${n.toFixed(2)}`;
}

/** A share of a whole as a whole percentage, never "0%" for something that is there. */
export function percent(part: number, whole: number): string {
  if (whole <= 0) return "0%";
  const p = Math.round((part / whole) * 100);
  return p === 0 && part > 0 ? "<1%" : `${p}%`;
}

/** What the page measures by: money where any model has a price, else tokens. */
export type Measure = "cost" | "tokens";

export function measureOf(models: readonly ModelSpend[]): Measure {
  return models.some((m) => m.cost !== undefined) ? "cost" : "tokens";
}

const tokensOf = (m: { inputTokens: number; outputTokens: number }): number => m.inputTokens + m.outputTokens;

/** One model's amount in the measure: its cost, or its tokens. */
export function amountOf(m: { cost?: number; inputTokens: number; outputTokens: number }, measure: Measure): number {
  return measure === "cost" ? (m.cost ?? 0) : tokensOf(m);
}

/** A model as the page names it, kept as rates are: provider:model. */
export const modelKey = (m: { provider: string; model: string }): string => `${m.provider}:${m.model}`;

/** A model in the page's order, with the name it is shown by and whether the chart draws it. */
export interface RankedModel {
  model: ModelSpend;
  name: string;
  /** Drawn in the chart (and its slot shown beside it): priced, or every model when nothing is. */
  charted: boolean;
}

/**
 * The models largest first by the measure, then those with no price by their
 * tokens. A model whose name another provider shares is named with its
 * provider too, so two series never read the same.
 */
export function rankModels(models: readonly ModelSpend[], measure: Measure): RankedModel[] {
  const charted = (m: ModelSpend): boolean => measure === "tokens" || m.cost !== undefined;
  const ordered = [...models].sort((a, b) => Number(charted(b)) - Number(charted(a)) || amountOf(b, measure) - amountOf(a, measure) || tokensOf(b) - tokensOf(a));
  const shared = new Set(models.filter((m, i) => models.findIndex((o) => o.model === m.model) !== i).map((m) => m.model));
  return ordered.map((m) => ({ model: m, name: clip(shared.has(m.model) ? `${m.model} · ${providerWord(m.provider)}` : m.model, NAME_MAX), charted: charted(m) }));
}

/** The chart's slot for the i-th of n series: in order, and past eight all in the last, as the chart folds them into Other. */
export function slotOf(i: number, n: number): number {
  return n > 8 ? Math.min(i, 7) + 1 : i + 1;
}

/** The days the chart draws, oldest first, and each charted model's amount on each. */
export interface DayChart {
  days: string[];
  series: { name: string; values: number[] }[];
}

export function chartOf(read: SpendRead, ranked: readonly RankedModel[], measure: Measure, span: number, today = new Date()): DayChart {
  const days = padDays([], span, today).map((d) => d.day);
  const series = ranked
    .filter((r) => r.charted)
    .map((r) => {
      const byDay = new Map(read.byModelDay.filter((d) => d.provider === r.model.provider && d.model === r.model.model).map((d) => [d.day, amountOf(d, measure)]));
      return { name: r.name, values: days.map((day) => byDay.get(day) ?? 0) };
    });
  return { days, series };
}

/** "Dec 16": a day on the chart's axis and in its table. */
export function dayWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** The page's sentence: what the window cost and where most of it went. */
export function headline(ranked: readonly RankedModel[], spent: number, measure: Measure, days: number): string {
  const window = `in the last ${days} days`;
  if (measure === "tokens") {
    const all = ranked.reduce((n, r) => n + tokensOf(r.model), 0);
    return `${tokens(all)} tokens ${window}, none of them priced yet`;
  }
  const priced = ranked.filter((r) => r.charted);
  const top = priced[0];
  if (!top || spent <= 0) return `${money(spent)} ${window}`;
  if (priced.length === 1) return `${money(spent)} ${window}, all of it on ${top.name}`;
  return `${money(spent)} ${window}, ${percent(top.model.cost ?? 0, spent)} of it on ${top.name}`;
}

/** Which way the window went against the one before it, where both have a price. */
export function changeWords(spent: number, before: number, days: number): string | undefined {
  if (before <= 0 || spent <= 0) return undefined;
  const change = Math.round(((spent - before) / before) * 100);
  if (change === 0) return `The same as the ${days} days before`;
  return `${change > 0 ? "Up" : "Down"} ${Math.abs(change)}% on the ${days} days before`;
}

/** What the models with no price leave out of the total, said once; nothing when every model has one. */
export function unpricedWords(ranked: readonly RankedModel[], measure: Measure): string | undefined {
  if (measure === "tokens") return "No model here has a price yet, so the page counts tokens.";
  const left = ranked.filter((r) => !r.charted);
  if (!left.length) return undefined;
  const calls = left.reduce((n, r) => n + r.model.calls, 0);
  const callWords = `${calls.toLocaleString()} ${calls === 1 ? "call is" : "calls are"}`;
  if (left.length === 1) return `${left[0]!.name} has no price, so its ${callWords} left out of the total.`;
  const names = left.length <= 3 ? `${left.slice(0, -1).map((r) => r.name).join(", ")} and ${left.at(-1)!.name}` : `${left.length} models`;
  return `${names} have no price, so their ${callWords} left out of the total.`;
}

/** A schedule's or a blob's spend, the dearest first, then the busiest. */
export function rankJobs(jobs: readonly JobWindowSpend[]): JobWindowSpend[] {
  return [...jobs].sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1) || b.calls - a.calls || b.runs - a.runs);
}

/** A job's cost as its row says it: its money, nothing spent for a job that made no model call, else no price. */
export function jobCostWords(job: JobWindowSpend): string {
  if (job.cost !== undefined) return money(job.cost);
  return job.calls === 0 ? money(0) : "price unknown";
}

/** A model the rates pane lists: one that ran in the window, or one with a rate already. */
export interface RateModel {
  key: string;
  name: string;
  provider: string;
  /** The provider priced its calls itself: a rate is used only where it gives none. */
  priced: boolean;
}

export function rateModels(ranked: readonly RankedModel[], rates: Readonly<Record<string, ModelRate>>): RateModel[] {
  const seen = ranked.map((r) => ({ key: modelKey(r.model), name: r.name, provider: providerWord(r.model.provider), priced: r.model.reportedCostUSD > 0 }));
  const known = new Set(seen.map((m) => m.key));
  const kept = Object.keys(rates)
    .filter((key) => !known.has(key))
    .sort()
    .map((key) => {
      const at = key.indexOf(":");
      return { key, name: clip(at < 0 ? key : key.slice(at + 1), NAME_MAX), provider: at < 0 ? "" : providerWord(key.slice(0, at)), priced: false };
    });
  return [...seen, ...kept];
}

/** A rate as typed: three fields of words, so "0." stays as it is while typed. */
export interface RateDraft {
  input: string;
  output: string;
  window: string;
}

export function draftOf(rate: ModelRate | undefined): RateDraft {
  return { input: rate ? String(rate.inputPerMillion) : "", output: rate ? String(rate.outputPerMillion) : "", window: rate?.contextWindow ? String(rate.contextWindow) : "" };
}

/** A typed figure: a number at or over zero, blank as nothing, anything else not a figure. */
function figure(text: string): number | null | undefined {
  const t = text.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** Whether a draft prices its model, takes it off, or is not yet either (one price of two, or words). */
export function draftState(d: RateDraft): "priced" | "none" | "partial" {
  const [input, output, window] = [figure(d.input), figure(d.output), figure(d.window)];
  if (input === null && output === null && window === null) return "none";
  return typeof input === "number" && typeof output === "number" && window !== undefined ? "priced" : "partial";
}

/**
 * The rates to keep, from what is kept and the drafts typed over it: a
 * priced draft sets its rate (the cache prices kept as they were), a blank
 * one takes it off, and one half typed leaves what is kept alone.
 */
export function ratesFrom(kept: Readonly<Record<string, ModelRate>>, drafts: Readonly<Record<string, RateDraft>>): Record<string, ModelRate> {
  const out: Record<string, ModelRate> = { ...kept };
  for (const [key, d] of Object.entries(drafts)) {
    const state = draftState(d);
    if (state === "none") delete out[key];
    if (state !== "priced") continue;
    const window = figure(d.window);
    const { contextWindow: _old, ...rest } = kept[key] ?? { inputPerMillion: 0, outputPerMillion: 0 };
    out[key] = { ...rest, inputPerMillion: figure(d.input) as number, outputPerMillion: figure(d.output) as number, ...(typeof window === "number" && window > 0 ? { contextWindow: window } : {}) };
  }
  return out;
}

/** Whether two sets of rates say the same, whatever order their keys came in. */
export function sameRates(a: Readonly<Record<string, ModelRate>>, b: Readonly<Record<string, ModelRate>>): boolean {
  const flat = (r: Readonly<Record<string, ModelRate>>): string =>
    JSON.stringify(
      Object.keys(r)
        .sort()
        .map((k) => [k, Object.entries(r[k]!).sort(([x], [y]) => x.localeCompare(y))]),
    );
  return flat(a) === flat(b);
}
