import { checkFailure, told, withAnswer, withoutSaid, type CheckAnswer, type CheckState, type Finding } from "../cron/check.js";
import { cronDeferred, cronFailure, cronOutcome, endedWell, type CronExecResult } from "../cron/executor.js";
import { CronScheduler, type FireOutcome, type KillSwitch, type LimitWait, type Looked } from "../cron/scheduler.js";
import { atLimit, due, Look, ranOut } from "../cron/look.js";
import type { CronStore } from "../cron/store.js";
import type { CronJob } from "../cron/types.js";
import { BACKUP_JOB, unreadableNote } from "../ops/backup.js";
import { noticeMoment } from "../ops/notice.js";
import type { RunRecord, RunStatus } from "../ops/runs.js";
import { UNREACHABLE_REASON } from "../models/unreachable.js";
import { ranIn } from "./caller.js";
import { cronSessionId } from "./session.js";

/**
 * Scheduled jobs, as the kernel sees them: when the scheduler runs, what
 * one run costs in bookkeeping, and what firing a job by hand means.
 *
 * The scheduler decides when, and keeps a job from running twice at once
 * whichever path fires it; this decides what a run is: a run-log row, a
 * health verdict, and the backup job that runs outside the tool path. What
 * a run does inside its conversation stays with the kernel, which owns
 * threads and tools, and comes in as one closure.
 */

/** What running a job by hand produced, in terms the caller can report. */
export interface CronFireResult {
  outcome: FireOutcome;
  /** Fired and every action succeeded. */
  ok: boolean;
  error?: string;
}

/** What a run's turn is told of the check before it. */
export interface Checked {
  skill: string;
  found: Finding[];
  /** Why the check failed, where the turn runs all the same. */
  failed?: string;
}

export interface CronServiceDeps {
  crons: CronStore;
  killSwitch: KillSwitch;
  selfPromptsPerHour: () => number;
  /** Hours late a missed run may still run after a restart; zero never catches up. */
  catchUpHours: () => number;
  /** The profile's timezone: every schedule is read in it. */
  timezone: () => string;
  /**
   * Run in a lane. A job runs in its own thread's lane, so two jobs run at
   * once and a job never waits on a chat, but a job cannot overlap a message
   * the owner sends to its thread.
   */
  enqueue: <T>(work: () => Promise<T>, lane: string) => Promise<T>;
  runs: {
    start: (kind: string, ref: string) => number;
    finish: (id: number, status: RunStatus, error?: string | null) => void;
    finishedFor: (kind: string, ref: string, limit: number) => RunRecord[];
    reword: (id: number, error: string) => void;
  };
  health: { failing: () => { key: string }[]; forget: (key: string) => void };
  /** Tell the caretaker how the job did, so a failure is noticed and told. */
  report: (key: string, label: string, ok: boolean, error: string | null) => void;
  backup: { ensureRepo: () => Promise<void>; take: (message: string) => Promise<{ skipped: string[] }> };
  /** Run the job in its own thread with the guarded toolbox. The kernel's. `look`: what its tools hand over; `checked`: what its check came to, when it has one. */
  run: (job: CronJob, look: Look, checked?: Checked) => Promise<CronExecResult>;
  /**
   * A job's check: whether its condition lets it run now, read before the
   * script is, and the script itself (skills/check.ts), which throws with
   * why it failed.
   */
  check?: { condition: (job: CronJob) => boolean; run: (skill: string, state: Pick<CheckState, "seen" | "tables">) => Promise<CheckAnswer> };
  /**
   * The conversation a job's runs speak in, which is the lane it queues on:
   * a blob's thread for a blob's job, so it waits behind the owner's turn
   * there rather than running beside it. Its own thread by default.
   */
  place?: (job: CronJob) => string;
  /** Why a scheduled run should wait now (the model out of reach, a dark wake), or null when it may start. */
  ready?: (job: CronJob) => Promise<string | null>;
  /**
   * What there is for this job to do, one key a thing, read without a
   * model; undefined when KOS cannot tell, and such a job always runs. A
   * scheduled run with nothing due to be handed to it is not started.
   */
  work?: (job: CronJob) => string[] | undefined;
  /** Told that a run fired and never reached the model, so the outage is watched from then; `waiting` when a schedule is owed a run for a usage limit. */
  unreachable?: (job: CronJob, detail: string, waiting: boolean) => void;
  /** The account's usage limit an engine's error says was reached; null for any other error. */
  limit?: (error: string) => LimitWait | null;
  /** Told that a run reached the model, which ends any outage its route had. */
  reached?: (job: CronJob) => void;
}

/** How a missed run's skip reason starts, as the scheduler writes it. */
const SKIP_PREFIX = "missed by ";
/** How the row of a run owed for a usage limit starts while it waits, and what it says once it does not. */
const LIMIT_WAITING = "Waiting for the usage limit";
const LIMIT_MET = "Usage limit reached";
/** Runs looked back over for a skip already noted. */
const SKIP_LOOKBACK = 10;

export class CronService {
  private scheduler?: CronScheduler;

  constructor(private readonly deps: CronServiceDeps) {}

  start(): void {
    this.scheduler = new CronScheduler(
      this.deps.crons,
      (job, { scheduled, looked }) => this.deps.enqueue(() => this.runLogged(job, scheduled, looked), this.deps.place?.(job) ?? cronSessionId(job.id)),
      {
        killSwitch: this.deps.killSwitch,
        maxSelfPromptsPerHour: () => this.deps.selfPromptsPerHour(),
        timezone: () => this.deps.timezone(),
        catchUpLimitHours: () => this.deps.catchUpHours(),
        onSkip: (job, missedAt, reason) => this.skipped(job, missedAt, reason),
        ...(this.deps.ready ? { ready: this.deps.ready } : {}),
        ...(this.deps.check ? { look: (job, { scheduled }) => this.look(job, scheduled) } : {}),
        idle: (job) => this.idle(job),
        onIdle: (job) => this.settle(this.deps.runs.start("cron", String(job.id)), job, this.idled(job)),
        deferredBy: (result) => cronDeferred(result as CronExecResult),
        onDefer: (job, _slot, reason) => this.deferred(job, reason),
        limitOf: (result) => this.limitMet(result as CronExecResult),
        onLetGo: (id) => this.letGo(id),
      },
    );
    this.scheduler.start();
    // Also at boot, not only on reload: a job deleted while the host was down
    // would otherwise keep its failure on the health report until something
    // else happened to touch a schedule.
    this.pruneHealth();
  }

  stop(): void {
    this.scheduler?.stop();
    this.scheduler = undefined;
  }

  /**
   * Called after the schedule is registered, not inside start(), so a reload
   * after an edit does not re-fire anything: only a real boot catches up.
   */
  catchUp(): number {
    return this.scheduler?.catchUp() ?? 0;
  }

  reload(): void {
    this.scheduler?.reload();
    this.pruneHealth();
  }

  /** A run of the job is about to make a call. */
  acted(id: number): void {
    this.scheduler?.acted(id);
  }

  /** A call on the account went through: runs owed may start. */
  limitLifted(): void {
    this.scheduler?.limitLifted();
  }

  /** Jobs the running scheduler actually holds, as opposed to rows in the table. */
  scheduledCount(): number {
    return this.scheduler?.scheduledCount() ?? 0;
  }

  /** When a job fires next, soonest first. Empty when the scheduler does not hold it. */
  nextRuns(id: number, count: number): number[] {
    return this.scheduler?.nextRuns(id, count) ?? [];
  }

  /**
   * Run one job now, through the same path the schedule uses.
   *
   * "Does this job actually work" was previously answerable only by waiting
   * for its schedule to come round, which for a nightly job means a day per
   * attempt. Going through the scheduler's fire means the kill switch, the
   * rate limit, the run log, and the health report all see it exactly as
   * they would at 3am.
   */
  async fire(id: number): Promise<CronFireResult> {
    const job = this.deps.crons.get(id);
    if (!job) throw new Error(`no such cron: ${id}`);
    if (!this.scheduler) this.start();
    // A job already running is turned away by the scheduler, which every path goes through.
    const outcome = await this.scheduler!.fire(job);
    if (!outcome.fired) {
      return { outcome, ok: false, error: outcome.error ?? outcome.reason };
    }
    // "It fired" is not "it worked": a job every one of whose actions
    // errored fires perfectly well, and reporting that as a success is how
    // a broken job gets confirmed as healthy by the person checking it.
    if (outcome.deferred) return { outcome, ok: false, error: `${UNREACHABLE_REASON}: ${outcome.deferred}` };
    const failure = cronFailure(outcome.result as CronExecResult);
    return failure ? { outcome, ok: false, error: failure } : { outcome, ok: true };
  }

  /** What there is for a job to do. A check that fails says nothing, and the job runs. */
  private workOf(job: CronJob): string[] | undefined {
    try {
      return this.deps.work?.(job);
    } catch (err) {
      console.error(`[cron] ${job.name}: could not tell what there is to do: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  }

  /** How a run not started for that goes on the record. */
  private idled(job: CronJob): CronExecResult {
    const looks = this.deps.crons.looks(job.id);
    const work = this.workOf(job) ?? [];
    return { ran: false, reason: "idle", left: work.length, ...(looks.limit && atLimit(looks, work, Date.now()) ? { limit: looks.limit.runs } : {}) };
  }

  /** Whether nothing a job has to do is due to be handed to a run now. */
  private idle(job: CronJob): boolean {
    const looks = this.deps.crons.looks(job.id);
    const now = Date.now();
    const work = this.workOf(job);
    return work !== undefined && (atLimit(looks, work, now) || work.every((key) => !due(looks.things, key, now)));
  }

  /** What each job's turns still waiting on the owner were handed: not handed to another meanwhile. */
  private readonly inHand = new Map<number, Finding[]>();

  /** What a job's check found that no turn has been told, and none holds. */
  private findings(job: CronJob): Finding[] {
    const held = this.inHand.get(job.id) ?? [];
    return this.deps.crons.checkState(job.id).waiting.filter((f) => !held.some((h) => h.at === f.at));
  }

  /**
   * A job's check, before its turn. A scheduled run ends here with nothing
   * new, or with a check that failed and nothing found before it; Run now
   * goes on to the turn either way.
   */
  private async look(job: CronJob, scheduled: boolean): Promise<{ ended: CronExecResult } | Looked> {
    const skill = job.check!;
    const end = (result: CronExecResult): { ended: CronExecResult } => {
      this.settle(this.deps.runs.start("cron", String(job.id)), job, result);
      return { ended: result };
    };
    let holds: boolean;
    try {
      holds = this.deps.check!.condition(job);
    } catch {
      // A condition that cannot be read fails the run, which says why.
      return {};
    }
    if (!holds) return end({ ran: false, reason: "condition" });
    let failed: string | undefined;
    try {
      const answer = await this.deps.check!.run(skill, this.deps.crons.checkState(job.id));
      this.deps.crons.setCheckState(job.id, skill, withAnswer(this.deps.crons.checkState(job.id), answer, Date.now()));
    } catch (err) {
      failed = checkFailure(err);
    }
    if (scheduled && this.findings(job).length === 0) return end(failed === undefined ? { ran: false, reason: "unchanged" } : { ran: false, reason: "check", error: failed });
    return failed === undefined ? {} : { failed };
  }

  /** One run, on the record: the run log and the health report both hear how it went. */
  private async runLogged(job: CronJob, scheduled: boolean, looked: Looked = {}): Promise<CronExecResult> {
    const runId = this.deps.runs.start("cron", String(job.id));
    const key = `cron:${job.id}`;
    try {
      // The built-in workspace backup runs outside the tool path.
      if (job.name === BACKUP_JOB && job.type === "actions") {
        await this.deps.backup.ensureRepo();
        const { skipped } = await this.deps.backup.take("scheduled backup");
        // Taken, but short of files git could not read: told as a failure is, so it is fixed rather than lost.
        const short = skipped.length > 0 ? unreadableNote(skipped) : null;
        this.deps.runs.finish(runId, short ? "partial" : "ok", short);
        this.deps.report(key, job.name, short === null, short);
        return { ran: true, type: "actions", results: [] };
      }
      // Run now is handed everything again.
      const look = new Look(scheduled ? this.deps.crons.looks(job.id).things : {}, Date.now(), this.workOf(job) !== undefined);
      // The turn or the steps it runs are this run's: kept on each, so they nest under it.
      const checked: Checked | undefined = job.check && job.type === "self_prompt" ? { skill: job.check, found: this.findings(job), ...looked } : undefined;
      const came = await ranIn.run(runId, () => this.deps.run(job, look, checked));
      const withCheck = (r: CronExecResult): CronExecResult => (looked.failed !== undefined && r.ran && r.type === "self_prompt" ? { ...r, checkFailed: looked.failed } : r);
      const result = withCheck(came);
      if (result.ran && result.type === "self_prompt" && result.later) {
        /*
         * Its turn is waiting on the owner, and its run with it.
         *
         * Judged here, the run was done the moment the turn asked: a digest
         * whose post went undecided read as ok half an hour before its turn
         * had even ended. The lane is not held for the decision; the row is.
         */
        const found = checked?.found ?? [];
        this.inHand.set(job.id, [...(this.inHand.get(job.id) ?? []), ...found]);
        const letGo = (): void => void this.inHand.set(job.id, (this.inHand.get(job.id) ?? []).filter((f) => !found.includes(f)));
        void result.later
          .then(
            (ended) => this.settle(runId, job, withCheck(ended), look, found),
            (err: unknown) => this.fail(runId, job, err),
          )
          .finally(letGo)
          // A store closed under it keeps nothing more; the next boot closes the row.
          .catch(() => undefined);
        return result;
      }
      this.settle(runId, job, result, look, checked?.found, scheduled);
      return result;
    } catch (err) {
      this.fail(runId, job, err);
      throw err;
    }
  }

  /**
   * A missed run left for the next one, on the record in Runs and nowhere
   * else: it is not a failure, so the caretaker and Discord hear nothing.
   * Noted once, however many restarts find the same run missed.
   */
  private skipped(job: CronJob, missedAt: number, reason: string): void {
    const ref = String(job.id);
    // Among the last few, not only the newest: a Run now that failed in between does not mark the job run.
    const noted = this.deps.runs
      .finishedFor("cron", ref, SKIP_LOOKBACK)
      .some((r) => r.status === "skipped" && r.error?.startsWith(SKIP_PREFIX) && r.startedAt >= missedAt);
    if (noted) return;
    this.deps.runs.finish(this.deps.runs.start("cron", ref), "skipped", reason);
  }

  private limitMet(result: CronExecResult): LimitWait | null {
    const said = cronDeferred(result);
    return said === null ? null : (this.deps.limit?.(said) ?? null);
  }

  /** A run owed for a usage limit no longer waits: its row says so. */
  private letGo(id: number): void {
    for (const run of this.deps.runs.finishedFor("cron", String(id), SKIP_LOOKBACK)) if (run.error?.startsWith(LIMIT_WAITING)) this.deps.runs.reword(run.id, LIMIT_MET);
  }

  /** A scheduled run left for later before it started, on the record in Runs only. */
  private deferred(job: CronJob, reason: string): void {
    this.deps.runs.finish(this.deps.runs.start("cron", String(job.id)), "skipped", `${reason}; it runs once that changes`);
  }

  /**
   * A run's end, on the record. A job whose condition said "not now" did
   * what it was written to do, so it is healthy rather than nothing having
   * happened; one that ran is judged by its steps, so "Done." over failed
   * steps is not Done.
   */
  private settle(runId: number, job: CronJob, result: CronExecResult, look?: Look, found: readonly Finding[] = [], scheduled = false): void {
    const outcome = cronOutcome(result);
    if (look && result.ran && result.type === "self_prompt") {
      if (found.length > 0 && endedWell(result)) this.deps.crons.setCheckState(job.id, job.check!, told(this.deps.crons.checkState(job.id), found));
      const work = this.workOf(job);
      if (work && result.cut === "steps") this.deps.crons.setLooks(job.id, ranOut(this.deps.crons.looks(job.id), work, Date.now()));
      // Only a run that ended by itself was handed anything for good.
      else if (work && endedWell(result)) this.deps.crons.setLooks(job.id, { things: look.after(work, Date.now()) });
    }
    const limit = this.limitMet(result);
    const owed = limit !== null && scheduled && this.scheduler?.owes(job, limit.until) === true;
    this.deps.runs.finish(runId, outcome.status, owed ? `${LIMIT_WAITING}${limit.until === undefined ? "" : `, ${noticeMoment(limit.until, Date.now(), this.deps.timezone())}`}` : limit ? LIMIT_MET : outcome.error);
    // The model was out of reach: the machine's state, not the job's. It is tried again, and health hears nothing.
    const unreachable = cronDeferred(result);
    if (unreachable) {
      this.deps.unreachable?.(job, unreachable, owed || (this.scheduler?.owedRuns().length ?? 0) > 0);
      return;
    }
    if (result.ran && result.type === "self_prompt") this.deps.reached?.(job);
    const problem = outcome.status === "error" ? withoutSaid(outcome.error) : null;
    this.deps.report(`cron:${job.id}`, job.name, problem === null, problem);
  }

  private fail(runId: number, job: CronJob, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    this.deps.runs.finish(runId, "error", message);
    this.deps.report(`cron:${job.id}`, job.name, false, message);
  }

  /**
   * Forget failures belonging to jobs that no longer exist.
   *
   * A broken job that gets deleted, by the owner or by a fix attempt that
   * decided removing it was the repair, left its failure in the health
   * report and the header counting it forever, with Dismiss as the only way
   * out. Hung off the reload, which every path that changes a job calls.
   */
  private pruneHealth(): void {
    const alive = new Set(this.deps.crons.list().map((c) => `cron:${c.id}`));
    for (const failing of this.deps.health.failing()) {
      if (failing.key.startsWith("cron:") && !alive.has(failing.key)) {
        this.deps.health.forget(failing.key);
      }
    }
  }
}
