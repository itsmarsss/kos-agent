import { useCallback, useEffect, useState, type ReactElement } from "react";
import { EmptyState, Field, Switch, Tag } from "@kos/kit";

import { api, HttpError, type CalendarSettings } from "../api.js";
import { FieldRow } from "../kit.js";
import { noteCalendarOn } from "./enabled.js";
import { ReminderList } from "./ReminderList.js";

/**
 * The calendar's settings (docs/calendar.md, Settings): which of the
 * owner's Google calendars KOS reads, how often and how far back and ahead,
 * the reminders KOS sends for Google's events and for its own, and whether
 * each turn is told the owner's schedule. Settings' Save sends them; KOS
 * checks each again and answers with what is in force.
 */

/** The bounds KOS keeps each number to. */
export const LIMITS = { refreshMinutes: [5, 1440], pastDays: [0, 90], futureDays: [1, 365] } as const;
const CALENDARS_MAX = 10;
const CALENDAR_ID = /^[A-Za-z0-9._@#+-]{1,200}$/;

type NumberKey = keyof typeof LIMITS;

/** What the form holds: the numbers as typed. */
export interface SettingsForm {
  calendars: string[];
  refreshMinutes: string;
  pastDays: string;
  futureDays: string;
  googleReminders: number[];
  defaultReminders: number[];
  note: boolean;
}

export function formOf(s: CalendarSettings): SettingsForm {
  return {
    calendars: [...s.google.calendars],
    refreshMinutes: String(s.google.refreshMinutes),
    pastDays: String(s.google.pastDays),
    futureDays: String(s.google.futureDays),
    googleReminders: [...s.google.reminders],
    defaultReminders: [...s.defaultReminders],
    note: s.note,
  };
}

/** What is wrong with each number as typed, by field; none when it can go. */
export function formProblems(f: SettingsForm): Partial<Record<NumberKey, string>> {
  const out: Partial<Record<NumberKey, string>> = {};
  for (const key of Object.keys(LIMITS) as NumberKey[]) {
    const [min, max] = LIMITS[key];
    const n = Number(f[key]);
    if (!/^\d+$/.test(f[key].trim()) || n < min || n > max) out[key] = `A whole number from ${min.toLocaleString("en")} to ${max.toLocaleString("en")}.`;
  }
  return out;
}

/** The change a Save sends: only the parts that differ from what is in force. */
export function settingsChange(f: SettingsForm, was: CalendarSettings): Record<string, unknown> {
  const google: Record<string, unknown> = {};
  if (f.calendars.join("|") !== was.google.calendars.join("|")) google["calendars"] = f.calendars;
  for (const key of Object.keys(LIMITS) as NumberKey[]) if (Number(f[key]) !== was.google[key]) google[key] = Number(f[key]);
  if (f.googleReminders.join() !== was.google.reminders.join()) google["reminders"] = f.googleReminders;
  return {
    ...(Object.keys(google).length ? { google } : {}),
    ...(f.defaultReminders.join() !== was.defaultReminders.join() ? { defaultReminders: f.defaultReminders } : {}),
    ...(f.note !== was.note ? { note: f.note } : {}),
  };
}

export interface CalendarSettingsState {
  form: SettingsForm | null;
  set: (change: Partial<SettingsForm>) => void;
  /** Something differs from what is in force, and every number is one KOS takes. */
  dirty: boolean;
  valid: boolean;
  /** The calendar module is switched off. */
  off: boolean;
  save: () => Promise<void>;
}

/** The settings, read when the section opens, and what Save sends. */
export function useCalendarSettings(open: boolean): CalendarSettingsState {
  const [saved, setSaved] = useState<CalendarSettings | null>(null);
  const [form, setForm] = useState<SettingsForm | null>(null);
  const [off, setOff] = useState(false);
  useEffect(() => {
    if (!open) return;
    void api
      .calendarSettings()
      .then((s) => {
        setSaved(s);
        setForm(formOf(s));
        setOff(false);
        noteCalendarOn(true);
      })
      .catch((err: unknown) => {
        if (err instanceof HttpError && err.status === 409) {
          setOff(true);
          noteCalendarOn(false);
        }
      });
  }, [open]);
  const set = useCallback((change: Partial<SettingsForm>) => setForm((f) => (f ? { ...f, ...change } : f)), []);
  const valid = form !== null && Object.keys(formProblems(form)).length === 0;
  const dirty = form !== null && saved !== null && Object.keys(settingsChange(form, saved)).length > 0;
  const save = async (): Promise<void> => {
    if (!form || !saved || !valid) return;
    // What comes back is what is in force: KOS keeps the reminders in order and once each.
    const next = await api.saveCalendarSettings(settingsChange(form, saved));
    setSaved(next);
    setForm(formOf(next));
  };
  return { form, set, dirty, valid, off, save };
}

export function CalendarSettingsFields({ state }: { state: CalendarSettingsState }): ReactElement {
  const { form, set, off } = state;
  const [adding, setAdding] = useState("");
  if (off) {
    return (
      <EmptyState variant="inline">
        The calendar is switched off. <a className="link" href="#/settings/modules">Switch it on in Modules.</a>
      </EmptyState>
    );
  }
  if (!form) return <EmptyState loading variant="inline" />;
  const problems = formProblems(form);
  const id = adding.trim();
  const addError = id && !CALENDAR_ID.test(id) ? "A calendar's id has letters, digits and . _ @ # + - only." : id && form.calendars.includes(id) ? "That calendar is read already." : null;
  const add = (): void => {
    if (!id || addError || form.calendars.length >= CALENDARS_MAX) return;
    set({ calendars: [...form.calendars, id] });
    setAdding("");
  };
  const number = (key: NumberKey, label: string, hint: string): ReactElement => (
    <Field group className="set-field" label={label} hint={hint} {...(problems[key] ? { error: problems[key] } : {})}>
      <input className="kos-input kos-input--num" inputMode="numeric" aria-invalid={problems[key] ? true : undefined} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </Field>
  );
  return (
    <>
      <div className="settings-group">
        <div className="set-rows">
          <FieldRow label="Tell KOS your schedule" hint="Each of your messages carries the rest of today and the next few things on your calendar, so KOS knows what is coming without being asked. Titles someone else wrote are never in it.">
            <Switch label="Tell KOS your schedule" on={form.note} onChange={(note) => set({ note })} />
          </FieldRow>
        </div>
        <Field group className="set-field" label="Reminders for KOS's events" hint="When KOS messages you about a timed event made without reminders of its own. A deadline and an all-day event have none unless set.">
          <ReminderList value={form.defaultReminders} onChange={(defaultReminders) => set({ defaultReminders })} />
        </Field>
      </div>
      <div className="settings-group">
        <div className="settings-group-head cal-settings-head">
          <strong>Google Calendar</strong>
          <span className="hint">read only; the account is under Connections</span>
        </div>
        <Field group className="set-field" label="Calendars KOS reads" hint="Primary is your own. Another by its id, from that calendar's settings in Google Calendar. Changing these reads Google again." {...(addError ? { error: addError } : {})}>
          <span className="cal-form-reminders">
            {form.calendars.map((c) => (
              <Tag key={c} mono={c !== "primary"} {...(form.calendars.length > 1 ? { remove: { label: `Stop reading ${c}`, onRemove: () => set({ calendars: form.calendars.filter((x) => x !== c) }) } } : {})}>
                {c === "primary" ? "Primary" : c}
              </Tag>
            ))}
          </span>
          {form.calendars.length < CALENDARS_MAX && (
            <span className="cal-settings-add">
              <input
                className="kos-input"
                aria-label="A calendar's id"
                placeholder="team@group.calendar.google.com"
                value={adding}
                aria-invalid={addError ? true : undefined}
                onChange={(e) => setAdding(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  // Enter adds the calendar here; it does not save the card.
                  e.preventDefault();
                  add();
                }}
              />
              <button type="button" className="btn" disabled={!id || addError !== null} onClick={add}>
                Add
              </button>
            </span>
          )}
        </Field>
        <Field group className="set-field" label="Reminders for Google's events" hint="None by default: Google reminds you itself. Set some and KOS messages you too.">
          <ReminderList value={form.googleReminders} onChange={(googleReminders) => set({ googleReminders })} />
        </Field>
        {number("refreshMinutes", "Read Google every, in minutes", "How often KOS reads your calendars again, 5 to 1,440. Usually 15.")}
        {number("pastDays", "Days back KOS keeps", "How far into the past KOS keeps Google's events at hand, 0 to 90.")}
        {number("futureDays", "Days ahead KOS keeps", "How far ahead KOS keeps Google's events at hand, 1 to 365. A day past these is read when it is opened.")}
      </div>
    </>
  );
}
