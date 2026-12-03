import { useEffect, useSyncExternalStore } from "react";

import { api, type BuiltinInfo } from "../api.js";

/**
 * Whether the calendar module is on (Settings, Modules), for the nav entry
 * and Home's strip, which go when it is off. Read once from the modules,
 * then kept by what the page learns: Settings' switch, and the calendar's
 * own routes, which answer 409 while it is off.
 */

let on: boolean | null = null;
let asked = false;
const listeners = new Set<() => void>();

export function noteCalendarOn(value: boolean): void {
  if (on === value) return;
  on = value;
  for (const l of listeners) l();
}

/** The built-in modules as Settings or Home read them. */
export function noteBuiltins(builtins: readonly Pick<BuiltinInfo, "name" | "enabled">[] | undefined): void {
  const calendar = builtins?.find((b) => b.name === "calendar");
  if (calendar) noteCalendarOn(calendar.enabled);
}

/** On, off, or null before it is known. */
export function useCalendarOn(): boolean | null {
  const value = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => on,
  );
  useEffect(() => {
    if (asked) return;
    asked = true;
    void api
      .modules()
      .then((r) => noteBuiltins(r.builtins))
      .catch(() => undefined);
  }, []);
  return value;
}

/** For tests: forget what was learnt. */
export function resetCalendarOn(): void {
  on = null;
  asked = false;
}
