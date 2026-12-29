import type { ReactElement } from "react";
import { Tag } from "@kos/kit";
import { reminderWords } from "@kos/shared/calendar";

import { Select } from "../Select.js";
import { REMINDER_CHOICES } from "./items.js";

/** At most this many reminders on one event, as KOS keeps them. */
export const REMINDERS_MAX = 5;

/**
 * When KOS reminds the owner, as minutes before: each a tag with its ×, and
 * a picker that adds one. An event's sheet and the calendar's settings both
 * draw it, so a reminder reads the same in both.
 */
export function ReminderList({ value, onChange }: { value: readonly number[]; onChange: (next: number[]) => void }): ReactElement {
  return (
    <span className="cal-form-reminders">
      {value.map((m) => (
        <Tag key={m} remove={{ label: `Remove the reminder ${reminderWords(m).toLowerCase()}`, onRemove: () => onChange(value.filter((r) => r !== m)) }}>
          {reminderWords(m)}
        </Tag>
      ))}
      {value.length < REMINDERS_MAX && (
        <Select
          label="Add a reminder"
          value=""
          options={[{ value: "", label: "Add a reminder" }, ...REMINDER_CHOICES.filter((m) => !value.includes(m)).map((m) => ({ value: String(m), label: reminderWords(m) }))]}
          onChange={(v) => v && onChange([...value, Number(v)].sort((a, b) => a - b))}
        />
      )}
    </span>
  );
}
