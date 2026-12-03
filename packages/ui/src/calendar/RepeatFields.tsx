import type { ReactElement } from "react";

import { Select } from "../Select.js";
import { customFrom, dayName, formatRepeat, nthOf, presetsFor, repeatSummary, shortDay, weekdayCode, WEEKDAYS, withEnd, type Freq, type Repeat, type RepeatPreset } from "./repeat.js";
import { isDay, type Day } from "./time.js";

/** How a draft repeats, as the sheet holds it. */
export interface RepeatDraft {
  /** A preset, Custom, or none. */
  repeat: RepeatPreset["key"] | "custom";
  /** Custom's rule, its end aside. */
  custom: Repeat;
  ends: "never" | "until" | "count";
  until: Day;
  count: string;
  /** A rule this editor cannot show, kept as it is until the owner replaces it. */
  kept: string | null;
}

const FREQ_WORDS: { value: Freq; one: string; many: string }[] = [
  { value: "DAILY", one: "day", many: "days" },
  { value: "WEEKLY", one: "week", many: "weeks" },
  { value: "MONTHLY", one: "month", many: "months" },
  { value: "YEARLY", one: "year", many: "years" },
];
const ORDINAL_WORDS: Record<string, string> = { "1": "first", "2": "second", "3": "third", "4": "fourth", "-1": "last" };

/**
 * Repeats, as Google Calendar asks it: a preset read from the start day,
 * or Custom (every N days, weeks, months or years; which weekdays; a
 * month's day or its nth weekday), then when it ends, and the rule in a
 * sentence under them. A rule this editor cannot show is said in words and
 * kept, with Replace to start a new one. A repeating event's rule is the
 * whole series', and says so.
 */
export function RepeatFields({ value, start, series, rule, onChange }: { value: RepeatDraft; start: Day; series: boolean; rule: string | null; onChange: (next: Partial<RepeatDraft>) => void }): ReactElement {
  if (value.kept) {
    return (
      <div className="cal-repeat">
        <p className="cal-repeat-summary">{repeatSummary(value.kept, start)}</p>
        <p className="hint">Made elsewhere in a way this form cannot show; it is kept as it is.</p>
        <button type="button" className="btn btn--sm" onClick={() => onChange({ kept: null, repeat: "custom", custom: customFrom(null, start), ends: "never" })}>
          Replace
        </button>
      </div>
    );
  }
  const presets = presetsFor(start);
  const c = value.custom;
  const setCustom = (next: Partial<Repeat>): void => onChange({ custom: { ...c, ...next } });
  const { nth, last } = nthOf(start);
  const code = weekdayCode(start);
  const monthlyValue = c.monthly?.by === "nth" ? `nth:${c.monthly.nth}` : "day";
  return (
    <div className="cal-repeat">
      <Select
        label="Repeats"
        value={value.repeat}
        options={[...presets.map((p) => ({ value: p.key, label: p.label })), { value: "custom", label: "Custom…" }]}
        onChange={(key) => onChange(key === "custom" ? { repeat: "custom", custom: customFrom(value.repeat === "none" ? null : rule, start) } : { repeat: key as RepeatPreset["key"] })}
      />
      {value.repeat === "custom" && (
        <div className="cal-repeat-custom">
          <span className="cal-form-when">
            <span className="cal-form-label">Every</span>
            <input
              type="number"
              className="kos-input kos-input--n"
              aria-label="Every how many"
              min={1}
              max={1000}
              value={c.interval}
              onChange={(e) => setCustom({ interval: Math.max(1, Math.min(1000, Math.floor(Number(e.target.value) || 1))) })}
            />
            <Select
              label="Repeat unit"
              value={c.freq}
              options={FREQ_WORDS.map((f) => ({ value: f.value, label: c.interval === 1 ? f.one : f.many }))}
              onChange={(freq) => setCustom({ freq: freq as Freq, days: freq === "WEEKLY" && c.days.length === 0 ? [code] : c.days, monthly: freq === "MONTHLY" ? (c.monthly ?? { by: "day", day: Number(start.slice(8, 10)) }) : c.monthly, yearly: freq === "YEARLY" ? (c.yearly ?? { month: Number(start.slice(5, 7)), day: Number(start.slice(8, 10)) }) : c.yearly })}
            />
          </span>
          {c.freq === "WEEKLY" && (
            <div className="chips chips--sm cal-repeat-days" role="group" aria-label="On these days">
              {WEEKDAYS.map((d) => (
                <button key={d} type="button" aria-pressed={c.days.includes(d)} aria-label={dayName(d)} onClick={() => setCustom({ days: c.days.includes(d) ? c.days.filter((x) => x !== d) : [...c.days, d] })}>
                  {shortDay(d)}
                </button>
              ))}
            </div>
          )}
          {c.freq === "MONTHLY" && (
            <Select
              label="On which day of the month"
              value={monthlyValue}
              options={[
                { value: "day", label: `On day ${Number(start.slice(8, 10))}` },
                ...(nth <= 4 ? [{ value: `nth:${nth}`, label: `On the ${ORDINAL_WORDS[String(nth)]} ${dayName(code)}` }] : []),
                ...(last ? [{ value: "nth:-1", label: `On the last ${dayName(code)}` }] : []),
              ]}
              onChange={(v) => setCustom({ monthly: v === "day" ? { by: "day", day: Number(start.slice(8, 10)) } : { by: "nth", nth: Number(v.slice(4)), weekday: code } })}
            />
          )}
        </div>
      )}
      {value.repeat !== "none" && (
        <span className="cal-form-when">
          <Select
            label="Ends"
            value={value.ends}
            options={[
              { value: "never", label: "Never ends" },
              { value: "until", label: "Ends on a day" },
              { value: "count", label: "Ends after a number of times" },
            ]}
            onChange={(ends) => onChange({ ends: ends as RepeatDraft["ends"] })}
          />
          {value.ends === "until" && <input type="date" className="kos-input kos-input--time cal-input-date" aria-label="Last day it repeats on" value={value.until} onChange={(e) => isDay(e.target.value) && onChange({ until: e.target.value })} />}
          {value.ends === "count" && <input type="number" className="kos-input kos-input--n" aria-label="How many times" min={1} max={1000} value={value.count} onChange={(e) => onChange({ count: e.target.value })} />}
        </span>
      )}
      {rule && (
        <p className="cal-repeat-summary" aria-live="polite">
          {repeatSummary(rule, start)}
          {series ? <span className="cal-repeat-series"> · for the whole series</span> : null}
        </p>
      )}
    </div>
  );
}

/** The rule a draft repeats by, or null for none: a kept rule as it is, else the preset's or Custom's with its end. */
export function ruleFrom(d: RepeatDraft, start: Day): string | null {
  if (d.kept) return d.kept;
  if (d.repeat === "none") return null;
  const count = Number(d.count);
  const ends: Repeat["ends"] = d.ends === "until" ? { kind: "until", date: d.until } : d.ends === "count" && Number.isInteger(count) && count > 0 ? { kind: "count", count } : { kind: "never" };
  if (d.repeat === "custom") return formatRepeat({ ...d.custom, ends });
  const preset = presetsFor(start).find((p) => p.key === d.repeat)?.rule;
  return preset ? withEnd(preset, ends) : null;
}
