import type { ChatTokens, TokenUse } from "@kos/shared";

import { usageRows, type TurnUsed } from "../chat/turnused.js";
import type { SpendStore } from "../ops/spend.js";

type Running = Omit<TurnUsed, "models"> & { provider: string };
type Context = NonNullable<TurnUsed["context"]>;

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
  /**
   * The turns whose chat was cut under them, and the message each was at. What
   * they go on to send is still the whole of it, said while they run; how big
   * it was says nothing of the chat they leave, so no row keeps it.
   */
  private readonly before = new Map<number, Context | undefined>();

  constructor(
    private readonly spend: SpendStore,
    /** When the chat was made. */
    private readonly madeAt: (conversationId: string) => number,
    private readonly windowOf: (provider: string, model: string) => number | undefined,
    private readonly tell: (conversationId: string, tokens: ChatTokens) => void,
  ) {}

  /** A chat's use, or undefined before any. */
  of(conversationId: string): ChatTokens | undefined {
    const written = this.spend.ofChat(conversationId, this.madeAt(conversationId));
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
    this.before.delete(turn);
    if (turns?.size === 0) this.running.delete(conversationId);
  }

  /** A running turn's use so far, its rows not written. */
  used(conversationId: string, turn: number, provider: string, used: Omit<TurnUsed, "models">): void {
    const { context, ...rest } = used;
    const since = this.sinceCut(turn, context);
    this.set(conversationId, turn, { ...rest, provider, ...(since ? { context: since } : {}) });
    this.told(conversationId);
  }

  /** The turn's rows, written in place of what it was said to have used. */
  settle(conversationId: string, turn: number, task: string, provider: string, used: TurnUsed): void {
    const { context, ...rest } = used;
    const rows = usageRows({ ...rest, ...(context && !this.wasCut(turn) ? { context } : {}) });
    this.began(conversationId, turn);
    // Of no row for sure: none is known, not an older turn's.
    if (context && !rows.some((row) => row.contextTokens !== undefined)) this.spend.forgetContext(conversationId);
    this.spend.recordAll(rows.map((row) => ({ ...row, conversationId, turn, task, provider })));
    this.told(conversationId);
  }

  /** The chat's history was cut: how full its model's window is waits for its next turn. */
  cut(conversationId: string): void {
    this.spend.forgetContext(conversationId);
    for (const [turn, { context, ...used }] of this.running.get(conversationId) ?? []) {
      this.before.set(turn, context);
      this.set(conversationId, turn, used);
    }
    this.told(conversationId);
  }

  /** Whether a running turn's chat was cut under it. */
  wasCut(turn: number): boolean {
    return this.before.has(turn);
  }

  /** A turn's newest message, unless the chat was cut after it. */
  private sinceCut(turn: number, context: Context | undefined): Context | undefined {
    const before = this.before.get(turn);
    return context && before && context.tokens === before.tokens && context.model === before.model ? undefined : context;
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
