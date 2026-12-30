import { addDays, dateAt, instantOf, isZone } from "../calendar/zone.js";

/** An account's usage limit, as the engine's error words it. */
export interface UsageLimit {
  /** Which one: "Weekly", "5-hour", a model's name. */
  label: string;
  /** When it resets, in the engine's words, with their time zone where it is not the owner's. */
  resets?: string;
  /** It stops every model of the account's, as far as its name says; one named after anything else may be one model's. */
  everything: boolean;
}

/** The subscription engine's own sentence, alone or after its "API Error:": "You've hit your weekly limit · resets Dec 8, 2pm (America/Toronto)". */
const HIT = /^(?:[\w ]{0,20}error:?\s*)?you['’]?ve (?:hit|reached) your (?:([\w'’-]+(?: [\w-]+){0,2}) )?limit\b(.*)/is;
/** Its sentence where what is left to pay with is used up; another model may still answer. */
const OUT = /^(?:[\w ]{0,20}error:?\s*)?(?:you['’]re|your organization is|the organization you['’]re using is) out of (usage credits|extra usage)\b(.*)/is;
const RESETS = /\bresets (?:at )?([a-z0-9][a-z0-9:, ]{0,30}?)(?: \(([\w+/-]{1,40})\))?\s*(?:[.·]|$)/i;

/** The limits that are the whole account's; the engine calls the 5-hour one the session's. */
const WHOLE: Readonly<Record<string, string>> = { "": "Account", usage: "Account", session: "5-hour", "5-hour": "5-hour", weekly: "Weekly", "monthly spend": "Monthly spend", "org's monthly usage": "Org's monthly usage", "org's monthly spend": "Org's monthly spend", "channel's monthly spend": "Channel's monthly spend" };

/** The usage limit an error says was reached, or nothing for any other error. */
export function usageLimit(error: string, timezone?: string): UsageLimit | undefined {
  const said = error.trim();
  const out = OUT.exec(said);
  if (out) return { label: out[1]!.toLowerCase() === "extra usage" ? "Extra usage" : "Usage credits", everything: false, ...resetIn(out[2]!, timezone) };
  const hit = HIT.exec(said);
  if (!hit) return undefined;
  const name = (hit[1] ?? "").toLowerCase().replace(/’/g, "'");
  const whole = Object.hasOwn(WHOLE, name) ? WHOLE[name] : undefined;
  return { label: whole ?? hit[1]!, everything: whole !== undefined, ...resetIn(hit[2]!, timezone) };
}

function resetIn(rest: string, timezone: string | undefined): Pick<UsageLimit, "resets"> {
  const [, at, zone] = RESETS.exec(rest) ?? [];
  return at ? { resets: zone && zone !== timezone ? `${at} (${zone})` : at } : {};
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** "3pm", "10:30am", "Dec 8, 2pm", "Dec 8, 2pm (UTC)". */
const RESET_AT = /^(?:([a-z]{3})[a-z]* (\d{1,2}),? (?:at )?)?(1[0-2]|0?[1-9])(?::([0-5]\d))? ?([ap])m(?: \(([^)]+)\))?$/i;
const HOUR_MS = 3_600_000;
/** A date this far back is next year's. */
const YEAR_TURN_MS = 180 * 24 * HOUR_MS;

/**
 * The usage limit of the whole account an error says was reached, and when
 * it is over where that can be read: null for any other error, and for a
 * limit another model may not have. A time just past is an hour from now, as
 * the limit lifts late.
 */
export function accountLimit(error: string, now: number, timezone: string): { until?: number } | null {
  const limit = usageLimit(error, timezone);
  if (!limit?.everything) return null;
  const [, month, day, hour, minute, half, named] = RESET_AT.exec(limit.resets ?? "") ?? [];
  const zone = named ?? timezone;
  const months = MONTHS.indexOf(month?.toLowerCase() ?? "") + 1;
  if (!hour || !isZone(zone) || (month && !months)) return {};
  const time = { hour: (Number(hour) % 12) + (half!.toLowerCase() === "p" ? 12 : 0), minute: Number(minute ?? 0) };
  const today = dateAt(now, zone);
  let until = instantOf({ ...(month ? { year: today.year, month: months, day: Number(day) } : today), ...time }, zone);
  if (month && now - until > YEAR_TURN_MS) until = instantOf({ year: today.year + 1, month: months, day: Number(day), ...time }, zone);
  // A clock time well past is tomorrow's.
  if (!month && now - until >= HOUR_MS) until = instantOf({ ...addDays(today, 1), ...time }, zone);
  if (until > now) return { until };
  return now - until < HOUR_MS ? { until: now + HOUR_MS } : {};
}
