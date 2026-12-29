import type { TokenUse } from "@kos/shared";

import type { SdkModelUsage } from "./sdkchat.js";

/** What a turn on the SDK engine has used so far. */
export interface TurnUsed extends TokenUse {
  models: SdkModelUsage[];
  /** What the turn's own newest message was sent, whole: how full its model's window is. */
  context?: { model: string; tokens: number };
}

type Raw = Record<string, unknown>;

const promptOf = (m: SdkModelUsage): number => m.inputTokens + m.cacheReadInputTokens + m.cacheCreationInputTokens;
const freshOf = (m: SdkModelUsage): number => m.inputTokens + m.cacheCreationInputTokens + m.outputTokens;

/**
 * What a query's model messages say they used as they stream, by message:
 * the start's counts, the end's output, then the whole message's. Kept apart
 * for the turn (`""`) and each sub-agent (the call that started it), which
 * stream side by side. The SDK's own account takes its place once it comes.
 */
export class UsedLedger {
  private readonly messages = new Map<string, SdkModelUsage & { lane: string; done: boolean }>();
  /** The message each lane is in. */
  private readonly open = new Map<string, string>();
  private newest: TurnUsed["context"];

  began(lane: string, id: string, model: string, raw: Raw | undefined): void {
    const before = this.open.get(lane);
    // Asked again before it ended: the one that was cut off is not a second message.
    if (before !== undefined && before !== id && !this.messages.get(before)?.done) this.messages.delete(before);
    this.open.set(lane, id);
    this.say(lane, id, model, raw, false);
  }

  /** The message a lane is in, ended; whether there was one. */
  ended(lane: string, raw: Raw | undefined): boolean {
    const id = this.open.get(lane);
    const m = id === undefined ? undefined : this.messages.get(id);
    if (id === undefined || !m) return false;
    this.say(lane, id, m.model, raw, true);
    return true;
  }

  /** A message as the SDK hands it on, block by block: its counts are the start's until it has ended. */
  whole(lane: string, id: string, model: string, raw: Raw | undefined): void {
    this.say(lane, id, model, raw, this.open.get(lane) !== id);
  }

  /** The counts of a lane's own message now, for the step clock. */
  now(lane: string): SdkModelUsage | undefined {
    return this.messages.get(this.open.get(lane) ?? "");
  }

  models(): SdkModelUsage[] {
    return [...this.messages.values()].filter((m) => m.model).map(({ lane: _lane, done: _done, ...m }) => m);
  }

  /** What the sub-agents used that no cache held. */
  agents(): number {
    return [...this.messages.values()].reduce((sum, m) => sum + (m.lane ? freshOf(m) : 0), 0);
  }

  context(): TurnUsed["context"] {
    return this.newest;
  }

  /** A message's counts only grow, so a later word that says less (a block's, with the start's output) takes nothing back. */
  private say(lane: string, id: string, model: string, raw: Raw | undefined, done: boolean): void {
    const was = this.messages.get(id);
    const n = (key: string, before = 0): number => Math.max(before, typeof raw?.[key] === "number" ? raw[key] : 0);
    const now = {
      lane,
      done: done || was?.done === true,
      model: model || was?.model || "",
      inputTokens: n("input_tokens", was?.inputTokens),
      outputTokens: n("output_tokens", was?.outputTokens),
      cacheReadInputTokens: n("cache_read_input_tokens", was?.cacheReadInputTokens),
      cacheCreationInputTokens: n("cache_creation_input_tokens", was?.cacheCreationInputTokens),
    };
    this.messages.set(id, now);
    if (!lane && promptOf(now) > 0) this.newest = { model: now.model, tokens: promptOf(now) };
  }
}

/** A turn's use as one, by its models and what its sub-agents took. */
export function turnUsed(models: SdkModelUsage[], agents: number, context: TurnUsed["context"]): TurnUsed {
  const sum = (of: (m: SdkModelUsage) => number): number => models.reduce((n, m) => n + of(m), 0);
  return {
    models,
    input: sum((m) => m.inputTokens + m.cacheCreationInputTokens),
    cached: sum((m) => m.cacheReadInputTokens),
    output: sum((m) => m.outputTokens),
    agents,
    ...(context ? { context } : {}),
  };
}

/**
 * A turn's rows in token_usage, one a model. The SDK's account names no
 * sub-agent, so what they used is laid on the rows from the last (the
 * turn's own model comes first), never more than a row has; the newest
 * message's size goes on its own model's row.
 */
export function usageRows({ models, agents, context }: TurnUsed): { model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; costUSD?: number; agentTokens: number; contextTokens?: number }[] {
  let left = agents;
  const own = context && Math.max(0, models.findIndex((m) => m.model === context.model));
  return models
    .map((m, i) => ({ m, i }))
    .reverse()
    .map(({ m, i }) => {
      const agentTokens = Math.min(left, freshOf(m));
      left -= agentTokens;
      return {
        model: m.model,
        inputTokens: promptOf(m),
        outputTokens: m.outputTokens,
        cacheReadTokens: m.cacheReadInputTokens,
        cacheCreationTokens: m.cacheCreationInputTokens,
        ...(m.costUSD === undefined ? {} : { costUSD: m.costUSD }),
        agentTokens,
        ...(context && i === own ? { contextTokens: context.tokens } : {}),
      };
    })
    .reverse();
}
