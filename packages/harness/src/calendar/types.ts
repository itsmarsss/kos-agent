/**
 * One calendar over many sources: what every source gives, and what the
 * feed hands to the dashboard, the devices and the model. docs/calendar.md
 * is the contract; keep the two in step.
 */

/** Where an item comes from. */
export type SourceId = "local" | "google" | "cron" | "task";

export const SOURCE_IDS: readonly SourceId[] = ["local", "google", "cron", "task"];

/**
 * What an item is.
 * event: has a duration or is all-day. deadline: a moment something is due.
 * reminder: a moment KOS reminds the owner of something. run: a schedule's
 * run, upcoming or past. task: a task list's item with a due date.
 */
export type ItemKind = "event" | "deadline" | "reminder" | "run" | "task";

/**
 * Whose words an item's text is. "owner": the owner's, or KOS's in a turn
 * that read nothing from outside. "external": anyone else's (a Google
 * invite, a turn that read outside text, a row a guest or a tainted turn
 * wrote). External text is never shown to the model as instructions and
 * taints the turn that reads it.
 */
export type Trust = "owner" | "external";

/** A run's outcome, or "scheduled" for one still to come. */
export type RunState = "scheduled" | "running" | "ok" | "partial" | "error" | "skipped" | "interrupted";

export interface CalendarItem {
  /** Stable for the occurrence: `<source>:<id>`, plus `@<occurrence>` for one of a series. */
  id: string;
  source: SourceId;
  kind: ItemKind;
  title: string;
  /** Start, RFC 3339 UTC. For an all-day item, midnight starting `date` in the owner's zone. */
  start: string;
  /** End (exclusive), RFC 3339 UTC; null for a moment (a deadline, a reminder, a run not yet run, a task). */
  end: string | null;
  allDay: boolean;
  /** All-day only: the first date, and the date after the last (exclusive), "YYYY-MM-DD". */
  date?: string;
  endDate?: string;
  trust: Trust;
  /** The owner or KOS may change it here (a KOS-calendar item). */
  editable: boolean;
  /** Extra, by source. */
  location?: string;
  notes?: string;
  /** Minutes before the start at which KOS reminds the owner. */
  reminders?: number[];
  /** Repeat rule of the series this occurrence belongs to. */
  recurrence?: string;
  /** Local items: the event's own id, and for a repeat the occurrence's date, "YYYY-MM-DD" (a series has at most one a day; the key is the date whatever the event's time). */
  eventId?: string;
  occurrence?: string;
  /** Google items. */
  calendarId?: string;
  link?: string;
  meeting?: string;
  cancelled?: boolean;
  /** Cron items. */
  jobId?: number;
  runId?: number;
  state?: RunState;
  error?: string;
  /** Task items. */
  list?: string;
  taskId?: number;
  done?: boolean;
}

/** How one source answered a range query. */
export interface SourceStatus {
  /** It answered (false: it failed or is switched off; `error` says why). */
  ok: boolean;
  /** Google: what is shown is the cache, and it is older than the refresh interval allows or the last refresh failed. */
  stale?: boolean;
  /** Google: when what is shown was fetched, RFC 3339. */
  fetchedAt?: string | null;
  error?: string;
  /** Left out on purpose here (Google outside the owner's own chats): no error, nothing shown. */
  withheld?: boolean;
  /** Cron: jobs whose upcoming runs were cut at the per-job cap. */
  truncated?: number[];
  /** Cron: past runs in the range were more than shown (2,000, the newest kept). */
  pastTruncated?: boolean;
}

export interface SourceResult {
  items: CalendarItem[];
  status: SourceStatus;
}

/** A half-open range of instants, epoch ms. */
export interface Range {
  from: number;
  to: number;
}

/**
 * Which tasks lists and schedules a reader reaches, as the tasks and cron
 * fences give them: a project's chat its own project's, the root and
 * Maintenance everything. Absent: everything (the owner on a surface).
 */
export interface Reach {
  list: (slug: string) => boolean;
  /** A schedule by its project and the blob it belongs to; a removed schedule's runs pass with `undefined`. */
  job: (job: { projectSlug: string | null; agent: string | null } | undefined) => boolean;
}

/** What a read asks of the sources beyond the range. */
export interface ReadOptions {
  /** Only what is cached: never waits on Google. The per-turn note and reminders read this way. */
  cachedOnly?: boolean;
  reach?: Reach;
}

/**
 * A source of dated items. A source that can be written to (KOS's own
 * calendar today; a writable Google calendar later) is a WritableSource:
 * the feed sends each change to the source the item came from.
 */
export interface CalendarSource {
  readonly id: SourceId;
  read(range: Range, options: ReadOptions): Promise<SourceResult> | SourceResult;
}

/** Which occurrences of a repeating event a change touches. */
export type Scope = "this" | "all";

export interface WritableSource<Input, Patch> extends CalendarSource {
  create(input: Input, by: Authorship): CalendarItem;
  update(id: string, patch: Patch, target: { scope: Scope; occurrence?: string }, by: Authorship): CalendarItem;
  remove(id: string, target: { scope: Scope; occurrence?: string }): { removed: string; scope: Scope; occurrence?: string };
}

/** Who made or changed something, and whether outside text could have put its words there. */
export interface Authorship {
  /** "owner" from a dashboard or device, a conversation id from a turn. */
  by: string;
  trust: Trust;
}
