/**
 * How KOS behaves when nobody is telling it what to do.
 *
 * These were constants in the files that used them, which is the right place
 * for a number nobody would ever want to change and the wrong place for one
 * that depends on the owner: how much rope an unattended job gets, how long
 * to let a coding agent run, how hard to try before giving up. Two people
 * running this would reasonably pick different numbers for every one of them.
 *
 * Bounded rather than free: these govern spend and runaway loops, so a typo
 * in a text field should not be able to leave an agent looping for a day.
 */

export const BEHAVIOUR_KEY = "behaviour";

/**
 * Which engine answers a chat turn.
 *
 * "api" calls the model provider directly and bills API credits. "sdk" runs
 * the turn through the Claude Agent SDK, which is what builds already use, so
 * it spends a Claude Code subscription instead. Either way the only tools are
 * KOS's own, behind the same jail and the same approvals.
 */
export type ChatEngine = "api" | "sdk";

export interface Behaviour {
  /** Which engine answers a chat turn. */
  engine: ChatEngine;
  /** Start a fix attempt on the first failure of an unattended job. */
  autoFix: boolean;
  /**
   * A scheduled job posts, without asking, where only the owner reads. A
   * channel anyone else reads asks every time, whatever was approved
   * before. Off, every post a job makes to a channel asks.
   */
  jobsPostUnasked: boolean;
  /** Model round-trips a turn may take before it stops and says so. */
  maxSteps: number;
  /**
   * Round-trips the owner's own turn may take in all when it works a screen
   * and carries on in fresh queries (the Claude Agent SDK), each query
   * getting `maxSteps`. Every other turn stops at `maxSteps` in all.
   */
  screenSteps: number;
  /** Round-trips a fix attempt gets. Diagnosis is mostly reading. */
  fixSteps: number;
  /** Self-prompting cron fires allowed per rolling hour. */
  selfPromptsPerHour: number;
  /**
   * Hours late a schedule's missed run may still run after a restart or a
   * sleep. Later than this it is skipped, noted in Runs, and the next one
   * runs on time. A job whose next run is under an hour away waits for it,
   * and one less often than daily always catches up. Zero never catches up.
   */
  catchUpHours: number;
  /** Minutes a coding agent may run before it is stopped. */
  agentMinutes: number;
  /** Turns a coding agent may take. */
  agentTurns: number;
  /** Minutes of silence after which an agent is reported as stalled. */
  stallMinutes: number;
  /**
   * Minutes a turn will hold, suspended, waiting for the owner to decide
   * about a risky call. After this it treats the silence as a refusal rather
   * than holding that conversation's queue indefinitely.
   */
  approvalMinutes: number;
  /**
   * Hours an ask nobody is waiting on keeps: one queued by an unattended
   * run, or left behind by a turn a restart cut. After this it lapses, the
   * chat is told, and the prompts for it settle.
   */
  approvalExpiryHours: number;
  /**
   * Minutes between unprompted look-arounds. Zero is off, which is the
   * default: this is the one setting that spends money on a timer rather
   * than because the owner asked for something.
   */
  heartbeatMinutes: number;
  /** Let a cheap model read new conversation and propose claims, in the background. */
  memoryExtraction: boolean;
  /** Set big results aside once read: a stub and a handle in the chat, the whole on disk for context.recall. */
  smartContext: boolean;
  /** How much new conversation, in characters, before the extractor reads it. */
  extractEveryChars: number;
  /**
   * Percent sure the tidy job must be to settle a memory question by itself:
   * a contradiction it leans one way on, a project claim it would promote.
   * Below this the question is raised in the Inbox with the lean in front.
   * 100 settles only what it is certain of.
   */
  memoryDecideAbove: number;
  /** Days a turn's journal is kept for the owner to undo it; older ones, and the copies they held, are swept. */
  undoDays: number;
}

export const BEHAVIOUR_DEFAULTS: Behaviour = {
  engine: "api",
  // On by default: both are cheap and make a fresh workspace useful at once.
  // Auto-fix repairs a failing job on its first failure; background extraction
  // lets a cheap model learn from conversations, which is the point of a
  // second brain. The heartbeat stays off: it is the one setting that spends
  // on a timer with nobody asking, so it is always opt-in.
  autoFix: true,
  // On: a job the owner scheduled to post in a channel was asking every run, and asks nobody answered at 7am lapsed undelivered.
  jobsPostUnasked: true,
  maxSteps: 50,
  // Four queries' worth: a long task on a screen stopped at about forty calls with the turn's own limit.
  screenSteps: 200,
  fixSteps: 24,
  selfPromptsPerHour: 10,
  // Late enough to catch the run a short sleep missed, early enough that the
  // morning kickoff does not arrive at midnight.
  catchUpHours: 3,
  agentMinutes: 15,
  agentTurns: 60,
  stallMinutes: 3,
  approvalMinutes: 30,
  approvalExpiryHours: 24,
  heartbeatMinutes: 0,
  memoryExtraction: true,
  smartContext: true,
  extractEveryChars: 6000,
  // High enough that a hunch is raised, low enough that the plain cases,
  // which were most of what the Inbox filled with, are not.
  memoryDecideAbove: 80,
  // Two weeks: long enough to notice a turn went wrong, short enough that the copies kept stay small.
  undoDays: 14,
};

/** What the screen steps are, unset: this many times the steps in a turn. */
export const SCREEN_STEPS_PER_STEP = 4;

/** Range for each number, as [min, max]. */
export const BEHAVIOUR_LIMITS: Record<
  Exclude<keyof Behaviour, "autoFix" | "jobsPostUnasked" | "engine" | "memoryExtraction" | "smartContext">,
  [number, number]
> = {
  maxSteps: [1, 100],
  screenSteps: [1, 400],
  fixSteps: [1, 100],
  selfPromptsPerHour: [0, 120],
  catchUpHours: [0, 24],
  agentMinutes: [1, 240],
  agentTurns: [1, 500],
  stallMinutes: [1, 120],
  approvalMinutes: [1, 1440],
  approvalExpiryHours: [1, 720],
  // Zero is off. Below fifteen minutes it is a background process with a
  // model attached, not an assistant checking in.
  heartbeatMinutes: [0, 1440],
  extractEveryChars: [1000, 50000],
  // Below an even chance it is not a lean. 100 is the nearest thing to off.
  memoryDecideAbove: [50, 100],
  undoDays: [1, 90],
};

function clamp(value: unknown, key: keyof typeof BEHAVIOUR_LIMITS): number {
  const [min, max] = BEHAVIOUR_LIMITS[key];
  const fallback = BEHAVIOUR_DEFAULTS[key];
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Read a stored or submitted value, filling in anything missing.
 *
 * Also understands the shape the auto-fix switch was stored in before these
 * were collected together, so turning it on does not silently turn itself
 * off again on upgrade.
 */
export function parseBehaviour(raw: unknown): Behaviour {
  const input =
    typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};

  return {
    engine: input["engine"] === "sdk" ? "sdk" : "api",
    autoFix:
      typeof input["autoFix"] === "boolean" ? input["autoFix"] : BEHAVIOUR_DEFAULTS.autoFix,
    jobsPostUnasked:
      typeof input["jobsPostUnasked"] === "boolean" ? input["jobsPostUnasked"] : BEHAVIOUR_DEFAULTS.jobsPostUnasked,
    maxSteps: clamp(input["maxSteps"], "maxSteps"),
    // Unset, four times the steps in a turn, whatever those were set to; never fewer than those.
    screenSteps: Math.max(
      clamp(input["maxSteps"], "maxSteps"),
      clamp(input["screenSteps"] ?? SCREEN_STEPS_PER_STEP * clamp(input["maxSteps"], "maxSteps"), "screenSteps"),
    ),
    fixSteps: clamp(input["fixSteps"], "fixSteps"),
    selfPromptsPerHour: clamp(input["selfPromptsPerHour"], "selfPromptsPerHour"),
    catchUpHours: clamp(input["catchUpHours"], "catchUpHours"),
    agentMinutes: clamp(input["agentMinutes"], "agentMinutes"),
    agentTurns: clamp(input["agentTurns"], "agentTurns"),
    stallMinutes: clamp(input["stallMinutes"], "stallMinutes"),
    approvalMinutes: clamp(input["approvalMinutes"], "approvalMinutes"),
    approvalExpiryHours: clamp(input["approvalExpiryHours"], "approvalExpiryHours"),
    heartbeatMinutes: clamp(input["heartbeatMinutes"], "heartbeatMinutes"),
    memoryExtraction:
      typeof input["memoryExtraction"] === "boolean" ? input["memoryExtraction"] : BEHAVIOUR_DEFAULTS.memoryExtraction,
    smartContext:
      typeof input["smartContext"] === "boolean" ? input["smartContext"] : BEHAVIOUR_DEFAULTS.smartContext,
    extractEveryChars: clamp(input["extractEveryChars"], "extractEveryChars"),
    memoryDecideAbove: clamp(input["memoryDecideAbove"], "memoryDecideAbove"),
    undoDays: clamp(input["undoDays"], "undoDays"),
  };
}

/**
 * What is stored: the screen steps only when the owner set them to other
 * than four times the steps in a turn, so they keep following those.
 */
export function storedBehaviour(b: Behaviour): Omit<Behaviour, "screenSteps"> & { screenSteps?: number } {
  const { screenSteps, ...rest } = b;
  return screenSteps === Math.min(BEHAVIOUR_LIMITS.screenSteps[1], SCREEN_STEPS_PER_STEP * b.maxSteps) ? rest : b;
}
