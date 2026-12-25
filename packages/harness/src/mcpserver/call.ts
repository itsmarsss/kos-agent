import type { Kernel } from "../kernel/kernel.js";
import type { Caller } from "../memory/callers.js";
import type { ToolSpec } from "./tools.js";

/**
 * One call of a served tool, held to the rules every call meets whatever
 * the tool: the grant (a key that only reads is refused an action), the
 * request id (a repeat answers what the first did and does nothing), the
 * secret scrub over everything that goes back, and the audit log, reads
 * included.
 */

export interface CallOutcome {
  result: Record<string, unknown>;
  isError: boolean;
}

/** The audit's name for a served tool's call, apart from KOS's own tools and from the asks a caller leaves (`outside.*`). */
export const auditName = (tool: string): string => `caller.${tool}`;

const SUMMARY_MAX = 300;

/** Every string in a result with the vault's secrets taken out, as a tool's result is scrubbed before a model reads it. */
function scrubbed<T>(kernel: Kernel, value: T): T {
  if (typeof value === "string") return kernel.secrets.scrub(value) as T;
  if (Array.isArray(value)) return value.map((v) => scrubbed(kernel, v)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubbed(kernel, v)])) as T;
  return value;
}

/** Why a call failed, without where the workspace is on the host's disk. */
function refusal(kernel: Kernel, err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).split(kernel.workspace.root).join("the workspace");
}

export async function callTool(kernel: Kernel, caller: Caller, tool: ToolSpec, input: Record<string, unknown>): Promise<CallOutcome> {
  const logged = (outcome: CallOutcome, summary: string): CallOutcome => {
    // Arguments pass through the audit's own redaction; of the answer it keeps a line, not the content.
    kernel.audit.record({ tool: auditName(tool.name), args: input, result: summary.slice(0, SUMMARY_MAX), isError: outcome.isError, riskTier: tool.kind === "action" ? "risky" : "safe", userId: `caller:${caller.name}` });
    return outcome;
  };
  const refused = (why: string): CallOutcome => logged({ result: { error: kernel.secrets.scrub(why) }, isError: true }, `refused: ${why}`);

  if (tool.kind === "action" && caller.grant?.mode !== "act") return refused(`this key only reads: ${tool.name} changes something, which needs a grant to act`);

  const requestId = tool.kind === "action" ? String(input.request_id) : undefined;
  if (requestId !== undefined) {
    const claim = kernel.callerLedger.claim(caller.id, requestId, tool.name);
    if (claim.state === "done") return logged({ result: JSON.parse(claim.result) as Record<string, unknown>, isError: false }, "repeat of a request already answered: nothing done again");
    if (claim.state === "running") return refused("this request_id is still being answered; ask again in a moment");
    if (claim.state === "other") return refused(`this request_id was used for ${claim.tool}; use a new one`);
  }

  try {
    const result = scrubbed(kernel, await tool.run(kernel, caller, input as never));
    if (requestId !== undefined) kernel.callerLedger.answer(caller.id, requestId, JSON.stringify(result));
    return logged({ result, isError: false }, tool.summary(result));
  } catch (err) {
    // It did nothing, so the id is free to try again with.
    if (requestId !== undefined) kernel.callerLedger.release(caller.id, requestId);
    return refused(refusal(kernel, err));
  }
}
