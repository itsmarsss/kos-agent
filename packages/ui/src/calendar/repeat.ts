import { addDays, daysBetween, isDay, weekdayOf, type Day } from "./time.js";

/**
 * How a KOS event repeats, as Google Calendar asks it: presets read from the
 * event's own day, a custom rule (every N days, weeks, months or years; the
 * weekdays; a month's day or its nth weekday; an end), and the rule in a
 * sentence. It writes only what KOS takes (docs/calendar.md, Repeating), in
 * KOS's own order, so a rule read here and written back is the same text.
 * A rule the editor cannot show (KOS or another surface made it) is said in
 * words and kept as it is until it is replaced.
 *
 * The same rules, words and test vectors are DeviceCore's (CalendarRepeatRule
 * in CalendarRepeat.swift; repeat.vectors.json): the words are KOS's own
 * English, never the browser's, so both sides say a rule the same.
 */

export type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export type Weekday = "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU";

export const WEEKDAYS: readonly Weekday[] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const DAY_NAMES: Record<Weekday, string> = { MO: "Monday", TU: "Tuesday", WE: "Wednesday", TH: "Thursday", FR: "Friday", SA: "Saturday", SU: "Sunday" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ORDINALS: Record<string, string> = { "1": "first", "2": "second", "3": "third", "4": "fourth", "5": "fifth", "-1": "last" };
const UNITS: Record<Freq, string> = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" };
const WORK_WEEK = "MO,TU,WE,TH,FR";

export const shortDay = (d: Weekday): string => DAY_NAMES[d].slice(0, 3);
export const dayName = (d: Weekday): string => DAY_NAMES[d];

/** How a repeat ends. */
export type Ends = { kind: "never" } | { kind: "until"; date: Day } | { kind: "count"; count: number };

/** A rule as the editor holds it. */
export interface Repeat {
  freq: Freq;
  /** 1 to 1000. */
  interval: number;
  /** WEEKLY: the days, Monday first; none repeats on the start's own. */
  days: Weekday[];
  /** MONTHLY: a day of the month (-1 the last), or the nth weekday (-1 the last); null repeats on the start's date. */
  monthly: { by: "day"; day: number } | { by: "nth"; nth: number; weekday: Weekday } | null;
  /** YEARLY: a month and its day; null repeats on the start's date. */
  yearly: { month: number; day: number } | null;
  ends: Ends;
}

/** A day of the start as rules name it. */
export const weekdayCode = (day: Day): Weekday => WEEKDAYS[(weekdayOf(day) + 6) % 7]!;

/** Which of its month's such weekdays a day is: 1 to 5, and whether it is the last. */
export function nthOf(day: Day): { nth: number; last: boolean } {
  const date = Number(day.slice(8, 10));
  return { nth: Math.ceil(date / 7), last: addDays(day, 7).slice(5, 7) !== day.slice(5, 7) };
}

function parts(rule: string): Map<string, string> | null {
  const map = new Map<string, string>();
  for (const part of rule.split(";")) {
    const [key, value, extra] = part.split("=");
    if (!key || !value || extra !== undefined || map.has(key)) return null;
    map.set(key, value);
  }
  return map;
}

const untilDay = (v: string): Day | null => (/^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null);

/** The rule in KOS's own order: FREQ, INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY, BYMONTH (calendar/recurrence.ts formatRule). */
export function formatRepeat(r: Repeat): string {
  const out = [`FREQ=${r.freq}`];
  if (r.interval !== 1) out.push(`INTERVAL=${r.interval}`);
  if (r.ends.kind === "count") out.push(`COUNT=${r.ends.count}`);
  if (r.ends.kind === "until") out.push(`UNTIL=${r.ends.date.replaceAll("-", "")}`);
  if (r.freq === "WEEKLY" && r.days.length) out.push(`BYDAY=${WEEKDAYS.filter((d) => r.days.includes(d)).join(",")}`);
  if (r.freq === "MONTHLY" && r.monthly?.by === "nth") out.push(`BYDAY=${r.monthly.nth}${r.monthly.weekday}`);
  if (r.freq === "MONTHLY" && r.monthly?.by === "day") out.push(`BYMONTHDAY=${r.monthly.day}`);
  if (r.freq === "YEARLY" && r.yearly) out.push(`BYMONTHDAY=${r.yearly.day}`, `BYMONTH=${r.yearly.month}`);
  return out.join(";");
}

/** A rule the editor can show and write back unchanged, or null for one it cannot (it is then kept, and said in words). */
export function parseRepeat(rule: string): Repeat | null {
  const p = parts(rule);
  if (!p) return null;
  const freq = p.get("FREQ") as Freq | undefined;
  if (!freq || !(freq in UNITS)) return null;
  if ([...p.keys()].some((k) => !["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH"].includes(k))) return null;
  const interval = Number(p.get("INTERVAL") ?? "1");
  const count = p.has("COUNT") ? Number(p.get("COUNT")) : null;
  const until = p.has("UNTIL") ? untilDay(p.get("UNTIL")!) : null;
  if (!Number.isInteger(interval) || interval < 1 || interval > 1000) return null;
  if ((p.has("COUNT") && !(Number.isInteger(count) && count! >= 1 && count! <= 1000)) || (p.has("UNTIL") && !until)) return null;
  const ends: Ends = count !== null ? { kind: "count", count } : until ? { kind: "until", date: until } : { kind: "never" };
  const r: Repeat = { freq, interval, days: [], monthly: null, yearly: null, ends };
  const byDay = p.get("BYDAY");
  const byMonthDay = p.get("BYMONTHDAY");
  const byMonth = p.get("BYMONTH");
  if (freq === "DAILY" && (byDay || byMonthDay || byMonth)) return null;
  if (freq === "WEEKLY") {
    if (byMonthDay || byMonth) return null;
    if (byDay) {
      const days = byDay.split(",");
      if (!days.every((d): d is Weekday => (WEEKDAYS as readonly string[]).includes(d))) return null;
      r.days = days;
    }
  }
  if (freq === "MONTHLY") {
    if (byMonth || (byDay && byMonthDay)) return null;
    const nth = byDay ? /^(-1|[1-5])(MO|TU|WE|TH|FR|SA|SU)$/.exec(byDay) : null;
    if (byDay && !nth) return null;
    if (nth) r.monthly = { by: "nth", nth: Number(nth[1]), weekday: nth[2] as Weekday };
    if (byMonthDay) {
      const day = Number(byMonthDay);
      if (!/^-?\d+$/.test(byMonthDay) || !((day >= 1 && day <= 31) || day === -1)) return null;
      r.monthly = { by: "day", day };
    }
  }
  if (freq === "YEARLY") {
    if (byDay || !byMonth !== !byMonthDay) return null;
    if (byMonth && byMonthDay) {
      const month = Number(byMonth);
      const day = Number(byMonthDay);
      if (!/^\d+$/.test(byMonth) || !/^\d+$/.test(byMonthDay) || month < 1 || month > 12 || day < 1 || day > 31) return null;
      r.yearly = { month, day };
    }
  }
  // Written back, it must be the same text: KOS's own order, the weekdays Monday first.
  return formatRepeat(r) === rule ? r : null;
}

const dateWords = (day: Day): string => `${MONTHS[Number(day.slice(5, 7)) - 1]!.slice(0, 3)} ${Number(day.slice(8, 10))}, ${day.slice(0, 4)}`;
const ordinalDay = (code: string): string | null => {
  const m = /^(-?\d)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(code);
  if (!m) return null;
  const name = DAY_NAMES[m[2] as Weekday];
  return m[1] ? `the ${ORDINALS[m[1]] ?? `${m[1]}th`} ${name}` : `every ${name}`;
};

/**
 * Any rule KOS takes in a sentence, with `start` (the event's first day) for
 * one that repeats on it: "Every 2 weeks on Mon, Wed until Mar 1, 2027",
 * "Every month on the last Friday, 10 times", "Every weekday".
 */
export function repeatSummary(rule: string | null | undefined, start?: Day): string {
  if (!rule) return "Does not repeat";
  const p = parts(rule);
  const freq = p?.get("FREQ") as Freq | undefined;
  if (!p || !freq || !(freq in UNITS)) return "Repeats";
  const interval = Number(p.get("INTERVAL") ?? "1");
  const byDay = p.get("BYDAY");
  const byMonthDay = p.get("BYMONTHDAY");
  const byMonth = p.get("BYMONTH");
  let words = interval > 1 ? `Every ${interval} ${UNITS[freq]}s` : `Every ${UNITS[freq]}`;
  if (byDay === WORK_WEEK && interval === 1 && freq === "WEEKLY") words = "Every weekday";
  else if (byDay && (freq === "WEEKLY" || freq === "DAILY") && byDay.split(",").every((d) => d in DAY_NAMES)) words += ` on ${byDay.split(",").map((d) => shortDay(d as Weekday)).join(", ")}`;
  else if (byDay && freq === "MONTHLY") words += ` on ${byDay.split(",").map((c) => ordinalDay(c) ?? c).join(" and ")}`;
  else if (byMonthDay && freq === "MONTHLY") words += ` on ${byMonthDay.split(",").map((d) => (d === "-1" ? "the last day" : Number(d) < 0 ? `day ${-Number(d)} from the end` : `day ${d}`)).join(" and ")}`;
  else if (freq === "YEARLY" && byMonth && byMonthDay && !byMonth.includes(",") && !byMonthDay.includes(",")) words += ` on ${MONTHS[Number(byMonth) - 1]} ${byMonthDay}`;
  else if (freq === "YEARLY" && byMonth) words += ` in ${byMonth.split(",").map((m) => MONTHS[Number(m) - 1]).join(", ")}`;
  else if (freq === "YEARLY" && byMonthDay) words += ` on day ${byMonthDay} of each month`;
  else if (start && freq === "WEEKLY") words += ` on ${shortDay(weekdayCode(start))}`;
  else if (start && freq === "MONTHLY") words += ` on day ${Number(start.slice(8, 10))}`;
  else if (start && freq === "YEARLY") words += ` on ${MONTHS[Number(start.slice(5, 7)) - 1]} ${Number(start.slice(8, 10))}`;
  const until = p.get("UNTIL");
  const count = p.get("COUNT");
  if (until && untilDay(until)) words += ` until ${dateWords(untilDay(until)!)}`;
  else if (count) words += `, ${count === "1" ? "once" : `${count} times`}`;
  return words;
}

/** A preset as the editor offers it for a start day. */
export interface RepeatPreset {
  key: "none" | "daily" | "weekly" | "monthly-nth" | "monthly-last" | "monthly-day" | "yearly" | "weekdays";
  label: string;
  /** The rule without an end; null for none. */
  rule: string | null;
}

/** Google Calendar's presets, read from the start day: "Weekly on Thursday", "Monthly on the first Thursday", "Annually on December 3". */
export function presetsFor(start: Day): RepeatPreset[] {
  const code = weekdayCode(start);
  const { nth, last } = nthOf(start);
  const date = Number(start.slice(8, 10));
  const month = Number(start.slice(5, 7));
  return [
    { key: "none", label: "Does not repeat", rule: null },
    { key: "daily", label: "Daily", rule: "FREQ=DAILY" },
    { key: "weekly", label: `Weekly on ${dayName(code)}`, rule: `FREQ=WEEKLY;BYDAY=${code}` },
    ...(nth <= 4 ? [{ key: "monthly-nth" as const, label: `Monthly on the ${ORDINALS[String(nth)]} ${dayName(code)}`, rule: `FREQ=MONTHLY;BYDAY=${nth}${code}` }] : []),
    ...(last ? [{ key: "monthly-last" as const, label: `Monthly on the last ${dayName(code)}`, rule: `FREQ=MONTHLY;BYDAY=-1${code}` }] : []),
    { key: "monthly-day", label: `Monthly on day ${date}`, rule: `FREQ=MONTHLY;BYMONTHDAY=${date}` },
    { key: "yearly", label: `Annually on ${MONTHS[month - 1]} ${date}`, rule: `FREQ=YEARLY;BYMONTHDAY=${date};BYMONTH=${month}` },
    { key: "weekdays", label: "Every weekday (Monday to Friday)", rule: `FREQ=WEEKLY;BYDAY=${WORK_WEEK}` },
  ];
}

/** A rule without its end, which is what a preset names. */
export function withoutEnd(rule: string): string {
  return rule
    .split(";")
    .filter((p) => !p.startsWith("COUNT=") && !p.startsWith("UNTIL="))
    .join(";");
}

/** A rule with an end put on it, in KOS's order; one the editor cannot show is kept as it is. */
export function withEnd(rule: string, ends: Ends): string {
  const r = parseRepeat(withoutEnd(rule));
  return r ? formatRepeat({ ...r, ends }) : rule;
}

/** The editor's starting point for Custom: the rule as it is, or every week on the start's weekday. */
export function customFrom(rule: string | null, start: Day): Repeat {
  const r = rule ? parseRepeat(rule) : null;
  if (r) return { ...r, days: r.freq === "WEEKLY" && r.days.length === 0 ? [weekdayCode(start)] : r.days };
  return { freq: "WEEKLY", interval: 1, days: [weekdayCode(start)], monthly: null, yearly: null, ends: { kind: "never" } };
}

/** What is wrong with a rule's end for a start day; null when KOS will take it. */
export function endProblem(ends: Ends, start: Day): string | null {
  if (ends.kind === "count" && !(Number.isInteger(ends.count) && ends.count >= 1 && ends.count <= 1000)) return "Repeat 1 to 1,000 times.";
  if (ends.kind === "until" && daysBetween(start, ends.date) < 0) return "The last day must be on or after the first.";
  return null;
}

// The draft: how an editor holds a rule while it is changed.

/** How a draft repeats, as an editor holds it. */
export interface RepeatDraft {
  /** A preset, Custom, or none. */
  repeat: RepeatPreset["key"] | "custom";
  /** Custom's rule, its end aside. */
  custom: Repeat;
  ends: "never" | "until" | "count";
  until: Day;
  count: string;
  /** A rule the editor cannot show, kept as it is until the owner replaces it. */
  kept: string | null;
  /** The first day the draft was opened on: moved off it, Custom's month day, nth weekday and date follow the new one. */
  origin: Day;
}

/**
 * How an event's rule opens: its preset when it is one exactly, else Custom
 * with the rule as it is (so saved untouched it is the same text), or kept
 * whole when the editor cannot show it.
 */
export function repeatDraftOf(rule: string | null, start: Day): RepeatDraft {
  const plain: RepeatDraft = { repeat: "none", custom: customFrom(null, start), ends: "never", until: addDays(start, 30), count: "10", kept: null, origin: start };
  if (!rule) return plain;
  const r = parseRepeat(rule);
  if (!r) return { ...plain, repeat: "custom", kept: rule };
  const preset = presetsFor(start).find((p) => p.rule === withoutEnd(rule));
  return {
    ...plain,
    repeat: preset?.key ?? "custom",
    custom: { ...r, ends: { kind: "never" } },
    ends: r.ends.kind,
    ...(r.ends.kind === "until" ? { until: r.ends.date } : {}),
    ...(r.ends.kind === "count" ? { count: String(r.ends.count) } : {}),
  };
}

/**
 * The preset a key stands for on a start day: one the day offers. A month's
 * nth weekday moved onto its last week becomes "the last", and the last
 * moved off it becomes the nth; every day offers one of the two.
 */
export function offeredKey(key: RepeatDraft["repeat"], start: Day): RepeatDraft["repeat"] {
  if (key === "none" || key === "custom" || presetsFor(start).some((p) => p.key === key)) return key;
  return key === "monthly-nth" ? "monthly-last" : key === "monthly-last" ? "monthly-nth" : "custom";
}

/** Custom's rule read again for a new first day: a month's day, its nth (or last) weekday and a year's date are the day's own. */
export function rederive(r: Repeat, start: Day): Repeat {
  const { nth, last } = nthOf(start);
  const date = Number(start.slice(8, 10));
  if (r.freq === "MONTHLY" && r.monthly?.by === "nth") return { ...r, monthly: { by: "nth", nth: (r.monthly.nth === -1 && last) || nth > 4 ? -1 : nth, weekday: weekdayCode(start) } };
  if (r.freq === "MONTHLY" && r.monthly?.by === "day" && r.monthly.day > 0) return { ...r, monthly: { by: "day", day: date } };
  if (r.freq === "YEARLY" && r.yearly) return { ...r, yearly: { month: Number(start.slice(5, 7)), day: date } };
  return r;
}

/** The rule a draft makes for a first day, or null for none: never null for a rule that was chosen, whatever day it moves to. */
export function ruleFrom(d: RepeatDraft, start: Day): string | null {
  if (d.kept) return d.kept;
  if (d.repeat === "none") return null;
  const count = Number(d.count);
  const ends: Ends = d.ends === "until" ? { kind: "until", date: d.until } : d.ends === "count" && Number.isInteger(count) && count > 0 ? { kind: "count", count } : { kind: "never" };
  if (d.repeat === "custom") return formatRepeat({ ...(start === d.origin ? d.custom : rederive(d.custom, start)), ends });
  const preset = presetsFor(start).find((p) => p.key === offeredKey(d.repeat, start))!;
  return withEnd(preset.rule!, ends);
}

// A whole series moved by a drag.

const shiftDay = (code: Weekday, days: number): Weekday => WEEKDAYS[(((WEEKDAYS.indexOf(code) + days) % 7) + 7) % 7]!;

/**
 * A series' rule after its days move by `days` (a drag of "all of them"):
 * the weekdays, the month's days and the year's date it names move with it,
 * the last day it may start on too. Null when the rule cannot say the move
 * (a month's nth weekday moved by other than whole weeks, the last day of a
 * month, months named alone): then only the one occurrence moves.
 */
export function shiftRule(rule: string, days: number): string | null {
  if (days === 0) return rule;
  const p = parts(rule);
  const freq = p?.get("FREQ");
  if (!p || !freq) return null;
  const out: string[] = [];
  for (const [key, value] of p) {
    let next = value;
    if (key === "UNTIL") {
      const day = untilDay(value);
      if (!day) return null;
      next = addDays(day, days).replaceAll("-", "");
    } else if (key === "BYDAY") {
      const codes = value.split(",").map((c) => /^(-?\d)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(c));
      if (codes.some((m) => !m)) return null;
      if (codes.some((m) => m![1])) {
        // The nth weekday of a month moves only by whole weeks, and stays inside the month's first four or its last.
        if (days % 7 !== 0) return null;
        const moved = codes.map((m) => (m![1] ? Number(m![1]) : 0) + days / 7);
        if (codes.some((m) => Number(m![1]) === -1) || moved.some((n) => n < 1 || n > 4)) return null;
        next = codes.map((m, i) => `${moved[i]}${m![2]}`).join(",");
      } else {
        const moved = codes.map((m) => shiftDay(m![2] as Weekday, days));
        next = WEEKDAYS.filter((d) => moved.includes(d)).join(",");
      }
    } else if (key === "BYMONTHDAY") {
      if (freq === "YEARLY" && p.has("BYMONTH")) {
        // A year's date moves as a date: across a month's end into the next month.
        if (value.includes(",") || p.get("BYMONTH")!.includes(",")) return null;
        const from = `2001-${p.get("BYMONTH")!.padStart(2, "0")}-${value.padStart(2, "0")}`;
        if (!isDay(from)) return null;
        const date = addDays(from, days);
        next = String(Number(date.slice(8, 10)));
        p.set("BYMONTH", String(Number(date.slice(5, 7))));
      } else {
        const moved = value.split(",").map((d) => Number(d) + days);
        if (value.split(",").some((d) => Number(d) < 0) || moved.some((d) => d < 1 || d > 31)) return null;
        next = moved.join(",");
      }
    } else if (key === "BYMONTH" && !p.has("BYMONTHDAY")) return null;
    out.push(`${key}=${key === "BYMONTH" ? p.get("BYMONTH") : next}`);
  }
  return out.join(";");
}
