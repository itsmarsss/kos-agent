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

  /**
   * What the sub-agents used that no cache held. The SDK does not stream
   * their messages, only hands each on with its start's output, so while the
   * turn runs this is low by what they wrote. `output`, the whole output by
   * the SDK's account, puts it right: what the turn's own messages, which do
   * stream, did not write, they did (or the SDK's own side calls, few).
   */
  agents(output = 0): number {
    const all = [...this.messages.values()];
    const theirs = all.filter((m) => m.lane);
    if (theirs.length === 0) return 0;
    const wrote = (of: SdkModelUsage[]): number => of.reduce((sum, m) => sum + m.outputTokens, 0);
    const read = theirs.reduce((sum, m) => sum + m.inputTokens + m.cacheCreationInputTokens, 0);
    return read + Math.max(wrote(theirs), output - wrote(all.filter((m) => !m.lane)));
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

/** Which of the account's models a message's was: by its name, else the one named the same but for a date, a variant or a provider's own form, else the only one. */
function ownRow(names: string[], model: string): number {
  const exact = names.indexOf(model);
  if (exact >= 0 || names.length === 1) return Math.max(exact, 0);
  const bare = (name: string): string => name.replace(/^.*\banthropic\./, "").replace(/\[[^\]]*\]$/, "").replace(/-v\d+(:\d+)?$/, "").replace(/[-@]\d{8}$/, "");
  const alike = names.flatMap((name, i) => (bare(name) === bare(model) ? [i] : []));
  return alike.length === 1 ? alike[0]! : -1;
}

/**
 * A turn's rows in token_usage, one a model. The SDK's account names no
 * sub-agent, so what they used is laid on the rows from the last (the
 * turn's own model comes first), never more than a row has; the newest
 * message's size goes on its own model's row, which the account may name
 * without its date, or on none where no row is surely its.
 */
export function usageRows({ models, agents, context }: TurnUsed): { model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; costUSD?: number; agentTokens: number; contextTokens?: number }[] {
  let left = agents;
  const own = context && ownRow(models.map((m) => m.model), context.model);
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
