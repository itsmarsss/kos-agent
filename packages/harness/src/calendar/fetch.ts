import type { Range } from "./types.js";

/**
 * What every connected account's calendar is read as: its provider's
 * events for one calendar over a range, parsed to the same shape whatever
 * the provider wrote. A fetcher is the only provider-specific part of an
 * account's calendar (google.ts, microsoft.ts); the cache, staleness and
 * refresh are accounts.ts's.
 */

/** One event as a provider listed it, checked and cleaned. */
export interface ParsedEvent {
  eventId: string;
  title: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  startDate?: string;
  endDate?: string;
  cancelled: boolean;
  meeting?: string;
  link?: string;
}

/** A failure KOS words itself, safe to show the owner and the model; any other is the server's and is only logged. */
export class CalendarFetchError extends Error {}

/** The account's server answered that its sign-in lapsed: the owner signs in again, nothing else helps. */
export class CalendarSignInError extends CalendarFetchError {}

/** Text for the log with every address's query and fragment cut: a sign-in address carries the client id and the owner's address. */
export function withoutQueries(text: string): string {
  return text.replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, "$1?...");
}

export interface FetchInput {
  address: string;
  calendarId: string;
  range: Range;
  timeZone: string;
  report?: (message: string) => void;
}

/** Every event of one calendar over a range; `to` is how far the fetch covered whole (short of the range when it stopped paging). */
export type EventsFetch = (call: (tool: string, args: Record<string, unknown>) => Promise<string>, input: FetchInput) => Promise<{ events: ParsedEvent[]; to: number }>;

/** Control, format and line-separator characters: never kept in a title. */
const UNPRINTED = /[\p{Cc}\p{Cf}\u2028\u2029]+/gu;

/** A title as kept: one line, at most 300 characters. */
export function cleanTitle(raw: string): string {
  return raw.replace(UNPRINTED, " ").replace(/\s+/g, " ").trim().slice(0, 300) || "(no title)";
}

/** An https address, or nothing: a meeting link is an invite's author's to choose. */
export function safeUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password && raw.length <= 500 ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}
