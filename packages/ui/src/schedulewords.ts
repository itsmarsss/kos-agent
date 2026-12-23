import { clockWords, momentWords, scheduleName, timeWords } from "@kos/shared";

/**
 * Small readings of a schedule for a panel: the week's days, what a
 * schedule is called, and when it last ran.
 */

/** Sunday first, as cron counts them. */
export const WEEK = ["S", "M", "T", "W", "T", "F", "S"] as const;

/**
 * A schedule's name as every list writes it: KOS's own by the one name each
 * goes by (the memory schedules as "Memory: Read"), a blob's as the blob's
 * name, the owner's as they named it. The ids (kos.memory, blob.recap) are
 * the store's, kept for a tooltip.
 */
export function jobTitle(name: string): string {
  return scheduleName(name);
}

/** When a schedule last ran, as its row or panel says it: how long ago, or that it never has. */
export function lastRunWords(at: number | null | undefined, now = Date.now()): string {
  return at ? timeWords(at, now) : "Never run";
}

/**
 * When a schedule runs next, as a phone's row says it under its name (the
 * time's column is not there): "Next at 6:00 PM", "Next tomorrow 7:00 AM",
 * "Next Mon 9:00 AM", "Next Dec 28, 9:00 AM".
 */
export function nextRunWords(at: number, now = Date.now()): string {
  const moment = momentWords(at, now);
  if (moment === clockWords(at)) return `Next at ${moment}`;
  return `Next ${/^(Tomorrow|Today|Yesterday) /.test(moment) ? moment.charAt(0).toLowerCase() + moment.slice(1) : moment}`;
}
