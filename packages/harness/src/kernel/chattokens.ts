import type { ChatTokens, TokenUse } from "@kos/shared";

import type { TurnUsed } from "../chat/turnused.js";
import type { SpendStore, UsageRecord } from "../ops/spend.js";

type Running = Omit<TurnUsed, "models"> & { provider: string };

const plus = (a: TokenUse, b: TokenUse): TokenUse => ({ input: a.input + b.input, cached: a.cached + b.cached, output: a.output + b.output, agents: a.agents + b.agents });

/**
 * What each chat has used: its rows in token_usage, and over them what its
 * running turns have used that is not written yet. The API loop writes a row
 * as each model call answers; the SDK engine writes its rows when a turn is
 * settled, and until then its stream's own counts stand here. A turn's stand
 * is taken away as its rows are written, in one step, so nothing is counted
 * twice and what is told last is what token_usage says.
 */
export class ChatTokenMeter {
  private readonly running = new Map<string, Map<number, Running>>();

  constructor(
    private readonly spend: SpendStore,
    private readonly windowOf: (provider: string, model: string) => number | undefined,
    private readonly tell: (conversationId: string, tokens: ChatTokens) => void,
  ) {}

  /** A chat's use, or undefined before any. */
  of(conversationId: string): ChatTokens | undefined {
    const written = this.spend.ofChat(conversationId);
    const running = [...(this.running.get(conversationId) ?? [])];
    const chat = running.reduce((sum, [, used]) => plus(sum, used), written.chat);
    if (chat.input + chat.cached + chat.output === 0) return undefined;
    // The newest turn, by its run: one waiting on the owner may still be going under it.
    const newest = running.reduce((found, [turn]) => Math.max(found, turn), written.turn?.id ?? 0);
    const now = running.find(([turn]) => turn === newest)?.[1];
    const kept = written.turn?.id === newest ? written.turn.use : undefined;
    const turn = now ? (kept ? plus(kept, now) : now) : kept;
    const context = now?.context ? { provider: now.provider, ...now.context } : written.context;
    const of = context && this.windowOf(context.provider, context.model);
    return {
      chat,
      ...(turn ? { turn: { input: turn.input, cached: turn.cached, output: turn.output, agents: turn.agents } } : {}),
      ...(context && of ? { window: { used: context.tokens, of } } : {}),
    };
  }

  /** A turn runs: it is the chat's newest from now, nothing used yet. */
  began(conversationId: string, turn: number): void {
    this.set(conversationId, turn, { input: 0, cached: 0, output: 0, agents: 0, provider: "" });
  }

  /** It ended: what it used is in its rows. */
  ended(conversationId: string, turn: number): void {
    const turns = this.running.get(conversationId);
    turns?.delete(turn);
    if (turns?.size === 0) this.running.delete(conversationId);
  }

  /** A running turn's use so far, its rows not written. */
  used(conversationId: string, turn: number, provider: string, used: Omit<TurnUsed, "models">): void {
    this.set(conversationId, turn, { ...used, provider });
    this.told(conversationId);
  }

  /** The turn's rows, written in place of what it was said to have used. */
  settle(conversationId: string, turn: number, rows: readonly Omit<UsageRecord, "at" | "turn" | "conversationId">[]): void {
    this.began(conversationId, turn);
    this.spend.recordAll(rows.map((row) => ({ ...row, conversationId, turn })));
    this.told(conversationId);
  }

  private set(conversationId: string, turn: number, used: Running): void {
    this.running.set(conversationId, (this.running.get(conversationId) ?? new Map<number, Running>()).set(turn, used));
  }

  /** The chat's use, told as it is now. */
  told(conversationId: string): void {
    const tokens = this.of(conversationId);
    if (tokens) this.tell(conversationId, tokens);
  }
}
