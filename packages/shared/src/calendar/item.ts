/** A calendar item and the feed it comes in, as `GET /api/calendar` answers (docs/calendar.md is the contract). */

/** A connected account's provider (docs/connections.md). */
export type AccountProvider = "google" | "microsoft";

/** The owner's colours for an account, by name: its events are drawn in it. */
export const ACCOUNT_COLORS = ["blue", "green", "orange", "purple", "red", "teal", "yellow", "gray"] as const;
export type AccountColor = (typeof ACCOUNT_COLORS)[number];

/** Where a calendar item comes from (docs/calendar.md, Sources). */
export type CalendarSource = "local" | "google" | "microsoft" | "cron" | "task";

/** A run's outcome, or "scheduled" for one still to come. */
export type CalendarRunState = "scheduled" | "running" | "ok" | "partial" | "error" | "skipped" | "interrupted";

/**
 * One dated thing on the calendar, in the one shape every source gives
 * (`CalendarItem`, docs/calendar.md, The item). Its `title`, `location`,
 * `notes` and `meeting` are drawn as plain text only: with `trust` external
 * they are someone else's words.
 */
export interface CalendarItem {
  id: string;
  source: CalendarSource;
  kind: "event" | "deadline" | "reminder" | "run" | "task";
  title: string;
  /** RFC 3339, UTC. */
  start: string;
  /** Null for a moment. */
  end: string | null;
  allDay: boolean;
  /** All-day: the first day and the day after the last, "YYYY-MM-DD". */
  date?: string;
  endDate?: string;
  trust: "owner" | "external";
  editable: boolean;
  location?: string;
  notes?: string;
  reminders?: number[];
  recurrence?: string;
  eventId?: string;
  occurrence?: string;
  /** A connected account's event: the account's id, the owner's label and colour for it, and the calendar within it. */
  account?: string;
  accountLabel?: string;
  color?: string;
  calendarId?: string;
  link?: string;
  meeting?: string;
  cancelled?: boolean;
  jobId?: number;
  runId?: number;
  state?: CalendarRunState;
  error?: string;
  /** Cron, one schedule's busy day as one all-day item: its runs counted, and the first still to come. */
  tally?: CalendarRunTally;
  nextRun?: string;
  list?: string;
  taskId?: number;
  done?: boolean;
  /** Whose work it is, by id: a schedule's blob and project, or the blob, project or chat whose thread last wrote a KOS event. */
  blob?: string;
  project?: string;
  chat?: string;
}

/** A schedule's runs on one day, counted by outcome; `more` when there were more than KOS counted. */
export interface CalendarRunTally {
  total: number;
  states: Partial<Record<CalendarRunState, number>>;
  /** How many of the skipped had nothing new. */
  nothingNew?: number;
  more?: true;
}

/** How one source answered a range. */
export interface CalendarSourceStatus {
  ok: boolean;
  stale?: boolean;
  fetchedAt?: string | null;
  error?: string;
  /** An account: its server answered that its sign-in lapsed. */
  signIn?: boolean;
  withheld?: boolean;
  truncated?: number[];
  /** Cron: more past runs than a read lists one by one; every run is still counted. */
  pastTruncated?: boolean;
}

export interface CalendarFeed {
  from: string;
  to: string;
  /** The owner's zone, which every day and "midnight" is read in. */
  timezone: string;
  items: CalendarItem[];
  sources: Partial<Record<CalendarSource, CalendarSourceStatus>>;
  /** Each connected account with its calendar on: how it answered, and its provider, label and colour. */
  accounts?: Record<string, CalendarAccountStatus>;
}

/** One account's calendar as the feed says it stands. */
export interface CalendarAccountStatus extends CalendarSourceStatus {
  provider: AccountProvider;
  label: string;
  color: string;
}

/** Whether the title only names its blob's own schedule ("blob.watch"), which the blob's mention says on its own. */
export function namesItsBlob(item: CalendarItem): boolean {
  return !!item.blob && item.title === `blob.${item.blob}`;
}

/** An item's title in words: a blob's own schedule as "watch's schedule". */
export function titleWords(item: CalendarItem): string {
  return namesItsBlob(item) ? `${item.blob!}'s schedule` : item.title;
}
