import { RATE_PRICE_MAX, RATE_WINDOW_MAX, type TokenUse } from "@kos/shared";

import type { Db } from "../store/db.js";

/**
 * What KOS has spent, in tokens.
 *
 * Both providers already report usage on every response and it was being
 * dropped on the floor, so there was no way to answer "what is this costing
 * me" short of opening a billing page. This records it.
 *
 * Tokens are the authoritative part: they are counted by the provider and
 * stored as given. Money is not, and is deliberately not guessed at. Prices
 * change, differ by tier and by account, and a dollar figure built from a
 * hardcoded table would go quietly wrong rather than loudly wrong. So a rate
 * is something the owner sets, and a cost is only ever shown for a model they
 * have set one for.
 */

export interface UsageRecord {
  at: number;
  /** Conversation this was spent on, when it was spent on one. */
  conversationId: string | null;
  /** Routed task, e.g. "reasoning" or "cheap". */
  task: string;
  provider: string;
  model: string;
  /** Everything the model was sent, cached parts included. */
  inputTokens: number;
  outputTokens: number;
  /**
   * The cached share of inputTokens, split out because it is priced apart.
   *
   * A cache read costs about a tenth of fresh input and a cache write about
   * a quarter more, so a long conversation -- which is nearly all cache reads
   * -- costs a fraction of what one flat input rate says it does. Folded into
   * one number, as they were, the money column read several times high.
   */
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  /**
   * Seconds of audio a transcription heard, where the provider bills by
   * them and reports no tokens. The row has no cost of its own: it counts
   * as unpriced, as any call without a rate does.
   */
  audioSeconds?: number;
  /**
   * What the provider itself said this cost, where it says so.
   *
   * The Claude SDK prices every call against the real table for the model
   * that actually ran. That beats anything derived here, so it is kept and
   * preferred, and the rate table stays the fallback for providers that
   * report no cost of their own.
   */
  costUSD?: number;
  /** The run of the turn whose own model messages these are; none for a call KOS made beside one. */
  turn?: number;
  /** Of the input no cache held and the output, what the turn's sub-agents used. */
  agentTokens?: number;
  /** What the turn's own newest message was sent, whole. */
  contextTokens?: number;
}

/** What a slice of usage is kept to: one conversation, and within it a job's runs. */
export interface SliceScope {
  in?: string;
  runs?: { kind: string; ref: string; since: number };
}

/** A quarter hour of one model's usage, its provider-priced calls apart from the rest. */
export interface UsageSlice {
  provider: string;
  model: string;
  /** The quarter hour's start. */
  at: number;
  /** Every call in it carries the provider's figure (reportedCostUSD is their sum, a zero a real $0); else none does. */
  priced: boolean;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  /** Seconds of audio transcribed, where a provider bills by them. */
  audioSeconds: number;
  reportedCostUSD: number;
  calls: number;
}

/** A quarter hour: every zone's offset from UTC is a whole number of them. */
const SLICE_MS = 15 * 60 * 1000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS token_usage (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  conversation_id TEXT,
  task TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL,
  audio_seconds REAL NOT NULL DEFAULT 0,
  turn INTEGER,
  agent_tokens INTEGER,
  context_tokens INTEGER
);
CREATE INDEX IF NOT EXISTS idx_token_usage_at ON token_usage (at);
CREATE INDEX IF NOT EXISTS idx_token_usage_conversation
  ON token_usage (conversation_id, at);
`;

/**
 * The query `slices` reads with. With `runs`, the job's finished runs drive
 * it: each run's window [started_at, finished_at] finds its conversation's
 * rows by the (conversation_id, at) index, and the rows are taken by id, so
 * one on the boundary of two runs (back to back) or in two windows at once
 * (overlapping runs, two jobs' runs in one blob's thread) counts once. A run
 * the host was restarted under has the restart as its finished_at, so its
 * window runs to then. The ends are closed: a call written in the same
 * millisecond its run ended belongs to it.
 */
export function slicesQuery(since: number, until: number, scope: SliceScope = {}): { sql: string; args: (string | number)[] } {
  const where = ["u.at >= ?", "u.at < ?"];
  const args: (string | number)[] = [since, until];
  if (scope.in !== undefined) {
    where.push("u.conversation_id = ?");
    args.push(scope.in);
  }
  if (scope.runs) {
    if (scope.in === undefined) throw new Error("a job's runs are read in one conversation");
    where.push(`u.id IN (
      SELECT w.id FROM runs_log r CROSS JOIN token_usage w
      ON w.conversation_id = ? AND w.at >= r.started_at AND w.at <= r.finished_at
      WHERE r.kind = ? AND r.ref = ? AND r.status != 'running' AND r.finished_at IS NOT NULL AND r.started_at >= ?)`);
    args.push(scope.in, scope.runs.kind, scope.runs.ref, scope.runs.since);
  }
  return {
    sql: `SELECT u.provider AS provider, u.model AS model,
                (u.at / ${SLICE_MS}) * ${SLICE_MS} AS at,
                u.cost_usd IS NOT NULL AS priced,
                SUM(u.input_tokens) AS inputTokens,
                SUM(u.output_tokens) AS outputTokens,
                SUM(u.cache_read_tokens) AS cacheReadTokens,
                SUM(u.cache_creation_tokens) AS cacheCreationTokens,
                SUM(u.audio_seconds) AS audioSeconds,
                COALESCE(SUM(u.cost_usd), 0) AS reportedCostUSD,
                COUNT(*) AS calls
         FROM token_usage u WHERE ${where.join(" AND ")}
         GROUP BY u.provider, u.model, u.at / ${SLICE_MS}, priced`,
    args,
  };
}

/** The provider the Claude engine's rows are written under (sdkname.ts SDK_PROVIDER). */
const ENGINE_PROVIDER = "anthropic";

/**
 * Once per workspace: the Claude engine wrote 0 where it had no figure (a
 * turn stopped before its result said what it cost), which read as a call
 * that cost nothing. It writes no figure now; its old zeros become none, so
 * they are priced by the rate or counted unpriced. The API loop wrote no
 * figure for the same provider, so a 0 there was always the engine's.
 */
function unzeroEngineCosts(db: Db): void {
  db.exec(`CREATE TABLE IF NOT EXISTS token_usage_fixes (name TEXT PRIMARY KEY)`);
  const fix = "engine-zero-is-no-figure";
  // Checked and done under the write lock, so two hosts opening one workspace at once do it once, neither throwing.
  db.transaction(() => {
    if (db.prepare(`SELECT 1 FROM token_usage_fixes WHERE name = ?`).get(fix)) return;
    db.prepare(`UPDATE token_usage SET cost_usd = NULL WHERE cost_usd = 0 AND provider = ?`).run(ENGINE_PROVIDER);
    db.prepare(`INSERT OR IGNORE INTO token_usage_fixes (name) VALUES (?)`).run(fix);
  }).immediate();
}

export class SpendStore {
  /** Told of each call as it is recorded that wrote something: its model answers. */
  onAnswer?: (model: string, provider: string) => void;

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(SCHEMA);
    /*
     * Added to a table that already exists elsewhere.
     *
     * CREATE TABLE IF NOT EXISTS says nothing about a workspace built before
     * these columns, and the rows already in it are still good: a zero cached
     * share prices exactly as it did, so old spend does not move.
     */
    const columns = new Set(
      (
        this.db.prepare(`PRAGMA table_info(token_usage)`).all() as {
          name: string;
        }[]
      ).map((c) => c.name),
    );
    for (const [name, decl] of [
      ["cache_read_tokens", "INTEGER NOT NULL DEFAULT 0"],
      ["cache_creation_tokens", "INTEGER NOT NULL DEFAULT 0"],
      ["cost_usd", "REAL"],
      ["audio_seconds", "REAL NOT NULL DEFAULT 0"],
      ["turn", "INTEGER"],
      ["agent_tokens", "INTEGER"],
      ["context_tokens", "INTEGER"],
    ] as const) {
      if (!columns.has(name)) {
        this.db.exec(`ALTER TABLE token_usage ADD COLUMN ${name} ${decl}`);
      }
    }
    unzeroEngineCosts(this.db);
  }

  record(input: Omit<UsageRecord, "at"> & { at?: number }): void {
    // A response with no usage reported is not worth a row: it would show as a
    // call that cost nothing, which is a claim rather than an absence.
    // Audio heard is usage with no tokens in it.
    if (input.inputTokens === 0 && input.outputTokens === 0 && !input.audioSeconds) return;
    if (input.outputTokens > 0 && input.at === undefined) this.onAnswer?.(input.model, input.provider);
    this.db
      .prepare(
        `INSERT INTO token_usage
           (at, conversation_id, task, provider, model, input_tokens,
            output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd, audio_seconds, turn, agent_tokens, context_tokens)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.at ?? this.now(),
        input.conversationId ?? null,
        input.task,
        input.provider,
        input.model,
        input.inputTokens,
        input.outputTokens,
        input.cacheReadTokens ?? 0,
        input.cacheCreationTokens ?? 0,
        input.costUSD ?? null,
        input.audioSeconds ?? 0,
        input.turn ?? null,
        input.agentTokens ?? null,
        input.contextTokens ?? null,
      );
  }

  /**
   * Usage in [since, until) by model, by quarter hour, and by whether the
   * provider priced it: fine enough for a day in any zone (every zone's
   * offset is a whole number of quarter hours) to be told apart, and for a
   * call the provider priced to be kept apart from one it did not. `in`
   * keeps it to one conversation, and `runs` to that conversation's usage
   * inside a job's finished runs (`slicesQuery`).
   */
  slices(since: number, until: number, scope: SliceScope = {}): UsageSlice[] {
    const { sql, args } = slicesQuery(since, until, scope);
    const rows = this.db.prepare(sql).all(...args) as unknown as (Omit<UsageSlice, "priced"> & { priced: number })[];
    return rows.map((r) => ({ ...r, priced: r.priced === 1 }));
  }

  /** When each model was first used, by `provider:model`: an order that never changes, for a colour that never does. */
  firstUses(): Map<string, number> {
    const rows = this.db.prepare(`SELECT provider, model, MIN(at) AS at FROM token_usage GROUP BY provider, model`).all() as { provider: string; model: string; at: number }[];
    return new Map(rows.map((r) => [`${r.provider}:${r.model}`, r.at]));
  }

  /** Rows of one call or turn, all or none. */
  recordAll(rows: readonly (Omit<UsageRecord, "at"> & { at?: number })[]): void {
    this.db.transaction(() => rows.forEach((row) => this.record(row)))();
  }

  /**
   * What a chat has used, every row filed under it: its turns, and the cheap
   * calls KOS makes for it (its name, what it is remembered by, a summary).
   * Its newest turn's rows alone, and what that chat's newest model message
   * was sent, where rows say so: those from before these columns do not.
   * `since`, when the chat was made: rows from before are an older one's.
   */
  ofChat(conversationId: string, since = 0): { chat: TokenUse; turn?: { id: number; use: TokenUse }; context?: { provider: string; model: string; tokens: number } } {
    const sums = `COALESCE(SUM(input_tokens - cache_read_tokens), 0) AS input, COALESCE(SUM(cache_read_tokens), 0) AS cached,
                  COALESCE(SUM(output_tokens), 0) AS output, COALESCE(SUM(agent_tokens), 0) AS agents`;
    const { last, ...chat } = this.db.prepare(`SELECT ${sums}, MAX(turn) AS last FROM token_usage WHERE conversation_id = ? AND at >= ?`).get(conversationId, since) as TokenUse & { last: number | null };
    const turn = last === null ? undefined : { id: last, use: this.db.prepare(`SELECT ${sums} FROM token_usage WHERE conversation_id = ? AND turn = ?`).get(conversationId, last) as TokenUse };
    const context = this.db
      .prepare(`SELECT provider, model, context_tokens AS tokens FROM token_usage WHERE conversation_id = ? AND context_tokens IS NOT NULL AND at >= ? ORDER BY at DESC, id DESC LIMIT 1`)
      .get(conversationId, since) as { provider: string; model: string; tokens: number } | undefined;
    return { chat, ...(turn ? { turn } : {}), ...(context ? { context } : {}) };
  }

  /** The chat's history was cut (compacted, cleared, gone back): how full a window it takes is unknown until its next message. */
  forgetContext(conversationId: string): void {
    this.db.prepare(`UPDATE token_usage SET context_tokens = NULL WHERE conversation_id = ? AND context_tokens IS NOT NULL`).run(conversationId);
  }
}

/**
 * Usage added up and priced by the one rule, call by call: a call the
 * provider priced costs what it said; one it did not costs the owner's rate
 * for its model; one with neither is unpriced, counted in `unpricedCalls`
 * and left out of `cost`, never counted as free. A figure the provider gave
 * is its figure, a zero too: a call with none is written with none (NULL).
 * Usage, the job sheets, Home and the status tool all add up this way, so
 * they agree.
 */
export interface SpendSummary {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  /** What the provider priced of these calls itself. */
  reportedCostUSD: number;
  /** Calls the provider gave its own figure for, a $0 among them. */
  reportedCalls: number;
  /** The priced calls' cost; absent when no call is priced. */
  cost?: number;
  /** Calls with no price at all, left out of `cost`. */
  unpricedCalls: number;
}

export interface ModelSpend extends SpendSummary {
  provider: string;
  model: string;
}

export const emptySpend = (): SpendSummary => ({ calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, reportedCostUSD: 0, reportedCalls: 0, unpricedCalls: 0 });

/** A slice's cost by the rule: the provider's figure, else the rate, else unknown. */
export function sliceCost(slice: UsageSlice, rates: Rates): number | undefined {
  return slice.priced ? slice.reportedCostUSD : costOf({ ...slice, reportedCostUSD: 0 }, rates);
}

/** A slice added into a running summary, priced by the rule. */
export function addSlice(into: SpendSummary, slice: UsageSlice, rates: Rates): void {
  into.calls += slice.calls;
  into.inputTokens += slice.inputTokens;
  into.outputTokens += slice.outputTokens;
  into.cacheReadTokens += slice.cacheReadTokens;
  into.cacheCreationTokens += slice.cacheCreationTokens;
  into.reportedCostUSD += slice.priced ? slice.reportedCostUSD : 0;
  into.reportedCalls += slice.priced ? slice.calls : 0;
  const cost = sliceCost(slice, rates);
  if (cost === undefined) into.unpricedCalls += slice.calls;
  else into.cost = (into.cost ?? 0) + cost;
}

/** Slices added up, priced by the rule. */
export function sumSpend(slices: readonly UsageSlice[], rates: Rates): SpendSummary {
  const out = emptySpend();
  for (const slice of slices) addSlice(out, slice, rates);
  return out;
}

/** Slices added up per model, priced by the rule, the most tokens first. */
export function spendByModel(slices: readonly UsageSlice[], rates: Rates): ModelSpend[] {
  const models = new Map<string, ModelSpend>();
  for (const slice of slices) {
    const key = `${slice.provider}:${slice.model}`;
    const model = models.get(key) ?? { provider: slice.provider, model: slice.model, ...emptySpend() };
    addSlice(model, slice, rates);
    models.set(key, model);
  }
  return [...models.values()].sort((a, b) => b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens));
}

/** Owner-set facts about a model, keyed by `provider:model`. */
export interface ModelRate {
  inputPerMillion: number;
  outputPerMillion: number;
  /**
   * What cached input costs, when the owner knows the model's own numbers.
   *
   * Left unset these follow Anthropic's published multipliers, which is a far
   * better guess than charging cached input at the full rate -- but it is
   * still a guess, so it can be said outright.
   */
  cacheReadPerMillion?: number;
  cacheWritePerMillion?: number;
  /**
   * Context window, when the owner knows it and KOS does not.
   *
   * Same reasoning as the price: a window built into the code goes quietly
   * wrong for a model released after it was written, and a wrong window reads
   * as "12% used" when the truth is 60%. Set here, it is a fact the owner
   * vouched for rather than one this code guessed.
   */
  contextWindow?: number;
}

export type Rates = Record<string, ModelRate>;

export const RATES_KEY = "spend.rates";

/**
 * Anthropic's published multipliers on the input rate: a cache read is a tenth
 * of fresh input, a cache write a quarter more. Used only where the owner has
 * not given the model's own numbers.
 */
const CACHE_READ_MULTIPLIER = 0.1;
const CACHE_WRITE_MULTIPLIER = 1.25;

/**
 * What some usage cost by the owner's rate, or what the provider reported.
 *
 * A cost the provider reported wins outright: the Claude SDK prices each call
 * against the real table for the model that actually ran, which is better than
 * anything reconstructed here. Only where nothing was reported does the rate
 * table apply, and then the cached share is priced apart -- charging a cache
 * read at the fresh-input rate overstated a long conversation several times
 * over, because a long conversation is almost entirely cache reads.
 *
 * Give it usage of one kind: all reported, or none (a slice is). Added up
 * across both, a reported figure would hide the rest: `sumSpend` prices
 * slice by slice for that reason.
 *
 * Undefined when there is no reported cost and no rate the owner set.
 */
export function costOf(
  total: {
    provider: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    cacheCreationTokens?: number;
    reportedCostUSD?: number;
  },
  rates: Rates,
): number | undefined {
  if (total.reportedCostUSD && total.reportedCostUSD > 0) {
    return total.reportedCostUSD;
  }
  const rate = rates[`${total.provider}:${total.model}`] ?? rates[total.model];
  if (!rate) return undefined;
  const cacheRead = total.cacheReadTokens ?? 0;
  const cacheWrite = total.cacheCreationTokens ?? 0;
  // inputTokens is everything the model was sent, so the uncached part is
  // what is left after the two cached kinds come out of it.
  const fresh = Math.max(0, total.inputTokens - cacheRead - cacheWrite);
  const readRate =
    rate.cacheReadPerMillion ?? rate.inputPerMillion * CACHE_READ_MULTIPLIER;
  const writeRate =
    rate.cacheWritePerMillion ?? rate.inputPerMillion * CACHE_WRITE_MULTIPLIER;
  return (
    (fresh / 1_000_000) * rate.inputPerMillion +
    (cacheRead / 1_000_000) * readRate +
    (cacheWrite / 1_000_000) * writeRate +
    (total.outputTokens / 1_000_000) * rate.outputPerMillion
  );
}

/**
 * What is wrong with rates sent to be kept, in words, or nothing: every
 * entry a price in and out from 0 to RATE_PRICE_MAX per million, the cache
 * prices likewise where given, a window a whole number of tokens up to
 * RATE_WINDOW_MAX. The map replaces what is kept, so one bad entry refuses
 * it whole rather than being dropped and its model's rate lost. An entry
 * sent back as it is kept is not checked: a rate kept from before these
 * bounds never stops a save for another model.
 */
export function rateProblem(raw: unknown, kept: Rates = {}): string | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "Rates are a map of model to rate.";
  const price = (v: unknown): boolean => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= RATE_PRICE_MAX;
  const same = (a: unknown, b: unknown): boolean => b !== undefined && JSON.stringify(Object.entries(a as object).sort()) === JSON.stringify(Object.entries(b as object).sort());
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "object" && value !== null && Object.hasOwn(kept, key) && same(value, kept[key])) continue;
    const name = key.length > 60 ? `${key.slice(0, 59)}…` : key;
    if (typeof value !== "object" || value === null) return `The rate for ${name} is not a rate.`;
    const v = value as Record<string, unknown>;
    if (!price(v["inputPerMillion"]) || !price(v["outputPerMillion"])) return `The prices for ${name} must be figures from 0 to ${RATE_PRICE_MAX} dollars per million tokens.`;
    for (const cache of ["cacheReadPerMillion", "cacheWritePerMillion"]) if (v[cache] !== undefined && !price(v[cache])) return `The cache prices for ${name} must be figures from 0 to ${RATE_PRICE_MAX}.`;
    const window = v["contextWindow"];
    if (window !== undefined && !(typeof window === "number" && Number.isInteger(window) && window >= 1 && window <= RATE_WINDOW_MAX)) return `The window for ${name} must be a whole number of tokens up to ${RATE_WINDOW_MAX.toLocaleString("en-US")}.`;
  }
  return undefined;
}

/** Parse rates off the wire, dropping anything that is not a pair of numbers. */
export function parseRates(raw: unknown): Rates {
  if (typeof raw !== "object" || raw === null) return {};
  const out: Rates = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null) continue;
    const v = value as Record<string, unknown>;
    const input = Number(v["inputPerMillion"]);
    const output = Number(v["outputPerMillion"]);
    // A negative or non-finite rate would produce a confident wrong number,
    // which is worse than showing no number at all.
    if (!Number.isFinite(input) || !Number.isFinite(output)) continue;
    if (input < 0 || output < 0) continue;
    const window = Number(v["contextWindow"]);
    const cacheRead = Number(v["cacheReadPerMillion"]);
    const cacheWrite = Number(v["cacheWritePerMillion"]);
    out[key] = {
      inputPerMillion: input,
      outputPerMillion: output,
      ...(Number.isFinite(window) && window > 0 ? { contextWindow: window } : {}),
      ...(Number.isFinite(cacheRead) && cacheRead >= 0
        ? { cacheReadPerMillion: cacheRead }
        : {}),
      ...(Number.isFinite(cacheWrite) && cacheWrite >= 0
        ? { cacheWritePerMillion: cacheWrite }
        : {}),
    };
  }
  return out;
}

/**
 * The context window to use for a model: what the owner set, else what is
 * known, else nothing. The owner's answer wins because they can see the
 * provider's current documentation and this code cannot.
 */
export function windowFor(
  provider: string,
  model: string,
  rates: Rates,
  known: (model: string) => number | undefined,
): number | undefined {
  const set = rates[`${provider}:${model}`]?.contextWindow ?? rates[model]?.contextWindow;
  return set ?? known(model);
}
