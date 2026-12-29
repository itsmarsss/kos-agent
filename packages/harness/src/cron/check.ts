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
}

/** What one run of a check said. */
export interface CheckAnswer {
  news: string | null;
  seen: unknown;
}

export const UNCHECKED: CheckState = { seen: null, waiting: [], lookedAt: null, foundAt: null, inARow: 0 };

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

/** What a run's check is called among its steps in Runs: a step of KOS's own, not a tool. */
export const CHECK_STEP = "cron.check";

/** What a turn is told of the check that ran before it, on either engine. */
export function checkNote({ skill, found, failed }: { skill: string; found: readonly Finding[]; failed?: string }): string {
  const came = found.length
    ? "What it found that this job has not dealt with is quoted beside this run's instructions: work from that, and go to the source only for what it leaves out."
    : failed === undefined
      ? "It found nothing new; this run was asked for by hand, so do the job as it stands."
      : "";
  return [`The script ${skill} looks first for this job.`, came, failed === undefined ? "" : "It failed this time, which the run says, so look for yourself at what it did not."].filter(Boolean).join(" ");
}
