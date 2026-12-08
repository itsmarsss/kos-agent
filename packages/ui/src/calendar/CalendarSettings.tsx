import { useCallback, useEffect, useState, type ReactElement } from "react";
import { EmptyState, Field, Switch, Tag } from "@kos/kit";

import { api, HttpError, type AccountView, type CalendarSettings } from "../api.js";
import { FieldRow } from "../kit.js";
import { SourceDot } from "./bits.js";
import { noteCalendarOn } from "./enabled.js";
import { PROVIDER_CALENDAR } from "./items.js";
import { ReminderList } from "./ReminderList.js";

/**
 * The calendar's settings (docs/calendar.md, Settings): which of each
 * connected account's calendars KOS reads, how often and how far back and
 * ahead (every account alike), the reminders KOS sends for the accounts'
 * events and for its own, and whether each turn is told the owner's
 * schedule. Settings' Save sends them; KOS checks each again and answers
 * with what is in force.
 */

/** The bounds KOS keeps each number to. */
export const LIMITS = { refreshMinutes: [5, 1440], pastDays: [0, 90], futureDays: [1, 365] } as const;
const CALENDARS_MAX = 10;
/** A calendar's id as KOS takes it: Google's addresses, Outlook's base64 ids. */
const CALENDAR_ID = /^[A-Za-z0-9._@#+=/-]{1,400}$/;

type NumberKey = keyof typeof LIMITS;

/** An account as the calendar's settings show it. */
export type SettingsAccount = Pick<AccountView, "id" | "provider" | "label" | "color" | "capabilities" | "createdAt" | "address">;

/** What the form holds: the numbers as typed, and each account's calendars as they are read now. */
export interface SettingsForm {
  accounts: Record<string, string[]>;
  refreshMinutes: string;
  pastDays: string;
  futureDays: string;
  accountReminders: number[];
  defaultReminders: number[];
  note: boolean;
}

/** An account's own calendar, which it reads when the owner has not said otherwise. */
const ownCalendar = (provider: AccountView["provider"]): string => (provider === "google" ? "primary" : "default");

/**
 * The calendars each account reads now. One without an entry reads its own,
 * except the account an older KOS's single Google sign-in became, which reads
 * `google.calendars`: the settings do not name it, so it is taken to be the
 * first Google account without an entry (docs/connections.md, From an older KOS).
 */
export function accountCalendars(s: CalendarSettings, accounts: readonly SettingsAccount[]): Record<string, string[]> {
  const legacy = [...accounts].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).find((a) => a.provider === "google" && !s.accounts[a.id]);
  return Object.fromEntries(accounts.map((a) => [a.id, [...(s.accounts[a.id]?.calendars ?? (a.id === legacy?.id ? s.google.calendars : [ownCalendar(a.provider)]))]]));
}

export function formOf(s: CalendarSettings, accounts: readonly SettingsAccount[] = []): SettingsForm {
  return {
    accounts: accountCalendars(s, accounts),
    refreshMinutes: String(s.google.refreshMinutes),
    pastDays: String(s.google.pastDays),
    futureDays: String(s.google.futureDays),
    accountReminders: [...s.google.reminders],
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

/** The change a Save sends: only the parts that differ from what is in force, an account's calendars only once the owner changed them. */
export function settingsChange(f: SettingsForm, was: CalendarSettings, accounts: readonly SettingsAccount[] = []): Record<string, unknown> {
  const google: Record<string, unknown> = {};
  for (const key of Object.keys(LIMITS) as NumberKey[]) if (Number(f[key]) !== was.google[key]) google[key] = Number(f[key]);
  if (f.accountReminders.join() !== was.google.reminders.join()) google["reminders"] = f.accountReminders;
  const before = accountCalendars(was, accounts);
  const lists = Object.fromEntries(Object.entries(f.accounts).filter(([id, list]) => before[id] && list.join("|") !== before[id]!.join("|")).map(([id, calendars]) => [id, { calendars }]));
  return {
    ...(Object.keys(google).length ? { google } : {}),
    ...(Object.keys(lists).length ? { accounts: lists } : {}),
    ...(f.defaultReminders.join() !== was.defaultReminders.join() ? { defaultReminders: f.defaultReminders } : {}),
    ...(f.note !== was.note ? { note: f.note } : {}),
  };
}

export interface CalendarSettingsState {
  form: SettingsForm | null;
  /** The connected accounts, in Settings > Connections' order. */
  accounts: SettingsAccount[];
  set: (change: Partial<SettingsForm>) => void;
  /** Something differs from what is in force, and every number is one KOS takes. */
  dirty: boolean;
  valid: boolean;
  /** The calendar module is switched off. */
  off: boolean;
  save: () => Promise<void>;
}

/** The settings and the accounts, read when the section opens, and what Save sends. */
export function useCalendarSettings(open: boolean): CalendarSettingsState {
  const [saved, setSaved] = useState<CalendarSettings | null>(null);
  const [accounts, setAccounts] = useState<SettingsAccount[]>([]);
  const [form, setForm] = useState<SettingsForm | null>(null);
  const [off, setOff] = useState(false);
  useEffect(() => {
    if (!open) return;
    void Promise.all([api.calendarSettings(), api.connections().then((v) => v.accounts, () => [] as AccountView[])])
      .then(([s, list]) => {
        setSaved(s);
        setAccounts(list);
        setForm(formOf(s, list));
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
  const dirty = form !== null && saved !== null && Object.keys(settingsChange(form, saved, accounts)).length > 0;
  const save = async (): Promise<void> => {
    if (!form || !saved || !valid) return;
    // What comes back is what is in force: KOS keeps the reminders in order and once each.
    const next = await api.saveCalendarSettings(settingsChange(form, saved, accounts));
    setSaved(next);
    setForm(formOf(next, accounts));
  };
  return { form, accounts, set, dirty, valid, off, save };
}

export function CalendarSettingsFields({ state }: { state: CalendarSettingsState }): ReactElement {
  const { form, set, off } = state;
  // One not signed in yet has no calendars to pick from.
  const accounts = state.accounts.filter((a) => a.address !== null);
  if (off) {
    return (
      <EmptyState variant="inline">
        The calendar is switched off. <a className="link" href="#/settings/modules">Switch it on in Modules.</a>
      </EmptyState>
    );
  }
  if (!form) return <EmptyState loading variant="inline" />;
  const problems = formProblems(form);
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
          <strong>Your accounts' calendars</strong>
          <span className="hint">read only; the accounts are under Connections</span>
        </div>
        <div data-field="Calendars KOS reads" className="cal-settings-accounts">
          {accounts.length === 0 ? (
            <EmptyState variant="inline">
              No account connected. <a className="link" href="#/settings/connections">Add one under Connections.</a>
            </EmptyState>
          ) : (
            accounts.map((a) => <AccountCalendars key={a.id} account={a} calendars={form.accounts[a.id] ?? []} onChange={(list) => set({ accounts: { ...form.accounts, [a.id]: list } })} />)
          )}
        </div>
        <Field group className="set-field" label="Reminders for your accounts' events" hint="None by default: Google and Outlook remind you themselves. Set some and KOS messages you too.">
          <ReminderList value={form.accountReminders} onChange={(accountReminders) => set({ accountReminders })} />
        </Field>
        {number("refreshMinutes", "Read your accounts every, in minutes", "How often KOS reads each account's calendars again, 5 to 1,440. Usually 15.")}
        {number("pastDays", "Days back KOS keeps", "How far into the past KOS keeps the accounts' events at hand, 0 to 90.")}
        {number("futureDays", "Days ahead KOS keeps", "How far ahead KOS keeps the accounts' events at hand, 1 to 365. A day past these is read when it is opened.")}
      </div>
    </>
  );
}

/** One account's calendars KOS reads: its own, and others by id, 1 to 10. */
function AccountCalendars({ account: a, calendars, onChange }: { account: SettingsAccount; calendars: string[]; onChange: (list: string[]) => void }): ReactElement {
  const [adding, setAdding] = useState("");
  const own = ownCalendar(a.provider);
  const id = adding.trim();
  const addError = id && !CALENDAR_ID.test(id) ? "A calendar's id has letters, digits and . _ @ # + = / - only." : id && calendars.includes(id) ? "That calendar is read already." : null;
  const add = (): void => {
    if (!id || addError || calendars.length >= CALENDARS_MAX) return;
    onChange([...calendars, id]);
    setAdding("");
  };
  const hint = !a.capabilities.calendar
    ? "Its calendar is switched off under Connections: KOS reads none of it."
    : a.provider === "google"
      ? "Your own, and others by id, from that calendar's settings in Google Calendar. Changing these reads it again."
      : "Your own, and others by id; ask KOS for the account's calendars to see their ids. Changing these reads it again.";
  return (
    <div className={`kos-field set-field cal-settings-account cal-tone--${a.color}`} role="group" aria-label={`${a.label}'s calendars KOS reads`}>
      <span className="kos-field-label">
        <SourceDot source={a.provider} color={a.color} />
        {a.label}, {PROVIDER_CALENDAR[a.provider]}
      </span>
      <span className="cal-form-reminders">
        {calendars.map((c) => (
          <Tag key={c} mono={c !== own} {...(calendars.length > 1 ? { remove: { label: `Stop reading ${c === own ? "your own calendar" : c}`, onRemove: () => onChange(calendars.filter((x) => x !== c)) } } : {})}>
            {c === own ? "Your own" : c}
          </Tag>
        ))}
      </span>
      {calendars.length < CALENDARS_MAX && (
        <span className="cal-settings-add">
          <input
            className="kos-input"
            aria-label={`Another of ${a.label}'s calendars, by id`}
            placeholder={a.provider === "google" ? "team@group.calendar.google.com" : "A calendar's id"}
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
      {addError ? (
        <span className="field-error" role="alert">
          {addError}
        </span>
      ) : (
        <span className="hint">{hint}</span>
      )}
    </div>
  );
}
