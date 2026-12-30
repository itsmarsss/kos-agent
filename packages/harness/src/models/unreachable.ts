import { usageLimit } from "./usagelimit.js";

/** Transport failures: the network's, not the provider's. */
const NO_CONNECTION = [
  String.raw`can'?t reach the (api|model)`,
  String.raw`\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|ENETDOWN|EPIPE)\b`,
  "fetch failed",
  "connection error",
  "socket hang up",
  "request timed out",
];
const CONNECTION = new RegExp(NO_CONNECTION.join("|"), "i");

/**
 * Whether an error says the model could not be reached, rather than that the
 * work asked of it went wrong.
 *
 * A laptop on battery wakes for seconds at a time to do maintenance, and a
 * schedule that fires then meets no network: the run is told "Can't reach the
 * API server (ENOTFOUND)" before it has done anything. That is the machine's
 * state, not the job's failure, and judging it as one pinged the owner every
 * morning for jobs that had nothing wrong with them.
 *
 * Transport failures (no DNS, refused, reset, timed out), the provider being
 * overloaded or down (5xx, 529), its rate limit and the account's usage limit all mean the same thing
 * here: the model was not there to answer. Whatever the provider: the
 * Anthropic and OpenAI clients and the subscription engine word these
 * differently, so the words are matched, not one client's error class.
 */
const UNREACHABLE = new RegExp(
  [
    ...NO_CONNECTION,
    String.raw`\boverloaded`,
    String.raw`rate[ _-]?limit`,
    "too many requests",
    String.raw`(api error|status( code)?|http)\W{0,3}(429|5\d\d)\b`,
    String.raw`^(429|5\d\d)\b`,
  ].join("|"),
  "i",
);

/** The reason a run left for later says, in Runs and to the owner. */
export const UNREACHABLE_REASON = "couldn't reach the model";

/** An error's words, when it says the model could not be reached. */
export function modelUnreachable(error: string | null | undefined): boolean {
  return typeof error === "string" && (UNREACHABLE.test(error.trim()) || usageLimit(error) !== undefined);
}

/** Whether that is a dropped connection or a usage limit, which end by themselves; a refusal may be the job's own, as a prompt too long for the plan's rate. */
export function endsByItself(error: string): boolean {
  return CONNECTION.test(error) || usageLimit(error) !== undefined;
}

/**
 * A turn's reply that is the engine reporting it never reached the model:
 * the subscription engine ends such a turn with the error as its text, not
 * a throw. Only a short reply over a turn that did nothing counts; a model
 * that answered at length, or took a step, was reached.
 */
const MAX_ERROR_REPLY = 600;

export function unreachableReply(reply: string, steps: number): boolean {
  return steps === 0 && reply.length <= MAX_ERROR_REPLY && modelUnreachable(reply);
}
