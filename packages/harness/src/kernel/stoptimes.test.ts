import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { Task } from "../models/router.js";
import type { GenerateRequest, ModelResponse } from "../models/types.js";
import type { KosModule } from "../modules/loader.js";

/**
 * How long Stop takes, on both engines, with the model and the tools played
 * by scripts that are slow on purpose: a model mid-answer, a tool that hears
 * the stop, a tool that cannot, a turn still gathering its context, and words
 * waiting behind the turn. Each case is timed from the press to the turn's
 * end as a page hears it (the progress stream's turn-end), and held to a
 * bound: a press the owner waits on is the defect these are here for.
 */

type Handler = (args: Record<string, unknown>) => Promise<{ content: { type: string; text?: string }[] }>;
interface Fake {
  interrupted: boolean;
  /** When the interrupt reached the engine. */
  interruptedAt: number;
  aborted: () => boolean;
}
type Script = (q: Fake, tools: Map<string, Handler>) => AsyncGenerator<Record<string, unknown>>;

const sdk = vi.hoisted(() => ({ script: undefined as Script | undefined, queries: [] as Fake[] }));

vi.mock("@anthropic-ai/claude-agent-sdk", async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  tool: (name: string, _d: string, _s: unknown, handler: Handler) => ({ name, handler }),
  createSdkMcpServer: ({ tools }: { tools: { name: string; handler: Handler }[] }) => ({ tools: new Map(tools.map((t) => [t.name, t.handler])) }),
  query: ({ prompt, options }: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => {
    const ac = options["abortController"] as AbortController;
    const q: Fake = { interrupted: false, interruptedAt: 0, aborted: () => ac.signal.aborted };
    sdk.queries.push(q);
    const tools = (options["mcpServers"] as Record<string, { tools: Map<string, Handler> }>)["kos"]!.tools;
    const stream = (async function* () {
      for await (const _ of prompt) void _;
      yield* sdk.script!(q, tools);
    })();
    return Object.assign(stream, { interrupt: async () => {
      q.interrupted = true;
      q.interruptedAt ||= performance.now();
    } });
  },
}));

const { Kernel } = await import("./kernel.js");
const { StoppedUnreadError } = await import("../channels/types.js");
const { SecretsRegistry } = await import("../secrets/secrets.js");
const { BEHAVIOUR_KEY } = await import("./behaviour.js");
const { turnStop } = await import("./caller.js");
const { STOP_ACCOUNT_MS } = await import("../chat/sdkchat.js");

type KernelT = InstanceType<typeof Kernel>;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const hang = (): Promise<never> => new Promise<never>(() => undefined);
const CHAT = "chat:owner";

/** What a tool under a turn was told, and when. */
const tool = { started: 0, heardStop: 0, finish: undefined as ((v: string) => void) | undefined };

/** A tool that ends when the turn's stop reaches it, and one that never hears it. */
const slowTools: KosModule = {
  manifest: { name: "slow", version: "1.0.0", provides: [{ kind: "tool", name: "test.hears", version: "1.0.0" }, { kind: "tool", name: "test.deaf", version: "1.0.0" }], riskTier: "safe" },
  activate(ctx) {
    ctx.registerTool({ name: "test.hears", description: "a shell-like call that ends on the stop", inputSchema: { type: "object" } }, () => {
      tool.started = performance.now();
      const signal = turnStop.getStore();
      return new Promise<string>((_, reject) => signal?.addEventListener("abort", () => {
        tool.heardStop = performance.now();
        reject(new Error("killed"));
      }, { once: true }));
    }, { floor: "safe" });
    ctx.registerTool({ name: "test.deaf", description: "a call that cannot be cancelled", inputSchema: { type: "object" } }, () => {
      tool.started = performance.now();
      return new Promise<string>((resolve) => (tool.finish = resolve));
    }, { floor: "safe" });
  },
};

const said = (body: string): ModelResponse => ({ content: [{ type: "text", text: body }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
const calls = (name: string): ModelResponse => ({ content: [{ type: "tool_use", id: "c1", name, input: {} }], stopReason: "tool_use", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });

/** A model answering a word every 20 ms for a minute, dropped the moment its request is aborted, as a provider's stream is. */
const model = { streaming: 0, dropped: 0, asked: 0 };
async function stream(req: GenerateRequest): Promise<ModelResponse> {
  model.streaming = performance.now();
  for (let i = 0; i < 3_000; i += 1) {
    if (req.signal?.aborted) {
      model.dropped = performance.now();
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    }
    req.onDelta?.({ kind: "text", text: `word${i} ` });
    await sleep(20);
  }
  return said("the whole essay");
}

interface Timed {
  engine: "api" | "sdk";
  case: string;
  /** Press to the model's stream dropped or the tool told. */
  aborted: number | null;
  /** Press to the turn's end on the progress stream. */
  ended: number;
  /** Press to the sender's request answered. */
  answered: number;
  /** A turn began after the press, from words said before it. */
  next: boolean;
}
const table: Timed[] = [];

describe("how long Stop takes", () => {
  let root: string;
  let kernel: KernelT;

  afterEach(() => {
    kernel?.close();
    rmSync(root, { recursive: true, force: true });
  });

  afterAll(() => {
    const ms = (n: number | null): string => (n === null ? "-" : `${n.toFixed(0)} ms`);
    console.log(["engine | case | press→aborted | press→turn-end | press→answered | a turn began after", ...table.map((t) => `${t.engine} | ${t.case} | ${ms(t.aborted)} | ${ms(t.ended)} | ${ms(t.answered)} | ${t.next ? "yes" : "no"}`)].join("\n"));
  });

  async function boot(engine: "api" | "sdk", generate: (task: Task, req: GenerateRequest) => Promise<ModelResponse>): Promise<void> {
    root = mkdtempSync(join(tmpdir(), "kos-stoptimes-"));
    const inference: Inference = { generate: async (task, req) => (task === "cheap" ? said('{"facts":[]}') : generate(task, req)) };
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference, profileOverrides: { name: "Kenny", timezone: "UTC" }, extraModules: [slowTools] });
    if (engine === "sdk") kernel.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
    Object.assign(tool, { started: 0, heardStop: 0, finish: undefined });
    Object.assign(model, { streaming: 0, dropped: 0, asked: 0 });
    sdk.queries = [];
  }

  /** Send, press Stop once `ready`, and time what follows; `before` runs just ahead of the press. */
  async function press(engine: "api" | "sdk", name: string, ready: () => boolean, opts: { abortedAt?: () => number; before?: () => void } = {}): Promise<Timed> {
    let ended = 0;
    let starts = 0;
    const off = kernel.progress.subscribe((e) => {
      if (e.conversationId !== CHAT) return;
      if (e.kind === "turn-end" && !ended) ended = performance.now();
      if (e.kind === "turn-start") starts += 1;
    });
    let answered = 0;
    const turn = kernel.handleMessage("go", { owner: true }).then((r) => {
      answered = performance.now();
      return r;
    });
    await vi.waitFor(() => expect(ready()).toBe(true), { timeout: 5_000, interval: 2 });
    opts.before?.();
    const startsAtPress = starts;
    const pressed = performance.now();
    expect(kernel.stop(CHAT)).toBe(true);
    await vi.waitFor(() => expect(ended && answered).toBeTruthy(), { timeout: 10_000, interval: 2 });
    await turn;
    // Long enough for words that waited behind the turn to have begun one of their own.
    await sleep(150);
    off();
    const at = opts.abortedAt?.() ?? 0;
    const timed: Timed = { engine, case: name, aborted: at ? at - pressed : null, ended: ended - pressed, answered: answered - pressed, next: starts > startsAtPress };
    table.push(timed);
    return timed;
  }

  describe("on the API loop", () => {
    it("mid-answer", async () => {
      await boot("api", (_t, req) => stream(req));
      const t = await press("api", "mid-stream", () => model.streaming > 0, { abortedAt: () => model.dropped });
      expect(t.ended).toBeLessThan(250);
    });

    it("under a call that hears the stop", async () => {
      await boot("api", async () => (model.asked++ ? said("never") : calls("test.hears")));
      const t = await press("api", "mid tool (cancellable)", () => tool.started > 0, { abortedAt: () => tool.heardStop });
      expect(t.ended).toBeLessThan(250);
      expect(model.asked).toBe(1);
    });

    it("under a call that cannot be cancelled, whose late answer reaches no model", async () => {
      await boot("api", async () => (model.asked++ ? said("never") : calls("test.deaf")));
      const t = await press("api", "mid tool (uncancellable)", () => tool.started > 0);
      expect(t.ended).toBeLessThan(250);
      tool.finish!("sent");
      // Its late answer is asked of no model: the turn it was for is over (flows.test.ts covers the line it leaves in the chat).
      await sleep(50);
      expect(model.asked).toBe(1);
      expect(kernel.isWorking(CHAT)).toBe(false);
    });

    it("while the turn is still gathering what it knows", async () => {
      await boot("api", (_t, req) => stream(req));
      // Recall embeds the words: a provider that takes three seconds to answer.
      let embedding = false;
      kernel.embedder.embed = async (texts: string[]) => {
        embedding = true;
        await sleep(3_000);
        return texts.map(() => new Array<number>(256).fill(0));
      };
      const t = await press("api", "before the model (recall)", () => embedding);
      expect(t.ended).toBeLessThan(250);
      expect(model.streaming).toBe(0);
    });

    it("with words waiting behind the turn: they start no turn of their own", async () => {
      await boot("api", async () => (model.asked++ ? said("a second turn") : calls("test.hears")));
      let waiting: Promise<unknown> | undefined;
      const t = await press("api", "words queued before the press", () => tool.started > 0, {
        before: () => void (waiting = kernel.handleMessage("and another thing", { owner: true }).catch((err: unknown) => err)),
      });
      // Given back to whoever sent them, and no row left waiting for a turn that will not come.
      expect(await waiting).toBeInstanceOf(StoppedUnreadError);
      expect(kernel.pending.forConversation(CHAT)).toEqual([]);
      expect(t.ended).toBeLessThan(250);
      expect(t.next).toBe(false);
      expect(model.asked).toBe(1);
    });

    it("runs words said after the press, as the turn the owner asked for next", async () => {
      await boot("api", async () => (model.asked++ ? said("the second turn") : calls("test.deaf")));
      const first = kernel.handleMessage("go", { owner: true });
      await vi.waitFor(() => expect(tool.started).toBeGreaterThan(0));
      kernel.stop(CHAT);
      const next = kernel.handleMessage("do this instead", { owner: true });
      expect((await first).reply).toBe("Stopped.");
      expect((await next).reply).toBe("the second turn");
    });
  });

  describe("on the SDK engine", () => {
    const result = { type: "result", subtype: "error_during_execution", num_turns: 1, modelUsage: {}, total_cost_usd: 0 };
    let streaming = false;

    /** The engine mid-answer: a word every 20 ms, and after an interrupt its result `after` ms on, or never. */
    const answering = (after: number | null): Script =>
      async function* (q) {
        for (let i = 0; i < 3_000 && !q.interrupted; i += 1) {
          streaming = true;
          yield { type: "stream_event", parent_tool_use_id: null, event: { delta: { text: `word${i} ` } } };
          await sleep(20);
        }
        if (after === null) await hang();
        else await sleep(after);
        yield result;
      };
    /** The engine under one call: its result once the call has answered. */
    const calling = (name: string): Script =>
      async function* (_q, tools) {
        await tools.get(name)!({});
        yield result;
      };

    it("mid-answer, the engine saying what it spent at once", async () => {
      streaming = false;
      sdk.script = answering(30);
      await boot("sdk", async () => said("unused"));
      const t = await press("sdk", "mid-stream (engine answers the interrupt)", () => streaming, { abortedAt: () => sdk.queries[0]!.interruptedAt });
      expect(t.ended).toBeLessThan(250);
      expect(sdk.queries[0]!.aborted()).toBe(true);
    });

    it("mid-answer, the engine never answering the interrupt", async () => {
      streaming = false;
      sdk.script = answering(null);
      await boot("sdk", async () => said("unused"));
      const t = await press("sdk", "mid-stream (engine silent after the interrupt)", () => streaming, { abortedAt: () => sdk.queries[0]!.interruptedAt });
      // The moment a stopped query is given to say what it spent, and no more.
      expect(t.ended).toBeLessThan(STOP_ACCOUNT_MS + 250);
      expect(sdk.queries[0]!.aborted()).toBe(true);
    });

    it("under a call that hears the stop", async () => {
      sdk.script = calling("test_hears");
      await boot("sdk", async () => said("unused"));
      const t = await press("sdk", "mid tool (cancellable)", () => tool.started > 0, { abortedAt: () => tool.heardStop });
      expect(t.ended).toBeLessThan(250);
    });

    it("under a call that cannot be cancelled", async () => {
      sdk.script = async function* (_q, tools) {
        await tools.get("test_deaf")!({});
        await hang();
      };
      await boot("sdk", async () => said("unused"));
      const t = await press("sdk", "mid tool (uncancellable)", () => tool.started > 0);
      expect(t.ended).toBeLessThan(STOP_ACCOUNT_MS + 250);
      expect(sdk.queries).toHaveLength(1);
    });

    it("while the turn is still gathering what it knows", async () => {
      sdk.script = answering(30);
      await boot("sdk", async () => said("unused"));
      let embedding = false;
      kernel.embedder.embed = async (texts: string[]) => {
        embedding = true;
        await sleep(3_000);
        return texts.map(() => new Array<number>(256).fill(0));
      };
      const t = await press("sdk", "before the model (recall)", () => embedding);
      expect(t.ended).toBeLessThan(250);
      expect(sdk.queries).toHaveLength(0);
    });

    it("with words waiting behind the turn: they start no turn of their own", async () => {
      sdk.script = calling("test_hears");
      await boot("sdk", async () => said("unused"));
      let waiting: Promise<unknown> | undefined;
      const t = await press("sdk", "words queued before the press", () => tool.started > 0, {
        before: () => void (waiting = kernel.handleMessage("and another thing", { owner: true }).catch((err: unknown) => err)),
      });
      expect(await waiting).toBeInstanceOf(StoppedUnreadError);
      expect(t.ended).toBeLessThan(250);
      expect(t.next).toBe(false);
      expect(sdk.queries).toHaveLength(1);
    });
  });
});
