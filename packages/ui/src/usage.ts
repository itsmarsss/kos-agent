import { providerWord, RATE_PRICE_MAX, RATE_WINDOW_MAX, withoutUnseen } from "@kos/shared";

import type { JobWindowSpend, ModelRate, ModelSpend, SpendRead } from "./api.js";
import { clip } from "./chartdata.js";

/**
 * The Usage page's readings of what the host said: no figure is added up
 * differently here. The host prices every call (what the provider said it
 * cost, else the owner's rate, else nothing known), keeps the days on the
 * owner's clock and adds up the headline; the page orders, labels and
 * shares out what it was given.
 */

/** The windows the page offers, in days. */
export const RANGES = [7, 30, 90] as const;
export type Range = (typeof RANGES)[number];

/** The most days the chart draws on a phone: the rest is in the tables. */
export const PHONE_DAYS = 14;

/** The chart's categorical slots; past this many models the rest share the last, as Other. */
const SLOTS = 8;

/** How long a name from outside (a model's, a schedule's) may run before it is cut. */
const NAME_MAX = 48;

/** A name from outside as a label: no control or direction characters, cut to its room. */
export const nameOf = (text: string, max = NAME_MAX): string => clip(withoutUnseen(text), max);

export function tokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

export function money(n: number): string {
  return n < 0.01 && n > 0 ? "<$0.01" : `$${n.toFixed(2)}`;
}

/** A part of a whole as a whole percentage, never "0%" for something that is there. */
export function percent(part: number, whole: number): string {
  if (whole <= 0) return "0%";
  const p = Math.round((part / whole) * 100);
  return p === 0 && part > 0 ? "<1%" : `${p}%`;
}

/** Whole percentages of a whole that add up to 100, by the largest remainders. */
export function shares(amounts: readonly number[]): number[] {
  const whole = amounts.reduce((a, b) => a + b, 0);
  if (whole <= 0) return amounts.map(() => 0);
  const exact = amounts.map((a) => (a / whole) * 100);
  const out = exact.map(Math.floor);
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0]);
  const left = 100 - out.reduce((a, b) => a + b, 0);
  for (let k = 0; k < left; k += 1) out[order[k]![1]]! += 1;
  return out;
}

/** A share as words: "<1%" for something there that rounds to nothing. */
export const shareWords = (pct: number, amount: number): string => (pct === 0 && amount > 0 ? "<1%" : `${pct}%`);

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

/**
 * Each model's slot, by its place in the host's order (the order each was
 * first used, ever), so a model keeps its colour in every window, in cost
 * and in tokens, light and dark. Past eight, the eighth and the rest share
 * the last slot, drawn together as Other.
 */
export function slotsOf(models: readonly ModelSpend[]): Map<string, number> {
  const many = models.length > SLOTS;
  return new Map(models.map((m, i) => [modelKey(m), many ? Math.min(i, SLOTS - 1) + 1 : i + 1]));
}

/** A model in the tables' order, with the name it is shown by, its slot, and whether the chart draws it. */
export interface RankedModel {
  model: ModelSpend;
  name: string;
  slot: number;
  /** Drawn in the chart: priced, or every model when nothing is. */
  charted: boolean;
}

/**
 * The models largest first by the measure, then those with no price by their
 * tokens. A model whose name another provider shares is named with its
 * provider too, so two rows never read the same.
 */
export function rankModels(models: readonly ModelSpend[], measure: Measure): RankedModel[] {
  const slots = slotsOf(models);
  const charted = (m: ModelSpend): boolean => measure === "tokens" || m.cost !== undefined;
  const ordered = [...models].sort((a, b) => Number(charted(b)) - Number(charted(a)) || amountOf(b, measure) - amountOf(a, measure) || tokensOf(b) - tokensOf(a));
  const shared = new Set(models.filter((m, i) => models.findIndex((o) => o.model === m.model) !== i).map((m) => m.model));
  return ordered.map((m) => ({ model: m, name: nameOf(shared.has(m.model) ? `${m.model} · ${providerWord(m.provider)}` : m.model), slot: slots.get(modelKey(m))!, charted: charted(m) }));
}

/** The days the chart draws, oldest first, and each series' amount on each, in its slot. */
export interface DayChart {
  days: string[];
  series: { name: string; values: number[]; slot: number }[];
}

/** The last `span` of the host's days, each charted model a series in slot order, those sharing the last slot as Other. */
export function chartOf(read: SpendRead, ranked: readonly RankedModel[], measure: Measure, span: number): DayChart {
  const days = read.dates.slice(-span);
  const bySlot = new Map<number, { names: string[]; values: number[] }>();
  for (const r of ranked.filter((x) => x.charted)) {
    const amounts = new Map(read.byModelDay.filter((d) => d.provider === r.model.provider && d.model === r.model.model).map((d) => [d.day, amountOf(d, measure)]));
    const into = bySlot.get(r.slot) ?? { names: [], values: days.map(() => 0) };
    into.names.push(r.name);
    days.forEach((day, i) => (into.values[i]! += amounts.get(day) ?? 0));
    bySlot.set(r.slot, into);
  }
  const series = [...bySlot.entries()].sort(([a], [b]) => a - b).map(([slot, s]) => ({ name: s.names.length > 1 ? "Other" : s.names[0]!, values: s.values, slot }));
  return { days, series };
}

/** "Dec 16": a day on the chart's axis and in its table, a civil date whatever the reader's zone. */
export function dayWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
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
  const pct = shares(priced.map((r) => r.model.cost ?? 0))[0]!;
  return `${money(spent)} ${window}, ${shareWords(pct, top.model.cost ?? 0)} of it on ${top.name}`;
}

/** Which way the window went against the one before it: only where that one is whole and both have a price. */
export function changeWords(spent: number, before: SpendRead["before"], days: number): string | undefined {
  if (!before.complete || before.cost <= 0 || spent <= 0) return undefined;
  const change = Math.round(((spent - before.cost) / before.cost) * 100);
  if (change === 0) return `The same as the ${days} days before`;
  return `${change > 0 ? "Up" : "Down"} ${Math.abs(change)}% on the ${days} days before`;
}

/** How many calls have no price, as a row's note says it. */
export const unpricedNote = (n: number): string => `${n.toLocaleString()} ${n === 1 ? "call" : "calls"} unpriced`;

/**
 * What the calls with no price leave out of the total, said once and
 * exactly; nothing when every call has one. A model is never dropped whole:
 * its priced calls count, its unpriced ones are named here.
 */
export function unpricedWords(ranked: readonly RankedModel[], measure: Measure): string | undefined {
  if (measure === "tokens") return "No call here has a price yet, so the page counts tokens.";
  const left = ranked.filter((r) => r.model.unpricedCalls > 0);
  if (!left.length) return undefined;
  const calls = left.reduce((n, r) => n + r.model.unpricedCalls, 0);
  const few = `${calls.toLocaleString()} ${calls === 1 ? "call" : "calls"}`;
  const out = `so ${calls === 1 ? "it is" : "they are"} left out of the total.`;
  if (left.length === 1) return `${few} of ${left[0]!.name} ${calls === 1 ? "has" : "have"} no price, ${out}`;
  const which = left.length <= 3 ? left.map((r) => `${r.name} ${r.model.unpricedCalls.toLocaleString()}`).join(", ") : `across ${left.length} models`;
  return `${few} have no price (${which}), ${out}`;
}

/** The jobs that spent, the dearest first, then the busiest; and those that ran without a model call, apart. */
export function rankJobs(jobs: readonly JobWindowSpend[]): { spent: JobWindowSpend[]; idle: JobWindowSpend[] } {
  const sorted = [...jobs].sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1) || b.calls - a.calls || b.runs - a.runs);
  return { spent: sorted.filter((j) => j.calls > 0), idle: sorted.filter((j) => j.calls === 0) };
}

/** A job's cost as its row says it: its money, or no price. */
export function jobCostWords(job: JobWindowSpend): string {
  return job.cost !== undefined ? money(job.cost) : "price unknown";
}

/** A model the rates pane lists: one that ran in the window, or one with a rate already. */
export interface RateModel {
  key: string;
  name: string;
  provider: string;
  /** The provider priced its calls itself: a rate is used only where it gives none. */
  priced: boolean;
}

/** The rates pane's models, by name: an order typing never changes. */
export function rateModels(ranked: readonly RankedModel[], rates: Readonly<Record<string, ModelRate>>): RateModel[] {
  const seen = ranked.map((r) => ({ key: modelKey(r.model), name: r.name, provider: nameOf(providerWord(r.model.provider)), priced: r.model.reportedCostUSD > 0 }));
  const known = new Set(seen.map((m) => m.key));
  const kept = Object.keys(rates)
    .filter((key) => !known.has(key))
    .map((key) => {
      const at = key.indexOf(":");
      return { key, name: nameOf(at < 0 ? key : key.slice(at + 1)), provider: at < 0 ? "" : nameOf(providerWord(key.slice(0, at))), priced: false };
    });
  return [...seen, ...kept].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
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

/** The host's bounds on a rate (`@kos/shared`), checked as typed so a save is never refused for them. */
const PRICE_MAX = RATE_PRICE_MAX;
const WINDOW_MAX = RATE_WINDOW_MAX;

const DECIMAL = /^(\d+\.?\d*|\.\d+)$/;
const WHOLE = /^\d+$/;

/** What is wrong with each field of a draft, in words for beside it; none for a field that is fine. */
export function draftErrors(d: RateDraft): Partial<Record<keyof RateDraft, string>> {
  const out: Partial<Record<keyof RateDraft, string>> = {};
  for (const field of ["input", "output"] as const) {
    const t = d[field].trim();
    if (t && (!DECIMAL.test(t) || Number(t) > PRICE_MAX)) out[field] = `A price is zero or more, in dollars, at most $${PRICE_MAX.toLocaleString()} per million.`;
  }
  // One price without the other is half a rate: the empty one is the field that is wrong.
  if (d.input.trim() && !d.output.trim() && !out.input) out.output = "Give the price out too, zero or more.";
  if (d.output.trim() && !d.input.trim() && !out.output) out.input = "Give the price in too, zero or more.";
  const w = d.window.trim();
  if (w && (!WHOLE.test(w) || Number(w) < 1 || Number(w) > WINDOW_MAX)) out.window = "A window is a whole number of tokens.";
  else if (w && !d.input.trim() && !d.output.trim()) {
    out.input = "Give its prices too, to keep a window.";
    out.output = "Give its prices too, to keep a window.";
  }
  return out;
}

/** Whether a draft prices its model, says nothing (every field empty), or is not yet either. */
export function draftState(d: RateDraft): "priced" | "none" | "partial" {
  if (!d.input.trim() && !d.output.trim() && !d.window.trim()) return "none";
  return Object.keys(draftErrors(d)).length === 0 ? "priced" : "partial";
}

/**
 * The rates to keep, from what is kept and the drafts typed over it: a
 * priced draft sets its rate (the cache prices kept as they were); one
 * emptied or half typed leaves what is kept alone. A rate goes only by
 * Remove, never by fields left empty.
 */
export function ratesFrom(kept: Readonly<Record<string, ModelRate>>, drafts: Readonly<Record<string, RateDraft>>): Record<string, ModelRate> {
  const out: Record<string, ModelRate> = { ...kept };
  for (const [key, d] of Object.entries(drafts)) {
    if (draftState(d) !== "priced") continue;
    const window = d.window.trim() ? Number(d.window) : undefined;
    const { contextWindow: _old, ...rest } = kept[key] ?? { inputPerMillion: 0, outputPerMillion: 0 };
    out[key] = { ...rest, inputPerMillion: Number(d.input), outputPerMillion: Number(d.output), ...(window ? { contextWindow: window } : {}) };
  }
  return out;
}

/** The rates without one model's. */
export function withoutRate(kept: Readonly<Record<string, ModelRate>>, key: string): Record<string, ModelRate> {
  const { [key]: _gone, ...rest } = kept;
  return rest;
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
