/**
 * What a job's runs were handed, and when each thing is due to be handed
 * over again.
 *
 * A run not started saves its tokens and settles nothing: a thing is done
 * only when the store no longer holds it as something to do. One handed
 * over and left as it was comes back for a few runs more, then rests and
 * comes back on a slow round; changed, it has a new key, and is new.
 */

/** Each thing still to do that a run was handed: how many runs, and when the last. */
export type Handed = Record<string, { times: number; at: number }>;

/** What is kept of a job's runs between them. */
export interface Looks {
  things: Handed;
  /** The runs in a row that ran out of steps, when the last was, and what there was to do after it. */
  limit?: { runs: number; at: number; keys: string[] };
}

/** Runs in a row that are handed a thing before it rests. */
export const LOOKS = 3;
/** How long it rests: a week, short of it by the hours a schedule may drift. */
export const REST_MS = 6.5 * 86_400_000;

/** Whether a thing is to be handed over now. */
export function due(handed: Handed, key: string, now: number): boolean {
  const last = handed[key];
  return !last || last.times < LOOKS || now - last.at >= REST_MS;
}

/** Whether a job that keeps running out of steps rests: until there is something new, or the slow round. */
export function atLimit({ limit }: Looks, present: string[], now: number): boolean {
  return limit !== undefined && limit.runs >= LOOKS && now - limit.at < REST_MS && present.every((key) => limit.keys.includes(key));
}

/** What to keep after a run that ran out of steps: nothing it was handed counts. One that got something done all the same starts the count again. */
export function ranOut({ things, limit }: Looks, present: string[], at: number): Looks {
  const stuck = limit?.keys.every((key) => present.includes(key)) ?? false;
  return { things, limit: { runs: stuck ? limit!.runs + 1 : 1, at, keys: present } };
}

/** One run of a job: what is due in it, and what its tools really handed over. */
export class Look {
  private readonly keys = new Set<string>();
  /** The last event of the log handed over in this run. */
  lastEvent = 0;
  /** The parts of conversations handed over in this run, by conversation. */
  readonly parts = new Map<string, Set<string>>();

  constructor(
    private readonly handed: Handed,
    private readonly now: number,
    /**
     * Whether the run's lists are sized to be handed over whole and leave out
     * what is not due. Not for a job KOS cannot answer for: it is given them
     * as a chat is.
     */
    readonly sized: boolean,
  ) {}

  /** Due, and not handed over yet in this run. */
  due(key: string): boolean {
    return !this.keys.has(key) && due(this.handed, key, this.now);
  }

  hand(keys: Iterable<string>): void {
    for (const key of keys) this.keys.add(key);
  }

  /** What to keep once the run ended by itself, with what there is still to do. */
  after(present: string[], at: number): Handed {
    const kept: Handed = {};
    for (const key of present) {
      const last = this.handed[key];
      if (this.keys.has(key)) kept[key] = { times: (last?.times ?? 0) + 1, at };
      else if (last) kept[key] = last;
    }
    return kept;
  }
}
