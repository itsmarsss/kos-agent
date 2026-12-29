import { NOTHING_NEW, type CallFate } from "@kos/shared";

import { runAgent, type Inference, type ToolBox } from "../agent/loop.js";
import { modelUnreachable, UNREACHABLE_REASON, unreachableReply } from "../models/unreachable.js";
import { NO_STEPS, outcomeOf, type RunOutcome, type StepTally } from "../ops/outcome.js";
import type { Db } from "../store/db.js";
import { evaluateCondition, queryScope, readerOf } from "./conditions.js";
import { template, templateArgs } from "./templating.js";
import type { CronJob } from "./types.js";

export interface CronActionResult {
  tool: string;
  /** What it ran with, after templating, so a run can be read back. */
  args?: Record<string, unknown>;
  content: string;
  isError: boolean;
  /** What the guard knows became of the call, and the ask it left. */
  fate?: CallFate;
  pendingId?: number;
}

/** A self-prompt job's turn, as far as it went. */
export interface JobTurn {
  reply: string;
  steps: StepTally;
  /** The notify calls it made that ran and worked: what it delivered. */
  delivered: number;
  /** The quiet endings it declared with notify: a run that chose, and said, to post nothing this time. */
  quiet: number;
  /** Why it ended without its reply, when it did. */
  stopped?: string;
  /** The model was never reached and the turn did nothing: what the engine threw. */
  unreachable?: string;
  /** Stopped, or out of steps, before it ended by itself, whatever its reply. */
  cut?: Cut;
}

export interface SelfPromptResult {
  ran: true;
  type: "self_prompt";
  finalText: string;
  steps: StepTally;
  /** Why the turn ended without its reply, when it did. */
  stopped?: string;
  /** Why the job, written to post with notify, posted nothing and did not say it chose to. */
  undelivered?: string;
  /** The model was never reached, so the job did nothing: what the engine said. Not the job's failure; it is tried again. */
  unreachable?: string;
  /** Stopped, or out of steps, before it ended by itself. */
  cut?: Cut;
  /** Its check failed and the turn ran all the same: the run failed, however the turn went. */
  checkFailed?: string;
  /** The turn is waiting on the owner: how it ends, once it does. The run is judged on that, not on this. */
  later?: Promise<SelfPromptResult>;
}

/** How a turn ended short of its own end: the owner's Stop, or its steps used up. */
export type Cut = "stopped" | "steps";

/** Why a scheduled run was not started when KOS could tell it had nothing new to do, as Runs says it: never "nothing to do" where something waits. */
export function idleWords(left: number, limit?: number): string {
  if (left === 0) return "nothing to do";
  return limit ? `stopped at the step limit ${limit} runs in a row; ${left} left` : `nothing new; ${left} left as ${left === 1 ? "it was" : "they were"}`;
}

export type CronExecResult =
  | { ran: false; reason: "condition" | "no-agent" }
  /** Nothing due to hand over; `left`, how many things wait that its runs were handed and left. `limit`: it rests after this many runs in a row that ran out of steps. */
  | { ran: false; reason: "idle"; left: number; limit?: number }
  /** Its check found nothing new, or failed with nothing waiting to be told. */
  | { ran: false; reason: "unchanged" }
  | { ran: false; reason: "check"; error: string }
  | { ran: true; type: "actions"; results: CronActionResult[] }
  | SelfPromptResult;

export interface CronExecutorDeps {
  db: Db;
  /** Judges each statement the job's query and condition run, throwing to refuse: the fence for the job's project. */
  check?: (sql: string) => void;
  /** Tool execution path (guarded in the kernel, so risky actions queue). */
  tools: ToolBox;
  /** Required for self_prompt jobs. */
  inference?: Inference;
  /** Assemble the system context for a self_prompt (manifest + salient memory). */
  buildSystem?: (job: CronJob) => string | undefined | Promise<string | undefined>;
  /**
   * Run the prompt as a turn in the job's conversation, and give back what it
   * said. Absent for a caller with no conversations, such as a test.
   */
  runInConversation?: (prompt: string, job: CronJob) => Promise<JobTurn & { later?: Promise<JobTurn> }>;
  /** The brief of the blob a job runs as, when it is one's: part of what the job was written to do. */
  briefOf?: (job: CronJob) => string | undefined;
  maxIterations?: number;
}

/** Whether a job's condition lets it run now. */
export function conditionHolds(job: CronJob, deps: Pick<CronExecutorDeps, "db" | "check">): boolean {
  return evaluateCondition(readerOf(deps.db, deps.check), job.condition?.test ?? null, job.query);
}

/**
 * Execute one cron job. Runs its named query to build the variable scope,
 * evaluates the condition, then either runs the stored tool calls (actions, no
 * LLM) with {var} substitution, or re-enters the agent loop (self_prompt).
 */
export async function runCronJob(
  job: CronJob,
  deps: CronExecutorDeps,
): Promise<CronExecResult> {
  const read = readerOf(deps.db, deps.check);
  const scope = queryScope(read, job.query);
  if (!conditionHolds(job, deps)) {
    return { ran: false, reason: "condition" };
  }

  if (job.type === "actions") {
    const results: CronActionResult[] = [];
    for (const action of job.actions ?? []) {
      // The scope is read again for each action, so an action can use what
      // an earlier one left in a table: a script that writes today's post,
      // then a notify that says it. Read once up front, the second action
      // saw yesterday's row.
      const args = templateArgs(action.args, queryScope(read, job.query));
      const r = await deps.tools.execute(action.tool, args);
      results.push({
        tool: action.tool,
        args,
        content: r.content,
        isError: r.isError,
        ...(r.fate ? { fate: r.fate } : {}),
        ...(r.pendingId !== undefined ? { pendingId: r.pendingId } : {}),
      });
    }
    return { ran: true, type: "actions", results };
  }

  if (!deps.inference) {
    throw new Error("self_prompt cron requires an inference provider");
  }
  const prompt = template(job.prompt ?? "", scope);

  /*
   * In the job's own conversation, where there is one.
   *
   * Running the model directly left nothing behind: no transcript, no live
   * view, and nothing to ask afterwards. A turn in a conversation is watched,
   * questioned and re-read with the machinery that already exists for one.
   */
  if (deps.runInConversation) {
    const { later, ...turn } = await deps.runInConversation(prompt, job);
    const written = writtenAs(job, deps.briefOf?.(job));
    if (!later) return selfPromptResult(written, turn);
    return { ran: true, type: "self_prompt", finalText: turn.reply, steps: turn.steps, later: later.then((end) => selfPromptResult(written, end)) };
  }

  const system = await deps.buildSystem?.(job);
  const result = await runAgent(deps.inference, deps.tools, prompt, {
    task: "reasoning",
    ...(system ? { system } : {}),
    ...(deps.maxIterations ? { maxIterations: deps.maxIterations } : {}),
  });
  return { ran: true, type: "self_prompt", finalText: result.finalText, steps: NO_STEPS };
}

/** A run that never reached the model, as its result. */
function unreachableRun(detail: string): SelfPromptResult & { unreachable: string } {
  return { ran: true, type: "self_prompt", finalText: "", steps: NO_STEPS, unreachable: detail };
}

/**
 * A job turn that threw, as a turn that never reached the model when that
 * is what it was: the error says the model was out of reach and the turn
 * did nothing, no call, no post, no quiet ending. Anything else, a throw
 * after work was done above all, is rethrown and judged as the job's
 * failure: run again, it would repeat what it already did.
 */
export function thrownTurn(err: unknown, did: Pick<JobTurn, "steps" | "delivered" | "quiet">): JobTurn {
  const message = err instanceof Error ? err.message : String(err);
  const nothingDone = did.steps.total === 0 && did.delivered === 0 && did.quiet === 0;
  if (!nothingDone || !modelUnreachable(message)) throw err;
  return { reply: "", ...did, unreachable: message };
}

/** What a job was written to do: its prompt, and the brief of the blob it runs as, when it is one's. */
export interface WrittenJob {
  prompt?: string | null;
  brief?: string;
}

/** A job as written, its blob's brief with it. */
export function writtenAs(job: Pick<CronJob, "prompt">, brief: string | undefined): WrittenJob {
  return { prompt: job.prompt ?? null, ...(brief ? { brief } : {}) };
}

/** A job written to post with notify, in its prompt or its blob's brief: one that ends having posted nothing, and not saying it chose to, did not do what it is for. */
export function asksToNotify(job: WrittenJob): boolean {
  return /\bnotify\b/i.test(`${job.prompt ?? ""}\n${job.brief ?? ""}`);
}

/**
 * A finished turn as the job's result: whether it was cut short, and whether
 * it delivered what it was written to. A job that posts only when there is
 * news ends most runs with nothing to say; its quiet ending (notify with
 * quiet) says so, and is what tells that from a message never sent.
 */
export function selfPromptResult(job: WrittenJob, turn: JobTurn): SelfPromptResult {
  // A turn that did nothing because the model was never there is not judged on what it delivered.
  if (turn.unreachable) return unreachableRun(turn.unreachable);
  if (turn.delivered === 0 && turn.quiet === 0 && unreachableReply(turn.reply, turn.steps.total)) return unreachableRun(turn.reply);
  return {
    ran: true,
    type: "self_prompt",
    finalText: turn.reply,
    steps: turn.steps,
    ...(turn.cut ? { cut: turn.cut } : {}),
    ...(turn.stopped ? { stopped: turn.stopped } : {}),
    ...(turn.stopped ? {} : undeliveredBy(job, turn)),
  };
}

/**
 * Why a job written to post with notify did not, when it did not.
 *
 * A quiet ending stands only over a run where nothing else failed: one
 * whose post was refused, or whose work failed, that then ends quietly has
 * not chosen silence, it has hidden the failure, and a run where only some
 * steps failed would otherwise read as healthy.
 */
function undeliveredBy(job: WrittenJob, turn: JobTurn): { undelivered?: string } {
  if (!asksToNotify(job) || turn.delivered > 0) return {};
  const why = turn.steps.firstError ? `: ${turn.steps.firstError}` : ".";
  if (turn.quiet === 0) return { undelivered: `It was written to post with notify, and posted nothing${why}` };
  return turn.steps.failed > 0 ? { undelivered: `It ended without posting after a step failed${why}` } : {};
}

/**
 * How a run went: from its steps, never from its reply.
 *
 * An action that errors does not throw: it comes back with isError set, and
 * a job whose every step failed would otherwise be indistinguishable from a
 * clean run. A self-prompt job is the same: its turn replies "Done." over
 * steps that all failed. Written once because the scheduled path and the
 * run-it-now path must agree on what "failed" means, and they did not.
 */
export function cronOutcome(result: CronExecResult): RunOutcome | { status: "skipped"; error: string | null } {
  if (!result.ran) {
    if (result.reason === "check") return { status: "error", error: result.error };
    return { status: "skipped", error: result.reason === "idle" ? idleWords(result.left, result.limit) : result.reason === "unchanged" ? NOTHING_NEW : null };
  }
  if (result.type === "self_prompt") {
    if (result.unreachable) return { status: "skipped", error: `${UNREACHABLE_REASON}: ${result.unreachable}` };
    if (result.stopped) return { status: "error", error: `Stopped before it finished: ${result.stopped}` };
    if (result.undelivered) return { status: "error", error: result.undelivered };
    if (result.checkFailed) return { status: "error", error: result.checkFailed };
    return outcomeOf(result.steps, true);
  }
  // A stored action is a step the job was written to take: any that fails, fails the run.
  const failed = result.results.find((r) => r.isError);
  return failed ? { status: "error", error: `${failed.tool}: ${failed.content}` } : { status: "ok", error: null };
}

/** Whether a turn ended by itself and did not fail, whatever its check did: only then was it handed anything for good. */
export function endedWell({ checkFailed: _its, ...turn }: SelfPromptResult): boolean {
  return cronOutcome(turn).status !== "error" && !turn.cut && !turn.unreachable;
}

/** The failure of a run that failed, for the run-it-now answer and the health report; null for any other. */
export function cronFailure(result: CronExecResult): string | null {
  const outcome = cronOutcome(result);
  return outcome.status === "error" ? outcome.error : null;
}

/** Why a run was left for later, when it never reached the model; null for any other. */
export function cronDeferred(result: CronExecResult): string | null {
  return result.ran && result.type === "self_prompt" && result.unreachable ? result.unreachable : null;
}
