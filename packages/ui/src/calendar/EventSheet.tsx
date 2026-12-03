import { useEffect, useState, type ReactElement } from "react";
import { Chips, Field, SheetFoot, Switch, Tag } from "@kos/kit";

import type { CalendarItem, LocalEventFields } from "../api.js";
import { Drawer } from "../Drawer.js";
import { ConfirmButton } from "../kit.js";
import { Select } from "../Select.js";
import { clockText, minutesOf, sameTimes, timesOf, type EventKind, type Times } from "./edit.js";
import { isRepeating, joinRule, presetOf, presetOptions, presetRule, REMINDER_CHOICES, type RepeatPreset, splitRule } from "./items.js";
import { addDays, daysBetween, isDay, reminderWords, type Day } from "./time.js";

/**
 * A KOS event, deadline or reminder, made or changed: its title, kind and
 * times, how it repeats and until when, when KOS reminds the owner, where
 * and notes. Every field is a plain control the keys reach, so this is also
 * how an event is moved without a pointer. KOS checks every rule again and
 * a refusal is shown here in its words.
 */

const FORM_ID = "cal-event-form";
const TITLE_MAX = 200;

/** What the sheet was opened on: a new event at a time, or one of KOS's own. */
export type EventSheetOpen = { item: CalendarItem } | { at: Times };

type Ends = "never" | "until" | "count";

export interface Draft {
  title: string;
  kind: EventKind;
  times: Times;
  repeat: RepeatPreset;
  /** The rule as it was, kept when it is one no preset makes. */
  custom: string;
  ends: Ends;
  until: Day;
  count: string;
  reminders: number[];
  location: string;
  notes: string;
}

/** The end of a timed range at 24:00 is the next day's 0:00, as a time field can say it. */
function fieldTimes(t: Times): Times {
  return !t.allDay && t.endMin >= 1440 ? { ...t, endDay: addDays(t.endDay, 1), endMin: 0 } : t;
}

export function draftOf(open: EventSheetOpen, zone: string, defaults: readonly number[]): Draft {
  if ("at" in open) {
    return { title: "", kind: "event", times: fieldTimes(open.at), repeat: "none", custom: "", ends: "never", until: addDays(open.at.startDay, 30), count: "10", reminders: open.at.allDay ? [] : [...defaults], location: "", notes: "" };
  }
  const { item } = open;
  const times = fieldTimes(timesOf(item, zone));
  const rule = splitRule(item.recurrence);
  return {
    title: item.title,
    kind: item.kind === "deadline" || item.kind === "reminder" ? item.kind : "event",
    times,
    repeat: presetOf(rule?.base, times.startDay),
    custom: rule?.base ?? "",
    ends: rule?.until ? "until" : rule?.count ? "count" : "never",
    until: rule?.until ?? addDays(times.startDay, 30),
    count: String(rule?.count ?? 10),
    reminders: [...(item.reminders ?? [])],
    location: item.location ?? "",
    notes: item.notes ?? "",
  };
}

/** The rule a draft repeats by, or null for none. */
export function ruleOf(d: Draft): string | null {
  if (d.repeat === "none") return null;
  const base = d.repeat === "custom" ? d.custom : presetRule(d.repeat, d.times.startDay);
  const count = Number(d.count);
  return joinRule({ base, ...(d.ends === "until" ? { until: d.until } : {}), ...(d.ends === "count" && Number.isInteger(count) && count > 0 ? { count } : {}) });
}

/** What is wrong with a draft as typed, before anything is sent; null when it can go. */
export function draftProblem(d: Draft): string | null {
  if (!d.title.trim()) return "Give it a title first.";
  if (d.title.trim().length > TITLE_MAX) return `A title is at most ${TITLE_MAX} characters.`;
  const t = d.times;
  if (!isDay(t.startDay) || (d.kind === "event" && !isDay(t.endDay))) return "Pick a date.";
  if (d.kind === "event") {
    const after = t.allDay ? daysBetween(t.startDay, t.endDay) >= 0 : daysBetween(t.startDay, t.endDay) * 1440 + t.endMin - t.startMin > 0;
    if (!after) return "The end must be after the start.";
  }
  if (d.repeat !== "none" && d.ends === "count" && !(Number.isInteger(Number(d.count)) && Number(d.count) >= 1 && Number(d.count) <= 1000)) return "Repeat 1 to 1,000 times.";
  if (d.repeat !== "none" && d.ends === "until" && (!isDay(d.until) || daysBetween(t.startDay, d.until) < 0)) return "The last day must be on or after the first.";
  return null;
}

/**
 * The fields that changed, besides the times, which the page sends by the
 * scope (a single event or occurrence as instants, a series by its first
 * date). A new event sends them all.
 */
export function plainFields(d: Draft, was: Draft | null): LocalEventFields {
  const out: LocalEventFields = {};
  const text = (v: string): string | null => (v.trim() ? v.trim() : null);
  if (!was || d.title.trim() !== was.title.trim()) out.title = d.title.trim();
  if (!was || d.kind !== was.kind) out.kind = d.kind;
  if (!was || text(d.location) !== text(was.location)) out.location = text(d.location);
  if (!was || text(d.notes) !== text(was.notes)) out.notes = text(d.notes);
  if (!was || d.reminders.join() !== was.reminders.join()) out.reminders = d.reminders;
  if (!was ? d.repeat !== "none" : ruleOf(d) !== ruleOf(was)) out.recurrence = ruleOf(d);
  return out;
}

export function EventSheet({
  open,
  zone,
  defaults,
  busy,
  error,
  onClose,
  onSave,
  onDelete,
}: {
  open: EventSheetOpen | null;
  zone: string;
  /** Reminders a new timed event starts with (the calendar's settings). */
  defaults: readonly number[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  /** The draft as saved, and as it was opened (null for a new one). */
  onSave: (draft: Draft, was: Draft | null) => void;
  onDelete: () => void;
}): ReactElement {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [was, setWas] = useState<Draft | null>(null);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (!open) return;
    const d = draftOf(open, zone, defaults);
    setDraft(d);
    setWas("item" in open ? d : null);
    setTried(false);
    // Opened again on a different item or time, not on every read of the defaults.
  }, [open]);
  const editing = open !== null && "item" in open;
  const problem = draft ? draftProblem(draft) : null;
  const unchanged = draft !== null && was !== null && sameTimes(draft.times, was.times) && Object.keys(plainFields(draft, was)).length === 0;
  const set = (change: Partial<Draft>): void => setDraft((d) => (d ? { ...d, ...change } : d));
  const setTimes = (change: Partial<Times>): void => setDraft((d) => (d ? { ...d, times: { ...d.times, ...change } } : d));
  const repeating = editing && isRepeating(open.item);

  return (
    <Drawer
      open={open !== null}
      title={editing ? "Change event" : "New event"}
      subtitle={repeating ? "One of a repeating series: saving asks whether this one or all of them." : "On KOS's own calendar; KOS reminds you as set below."}
      onClose={onClose}
      footer={
        <SheetFoot
          onCancel={onClose}
          {...(tried && problem ? { held: problem } : {})}
          {...(editing
            ? {
                danger: repeating ? (
                  <button type="button" className="btn btn--danger" onClick={onDelete} disabled={busy}>
                    Delete…
                  </button>
                ) : (
                  <ConfirmButton label="Delete" text={`Delete “${draft?.title ?? ""}” from the calendar?`} confirmLabel="Delete" onConfirm={onDelete} className="btn btn--danger" disabled={busy} />
                ),
              }
            : {})}
          primary={
            <button type="submit" form={FORM_ID} className="btn btn--primary" disabled={busy || unchanged}>
              {busy ? "Saving…" : editing ? "Save" : "Add"}
            </button>
          }
        />
      }
    >
      {draft && (
        <form
          id={FORM_ID}
          className="rename-form cal-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            if (problem || busy) return;
            onSave(draft, was);
          }}
        >
          <Field label="Title" required {...(tried && !draft.title.trim() ? { error: "Give it a title first." } : {})}>
            <input className="kos-input" autoFocus value={draft.title} maxLength={TITLE_MAX} placeholder="Dentist" onChange={(e) => set({ title: e.target.value })} />
          </Field>
          <Field label="Kind" group hint={draft.kind === "reminder" ? "KOS messages you at this time." : draft.kind === "deadline" ? "Something due, on a day or at a time." : undefined}>
            <Chips
              label="Kind"
              small
              options={[
                ["event", "Event"],
                ["deadline", "Deadline"],
                ["reminder", "Reminder"],
              ]}
              selected={draft.kind}
              onChoose={(kind) => set({ kind, ...(kind === "reminder" && draft.times.allDay ? { times: { ...draft.times, allDay: false } } : {}) })}
            />
          </Field>
          {draft.kind !== "reminder" && (
            <div className="cal-form-row">
              <span className="cal-form-label">All day</span>
              <Switch label="All day" on={draft.times.allDay} onChange={(allDay) => setTimes({ allDay })} />
            </div>
          )}
          <Field label={draft.kind === "event" ? "Starts" : "When"} group>
            <span className="cal-form-when">
              <input type="date" className="kos-input kos-input--time cal-input-date" aria-label={draft.kind === "event" ? "Start date" : "Date"} value={draft.times.startDay} onChange={(e) => {
                const day = e.target.value;
                if (!isDay(day)) return;
                // The end keeps its distance from the start.
                const span = daysBetween(draft.times.startDay, draft.times.endDay);
                setTimes({ startDay: day, endDay: addDays(day, Math.max(0, span)) });
              }} />
              {!draft.times.allDay && <input type="time" className="kos-input kos-input--time" aria-label={draft.kind === "event" ? "Start time" : "Time"} value={clockText(draft.times.startMin)} step={300} onChange={(e) => {
                const minutes = minutesOf(e.target.value);
                if (minutes === null) return;
                const length = daysBetween(draft.times.startDay, draft.times.endDay) * 1440 + draft.times.endMin - draft.times.startMin;
                const end = minutes + Math.max(15, length);
                setTimes({ startMin: minutes, endDay: addDays(draft.times.startDay, Math.floor(end / 1440)), endMin: end % 1440 });
              }} />}
            </span>
          </Field>
          {draft.kind === "event" && (
            <Field label="Ends" group {...(tried && problem === "The end must be after the start." ? { error: problem } : {})}>
              <span className="cal-form-when">
                <input type="date" className="kos-input kos-input--time cal-input-date" aria-label={draft.times.allDay ? "Last day" : "End date"} value={draft.times.endDay} onChange={(e) => isDay(e.target.value) && setTimes({ endDay: e.target.value })} />
                {!draft.times.allDay && <input type="time" className="kos-input kos-input--time" aria-label="End time" value={clockText(draft.times.endMin)} step={300} onChange={(e) => {
                  const minutes = minutesOf(e.target.value);
                  if (minutes !== null) setTimes({ endMin: minutes });
                }} />}
              </span>
            </Field>
          )}
          <Field label="Repeats" group>
            <Select
              label="Repeats"
              value={draft.repeat}
              options={[...presetOptions(draft.times.startDay), ...(draft.repeat === "custom" ? [{ value: "custom", label: "As set by KOS" }] : [])]}
              onChange={(repeat) => set({ repeat: repeat as RepeatPreset })}
            />
            {draft.repeat === "custom" && <p className="hint cal-form-rule">{draft.custom}</p>}
            {draft.repeat !== "none" && (
              <span className="cal-form-when">
                <Select
                  label="Ends"
                  value={draft.ends}
                  options={[
                    { value: "never", label: "Never ends" },
                    { value: "until", label: "Until a day" },
                    { value: "count", label: "After a number of times" },
                  ]}
                  onChange={(ends) => set({ ends: ends as Ends })}
                />
                {draft.ends === "until" && <input type="date" className="kos-input kos-input--time cal-input-date" aria-label="Last day it repeats on" value={draft.until} onChange={(e) => isDay(e.target.value) && set({ until: e.target.value })} />}
                {draft.ends === "count" && <input type="number" className="kos-input kos-input--n" aria-label="How many times" min={1} max={1000} value={draft.count} onChange={(e) => set({ count: e.target.value })} />}
              </span>
            )}
          </Field>
          <Field label="Reminders" group hint={draft.reminders.length === 0 ? "None: KOS will not message you about it." : "KOS messages you, and only you, at each."}>
            <span className="cal-form-reminders">
              {draft.reminders.map((m) => (
                <Tag key={m} remove={{ label: `Remove the reminder ${reminderWords(m).toLowerCase()}`, onRemove: () => set({ reminders: draft.reminders.filter((r) => r !== m) }) }}>
                  {reminderWords(m)}
                </Tag>
              ))}
              {draft.reminders.length < 5 && (
                <Select
                  label="Add a reminder"
                  value=""
                  options={[{ value: "", label: "Add a reminder" }, ...REMINDER_CHOICES.filter((m) => !draft.reminders.includes(m)).map((m) => ({ value: String(m), label: reminderWords(m) }))]}
                  onChange={(v) => v && set({ reminders: [...draft.reminders, Number(v)].sort((a, b) => a - b) })}
                />
              )}
            </span>
          </Field>
          <Field label="Where">
            <input className="kos-input" value={draft.location} maxLength={200} placeholder="A place, an address" onChange={(e) => set({ location: e.target.value })} />
          </Field>
          <Field label="Notes">
            <textarea className="kos-input" rows={3} maxLength={2000} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
          {error && (
            <p className="ops-alert ops-alert--err" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </Drawer>
  );
}
