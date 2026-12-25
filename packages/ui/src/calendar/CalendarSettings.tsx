import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { Explain, type InstantControl, SettingRow, SettingsCard, Switch, Tag, toast, type ToastHandle, useInstantSetting } from "@kos/kit";

import { api, HttpError, type AccountView, type CalendarSettings } from "../api.js";
import { hrefFor } from "../routes.js";
import { NumberRow, Row } from "../settings/rows.js";
import { SourceDot } from "./bits.js";
import { noteCalendarOn } from "./enabled.js";
import { PROVIDER_CALENDAR } from "./items.js";
import { ReminderList } from "./ReminderList.js";

/**
 * The calendar's settings (docs/calendar.md, Settings): which of each
 * connected account's calendars KOS reads, how often and how far back and
 * ahead (every account alike), the reminders KOS sends for the accounts'
 * events and for its own, and whether each turn is told the owner's
 * schedule. Settings, Connections, Calendars: each saves as it changes, KOS
 * checks it again and answers with what is in force, and its toast has Undo.
 */

/** The bounds KOS keeps each number to. */
export const LIMITS = { refreshMinutes: [5, 1440], pastDays: [0, 90], futureDays: [1, 365] } as const;
const CALENDARS_MAX = 10;
/** A calendar's id as KOS takes it: Google's addresses, Outlook's base64 ids. */
const CALENDAR_ID = /^[A-Za-z0-9._@#+=/-]{1,400}$/;

type NumberKey = keyof typeof LIMITS;

/** An account as the calendar's settings show it. */
export type SettingsAccount = Pick<AccountView, "id" | "provider" | "label" | "color" | "capabilities" | "address">;

/** An account's own calendar, which it reads when the owner has not said otherwise. */
const ownCalendar = (provider: AccountView["provider"]): string => (provider === "google" ? "primary" : "default");

/**
 * The calendars each account reads now. One without an entry reads its own,
 * except the account an older KOS's single Google sign-in became (KOS names
 * it, `legacyAccount`), which reads `google.calendars` until it has one.
 */
export function accountCalendars(s: CalendarSettings, accounts: readonly SettingsAccount[]): Record<string, string[]> {
  return Object.fromEntries(accounts.map((a) => [a.id, [...(s.accounts[a.id]?.calendars ?? (a.id === s.legacyAccount ? s.google.calendars : [ownCalendar(a.provider)]))]]));
}

/** A number as KOS takes it: whole, inside its bounds. */
export function clampCalendar(key: NumberKey, n: number): number {
  const [min, max] = LIMITS[key];
  return Math.min(max, Math.max(min, Math.round(n)));
}

type Change = Parameters<typeof api.saveCalendarSettings>[0];

/** One of the numbers every account shares, held to its bounds before it is sent. */
function useCalendarNumber(saved: CalendarSettings | null, write: (change: Change) => Promise<CalendarSettings>, key: NumberKey, label: string, unit: string): InstantControl<number> {
  return useInstantSetting({
    value: saved?.google[key] ?? 0,
    save: (v: number) => write({ google: { [key]: clampCalendar(key, v) } }).then((n) => n.google[key]),
    words: (kept: number, asked: number) => `${label} ${kept.toLocaleString("en")} ${unit}${kept === asked ? "" : `, the ${kept < asked ? "most" : "least"} allowed`}`,
  });
}

/** Settings, Connections, Calendars: the calendar's rows, each saved as it changes. */
export function CalendarRows(): ReactElement {
  const [saved, setSaved] = useState<CalendarSettings | null>(null);
  /** What is kept, for an Undo made earlier; and each account's one live Undo. */
  const keptRef = useRef<CalendarSettings | null>(null);
  const live = useRef(new Map<string, ToastHandle>());
  const [accounts, setAccounts] = useState<SettingsAccount[]>([]);
  const [off, setOff] = useState(false);
  useEffect(() => {
    void Promise.all([api.calendarSettings(), api.connections().then((v) => v.accounts, () => [] as AccountView[])])
      .then(([s, list]) => {
        keptRef.current = s;
        setSaved(s);
        setAccounts(list);
        setOff(false);
        noteCalendarOn(true);
      })
      .catch((err: unknown) => {
        if (err instanceof HttpError && err.status === 409) {
          setOff(true);
          noteCalendarOn(false);
        }
      });
  }, []);
  const write = useCallback((change: Change) => api.saveCalendarSettings(change).then((next) => {
    keptRef.current = next;
    setSaved(next);
    return next;
  }), []);
  const said = (n: number[]): string => (n.length ? n.map((m) => (m < 60 ? `${m} min` : m % 1440 === 0 ? `${m / 1440} d` : `${m / 60} h`)).join(", ") : "none");
  const note = useInstantSetting({ value: saved?.note ?? false, save: (v: boolean) => write({ note: v }).then((n) => n.note), words: (v) => `Tell KOS your schedule: ${v ? "on" : "off"}` });
  const own = useInstantSetting<number[]>({ value: saved?.defaultReminders ?? [], save: (v) => write({ defaultReminders: v }).then((n) => n.defaultReminders), words: (v) => `Reminders for KOS's events: ${said(v)}`, same: (a, b) => a.join() === b.join() });
  const theirs = useInstantSetting<number[]>({ value: saved?.google.reminders ?? [], save: (v) => write({ google: { reminders: v } }).then((n) => n.google.reminders), words: (v) => `Reminders for your accounts' events: ${said(v)}`, same: (a, b) => a.join() === b.join() });
  const refresh = useCalendarNumber(saved, write, "refreshMinutes", "Accounts read every", "minutes");
  const past = useCalendarNumber(saved, write, "pastDays", "Days back KOS keeps:", "days");
  const ahead = useCalendarNumber(saved, write, "futureDays", "Days ahead KOS keeps:", "days");

  if (off) {
    return (
      <SettingsCard title="Calendars">
        <SettingRow label="The calendar is switched off" description="KOS keeps no calendar while it is off.">
          <a className="btn btn--sm" href={hrefFor({ name: "settings", section: "extensions", sub: "modules" })}>
            Switch it on
          </a>
        </SettingRow>
      </SettingsCard>
    );
  }
  const connected = accounts.filter((a) => a.address !== null);
  const ready = saved !== null;
  const lists = saved ? accountCalendars(saved, connected) : {};
  const setCalendars = (a: SettingsAccount, list: string[]): void => {
    const before = lists[a.id] ?? [];
    live.current.get(a.id)?.dismiss();
    void write({ accounts: { [a.id]: { calendars: list } } }).then(
      (next) => {
        const handle = toast.success(`${a.label} reads ${list.length} calendar${list.length === 1 ? "" : "s"}`, {
          description: "Read again now.",
          action: {
            label: "Undo",
            // Only while what it set is still what is kept.
            run: () => {
              if ((accountCalendars(keptRef.current ?? next, [a])[a.id] ?? []).join("|") !== list.join("|")) return;
              void write({ accounts: { [a.id]: { calendars: before } } }).then(() => toast.success(`Put back: ${a.label}'s calendars`), (err: unknown) => toast.error(err));
            },
          },
        });
        live.current.set(a.id, handle);
      },
      (err: unknown) => toast.error(err),
    );
  };
  return (
    <>
      <SettingsCard title="Your schedule">
        <Row label="Tell KOS your schedule" description="Each message carries the rest of today and what is next on your calendar. Titles someone else wrote are never in it.">
          <Switch label="Tell KOS your schedule" on={note.value} disabled={!ready} onChange={note.set} />
        </Row>
        <Row label="Reminders for KOS's events" description={<Explain>When KOS messages you about a timed event made without reminders of its own.</Explain>} wide>
          <ReminderList value={own.value} onChange={own.set} />
        </Row>
      </SettingsCard>
      <SettingsCard title="Your accounts' calendars" sub="Read only. The accounts themselves are under Accounts." field="Calendars KOS reads">
        {connected.length === 0 && (
          <SettingRow label="No account connected" description={<Explain>Add one under Accounts, and its calendar shows here.</Explain>}>
            <a className="btn btn--sm" href={hrefFor({ name: "settings", section: "connections", sub: "accounts" })}>
              Add one
            </a>
          </SettingRow>
        )}
        {connected.map((a) => (
          <div className="settings-card-body" key={a.id}>
            <AccountCalendars account={a} calendars={lists[a.id] ?? []} onChange={(list) => setCalendars(a, list)} />
          </div>
        ))}
        <Row label="Reminders for your accounts' events" description="None by default: Google and Outlook remind you themselves. Set some and KOS messages you too." wide>
          <ReminderList value={theirs.value} onChange={theirs.set} />
        </Row>
        <NumberRow label="Read your accounts every" unit="min" range={LIMITS.refreshMinutes} control={ready ? refresh : null} description={<Explain door>How often KOS reads each account's calendars again. Usually 15.</Explain>} />
        <NumberRow label="Days back KOS keeps" unit="days" range={LIMITS.pastDays} control={ready ? past : null} description={<Explain>How far into the past KOS keeps the accounts' events at hand.</Explain>} />
        <NumberRow label="Days ahead KOS keeps" unit="days" range={LIMITS.futureDays} control={ready ? ahead : null} description={<Explain door>How far ahead it keeps them; a day past these is read when it is opened.</Explain>} />
      </SettingsCard>
    </>
  );
}

/** One account's calendars KOS reads: its own, and others by id, 1 to 10. */
export function AccountCalendars({ account: a, calendars, onChange }: { account: SettingsAccount; calendars: string[]; onChange: (list: string[]) => void }): ReactElement {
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
