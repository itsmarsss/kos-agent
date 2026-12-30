import cron, { type ScheduledTask } from "node-cron";

import { endsByItself, UNREACHABLE_REASON } from "../models/unreachable.js";
import { lastOccurrence, shortestGap } from "./occurrence.js";
import { type CronStore, type LimitHold, shapeOf } from "./store.js";
import type { CronJob } from "./types.js";

/** Shared halt flag. When halted, no cron or self-prompt fires. */
export interface KillSwitch {
  halted: boolean;
}

/** Runs a fired job (typically wraps runCronJob with its deps). */
export type CronRunner = (job: CronJob, how: { scheduled: boolean; looked?: Looked }) => Promise<unknown>;

/** What came of a job's check before its run: why it failed, when it did. */
export interface Looked {
  failed?: string;
}

export interface SchedulerOptions {
  killSwitch?: KillSwitch;
  /**
   * Hard cap on self_prompt fires per rolling hour (runaway-loop guard).
   * A function so the owner changing it takes effect on the next fire rather
   * than on the next restart.
   */
  maxSelfPromptsPerHour?: number | (() => number);
  clock?: () => number;
  /** The pause between one missed run and the next after a restart. */
  catchUpGapMs?: number;
  /**
   * Hours late a missed run may still run after a restart or a sleep; later
   * than this it is skipped. Zero never catches up. Read at each catch-up.
   */
  catchUpLimitHours?: () => number;
  /** A missed run left for the next one: when it was due, and why it was left. */
  onSkip?: (job: CronJob, missedAt: number, reason: string) => void;
  /** The profile's timezone, which every schedule is read in: 9am is the owner's 9am, not the host's. */
  timezone?: () => string | undefined;
  /**
   * Why a scheduled run should not start now, or null when it may: the
   * model out of reach, the machine in a dark wake. Asked before every
   * scheduled run, never before Run now, which the owner is there to see.
   */
  ready?: (job: CronJob) => Promise<string | null>;
  /**
   * Whether a scheduled run would be handed nothing, so it is not started
   * and takes none of the hour's runs. Asked first, since that needs no
   * model, and never before Run now.
   */
  idle?: (job: CronJob) => boolean;
  /**
   * Run a job's check, before the hour's runs are counted and any lane is
   * taken: how the run ended when it ends there, on the record already.
   */
  look?: (job: CronJob, how: { scheduled: boolean }) => Promise<{ ended: unknown } | Looked>;
  /** Told of a scheduled run not started for that. */
  onIdle?: (job: CronJob) => void;
  /** Why a run that fired was left for later (it never reached the model), or null when it ran. */
  deferredBy?: (result: unknown) => string | null;
  /** When the account's usage limit a run met is over, where the engine said; null when it met none, or one model's. */
  limitOf?: (result: unknown) => LimitWait | null;
  /** Told of a run owed for a usage limit no longer waiting: run, replaced or dropped. */
  onLetGo?: (id: number) => void;
  /** A scheduled run left for later without starting, and why: noted, never judged. */
  onDefer?: (job: CronJob, slot: number, reason: string) => void;
  /** How often a run left for later looks again. */
  retryEveryMs?: number;
}

/** How long a usage limit is waited for. */
export interface LimitWait {
  /** When the engine says it resets; a call that goes through ends the wait too. */
  until?: number;
}

export type FireOutcome =
  | { fired: true; result: unknown; deferred?: string }
  | { fired: false; reason: "halted" | "rate_limited" | "deferred" | "idle" | "error"; error?: string };

const DEFAULT_MAX_SELF_PROMPTS_PER_HOUR = 10;
const DEFAULT_CATCH_UP_GAP_MS = 5_000;
const DEFAULT_CATCH_UP_LIMIT_HOURS = 3;
const DEFAULT_RETRY_EVERY_MS = 60_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** A schedule whose next time is this soon after a usage limit is over goes on with that, and is owed no run. */
const SOON_MS = 3 * HOUR_MS;
/** How long after a reset an owed run starts, as clocks differ. */
const AFTER_RESET_MS = MINUTE_MS;
/** How long an owed run that keeps failing for another reason is tried. */
const GIVE_UP_MS = DAY_MS;
/** Runs looked ahead at to read a schedule's period. */
const PERIOD_RUNS = 5;

/**
 * How late a missed run is, as the skip reason says it, rounded down and
 * "over" when there is more: 3h and 30s late reads "over 3h", never "3h",
 * which would look like it should have run under a 3-hour limit.
 */
function lateWords(ms: number): string {
  // To the second: a wake a few milliseconds after a whole hour is not "over" it.
  const late = Math.floor(ms / 1000) * 1000;
  const [unit, size] = late < HOUR_MS ? ["m", MINUTE_MS] : ["h", HOUR_MS];
  const whole = Math.floor(late / size);
  if (whole === 0) return "under 1m";
  return `${late % size > 0 ? "over " : ""}${whole}${unit}`;
}

/** Why a missed run was skipped: "missed by over 4h; next run at Wed, Nov 26, 9:00 AM". */
function skipReason(lateMs: number, nextAt: number | undefined, timezone: string | undefined): string {
  const missed = `missed by ${lateWords(lateMs)}`;
  if (nextAt === undefined) return missed;
  const when = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(timezone ? { timeZone: timezone } : {}),
  }).format(nextAt);
  return `${missed}; next run at ${when}`;
}

/** What became of a missed run: run it (as of when it was due), skip it and why, leave it to the next run, or nothing was missed. */
type Verdict = { run: number } | { skip: string; at: number } | { wait: number } | null;

/** A run left for later: when it was due, and whether it was already tried once. */
interface Deferred {
  slot: number;
  tried: boolean;
  /** It met the account's usage limit: owed until that is over, however late. */
  limit?: LimitHold;
}

/**
 * In-process cron scheduler over the crons table. Registers node-cron tasks for
 * enabled jobs; each tick calls fire(), which enforces the kill switch and the
 * self-prompt rate limit before running the job. Jobs are data, so reload()
 * re-reads the store after changes.
 */
export class CronScheduler {
  private readonly tasks = new Map<number, ScheduledTask>();
  private selfPromptFires: number[] = [];
  /** The missed runs queued after a restart, run one after another. */
  private catching: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: CronStore,
    private readonly run: CronRunner,
    private readonly options: SchedulerOptions = {},
  ) {}

  start(): void {
    this.stop();
    const timezone = this.timezone();
    for (const job of this.store.list(true)) {
      if (!cron.validate(job.schedule)) continue;
      const task = cron.schedule(
        job.schedule,
        () => {
          // As it is now: this one was read when the scheduler started.
          const now = this.store.get(job.id);
          if (now) void this.fireScheduled(now, this.now());
        },
        timezone ? { timezone } : {},
      );
      // A tick that came too late to run: the machine slept through it.
      task.on("execution:missed", (context) => this.missedTick(job.id, context.date.getTime()));
      this.tasks.set(job.id, task);
    }
    this.checkOwed();
    if (this.deferred.size > 0) this.watchDeferred();
  }

  /** The profile's timezone, when it is one this runtime knows; the host's otherwise. */
  private timezone(): string | undefined {
    const zone = this.options.timezone?.();
    if (!zone) return undefined;
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
      return zone;
    } catch {
      return undefined;
    }
  }

  /**
   * Run what was due while nothing was listening.
   *
   * This scheduler lives in the process, so a job whose moment passes while
   * the host is down does not happen and nothing says so. On a laptop that is
   * most of them: on the machine this was written against, the nightly backup
   * had run every night since July while the 9am and noon jobs had not fired
   * once in two days, because nothing was running at 9am or noon. Called at
   * boot; a sleep comes in through missedTick.
   *
   * At most one run per job, however many were missed. Ten days offline
   * should produce today's nudge, not ten of them.
   *
   * One after another, a few seconds apart: fired together after a restart,
   * a day's missed runs spent the provider's minute of tokens at once and
   * failed on its rate limit, and failed again after the next restart, since
   * a failed run is not marked as run.
   */
  catchUp(): number {
    let ran = 0;
    for (const id of this.tasks.keys()) if (this.catchUpJob(id)) ran += 1;
    return ran;
  }

  /** Jobs with a missed tick waiting to be looked at, so one wake's many missed slots are one look. */
  private readonly missedTicks = new Set<number>();

  /**
   * A tick node-cron would not run because it came more than a second late,
   * which is what a sleep through a job's time looks like: it says so and
   * moves on to the next. Treated as a restart is, for that job. A job that
   * has never run counts from the tick it missed, since it was held then.
   */
  private missedTick(id: number, slot: number): void {
    if (this.missedTicks.has(id)) return;
    this.missedTicks.add(id);
    setTimeout(() => {
      this.missedTicks.delete(id);
      if (this.tasks.has(id)) this.catchUpJob(id, slot - 1);
    }, 0);
  }

  /** Jobs whose catch-up run is queued and not yet done. */
  private readonly queued = new Set<number>();

  /**
   * Catch one job up, or skip it: true when a run was queued.
   *
   * Under a minute late is on time, whatever the limit: a stalled event
   * loop, not a missed run. Otherwise, a job whose next run is under an hour
   * away waits for it: its next tick is as good as a late one, and a
   * catch-up just before it would run the job twice in a row. That covers
   * every job that runs hourly or more often.
   *
   * Not any run, however late: the morning kickoff caught up at midnight
   * reads as noise, and the real one follows nine hours later. A run more
   * than the catch-up limit late is skipped, said so in Runs only, and the
   * next one runs on time. One that runs less often than daily always
   * catches up, however late: next month's run is no substitute for this
   * month's. Zero, the owner's "never", holds for all.
   */
  private catchUpJob(id: number, since?: number): boolean {
    if (this.queued.has(id)) return false;
    const verdict = this.verdict(id, since);
    if (!verdict || "wait" in verdict) return false;
    const job = this.store.get(id)!;
    // One owed for a usage limit waits for that, unless a later time of its own takes its place.
    const owed = this.deferred.get(id);
    if (owed?.limit && !("run" in verdict && verdict.run > owed.slot)) return false;
    // A run already given up on, as not reaching the model twice, is not run a third time.
    if ("run" in verdict && verdict.run <= (this.givenUp.get(id) ?? -Infinity)) return false;
    // A run held for the model, found again by a wake or a boot: this is its one more try, not another.
    const held = this.deferred.delete(id);
    if ("skip" in verdict) {
      this.options.onSkip?.(job, verdict.at, held ? `${UNREACHABLE_REASON}; ${verdict.skip}` : verdict.skip);
      return false;
    }
    this.queueRun(id, verdict.run, held && !owed?.limit);
    return true;
  }

  /** Whether a job missed a run since `since` (or its last run), and what to do about it, by the catch-up rules above; `anyLate` leaves out how late it may be. */
  private verdict(id: number, since?: number, anyLate = false): Verdict {
    const task = this.tasks.get(id);
    const job = this.store.get(id);
    if (!task || !job?.enabled) return null;
    // Never run is not missed: a job created while the host was down should
    // start at its next proper time, not the moment it is noticed.
    const after = job.lastRunAt ?? since;
    if (!after) return null;
    const timezone = this.timezone();
    const now = this.now();
    const missedAt = lastOccurrence(task, job.schedule, timezone, now, after);
    if (missedAt === null) return null;
    const late = now - missedAt;
    if (late >= MINUTE_MS) {
      const nextAt = task.getNextRuns(1)[0]?.getTime();
      const nextWithinTheHour = lastOccurrence(task, job.schedule, timezone, now + HOUR_MS - 1, now) !== null;
      if (nextWithinTheHour) return { wait: nextAt ?? now };
      const limitMs = (this.options.catchUpLimitHours?.() ?? DEFAULT_CATCH_UP_LIMIT_HOURS) * HOUR_MS;
      const lessThanDaily = shortestGap(task.getNextRuns(PERIOD_RUNS).map((d) => d.getTime()), timezone) > DAY_MS;
      if (limitMs === 0 || (!anyLate && !lessThanDaily && late > limitMs)) return { skip: skipReason(late, nextAt, timezone), at: missedAt };
    }
    return { run: missedAt };
  }

  /** Queue one job's missed run, one after another with the rest, a few seconds apart. */
  private queueRun(id: number, missedAt: number, retry: boolean, limit?: LimitHold): void {
    this.queued.add(id);
    const gap = this.options.catchUpGapMs ?? DEFAULT_CATCH_UP_GAP_MS;
    this.catching = this.catching.then(async () => {
      // As it is now, not as it was when queued: turned off, or run by its own tick while this waited.
      const current = this.store.get(id);
      const due = current?.enabled === true && (current.lastRunAt ?? 0) < missedAt && (!limit || shapeOf(current) === limit.shape);
      if (limit && due && (this.options.killSwitch?.halted || this.rateLimited())) {
        // Not its turn yet: still owed.
        this.queued.delete(id);
        this.owe(id, missedAt, limit);
        return;
      }
      if (due) await this.fireScheduled(current, missedAt, retry, limit);
      else if (limit) this.letGo(id);
      this.queued.delete(id);
      if (due) await new Promise((resolve) => setTimeout(resolve, gap));
    });
  }

  /** Runs left for later because the model was out of reach, by job: one each, the latest. */
  private readonly deferred = new Map<number, Deferred>();
  /** The latest run of each job given up on after its one more try, by when it was due. */
  private readonly givenUp = new Map<number, number>();
  private retryTimer: ReturnType<typeof setInterval> | undefined;
  private looking = false;

  /**
   * A scheduled run: started only when the model can be reached, and left
   * for later when it cannot, or when it fired and never reached it.
   *
   * A laptop on battery wakes for seconds at a time with no network, and a
   * job fired then failed before it did anything; judged as the job's
   * failure, it pinged the owner every day for jobs with nothing wrong.
   */
  private async fireScheduled(job: CronJob, slot: number, retry = false, limit?: LimitHold): Promise<FireOutcome> {
    if (this.options.killSwitch?.halted) return { fired: false, reason: "halted" };
    if (!this.firing.has(job.id) && this.options.idle?.(job)) {
      this.deferred.delete(job.id);
      this.letGo(job.id);
      // Looked at, so it is not missed: a restart does not find it again.
      this.store.markRun(job.id, this.now());
      this.options.onIdle?.(job);
      return { fired: false, reason: "idle" };
    }
    // Stored actions call no model: the backup and the like run whatever the model's state.
    const wait = job.type === "self_prompt" ? ((await this.options.ready?.(job)) ?? null) : null;
    if (wait && limit) {
      this.owe(job.id, slot, limit);
      return { fired: false, reason: "deferred", error: wait };
    }
    if (wait) {
      this.letGo(job.id);
      this.options.onDefer?.(job, slot, wait);
      this.defer(job, slot, false);
      return { fired: false, reason: "deferred", error: wait };
    }
    // This run is the one that was owed, or takes its place. Owed until its first call or its end: a restart before that call runs it again; after it, only the ordinary catch-up may, as for any run a restart cuts.
    if (this.deferred.get(job.id)?.limit) this.deferred.delete(job.id);
    if (this.store.owed(job.id)) this.options.onLetGo?.(job.id);
    const outcome = await this.fire(job, true);
    const met = outcome.fired && outcome.deferred ? this.options.limitOf?.(outcome.result) : undefined;
    const later = this.now() + HOUR_MS;
    if (met && this.owes(job, met.until)) this.owe(job.id, slot, { ...met, notBefore: limit ? later : this.now(), shape: shapeOf(job) });
    else if (limit && outcome.fired && outcome.deferred && !met) this.oweAgain(job, slot, limit, outcome.deferred);
    else if (limit && !outcome.fired && outcome.reason !== "error") this.owe(job.id, slot, limit);
    else {
      this.store.setOwed(job.id, null);
      if (outcome.fired && outcome.deferred && !met) this.defer(job, slot, retry);
    }
    return outcome;
  }

  /**
   * Whether a run of this job that met the account's usage limit is owed
   * one when the limit is over: not where its own next time comes soon
   * after that, nor where the owner never catches up.
   */
  owes(job: CronJob, over: number = this.now()): boolean {
    const task = this.tasks.get(job.id);
    if (!task || (this.options.catchUpLimitHours?.() ?? DEFAULT_CATCH_UP_LIMIT_HOURS) === 0) return false;
    return lastOccurrence(task, job.schedule, this.timezone(), over + SOON_MS, over) === null;
  }

  /** A run of the job is about to make a call: what it was owed is this run, whatever comes of it. */
  acted(id: number): void {
    if (this.store.owed(id)) this.letGo(id);
  }

  /** Runs owed for a usage limit, by job id. */
  owedRuns(): number[] {
    return [...this.deferred.entries()].filter(([id, held]) => held.limit && this.stands(this.store.get(id), held.slot, held.limit)).map(([id]) => id);
  }

  /** A call went through: the limit is over for the runs owed, before the reset named too. */
  limitLifted(): void {
    const now = this.now();
    for (const [id, { slot, limit }] of [...this.deferred.entries()]) {
      if (limit && now >= limit.notBefore && (limit.until === undefined || now < limit.until)) this.owe(id, slot, { ...limit, until: now });
    }
  }

  /** Whether an owed run is still to be run: the job on, as it was, and not run since. */
  private stands(job: CronJob | undefined, slot: number, limit: LimitHold): boolean {
    return job?.enabled === true && shapeOf(job) === limit.shape && (job.lastRunAt ?? 0) < slot;
  }

  /** Keep a run owed, across a restart too. One per job, the latest. */
  private owe(id: number, slot: number, limit: LimitHold): void {
    this.deferred.set(id, { slot, tried: false, limit });
    this.store.setOwed(id, { slot, limit });
    this.watchDeferred();
  }

  /** An owed run met something else on the way: tried again in an hour, and given up after a day of what may not end by itself. */
  private oweAgain(job: CronJob, slot: number, limit: LimitHold, reason: string): void {
    const now = this.now();
    const failingSince = endsByItself(reason) ? undefined : (limit.failingSince ?? now);
    if (failingSince !== undefined && now - failingSince >= GIVE_UP_MS) {
      this.store.setOwed(job.id, null);
      this.givenUp.set(job.id, slot);
      this.options.onSkip?.(job, slot, `${UNREACHABLE_REASON} for a day; not tried again`);
      return;
    }
    const later = now + HOUR_MS;
    this.owe(job.id, slot, { until: later, notBefore: later, shape: limit.shape, ...(failingSince === undefined ? {} : { failingSince }) });
  }

  /** No longer owed. */
  private letGo(id: number): void {
    if (this.deferred.get(id)?.limit) this.deferred.delete(id);
    else if (!this.store.owed(id)) return;
    this.store.setOwed(id, null);
    this.options.onLetGo?.(id);
  }

  /** At a start and after any change of a job: what was owed is taken up again, and dropped for one paused, edited or gone. */
  private checkOwed(): void {
    for (const id of new Set([...this.deferred.keys(), ...this.store.list().map((job) => job.id)])) {
      const owed = this.deferred.get(id) ?? this.store.owed(id);
      if (!owed?.limit || this.queued.has(id) || this.firing.has(id)) continue;
      if (this.stands(this.store.get(id), owed.slot, owed.limit)) this.deferred.set(id, { slot: owed.slot, tried: false, limit: owed.limit });
      else this.letGo(id);
    }
  }

  /**
   * Leave a run for when the model is back. One per job: a later run left
   * too replaces it rather than piling up. A run that fired and still did
   * not reach the model has had its one more try: it is skipped.
   */
  private defer(job: CronJob, slot: number, tried: boolean): void {
    if (tried) {
      this.deferred.delete(job.id);
      this.givenUp.set(job.id, slot);
      this.options.onSkip?.(job, slot, `${UNREACHABLE_REASON}, again when tried once more`);
      return;
    }
    this.deferred.set(job.id, { slot, tried: false });
    this.watchDeferred();
  }

  private watchDeferred(): void {
    if (this.retryTimer) return;
    this.retryTimer = setInterval(() => void this.lookAgain(), this.options.retryEveryMs ?? DEFAULT_RETRY_EVERY_MS);
    this.retryTimer.unref?.();
  }

  /**
   * Once the model can be reached, each run left for later runs once, by
   * the catch-up rules: still within the limit and its next run not within
   * the hour. Otherwise it is skipped, and Runs says why. One owed for a
   * usage limit waits for its reset first, and is run however late.
   */
  async lookAgain(): Promise<void> {
    if (this.looking || this.deferred.size === 0 || this.options.killSwitch?.halted) return;
    this.looking = true;
    try {
      for (const [id, { slot, limit }] of [...this.deferred.entries()]) {
        const job = this.store.get(id);
        if (limit && !this.stands(job, slot, limit)) {
          this.letGo(id);
          continue;
        }
        if (limit && (limit.until === undefined || this.now() < limit.until + AFTER_RESET_MS)) continue;
        if (!job) {
          this.deferred.delete(id);
          continue;
        }
        // Each by its own route: a cheap job's model may be back before the reasoning one is.
        if (this.queued.has(id) || ((await this.options.ready?.(job)) ?? null)) continue;
        this.deferred.delete(id);
        // From the minute it was due in: a tick is a little later than its time.
        const verdict = this.verdict(id, Math.floor(slot / MINUTE_MS) * MINUTE_MS - 1, limit !== undefined);
        if (verdict && "run" in verdict) {
          this.queueRun(id, verdict.run, limit === undefined, limit);
          continue;
        }
        if (limit) this.letGo(id);
        // One owed whose next time is near goes on with that, and has said why it did not run.
        if (!verdict || limit) continue;
        if ("skip" in verdict) this.options.onSkip?.(job, verdict.at, `${UNREACHABLE_REASON}; ${verdict.skip}`);
        else this.options.onSkip?.(job, slot, `${UNREACHABLE_REASON}; ${skipReason(this.now() - slot, verdict.wait, this.timezone())}`);
      }
      if (this.deferred.size === 0) this.stopWatching();
      await this.catching;
    } finally {
      this.looking = false;
    }
  }

  /** Runs left for later and not yet run or skipped, by job id. */
  deferredRuns(): number[] {
    return [...this.deferred.keys()];
  }

  private stopWatching(): void {
    if (this.retryTimer) clearInterval(this.retryTimer);
    this.retryTimer = undefined;
  }

  stop(): void {
    for (const task of this.tasks.values()) void task.destroy();
    this.tasks.clear();
    // What was left for later is kept across a reload, and looked at again when it starts.
    this.stopWatching();
  }

  reload(): void {
    this.start();
  }

  scheduledCount(): number {
    return this.tasks.size;
  }

  /** When a scheduled job fires next, as epoch ms, soonest first. Empty for a job not held. */
  nextRuns(id: number, count: number): number[] {
    const task = this.tasks.get(id);
    if (!task) return [];
    return task.getNextRuns(count).map((d) => d.getTime());
  }

  /** Jobs running right now, by id, whichever path fired them. */
  private readonly firing = new Set<number>();

  /** Run a job now, applying the kill switch, the rate limit, and the one-at-a-time guard. */
  async fire(job: CronJob, scheduled = false): Promise<FireOutcome> {
    if (this.options.killSwitch?.halted) {
      return { fired: false, reason: "halted" };
    }
    /*
     * A job never runs twice at once, whichever path fired it.
     *
     * This guard used to sit one level up, in the cron service, which Run
     * now goes through; the schedule's own tick calls this directly, so
     * pressing Run now during a scheduled run started a second run and sent
     * a second nudge. A self-prompt job that fires itself, or A firing B
     * firing A, stops here too, because the first is still in flight.
     */
    if (this.firing.has(job.id)) {
      return { fired: false, reason: "error", error: `${job.name} is already running` };
    }
    this.firing.add(job.id);
    try {
      let looked: Looked | undefined;
      if (job.type === "self_prompt" && job.check && this.options.look) {
        const came = await this.options.look(job, { scheduled });
        if ("ended" in came) {
          this.store.markRun(job.id, this.now());
          return { fired: true, result: came.ended };
        }
        // Halted while it looked; what it found waits.
        if (this.options.killSwitch?.halted) return { fired: false, reason: "halted" };
        looked = came;
      }
      if (job.type === "self_prompt") {
        if (this.rateLimited()) return { fired: false, reason: "rate_limited" };
        this.selfPromptFires.push(this.now());
      }
      const result = await this.run(job, { scheduled, ...(looked ? { looked } : {}) });
      // A run that never reached the model did not run: it is not marked, so it is still missed.
      const deferred = this.options.deferredBy?.(result) ?? null;
      if (deferred) return { fired: true, result, deferred };
      // Recorded on the way out, so a missed run is detectable next boot.
      this.store.markRun(job.id, this.now());
      return { fired: true, result };
    } catch (err) {
      return {
        fired: false,
        reason: "error",
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      this.firing.delete(job.id);
    }
  }

  private rateLimited(): boolean {
    const configured = this.options.maxSelfPromptsPerHour;
    const max =
      (typeof configured === "function" ? configured() : configured) ??
      DEFAULT_MAX_SELF_PROMPTS_PER_HOUR;
    const cutoff = this.now() - HOUR_MS;
    this.selfPromptFires = this.selfPromptFires.filter((t) => t >= cutoff);
    return this.selfPromptFires.length >= max;
  }

  private now(): number {
    return (this.options.clock ?? Date.now)();
  }
}
