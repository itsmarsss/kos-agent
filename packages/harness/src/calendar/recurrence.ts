import { addDays, type CivilDate, daysBetween, daysInMonth, formatDate, parseDate, weekdayOf } from "./zone.js";

/**
 * Repeating events: a subset of RFC 5545 RRULE, expanded on the wall clock.
 *
 * Supported: FREQ (DAILY, WEEKLY, MONTHLY, YEARLY), INTERVAL, COUNT or
 * UNTIL, BYDAY (weekdays; with an ordinal such as 2TU or -1FR in a MONTHLY
 * rule), BYMONTHDAY (MONTHLY and YEARLY, negative from the month's end) and
 * BYMONTH (YEARLY). WKST is accepted and must be MO. Anything else is
 * refused by name, never ignored, so a rule never repeats differently from
 * how it reads. A date the rule names that a month does not have (the 31st
 * in April, 29 February) is skipped, as RFC 5545 says.
 *
 * Expansion yields dates; the event's time of day and zone turn each into
 * an instant (local.ts), which is what keeps a weekly 09:00 at 09:00 across
 * a daylight-saving change. The first occurrence is always the event's own
 * start, as RFC 5545 counts DTSTART.
 */

export type Frequency = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

export interface WeekdayRule {
  /** 0 Monday to 6 Sunday. */
  day: number;
  /** In a MONTHLY rule, which of the month's such days: 1 the first, -1 the last; absent for every one. */
  nth?: number;
}

export interface Rule {
  freq: Frequency;
  interval: number;
  count?: number;
  /** Last date an occurrence may start on, inclusive. */
  until?: CivilDate;
  byDay?: WeekdayRule[];
  byMonthDay?: number[];
  byMonth?: number[];
}

const DAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
const FREQS = new Set<Frequency>(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]);
/** The most occurrences one rule may name, and the most dates one expansion walks. */
export const MAX_COUNT = 1000;
const MAX_STEPS = 200_000;

function intIn(text: string, name: string, min: number, max: number): number {
  if (!/^-?\d+$/.test(text)) throw new Error(`${name} must be a whole number`);
  const n = Number(text);
  if (n < min || n > max) throw new Error(`${name} must be between ${min} and ${max}`);
  return n;
}

function listOf(text: string): string[] {
  return text.split(",").map((s) => s.trim()).filter(Boolean);
}

/** A rule from its RRULE text ("FREQ=WEEKLY;BYDAY=MO,WE"), with or without the "RRULE:" prefix. Throws on anything outside the subset. */
export function parseRule(text: string): Rule {
  const body = text.trim().replace(/^RRULE:/i, "");
  if (!body) throw new Error("a repeat rule is empty");
  const parts = new Map<string, string>();
  for (const part of body.split(";").filter(Boolean)) {
    const [rawKey, ...rest] = part.split("=");
    const key = (rawKey ?? "").trim().toUpperCase();
    const value = rest.join("=").trim().toUpperCase();
    if (!key || !value) throw new Error(`"${part}" is not KEY=VALUE`);
    if (parts.has(key)) throw new Error(`${key} is given twice`);
    parts.set(key, value);
  }
  const freq = parts.get("FREQ") as Frequency | undefined;
  if (!freq || !FREQS.has(freq)) throw new Error("FREQ must be DAILY, WEEKLY, MONTHLY or YEARLY");
  const rule: Rule = { freq, interval: 1 };
  for (const [key, value] of parts) {
    switch (key) {
      case "FREQ":
        break;
      case "INTERVAL":
        rule.interval = intIn(value, "INTERVAL", 1, 1000);
        break;
      case "COUNT":
        rule.count = intIn(value, "COUNT", 1, MAX_COUNT);
        break;
      case "UNTIL": {
        const m = /^(\d{4})(\d{2})(\d{2})(T\d{6}Z?)?$/.exec(value);
        const until = m ? parseDate(`${m[1]}-${m[2]}-${m[3]}`) : undefined;
        if (!until) throw new Error("UNTIL must be a real date, YYYYMMDD, between 1900 and 2200");
        rule.until = until;
        break;
      }
      case "BYDAY":
        rule.byDay = listOf(value).map((code) => {
          const m = /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.exec(code);
          if (!m) throw new Error(`BYDAY "${code}" is not a weekday such as MO or 2TU`);
          const day = DAY_CODES.indexOf(m[2] as (typeof DAY_CODES)[number]);
          if (m[1] === undefined) return { day };
          const nth = intIn(m[1].replace("+", ""), "a BYDAY ordinal", -5, 5);
          if (nth === 0) throw new Error("a BYDAY ordinal cannot be 0");
          return { day, nth };
        });
        break;
      case "BYMONTHDAY":
        rule.byMonthDay = listOf(value).map((d) => {
          const n = intIn(d, "BYMONTHDAY", -31, 31);
          if (n === 0) throw new Error("BYMONTHDAY cannot be 0");
          return n;
        });
        break;
      case "BYMONTH":
        rule.byMonth = listOf(value).map((m) => intIn(m, "BYMONTH", 1, 12));
        break;
      case "WKST":
        if (value !== "MO") throw new Error("only WKST=MO is supported");
        break;
      default:
        throw new Error(`${key} is not supported; the rule may use FREQ, INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY and BYMONTH`);
    }
  }
  if (rule.count !== undefined && rule.until) throw new Error("COUNT and UNTIL cannot both be given");
  if (rule.byDay?.some((d) => d.nth !== undefined) && rule.freq !== "MONTHLY") throw new Error("a BYDAY ordinal such as 2TU is for FREQ=MONTHLY only");
  if (rule.byMonthDay && rule.freq !== "MONTHLY" && rule.freq !== "YEARLY") throw new Error("BYMONTHDAY is for FREQ=MONTHLY or YEARLY");
  if (rule.byMonth && rule.freq !== "YEARLY") throw new Error("BYMONTH is for FREQ=YEARLY");
  if (rule.byDay && rule.byMonthDay) throw new Error("BYDAY and BYMONTHDAY cannot both be given");
  if (rule.byDay && rule.freq === "YEARLY") throw new Error("BYDAY is for FREQ=DAILY, WEEKLY or MONTHLY");
  return rule;
}

/** The rule as RRULE text, normalised. */
export function formatRule(rule: Rule): string {
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval !== 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.count !== undefined) parts.push(`COUNT=${rule.count}`);
  if (rule.until) parts.push(`UNTIL=${formatDate(rule.until).replace(/-/g, "")}`);
  if (rule.byDay) parts.push(`BYDAY=${rule.byDay.map((d) => `${d.nth ?? ""}${DAY_CODES[d.day]}`).join(",")}`);
  if (rule.byMonthDay) parts.push(`BYMONTHDAY=${rule.byMonthDay.join(",")}`);
  if (rule.byMonth) parts.push(`BYMONTH=${rule.byMonth.join(",")}`);
  return parts.join(";");
}

function compare(a: CivilDate, b: CivilDate): number {
  return daysBetween(b, a);
}

/** A day of a month the rule names, or undefined when the month has none (31 in April). */
function monthDay(year: number, month: number, n: number): CivilDate | undefined {
  const length = daysInMonth(year, month);
  const day = n > 0 ? n : length + n + 1;
  return day >= 1 && day <= length ? { year, month, day } : undefined;
}

/** The dates in one month a MONTHLY rule names, sorted. */
function monthDates(rule: Rule, year: number, month: number, start: CivilDate): CivilDate[] {
  const found: CivilDate[] = [];
  if (rule.byMonthDay) {
    for (const n of rule.byMonthDay) {
      const d = monthDay(year, month, n);
      if (d) found.push(d);
    }
  } else if (rule.byDay) {
    const length = daysInMonth(year, month);
    for (const { day, nth } of rule.byDay) {
      const matches: CivilDate[] = [];
      for (let d = 1; d <= length; d++) if (weekdayOf({ year, month, day: d }) === day) matches.push({ year, month, day: d });
      if (nth === undefined) found.push(...matches);
      else {
        const pick = nth > 0 ? matches[nth - 1] : matches[matches.length + nth];
        if (pick) found.push(pick);
      }
    }
  } else {
    const d = monthDay(year, month, start.day);
    if (d) found.push(d);
  }
  const unique = new Map(found.map((d) => [formatDate(d), d]));
  return [...unique.values()].sort(compare);
}

/** The first day of the rule's k-th period: the day, its week's Monday, the 1st of its month, 1 January of its year. */
function periodStart(rule: Rule, start: CivilDate, k: number): CivilDate {
  switch (rule.freq) {
    case "DAILY":
      return addDays(start, k * rule.interval);
    case "WEEKLY":
      return addDays(start, -weekdayOf(start) + 7 * rule.interval * k);
    case "MONTHLY": {
      const index = start.year * 12 + (start.month - 1) + k * rule.interval;
      return { year: Math.floor(index / 12), month: (index % 12) + 1, day: 1 };
    }
    case "YEARLY":
      return { year: start.year + k * rule.interval, month: 1, day: 1 };
  }
}

/** The dates of one period of the rule (a day, a week, a month, a year), sorted. */
function periodDates(rule: Rule, start: CivilDate, k: number): CivilDate[] {
  switch (rule.freq) {
    case "DAILY": {
      const d = addDays(start, k * rule.interval);
      return !rule.byDay || rule.byDay.some((b) => b.day === weekdayOf(d)) ? [d] : [];
    }
    case "WEEKLY": {
      const monday = addDays(start, -weekdayOf(start) + 7 * rule.interval * k);
      const days = rule.byDay ? [...new Set(rule.byDay.map((b) => b.day))].sort((a, b) => a - b) : [weekdayOf(start)];
      return days.map((d) => addDays(monday, d));
    }
    case "MONTHLY": {
      const index = start.year * 12 + (start.month - 1) + k * rule.interval;
      return monthDates(rule, Math.floor(index / 12), (index % 12) + 1, start);
    }
    case "YEARLY": {
      const year = start.year + k * rule.interval;
      // BYMONTHDAY with no BYMONTH names that day of every month (RFC 5545 3.3.10).
      const months = rule.byMonth ? [...new Set(rule.byMonth)].sort((a, b) => a - b) : rule.byMonthDay ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [start.month];
      const days = rule.byMonthDay ?? [start.day];
      const found: CivilDate[] = [];
      for (const month of months) for (const n of days) {
        const d = monthDay(year, month, n);
        if (d) found.push(d);
      }
      return found.sort(compare);
    }
  }
}

/** The rule's period that holds a date, counted from its start's: 0 at the start. */
function periodOf(rule: Rule, start: CivilDate, date: CivilDate): number {
  switch (rule.freq) {
    case "DAILY":
      return Math.floor(daysBetween(start, date) / rule.interval);
    case "WEEKLY":
      return Math.floor(daysBetween(addDays(start, -weekdayOf(start)), addDays(date, -weekdayOf(date))) / 7 / rule.interval);
    case "MONTHLY":
      return Math.floor((date.year * 12 + date.month - (start.year * 12 + start.month)) / rule.interval);
    case "YEARLY":
      return Math.floor((date.year - start.year) / rule.interval);
  }
}

export interface ExpandOptions {
  /** Dates before this are not wanted: a rule without COUNT starts its walk near it rather than at the series' start. */
  from?: CivilDate;
  /** The most dates given back. */
  limit?: number;
}

/**
 * The dates a rule repeats on, from its start, in order, up to and
 * including `through` (or the rule's own end, whichever comes first).
 * `skip` names dates ("YYYY-MM-DD") left out; they still count toward COUNT.
 *
 * Without COUNT nothing before `from` needs counting, so the walk begins a
 * period before it: a read decades after a daily series began costs what a
 * read of its first week does. With COUNT the walk is bounded by the count.
 */
export function expandDates(rule: Rule, start: CivilDate, through: CivilDate, skip: ReadonlySet<string> = new Set(), options: ExpandOptions = {}): CivilDate[] {
  const out: CivilDate[] = [];
  const { from } = options;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  let counted = 0;
  const take = (d: CivilDate): boolean => {
    if (rule.until && compare(d, rule.until) > 0) return false;
    if (compare(d, through) > 0) return false;
    counted += 1;
    if (!skip.has(formatDate(d)) && !(from && compare(d, from) < 0)) out.push(d);
    return (rule.count === undefined || counted < rule.count) && out.length < limit;
  };
  // The start is always the first occurrence, whether or not the rule names it.
  if (!take(start)) return out;
  const first = from && rule.count === undefined ? Math.max(0, periodOf(rule, start, from) - 1) : 0;
  let steps = 0;
  for (let k = first; steps < MAX_STEPS; k++) {
    // A period that begins past the end ends the walk, whether or not it names a date.
    const begins = periodStart(rule, start, k);
    if ((rule.until && compare(begins, rule.until) > 0) || compare(begins, through) > 0) return out;
    const dates = periodDates(rule, start, k);
    steps += 1 + dates.length;
    for (const d of dates) {
      if (compare(d, start) <= 0) continue;
      if (!take(d)) return out;
    }
  }
  return out;
}
