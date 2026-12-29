/**
 * One calendar over many sources: what every source gives, and what the
 * feed hands to the dashboard, the devices and the model. docs/calendar.md
 * is the contract; keep the two in step.
 */

/** Where an item comes from: KOS's own calendar, a connected account's provider, a schedule, a task list. */
export type SourceId = "local" | "google" | "microsoft" | "cron" | "task";

export const SOURCE_IDS: readonly SourceId[] = ["local", "google", "microsoft", "cron", "task"];

/** The sources that are the owner's connected accounts, one source per account under each. */
export const ACCOUNT_SOURCES = ["google", "microsoft"] as const;

/** Whether an item is a connected account's: someone else's words, read-only here. */
export function fromAccount(item: Pick<CalendarItem, "source">): boolean {
  return (ACCOUNT_SOURCES as readonly string[]).includes(item.source);
}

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
 * or Outlook invite, a turn that read outside text, a row a guest or a tainted turn
 * wrote). External text is never shown to the model as instructions and
 * taints the turn that reads it.
 */
export type Trust = "owner" | "external";

/** A run's outcome, or "scheduled" for one still to come. */
export type RunState = "scheduled" | "running" | "ok" | "partial" | "error" | "skipped" | "interrupted";

/** A schedule's runs on one day, counted by outcome (runs.ts): what a folded day says instead of listing them. */
export interface RunTally {
  total: number;
  states: Partial<Record<RunState, number>>;
  /** How many of the skipped had nothing new. */
  nothingNew?: number;
  /** More ran or will run that day than KOS counted (a schedule past the read's cap): say so on the day. */
  more?: true;
}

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
  /** Account items (Google, Microsoft): the account's id, its owner-given label and colour, and the calendar within it. */
  account?: string;
  accountLabel?: string;
  color?: string;
  calendarId?: string;
  link?: string;
  meeting?: string;
  cancelled?: boolean;
  /** Cron items. */
  jobId?: number;
  runId?: number;
  state?: RunState;
  error?: string;
  /** Cron, one schedule's whole day as one all-day item: its runs counted, and the first still to come. */
  tally?: RunTally;
  nextRun?: string;
  /** Task items. */
  list?: string;
  taskId?: number;
  done?: boolean;
  /**
   * Whose work it is, by id, for the surfaces to draw as mentions: a cron
   * item's blob (the role whose schedule it is) and project; a KOS event's
   * blob, project or chat, by the thread that last wrote it.
   */
  blob?: string;
  project?: string;
  chat?: string;
}

/** A schedule as an item's detail says it (GET /api/calendar/items/<id>): KOS's own words and the owner's, masked. */
export interface ScheduleDetail {
  id: number;
  name: string;
  /** The cron expression, for the reader to put in words. */
  schedule: string;
  enabled: boolean;
  type: "actions" | "self_prompt";
  project: string | null;
  blob: string | null;
  /** What it does, in a line: its prompt's first sentence (at most 140 characters), or the tools its actions call; key-shaped text masked. */
  about: string;
  /** A self-prompt job's whole prompt, masked, at most 4,000 characters; null for an actions job. */
  instructions: string | null;
  nextRun: string | null;
  /** Its latest finished runs, newest first, at most five. */
  recent: { runId: number; state: RunState; start: string; durationMs: number | null; error?: string }[];
}

/** One run's own record, for a past run's detail. */
export interface RunDetail {
  runId: number;
  state: RunState;
  start: string;
  end: string | null;
  durationMs: number | null;
  /** Its error's first lines, masked as kos.status masks them. */
  error?: string;
}

/** What an item's detail adds to the item, by source. */
export interface ItemDetail {
  schedule?: ScheduleDetail;
  run?: RunDetail;
  task?: { list: string; listName: string; due: string; done: boolean; createdAt: string | null };
}

/** How one source answered a range query. */
export interface SourceStatus {
  /** It answered (false: it failed or is switched off; `error` says why). */
  ok: boolean;
  /** An account: what is shown is the cache, and it is older than the refresh interval allows or the last refresh failed. */
  stale?: boolean;
  /** An account: when what is shown was fetched, RFC 3339. */
  fetchedAt?: string | null;
  error?: string;
  /** An account: its server answered that its sign-in lapsed; the owner signs in again under Settings > Connections. */
  signIn?: boolean;
  /** Left out on purpose here (connected accounts outside the owner's own chats): no error, nothing shown. */
  withheld?: boolean;
  /** Cron: jobs whose upcoming runs were counted only to the per-job cap (10,000); the last day counted says `more`. */
  truncated?: number[];
  /** Cron: more past runs were to be listed one by one than a read lists (2,000 noteworthy, 2,000 of days not busy); every run is still counted. */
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
  /** Only what is cached: never waits on a connected account. The per-turn note and reminders read this way. */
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
