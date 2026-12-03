import { useSyncExternalStore } from "react";

import type { BuiltinInfo } from "../api.js";

/**
 * Whether the calendar module is on (Settings, Modules), for the nav entry,
 * the palette's Go to and Home's strip, which go when it is off. Kept from
 * `calendar` on the status the dashboard polls, and at once from what the
 * page learns between polls: Settings' switch, and the calendar's own
 * routes, which answer 409 while it is off.
 */

let on: boolean | null = null;
const listeners = new Set<() => void>();

export function noteCalendarOn(value: boolean): void {
  if (on === value) return;
  on = value;
  for (const l of listeners) l();
}

/** The built-in modules as Settings reads them. */
export function noteBuiltins(builtins: readonly Pick<BuiltinInfo, "name" | "enabled">[] | undefined): void {
  const calendar = builtins?.find((b) => b.name === "calendar");
  if (calendar) noteCalendarOn(calendar.enabled);
}

/** On, off, or null before it is known. */
export function useCalendarOn(): boolean | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => on,
  );
}

/** For tests: forget what was learnt. */
export function resetCalendarOn(): void {
  on = null;
}
