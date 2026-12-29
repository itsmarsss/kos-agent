import { CHECK_FAILED } from "@kos/shared";

/**
 * What a schedule's check has said, kept with the job.
 *
 * KOS keeps the script's last reading, not the script: what it read and what
 * it found are saved in one write, so a stop between them loses nothing. A
 * finding waits here until a turn it was handed to ended well; until then
 * every run is woken with it.
 */

/** One thing a check found: when, and its words, which are outside text. */
export interface Finding {
  at: number;
  text: string;
}

export interface CheckState {
  /** The reading the next check compares with; null before the first. */
  seen: unknown;
  /** Found and not told yet, oldest first. */
  waiting: Finding[];
  lookedAt: number | null;
  foundAt: number | null;
  /** Checks in a row that found something: a check that always does is no check. */
  inARow: number;
  /** The project tables the owner's yes was to: a later one of a name its code has is not given. */
  tables: string[];
}

/** What one run of a check said. */
export interface CheckAnswer {
  news: string | null;
  seen: unknown;
}

export const UNCHECKED: CheckState = { seen: null, waiting: [], lookedAt: null, foundAt: null, inARow: 0, tables: [] };

/** Longest one finding is. */
export const FINDING_MAX = 8_000;
/** Most that waits at once, in characters. */
export const WAITING_MAX = 16_000;

/**
 * The state after an answer. With no room left for a finding, neither it
 * nor the reading is kept: the next check finds it again.
 */
export function withAnswer(state: CheckState, { news, seen }: CheckAnswer, now: number): CheckState {
  if (news === null) return { ...state, seen, lookedAt: now, inARow: 0 };
  const found = { lookedAt: now, foundAt: now, inARow: state.inARow + 1 };
  const held = state.waiting.reduce((n, f) => n + f.text.length, 0);
  if (held + news.length > WAITING_MAX) return { ...state, ...found };
  // Named by its time, so two are never of one moment.
  const at = Math.max(now, (state.waiting.at(-1)?.at ?? 0) + 1);
  return { ...state, ...found, seen, waiting: [...state.waiting, { at, text: news }] };
}

/** The state once a turn these were handed to ended well. */
export function told(state: CheckState, handed: readonly Finding[]): CheckState {
  return { ...state, waiting: state.waiting.filter((f) => !handed.some((h) => h.at === f.at)) };
}

const SAYING = `${CHECK_FAILED}, saying: `;

/** A check that failed in its script's own words, which may be those of a page it read. */
export class CheckSaid extends Error {}

/** How a run whose check failed says so, with why: KOS's reason, or the script's words, told apart. */
export function checkFailure(err: unknown): string {
  const why = err instanceof Error ? err.message : String(err);
  return err instanceof CheckSaid ? `${SAYING}${why}` : `${CHECK_FAILED}: ${why}`;
}

/** Whether words hold what a failed check's script said. */
export const saysCheckSaid = (text: string): boolean => text.includes(SAYING);

/**
 * A run's error without what its check's script said: for a reader that
 * takes no outside text, and for telling one failure from the next, as a
 * script's words may differ each time. KOS's own reasons stay.
 */
export const withoutSaid = (error: string): string => (error.startsWith(SAYING) ? CHECK_FAILED : error);

/** What a run's check is called among its steps in Runs: a step of KOS's own, not a tool. */
export const CHECK_STEP = "cron.check";

/** What a turn is told of the check that ran before it, on either engine. */
export function checkNote({ skill, found, failed }: { skill: string; found: readonly Finding[]; failed?: string }): string {
  const came = found.length
    ? "What it found that this job has not dealt with is quoted beside this run's instructions: work from that, and go to the source only for what it leaves out."
    : failed === undefined
      ? "It found nothing new; this run was asked for by hand, so do the job as it stands."
      : "";
  return [`The script ${skill} checks first for this job.`, came, failed === undefined ? "" : "It failed this time, which the run says, so look for yourself at what it did not."].filter(Boolean).join(" ");
}
