import { addDays, dateAt, formatDate, isZone, startOfDate, type CivilDate } from "../calendar/zone.js";
import { addSlice, emptySpend, sumSpend, type ModelSpend, type Rates, type SpendStore } from "./spend.js";

/**
 * What a window of days cost, on the owner's clock.
 *
 * The days are the owner's (their profile's zone), never the host's: a host
 * on a UTC machine would otherwise end the owner's day at 7 pm in Toronto.
 * Every figure is priced by the one rule, call by call (`sumSpend`): what
 * the provider said a call cost, else the owner's rate, else unpriced and
 * left out. So a model's days add up to its cost, the models to the headline.
 */

export interface ModelDay extends ModelSpend {
  /** YYYY-MM-DD on the owner's clock. */
  day: string;
}

export interface SpendWindow {
  /** The owner's zone the days are in: the profile's, or UTC when it names none the runtime knows. */
  zone: string;
  /** The profile named no zone the runtime knows, so the days are UTC's. */
  zoneUnknown: boolean;
  /** The window's days, oldest first, today last: the days a chart draws. */
  dates: string[];
  since: number;
  /** Every model that ran, in the order it was first used ever: the order its colour is given by, whatever the window. */
  models: ModelSpend[];
  byModelDay: ModelDay[];
  /** Tokens on each day that had any. */
  byDay: { day: string; inputTokens: number; outputTokens: number }[];
  /** Every priced call's cost added up; unpriced calls are counted apart, in the models. */
  spent: number;
  /**
   * The as many days before: their priced calls' cost and their calls.
   * `complete` when usage on record began before their first day was over,
   * so they are a whole window to hold this one against, not a part of one.
   */
  before: { cost: number; calls: number; complete: boolean };
}

/** The owner's zone, or UTC when the profile names none the runtime knows. */
export function ownerZone(zone: string | undefined): string {
  return zone && isZone(zone) ? zone : "UTC";
}

export function spendWindow(store: SpendStore, rates: Rates, profileZone: string | undefined, days: number, now = Date.now()): SpendWindow {
  const zone = ownerZone(profileZone);
  const today = dateAt(now, zone);
  const first = addDays(today, -(days - 1));
  const since = startOfDate(first, zone);
  const end = startOfDate(addDays(today, 1), zone);
  const priorFirst: CivilDate = addDays(first, -days);
  const priorSince = startOfDate(priorFirst, zone);
  const dates = Array.from({ length: days }, (_, i) => formatDate(addDays(first, i)));

  const slices = store.slices(since, end);
  const models = new Map<string, ModelSpend>();
  const byModelDay = new Map<string, ModelDay>();
  const byDay = new Map<string, { day: string; inputTokens: number; outputTokens: number }>();
  for (const slice of slices) {
    const key = `${slice.provider}:${slice.model}`;
    const day = formatDate(dateAt(slice.at, zone));
    const model = models.get(key) ?? { provider: slice.provider, model: slice.model, ...emptySpend() };
    addSlice(model, slice, rates);
    models.set(key, model);
    const onDay = byModelDay.get(`${key}\u0000${day}`) ?? { provider: slice.provider, model: slice.model, day, ...emptySpend() };
    addSlice(onDay, slice, rates);
    byModelDay.set(`${key}\u0000${day}`, onDay);
    const total = byDay.get(day) ?? { day, inputTokens: 0, outputTokens: 0 };
    total.inputTokens += slice.inputTokens;
    total.outputTokens += slice.outputTokens;
    byDay.set(day, total);
  }

  const prior = sumSpend(store.slices(priorSince, since), rates);
  const uses = store.firstUses();
  const firstUse = uses.size ? Math.min(...uses.values()) : undefined;
  const keyOf = (m: ModelSpend): string => `${m.provider}:${m.model}`;
  const ordered = [...models.values()].sort((a, b) => (uses.get(keyOf(a)) ?? 0) - (uses.get(keyOf(b)) ?? 0) || keyOf(a).localeCompare(keyOf(b)));
  return {
    zone,
    zoneUnknown: zone !== profileZone,
    dates,
    since,
    models: ordered,
    byModelDay: [...byModelDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
    byDay: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
    spent: sumSpend(slices, rates).cost ?? 0,
    before: { cost: prior.cost ?? 0, calls: prior.calls, complete: firstUse !== undefined && firstUse < startOfDate(addDays(priorFirst, 1), zone) },
  };
}
