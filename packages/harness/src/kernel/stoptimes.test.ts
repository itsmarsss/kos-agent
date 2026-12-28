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
const { KILL_SWITCH_STOP } = await import("./guarded.js");
const { STOP_ACCOUNT_MS } = await import("../chat/sdkchat.js");

type KernelT = InstanceType<typeof Kernel>;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const hang = (): Promise<never> => new Promise<never>(() => undefined);
const CHAT = "chat:owner";
/** "At once", with room for a loaded machine: well under the three seconds and the second a Stop used to wait. */
const SOON_MS = 800;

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
      expect(t.ended).toBeLessThan(SOON_MS);
    });

    it("under a call that hears the stop", async () => {
      await boot("api", async () => (model.asked++ ? said("never") : calls("test.hears")));
      const t = await press("api", "mid tool (cancellable)", () => tool.started > 0, { abortedAt: () => tool.heardStop });
      expect(t.ended).toBeLessThan(SOON_MS);
      expect(model.asked).toBe(1);
    });

    it("under a call that cannot be cancelled, whose late answer reaches no model", async () => {
      await boot("api", async () => (model.asked++ ? said("never") : calls("test.deaf")));
      const t = await press("api", "mid tool (uncancellable)", () => tool.started > 0);
      expect(t.ended).toBeLessThan(SOON_MS);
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
      expect(t.ended).toBeLessThan(SOON_MS);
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
      expect(t.ended).toBeLessThan(SOON_MS);
      expect(t.next).toBe(false);
      expect(model.asked).toBe(1);
    });

    /** A turn held under a call that never hears the stop, and the chat's lines once it has ended. */
    const underway = async (): Promise<{ chat: string; first: Promise<unknown>; lines: () => string; read: string[] }> => {
      /** What each later turn's model was shown. */
      const read: string[] = [];
      await boot("api", async (_t, req) => {
        if (!model.asked++) return calls("test.deaf");
        read.push(JSON.stringify(req.messages));
        return said("a second turn");
      });
      // A chat of the owner's, as every surface's is: a line left for them is kept in it.
      const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Trip" }).id;
      const first = kernel.handleMessage("go", { sessionId: chat, owner: true });
      await vi.waitFor(() => expect(tool.started).toBeGreaterThan(0));
      return { chat, first, lines: () => JSON.stringify(kernel.sessions.get(chat)), read };
    };

    it("keeps words a Stop took in the chat, for the owner and no model, when nobody is left to take them back", async () => {
      const { chat, first, lines, read } = await underway();
      // The sender is gone (a page reloaded, a phone locked): nothing listens for the rejection.
      void kernel.handleMessage("and email it to Sam", { sessionId: chat, owner: true }).catch(() => undefined);
      await sleep(10);
      kernel.stop(chat);
      await first;
      await sleep(20);
      expect(lines()).toContain("Sent before you stopped KOS, and not run:\\n> and email it to Sam");
      expect(model.asked).toBe(1);
      // The next turn's model is shown none of it: the line is the owner's to read.
      await kernel.handleMessage("next", { sessionId: chat, owner: true });
      expect(read).toHaveLength(1);
      expect(read[0]).not.toContain("email it to Sam");
      expect(lines()).toContain("> and email it to Sam");
    });

    it("writes nothing in the chat for words that are back in a box, and does once their sender says nothing, or KOS stops", async () => {
      const { chat, first, lines } = await underway();
      const send = (text: string) => kernel.handleMessage(text, { sessionId: chat, owner: true, takesBack: true }).catch((err: unknown) => err as InstanceType<typeof StoppedUnreadError>);
      const back = send("and email it to Sam");
      const gone = send("and call Ann");
      await sleep(10);
      kernel.stop(chat);
      const { back: id, words } = (await back) as InstanceType<typeof StoppedUnreadError>;
      expect(words).toBe("and email it to Sam");
      kernel.tookBack(id!);
      await gone;
      await first;
      await sleep(20);
      expect(lines()).not.toContain("before you stopped KOS");
      // The other's page never said it has them: KOS stopping, the longest wait is over.
      const noted: string[] = [];
      kernel.progress.subscribe((e) => void (e.kind === "note" && noted.push(e.text)));
      kernel.close();
      expect(noted).toEqual(["Sent before you stopped KOS, and not run:\n> and call Ann"]);
    });

    it("gives back a waiting message as the owner last edited it, and nothing of one they dropped", async () => {
      const { chat, first, lines } = await underway();
      const edited = kernel.handleMessage("book the 9am", { sessionId: chat, owner: true }).catch((err: unknown) => err);
      const dropped = kernel.handleMessage("and tell Sam", { sessionId: chat, owner: true }).catch((err: unknown) => err);
      await sleep(10);
      const [one, two] = kernel.pending.forConversation(chat);
      kernel.pending.edit(one!.id, "book the 10am");
      kernel.pending.remove(two!.id);
      kernel.stop(chat);
      const back = await edited;
      expect(back).toBeInstanceOf(StoppedUnreadError);
      expect((back as InstanceType<typeof StoppedUnreadError>).words).toBe("book the 10am");
      // Dropped while it waited: not sent, so not given back either.
      expect(await dropped).toMatchObject({ dropped: true });
      await first;
      await sleep(20);
      expect(lines()).toContain("> book the 10am");
      expect(lines()).not.toContain("tell Sam");
      expect(model.asked).toBe(1);
    });

    it("takes a message with a file that waited in the queue, and one still being read at the press", async () => {
      const { chat, first } = await underway();
      const file = { name: "list.txt", mediaType: "text/plain", data: Buffer.from("milk").toString("base64") };
      // With a file the words are never heard mid-turn: they wait for a turn of their own.
      const parked = kernel.handleMessage("read this", { sessionId: chat, owner: true, attachments: [file] }).catch((err: unknown) => err);
      await sleep(30);
      expect(kernel.pending.forConversation(chat).map((r) => r.text)).toEqual(["read this"]);
      // Sent, and its file not yet read when Stop lands: sent before the press all the same.
      const reading = kernel.handleMessage("and this", { sessionId: chat, owner: true, attachments: [{ ...file, name: "more.txt" }] }).catch((err: unknown) => err);
      kernel.stop(chat);
      expect(await parked).toBeInstanceOf(StoppedUnreadError);
      expect(await reading).toBeInstanceOf(StoppedUnreadError);
      await first;
      await sleep(50);
      expect(kernel.pending.forConversation(chat)).toEqual([]);
      expect(model.asked).toBe(1);
    });

    it("says the kill switch took the words, when it was the Stop", async () => {
      const { chat, first, lines } = await underway();
      const waiting = kernel.handleMessage("and another thing", { sessionId: chat, owner: true }).catch((err: unknown) => err);
      await sleep(10);
      kernel.stop(chat, KILL_SWITCH_STOP);
      expect(await waiting).toMatchObject({ name: "StoppedUnreadError", message: "Not sent: KOS was shut off before it read this." });
      await first;
      await sleep(20);
      expect(lines()).toContain("Sent before KOS was shut off, and not run:\\n> and another thing");
    });

    it("leaves work that is not the owner's words waiting, to run after the stopped turn", async () => {
      const { chat, first } = await underway();
      const job = kernel.handleMessage("the morning brief", { sessionId: chat, origin: "system" });
      await sleep(10);
      kernel.stop(chat);
      expect((await first as { reply: string }).reply).toBe("Stopped.");
      expect((await job).reply).toBe("a second turn");
    });

    it("opens no live session on a turn stopped while it gathered what it knows: no audit row, no line about being live or not", async () => {
      await boot("api", (_t, req) => stream(req));
      let embedding = false;
      kernel.embedder.embed = async (texts: string[]) => {
        embedding = true;
        await sleep(3_000);
        return texts.map(() => new Array<number>(256).fill(0));
      };
      const live = vi.spyOn(kernel as never, "liveTurn" as never);
      const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Screen" }).id;
      const turn = kernel.handleMessage("watch the screen and click through", { sessionId: chat, owner: true, live: true });
      await vi.waitFor(() => expect(embedding).toBe(true), { timeout: 5_000, interval: 2 });
      kernel.stop(chat);
      const { reply } = await turn;
      expect(live).not.toHaveBeenCalled();
      expect(reply).not.toMatch(/Not live|Working step by step/);
      expect(JSON.stringify(kernel.sessions.get(chat))).not.toMatch(/Not live|Working step by step/);
      expect(kernel.audit.recent(500).filter((row) => JSON.stringify(row).includes("the screen streams"))).toEqual([]);
      expect(model.streaming).toBe(0);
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
      expect(t.ended).toBeLessThan(SOON_MS);
      expect(sdk.queries[0]!.aborted()).toBe(true);
    });

    it("mid-answer, the engine never answering the interrupt", async () => {
      streaming = false;
      sdk.script = answering(null);
      await boot("sdk", async () => said("unused"));
      const t = await press("sdk", "mid-stream (engine silent after the interrupt)", () => streaming, { abortedAt: () => sdk.queries[0]!.interruptedAt });
      // The moment a stopped query is given to say what it spent, and no more.
      expect(t.ended).toBeLessThan(STOP_ACCOUNT_MS + SOON_MS);
      expect(sdk.queries[0]!.aborted()).toBe(true);
    });

    it("under a call that hears the stop", async () => {
      sdk.script = calling("test_hears");
      await boot("sdk", async () => said("unused"));
      const t = await press("sdk", "mid tool (cancellable)", () => tool.started > 0, { abortedAt: () => tool.heardStop });
      expect(t.ended).toBeLessThan(SOON_MS);
    });

    it("under a call that cannot be cancelled", async () => {
      sdk.script = async function* (_q, tools) {
        await tools.get("test_deaf")!({});
        await hang();
      };
      await boot("sdk", async () => said("unused"));
      const t = await press("sdk", "mid tool (uncancellable)", () => tool.started > 0);
      expect(t.ended).toBeLessThan(STOP_ACCOUNT_MS + SOON_MS);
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
      expect(t.ended).toBeLessThan(SOON_MS);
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
      expect(t.ended).toBeLessThan(SOON_MS);
      expect(t.next).toBe(false);
      expect(sdk.queries).toHaveLength(1);
    });
  });
});
