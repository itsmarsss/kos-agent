import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Workspace } from "../store/workspace.js";
import { contextWindowFor } from "../models/windows.js";
import { costOf, parseRates, rateProblem, spendByModel, SpendStore, sumSpend, type UsageSlice } from "./spend.js";

describe("what KOS has spent", () => {
  let root: string;
  let ws: Workspace;
  let spend: SpendStore;
  let clock: number;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-spend-"));
    ws = Workspace.open(root);
    clock = Date.UTC(2026, 7, 31, 12, 0, 0);
    spend = new SpendStore(ws.db, () => clock);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  /** Totals per model since a moment, as the store's slices add up with no rates. */
  const byModel = (since = 0): ReturnType<typeof spendByModel> => spendByModel(spend.slices(since, Number.MAX_SAFE_INTEGER), {});
  const usage = (over: Partial<Parameters<SpendStore["record"]>[0]> = {}): void =>
    spend.record({
      conversationId: "chat:1",
      task: "reasoning",
      provider: "openai",
      model: "gpt-5.6-terra",
      inputTokens: 1000,
      outputTokens: 200,
      ...over,
    });

  describe("recording", () => {
    it("totals per model", () => {
      usage();
      usage({ outputTokens: 300 });
      usage({ provider: "anthropic", model: "claude-opus-4-8", inputTokens: 50, outputTokens: 5 });

      const totals = byModel();
      expect(totals).toHaveLength(2);
      // Biggest first, so the thing costing the money is the thing you read.
      expect(totals[0]?.model).toBe("gpt-5.6-terra");
      expect(totals[0]?.inputTokens).toBe(2000);
      expect(totals[0]?.outputTokens).toBe(500);
      expect(totals[0]?.calls).toBe(2);
    });

    /*
     * A response that reported nothing is an absence, not a free call. Storing
     * it would show as a call that cost zero, which is a claim.
     */
    it("prices the owner's own model once a rate is set, never before", () => {
      const used = { provider: "custom", model: "local-7b", inputTokens: 1_000_000, outputTokens: 500_000 };
      expect(costOf(used, {})).toBeUndefined();
      expect(costOf(used, { "custom:local-7b": { inputPerMillion: 0.2, outputPerMillion: 0.6 } })).toBeCloseTo(0.5);
    });

    it("does not record a response that reported no usage", () => {
      usage({ inputTokens: 0, outputTokens: 0 });
      expect(byModel()).toEqual([]);
    });

    it("keeps a transcription billed by the second as seconds, unpriced", () => {
      usage({ task: "transcribe", model: "whisper-1", inputTokens: 0, outputTokens: 0, audioSeconds: 7.5 });
      const slices = spend.slices(0, Number.MAX_SAFE_INTEGER);
      expect(slices).toMatchObject([{ model: "whisper-1", audioSeconds: 7.5, calls: 1, priced: false }]);
      expect(sumSpend(slices, {})).toMatchObject({ calls: 1, unpricedCalls: 1 });
    });

    it("adds the seconds column to a table made before it, and keeps the rows already there", () => {
      // The table as it was before transcription was counted: no audio_seconds.
      ws.db.exec(`DROP TABLE token_usage;
        CREATE TABLE token_usage (
          id INTEGER PRIMARY KEY, at INTEGER NOT NULL, conversation_id TEXT, task TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
          input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL,
          cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_creation_tokens INTEGER NOT NULL DEFAULT 0, cost_usd REAL);
        INSERT INTO token_usage (at, conversation_id, task, provider, model, input_tokens, output_tokens) VALUES (${clock}, 'chat:1', 'reasoning', 'openai', 'gpt-5.6-terra', 1000, 200);`);
      const columns = (): string[] => (ws.db.prepare(`PRAGMA table_info(token_usage)`).all() as { name: string }[]).map((c) => c.name);
      expect(columns()).not.toContain("audio_seconds");
      const upgraded = new SpendStore(ws.db, () => clock);
      expect(columns()).toContain("audio_seconds");
      // Opened again, it is left as it is.
      new SpendStore(ws.db, () => clock);
      expect(columns().filter((c) => c === "audio_seconds")).toHaveLength(1);
      upgraded.record({ conversationId: "chat:1", task: "transcribe", provider: "openai", model: "whisper-1", inputTokens: 0, outputTokens: 0, audioSeconds: 12 });
      const slices = upgraded.slices(0, Number.MAX_SAFE_INTEGER);
      expect(slices.find((s) => s.model === "gpt-5.6-terra")).toMatchObject({ inputTokens: 1000, outputTokens: 200, audioSeconds: 0, calls: 1 });
      expect(slices.find((s) => s.model === "whisper-1")).toMatchObject({ audioSeconds: 12, calls: 1 });
    });

    it("keeps usage with no conversation to attribute it to", () => {
      usage({ conversationId: null, task: "cheap" });
      expect(byModel()[0]?.calls).toBe(1);
    });

    it("only counts inside the window asked for", () => {
      usage();
      clock += 10 * 24 * 60 * 60 * 1000;
      usage({ inputTokens: 7 });
      expect(byModel(clock - 24 * 60 * 60 * 1000)[0]?.inputTokens).toBe(7);
    });
  });

  describe("per conversation", () => {
    it("adds up a chat and its newest turn, the cached part apart, a sub-agent's told", () => {
      usage({ cacheReadTokens: 900, cacheCreationTokens: 60, turn: 1, contextTokens: 1000 });
      // A cheap call beside the turn: the chat's, not the turn's, and no measure of its window.
      usage({ task: "cheap", inputTokens: 50, outputTokens: 5 });
      usage({ cacheReadTokens: 800, turn: 2, agentTokens: 120, contextTokens: 4500 });
      usage({ turn: 2 });
      usage({ conversationId: "chat:2" });
      expect(spend.ofChat("chat:1")).toEqual({
        // What was written to the cache is new.
        chat: { input: 1350, cached: 1700, output: 605, agents: 120 },
        turn: { id: 2, use: { input: 1200, cached: 800, output: 400, agents: 120 } },
        context: { provider: "openai", model: "gpt-5.6-terra", tokens: 4500 },
      });
      spend.forgetContext("chat:1");
      expect(spend.ofChat("chat:1").context).toBeUndefined();
    });

    it("keeps slices to one conversation within a window, for one run of a job", () => {
      usage();
      clock += 1000;
      usage({ model: "gpt-5.6-mini", outputTokens: 50 });
      usage({ conversationId: "chat:2" });
      const of = (since: number, until: number, id: string): [string, number][] => spendByModel(spend.slices(since, until, { in: id }), {}).map((m) => [m.model, m.calls]);
      expect(of(0, Number.MAX_SAFE_INTEGER, "chat:1")).toEqual([["gpt-5.6-terra", 1], ["gpt-5.6-mini", 1]]);
      expect(of(clock, clock + 1, "chat:1")).toEqual([["gpt-5.6-mini", 1]]);
      expect(of(0, Number.MAX_SAFE_INTEGER, "chat:none")).toEqual([]);
    });

    it("says nothing rather than zero for a conversation with no turns", () => {
      expect(spend.ofChat("chat:none")).toEqual({ chat: { input: 0, cached: 0, output: 0, agents: 0 } });
    });
  });

  describe("cost", () => {
    /*
     * Prices are the owner's, never guessed. A model nobody has priced has an
     * unknown cost, which must not be rendered as a confident $0.00.
     */
    it("has no cost for a model with no rate set", () => {
      const total = {
        provider: "openai",
        model: "gpt-5.6-terra",
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
      };
      expect(costOf(total, {})).toBeUndefined();
    });

    const slice = (over: Partial<UsageSlice> = {}): UsageSlice => ({ provider: "openai", model: "gpt-5.6-terra", at: 0, priced: false, inputTokens: 1_000_000, outputTokens: 500_000, cacheReadTokens: 0, cacheCreationTokens: 0, audioSeconds: 0, reportedCostUSD: 0, calls: 3, ...over });
    const rates = parseRates({ "openai:gpt-5.6-terra": { inputPerMillion: 1, outputPerMillion: 2 } });

    it("adds up the priced calls, counts the unpriced ones apart, and never takes them as free", () => {
      const terra = slice();
      const mini = slice({ model: "gpt-5.6-mini", calls: 1 });
      expect(sumSpend([terra], rates)).toMatchObject({ calls: 3, inputTokens: 1_000_000, outputTokens: 500_000, cost: 2, unpricedCalls: 0 });
      // A priced model and an unpriced one: the priced one's cost stands, the other's calls are counted.
      expect(sumSpend([terra, mini], rates)).toMatchObject({ calls: 4, cost: 2, unpricedCalls: 1 });
      expect(sumSpend([mini], rates)).not.toHaveProperty("cost");
      expect(sumSpend([], rates)).toEqual({ calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, reportedCostUSD: 0, reportedCalls: 0, unpricedCalls: 0 });
    });

    it("prices one model's calls one by one: the provider's figure where it gave one, the rate for the rest", () => {
      // The owner's main model: most calls priced by the engine, a few by none (the API loop), no rate.
      const reported = slice({ priced: true, reportedCostUSD: 4, calls: 9 });
      const silent = slice({ calls: 2, cacheReadTokens: 400_000 });
      const [noRate] = spendByModel([reported, silent], {});
      expect(noRate).toMatchObject({ calls: 11, cost: 4, unpricedCalls: 2, cacheReadTokens: 400_000 });
      // With a rate, the silent ones are priced by it, their cached share at a tenth.
      const [withRate] = spendByModel([reported, silent], rates);
      expect(withRate!.unpricedCalls).toBe(0);
      expect(withRate!.cost).toBeCloseTo(4 + 0.6 + 0.04 + 1);
    });

    it("takes a figure the provider gave as zero as $0, and a call with no figure as unpriced", () => {
      spend.record({ conversationId: "c", task: "reasoning", provider: "openai", model: "free", inputTokens: 1000, outputTokens: 10, costUSD: 0 });
      spend.record({ conversationId: "c", task: "reasoning", provider: "openai", model: "silent", inputTokens: 1000, outputTokens: 10 });
      const [free, silent] = spendByModel(spend.slices(0, Number.MAX_SAFE_INTEGER), {}).sort((a, b) => a.model.localeCompare(b.model));
      expect(free).toMatchObject({ calls: 1, cost: 0, unpricedCalls: 0, reportedCalls: 1 });
      expect(silent).toMatchObject({ calls: 1, unpricedCalls: 1 });
      expect(silent).not.toHaveProperty("cost");
    });

    it("turns the engine's old zeros into no figure, once", () => {
      ws.db.prepare("INSERT INTO token_usage (at, conversation_id, task, provider, model, input_tokens, output_tokens, cost_usd) VALUES (1, 'c', 'reasoning', 'anthropic', 'opus', 10, 1, 0), (1, 'c', 'reasoning', 'openai', 'free', 10, 1, 0)").run();
      ws.db.prepare("DELETE FROM token_usage_fixes").run();
      const fixed = new SpendStore(ws.db);
      const costs = (): unknown[] => ws.db.prepare("SELECT provider, cost_usd FROM token_usage ORDER BY provider").all();
      expect(costs()).toEqual([{ provider: "anthropic", cost_usd: null }, { provider: "openai", cost_usd: 0 }]);
      // Done once: a real $0 the engine writes later stays $0.
      ws.db.prepare("UPDATE token_usage SET cost_usd = 0 WHERE provider = 'anthropic'").run();
      new SpendStore(ws.db);
      expect(costs()[0]).toEqual({ provider: "anthropic", cost_usd: 0 });
      expect(fixed).toBeDefined();
      // Done by another host in the moment between: this one does nothing and does not throw.
      ws.db.prepare("DELETE FROM token_usage_fixes").run();
      ws.db.prepare("INSERT INTO token_usage_fixes (name) VALUES ('engine-zero-is-no-figure')").run();
      expect(() => new SpendStore(ws.db)).not.toThrow();
      expect(costs()[0]).toEqual({ provider: "anthropic", cost_usd: 0 });
    });

    it("refuses rates out of bounds whole, rather than dropping them", () => {
      expect(rateProblem({ "a:b": { inputPerMillion: 1, outputPerMillion: 2, contextWindow: 200_000 } })).toBeUndefined();
      expect(rateProblem({ "a:b": { inputPerMillion: -1, outputPerMillion: 2 } })).toContain("from 0 to 1000");
      expect(rateProblem({ "a:b": { inputPerMillion: 1001, outputPerMillion: 2 } })).toContain("from 0 to 1000");
      expect(rateProblem({ "a:b": { inputPerMillion: "1", outputPerMillion: 2 } })).toContain("a:b");
      expect(rateProblem({ "a:b": { inputPerMillion: 1, outputPerMillion: 2, contextWindow: 1.5 } })).toContain("whole number");
      expect(rateProblem([])).toBeDefined();
      expect(rateProblem(null)).toBeDefined();
      expect(rateProblem({ "a:b": 3 })).toContain("not a rate");
      expect(rateProblem({ "a:b": { inputPerMillion: 1, outputPerMillion: 2, cacheReadPerMillion: -1 } })).toContain("cache prices");
      // Kept from before the bounds and sent back unchanged: not checked.
      expect(rateProblem({ "a:b": { inputPerMillion: 5000, outputPerMillion: 2 } }, { "a:b": { inputPerMillion: 5000, outputPerMillion: 2 } })).toBeUndefined();
    });

    it("prices input and output separately", () => {
      const total = {
        provider: "openai",
        model: "gpt-5.6-terra",
        inputTokens: 2_000_000,
        outputTokens: 500_000,
      };
      const rates = {
        "openai:gpt-5.6-terra": { inputPerMillion: 1.25, outputPerMillion: 10 },
      };
      expect(costOf(total, rates)).toBeCloseTo(2 * 1.25 + 0.5 * 10);
    });

    it("accepts a rate keyed by model alone", () => {
      const total = {
        provider: "openai",
        model: "gpt-5.6-terra",
        inputTokens: 1_000_000,
        outputTokens: 0,
      };
      expect(costOf(total, { "gpt-5.6-terra": { inputPerMillion: 3, outputPerMillion: 9 } })).toBe(3);
    });

    it("drops a rate that would produce a nonsense number", () => {
      expect(
        parseRates({
          good: { inputPerMillion: 1, outputPerMillion: 2 },
          negative: { inputPerMillion: -1, outputPerMillion: 2 },
          nan: { inputPerMillion: "abc", outputPerMillion: 2 },
          missing: { inputPerMillion: 1 },
        }),
      ).toEqual({ good: { inputPerMillion: 1, outputPerMillion: 2 } });
    });
  });

  describe("context windows", () => {
    /*
     * A wrong window is worse than none: it reads as "12% used" when the truth
     * is 60%, and the owner finds out by being truncated. Unknown means
     * undefined, and the caller shows the raw count.
     */
    it("says nothing about a model it does not know", () => {
      expect(contextWindowFor("gpt-5.6-terra")).toBeUndefined();
      expect(contextWindowFor("some-local-llama")).toBeUndefined();
    });

    it("knows the ones it does know, most specific first", () => {
      expect(contextWindowFor("claude-opus-4-8")).toBe(200_000);
      expect(contextWindowFor("claude-sonnet-4-5")).toBe(1_000_000);
    });
  });
});

describe("pricing the cached share", () => {
  const RATES = { "anthropic:opus": { inputPerMillion: 15, outputPerMillion: 75 } };

  it("prefers the cost the provider reported", () => {
    /*
     * The Claude SDK prices every call against the real table for the model
     * that actually ran. It was extracted and then dropped, and the number
     * shown was rebuilt from a flat rate instead.
     */
    const cost = costOf(
      {
        provider: "anthropic",
        model: "opus",
        inputTokens: 207_000,
        outputTokens: 1_000,
        cacheReadTokens: 200_000,
        cacheCreationTokens: 2_000,
        reportedCostUSD: 0.4875,
      },
      RATES,
    );
    expect(cost).toBeCloseTo(0.4875, 6);
  });

  it("prices a cache read at a tenth of fresh input when nothing was reported", () => {
    /*
     * The turn that made this worth fixing: 200k of a 207k context is cache
     * reads. Charged as fresh input that is $3.18; priced properly it is
     * $0.49, so the money column read about six and a half times high.
     */
    const cost = costOf(
      {
        provider: "anthropic",
        model: "opus",
        inputTokens: 207_000,
        outputTokens: 1_000,
        cacheReadTokens: 200_000,
        cacheCreationTokens: 2_000,
      },
      RATES,
    );
    // 5k fresh @15 + 200k @1.50 + 2k @18.75 + 1k out @75
    expect(cost).toBeCloseTo(0.075 + 0.3 + 0.0375 + 0.075, 6);
  });

  it("leaves an uncached total priced exactly as before", () => {
    // Every row written before this existed reports no cached share, so no
    // past figure may move.
    const cost = costOf(
      { provider: "anthropic", model: "opus", inputTokens: 1_000_000, outputTokens: 1_000_000 },
      RATES,
    );
    expect(cost).toBe(90);
  });

  it("takes the owner's own cache rates over the multipliers", () => {
    const cost = costOf(
      {
        provider: "anthropic",
        model: "opus",
        inputTokens: 100_000,
        outputTokens: 0,
        cacheReadTokens: 100_000,
      },
      {
        "anthropic:opus": {
          inputPerMillion: 15,
          outputPerMillion: 75,
          cacheReadPerMillion: 3,
        },
      },
    );
    expect(cost).toBeCloseTo(0.3, 6);
  });

  it("still says nothing when there is no rate and no reported cost", () => {
    expect(
      costOf(
        { provider: "who", model: "what", inputTokens: 10, outputTokens: 10 },
        RATES,
      ),
    ).toBeUndefined();
  });
});

describe("storing the cached share", () => {
  let root: string;
  let ws: Workspace;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-spend-cache-"));
    ws = Workspace.open(root);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("keeps the breakdown and the reported cost through a round trip", () => {
    const store = new SpendStore(ws.db, () => 1000);
    store.record({
      conversationId: "c1",
      task: "reasoning",
      provider: "anthropic",
      model: "opus",
      inputTokens: 207_000,
      outputTokens: 1_000,
      cacheReadTokens: 200_000,
      cacheCreationTokens: 2_000,
      costUSD: 0.4875,
    });

    const [total] = spendByModel(store.slices(0, Number.MAX_SAFE_INTEGER), {});
    expect(total).toMatchObject({
      inputTokens: 207_000,
      outputTokens: 1_000,
      cacheReadTokens: 200_000,
      cacheCreationTokens: 2_000,
      reportedCostUSD: 0.4875,
    });
  });

  it("adds the columns to a table that predates them, keeping its rows", () => {
    /*
     * CREATE TABLE IF NOT EXISTS says nothing about a workspace built before
     * these columns existed, and the spend already recorded there is still
     * good.
     */
    ws.db.exec(`
      CREATE TABLE token_usage (
        id INTEGER PRIMARY KEY,
        at INTEGER NOT NULL,
        conversation_id TEXT,
        task TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL
      );
      INSERT INTO token_usage
        (at, conversation_id, task, provider, model, input_tokens, output_tokens)
      VALUES (5, 'old', 'reasoning', 'anthropic', 'opus', 1000, 500);
    `);

    const store = new SpendStore(ws.db, () => 1000);
    const [total] = spendByModel(store.slices(0, Number.MAX_SAFE_INTEGER), {});
    // The old row survives, and reads as having no cached share -- which is
    // what it had, so its cost does not move.
    expect(total).toMatchObject({
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      reportedCostUSD: 0,
    });
    // It counts in its chat, which has no turn or window until its next message.
    expect(store.ofChat("old")).toEqual({ chat: { input: 1000, cached: 0, output: 500, agents: 0 } });
  });
});
