import { addDays, dateAt, formatDate, isZone, startOfDate, type CivilDate } from "../calendar/zone.js";
import { costOf, type Rates, type SpendStore, type UsageSlice } from "./spend.js";

/**
 * What a window of days cost, on the owner's clock.
 *
 * The days are the owner's (their profile's zone), never the host's: a host
 * on a UTC machine would otherwise end the owner's day at 7 pm in Toronto.
 * Every figure is priced one way, call by call: what the provider said a
 * call cost where it said so, else the owner's rate, else nothing known.
 * So a model's days add up to its total, and the models to the headline.
 */

export interface ModelWindow {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  /** What the provider priced of these calls itself. */
  reportedCostUSD: number;
  calls: number;
  /** Absent when some of its calls have no price: a part is not the figure. */
  cost?: number;
}

export interface ModelDay extends ModelWindow {
  /** YYYY-MM-DD on the owner's clock. */
  day: string;
}

export interface SpendWindow {
  /** The window's days, oldest first, today last: the days a chart draws. */
  dates: string[];
  since: number;
  /** Every model that ran, in the order it was first used ever: the order its colour is given by, whatever the window. */
  models: ModelWindow[];
  byModelDay: ModelDay[];
  /** The priced models' cost added up. */
  spent: number;
  /** The as many days before; `complete` only when usage on record reaches back past their start. */
  before: { cost: number; calls: number; complete: boolean };
}

type Totals = Omit<ModelWindow, "provider" | "model">;

const empty = (): Totals => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, reportedCostUSD: 0, calls: 0, cost: 0 });

/** One slice's cost by the one rule: the provider's figure, else the rate, else unknown. */
function sliceCost(slice: UsageSlice, rates: Rates): number | undefined {
  return slice.priced ? slice.reportedCostUSD : costOf({ ...slice, reportedCostUSD: 0 }, rates);
}

function add(into: Totals, slice: UsageSlice, cost: number | undefined): void {
  into.inputTokens += slice.inputTokens;
  into.outputTokens += slice.outputTokens;
  into.cacheReadTokens += slice.cacheReadTokens;
  into.cacheCreationTokens += slice.cacheCreationTokens;
  into.reportedCostUSD += slice.priced ? slice.reportedCostUSD : 0;
  into.calls += slice.calls;
  into.cost = into.cost === undefined || cost === undefined ? undefined : into.cost + cost;
}

const strip = <T extends { cost?: number }>(t: T): T => {
  if (t.cost !== undefined) return t;
  const { cost: _none, ...rest } = t;
  return rest as T;
};

/** The owner's zone, or UTC when the profile names none the runtime knows. */
export function ownerZone(zone: string | undefined): string {
  return zone && isZone(zone) ? zone : "UTC";
}

export function spendWindow(store: SpendStore, rates: Rates, zone: string, days: number, now = Date.now()): SpendWindow {
  const today = dateAt(now, zone);
  const first = addDays(today, -(days - 1));
  const since = startOfDate(first, zone);
  const end = startOfDate(addDays(today, 1), zone);
  const priorFirst: CivilDate = addDays(first, -days);
  const priorSince = startOfDate(priorFirst, zone);
  const dates = Array.from({ length: days }, (_, i) => formatDate(addDays(first, i)));

  const models = new Map<string, ModelWindow>();
  const byDay = new Map<string, ModelDay>();
  for (const slice of store.slices(since, end)) {
    const key = `${slice.provider}:${slice.model}`;
    const day = formatDate(dateAt(slice.at, zone));
    const cost = sliceCost(slice, rates);
    const model = models.get(key) ?? { provider: slice.provider, model: slice.model, ...empty() };
    add(model, slice, cost);
    models.set(key, model);
    const dayKey = `${key}\u0000${day}`;
    const onDay = byDay.get(dayKey) ?? { provider: slice.provider, model: slice.model, day, ...empty() };
    add(onDay, slice, cost);
    byDay.set(dayKey, onDay);
  }

  let beforeCost = 0;
  let beforeCalls = 0;
  const priorByModel = new Map<string, number | undefined>();
  for (const slice of store.slices(priorSince, since)) {
    const key = `${slice.provider}:${slice.model}`;
    const cost = sliceCost(slice, rates);
    const was = priorByModel.has(key) ? priorByModel.get(key) : 0;
    priorByModel.set(key, was === undefined || cost === undefined ? undefined : was + cost);
    beforeCalls += slice.calls;
  }
  for (const cost of priorByModel.values()) beforeCost += cost ?? 0;
  const uses = store.firstUses();
  const firstUse = uses.size ? Math.min(...uses.values()) : undefined;
  const keyOf = (m: ModelWindow): string => `${m.provider}:${m.model}`;
  const windowModels = [...models.values()].sort((a, b) => (uses.get(keyOf(a)) ?? 0) - (uses.get(keyOf(b)) ?? 0) || keyOf(a).localeCompare(keyOf(b))).map(strip);
  return {
    dates,
    since,
    models: windowModels,
    byModelDay: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)).map(strip),
    spent: windowModels.reduce((sum, m) => sum + (m.cost ?? 0), 0),
    before: { cost: beforeCost, calls: beforeCalls, complete: firstUse !== undefined && firstUse < startOfDate(addDays(priorFirst, 1), zone) },
  };
}
