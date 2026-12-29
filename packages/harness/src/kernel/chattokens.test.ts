import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatTokens } from "@kos/shared";

import type { GenerateRequest, ModelResponse } from "../models/types.js";
import type { ProgressEvent } from "./progress.js";

type Handler = (args: Record<string, unknown>) => Promise<unknown>;
type Script = (tools: Map<string, Handler>, q: { interrupted: boolean }) => AsyncGenerator<Record<string, unknown>>;
const sdk = vi.hoisted(() => ({ script: undefined as Script | undefined }));

vi.mock("@anthropic-ai/claude-agent-sdk", async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  tool: (name: string, _d: string, _s: unknown, handler: Handler) => ({ name, handler }),
  createSdkMcpServer: ({ tools }: { tools: { name: string; handler: Handler }[] }) => ({ tools: new Map(tools.map((t) => [t.name, t.handler])) }),
  query: ({ prompt, options }: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => {
    const q = { interrupted: false };
    const { tools } = (options["mcpServers"] as Record<string, { tools: Map<string, Handler> }>)["kos"]!;
    const stream = (async function* () {
      for await (const _ of prompt) void _;
      yield* sdk.script!(tools, q);
    })();
    return Object.assign(stream, { interrupt: async () => void (q.interrupted = true) });
  },
}));

const { Kernel } = await import("./kernel.js");
const { createDashboardServer } = await import("./server.js");
const { connectChannel } = await import("./channel.js");
const { SecretsRegistry } = await import("../secrets/secrets.js");
const { BEHAVIOUR_KEY } = await import("./behaviour.js");

const CHAT = "chat:owner";
const MODEL = "claude-opus-4-8";
const usage = (input: number, cached: number, written: number, output: number) => ({ input_tokens: input, cache_read_input_tokens: cached, cache_creation_input_tokens: written, output_tokens: output });
const event = (e: Record<string, unknown>, lane: string | null = null) => ({ type: "stream_event", parent_tool_use_id: lane, event: e });
const start = (id: string, u: object, lane?: string) => event({ type: "message_start", message: { id, model: MODEL, usage: u } }, lane);
const end = (output: number, lane?: string) => event({ type: "message_delta", usage: { output_tokens: output } }, lane);
const account = (input: number, cached: number, written: number, output: number) => ({
  type: "result",
  subtype: "success",
  is_error: false,
  result: "Done.",
  num_turns: 1,
  total_cost_usd: 0,
  modelUsage: { [MODEL]: { inputTokens: input, cacheReadInputTokens: cached, cacheCreationInputTokens: written, outputTokens: output, costUSD: 0 } },
});

describe("what a chat has used", () => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;
  let told: ChatTokens[];
  let router: { providers: Map<string, object>; wait: () => Promise<void> };
  /** What the API engine's model answers, in order; a cheap call answers with no use. */
  let answers: ((req: GenerateRequest) => Promise<ModelResponse> | ModelResponse)[];

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-chattokens-"));
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), chrome: { exists: () => false }, profileOverrides: { timezone: "UTC" } });
    answers = [];
    const generate = async (req: GenerateRequest): Promise<ModelResponse> =>
      req.spentOn === undefined ? { content: [{ type: "text", text: '{"facts":[]}' }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: MODEL } : answers.shift()!(req);
    router = (kernel as unknown as { inference: typeof router }).inference;
    const { providers } = router;
    for (const name of [...providers.keys()]) providers.set(name, { keyName: "NONE", optionalKey: true, generate });
    kernel.registry.register({ name: "test.look", description: "look", inputSchema: { type: "object" } }, (() => "seen") as never, { floor: "safe" } as never);
    told = [];
    kernel.progress.subscribe((e) => void (e.kind === "tokens" && e.conversationId === CHAT && told.push(e.tokens)));
  });
  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  const onSdk = (script: Script): void => {
    kernel.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
    sdk.script = script;
  };
  const say = (text = "go"): Promise<unknown> => kernel.handleMessage(text, { owner: true });
  /** What a chat's rows alone say. */
  const written = () => kernel.spend.ofChat(CHAT);
  const agrees = (): void => {
    expect(told.at(-1)).toEqual(kernel.tokens.of(CHAT));
    expect(told.at(-1)!.chat).toEqual(written().chat);
    expect(told.at(-1)!.turn).toEqual(written().turn!.use);
  };

  describe("on the SDK engine", () => {
    it("is told as each message starts and ends, a sub-agent's apart, and is the rows' once the turn ends", async () => {
      onSdk(async function* () {
        yield start("m1", usage(10, 0, 990, 1));
        // The message whole, block by block, with the start's output: nothing is taken back.
        yield { type: "assistant", parent_tool_use_id: null, message: { id: "m1", model: MODEL, usage: usage(10, 0, 990, 1), content: [] } };
        yield end(50);
        // Two at once, each its own.
        yield start("a1", usage(5, 0, 95, 1), "call-1");
        yield start("m2", usage(20, 1000, 180, 1));
        yield end(30, "call-1");
        yield end(70);
        yield account(35, 1000, 1265, 160);
      });
      await say();
      const seen = told.map((t) => [t.turn!.input, t.turn!.cached, t.turn!.output, t.turn!.agents]);
      expect(seen.slice(0, 6)).toEqual([[1000, 0, 1, 0], [1000, 0, 50, 0], [1100, 0, 51, 101], [1300, 1000, 52, 101], [1300, 1000, 81, 130], [1300, 1000, 150, 130]]);
      agrees();
      // The account is the SDK's own, and ten of output more than its messages said: the sub-agent's, whose words do not stream.
      expect(written().turn!.use).toEqual({ input: 1300, cached: 1000, output: 160, agents: 140 });
      // The window is the turn's own newest message's, never the turn's sum.
      expect(told.at(-1)!.window?.used).toBe(1200);
    });

    it("puts a sub-agent's part right from the account, its messages never streamed", async () => {
      onSdk(async function* () {
        yield start("m1", usage(100, 0, 0, 1));
        yield end(20);
        yield { type: "assistant", parent_tool_use_id: "call-1", message: { id: "a1", model: MODEL, usage: usage(40, 0, 0, 1), content: [] } };
        yield account(140, 0, 0, 97);
      });
      await say();
      expect(told.find((t) => t.turn?.agents)!.turn!.agents).toBe(41);
      expect(written().turn!.use).toEqual({ input: 140, cached: 0, output: 97, agents: 117 });
      agrees();
    });

    it("counts a message that starts again once", async () => {
      onSdk(async function* () {
        yield start("m1", usage(100, 0, 0, 1));
        yield start("m2", usage(100, 0, 0, 1));
        yield end(20);
        yield account(100, 0, 0, 20);
      });
      await say();
      expect(Math.max(...told.map((t) => t.chat.input))).toBe(100);
      agrees();
    });

    it("keeps what a stopped turn and a failed one used, and the next turn is counted afresh", async () => {
      onSdk(async function* (_tools, q) {
        yield start("m1", usage(100, 900, 0, 3));
        kernel.stop(CHAT);
        while (!q.interrupted) await new Promise((r) => setTimeout(r, 1));
        await new Promise(() => undefined);
      });
      await say();
      expect(written().turn!.use).toEqual({ input: 100, cached: 900, output: 3, agents: 0 });
      agrees();

      sdk.script = async function* () {
        yield start("m2", usage(7, 0, 0, 1));
        yield end(4);
        throw new Error("the engine went away");
      };
      await say("again").catch(() => undefined);
      expect(written().turn!.use).toEqual({ input: 7, cached: 0, output: 4, agents: 0 });
      expect(written().chat).toEqual({ input: 107, cached: 900, output: 7, agents: 0 });
      agrees();
    });

    it("is there for a page that joins mid-turn: the newest word alone, with the turn", async () => {
      let joined: ProgressEvent[] = [];
      let asked: ChatTokens | undefined;
      onSdk(async function* () {
        yield start("m1", usage(100, 0, 0, 1));
        yield end(9);
        joined = kernel.progress.snapshot().filter((e) => e.kind === "tokens");
        asked = kernel.tokens.of(CHAT);
        yield account(100, 0, 0, 9);
      });
      await say();
      expect(joined).toEqual([{ kind: "tokens", conversationId: CHAT, tokens: asked }]);
      expect(asked!.turn).toEqual({ input: 100, cached: 0, output: 9, agents: 0 });
    });
  });

  describe("on the API engine", () => {
    const answer = (input: number, cached: number, output: number, tool = false): (() => ModelResponse) => () => ({
      content: tool ? [{ type: "tool_use", id: `t${input}`, name: "test.look", input: {} }] : [{ type: "text", text: "Done." }],
      stopReason: tool ? "tool_use" : "end_turn",
      usage: { inputTokens: input, outputTokens: output, ...(cached ? { cacheReadTokens: cached } : {}) },
      model: MODEL,
    });
    beforeEach(() => kernel.settings.set(BEHAVIOUR_KEY, { engine: "api" }));

    it("is told as each message answers, from its row", async () => {
      answers = [answer(1000, 0, 50, true), answer(1200, 1000, 70)];
      await say();
      expect(told.slice(0, 2).map((t) => t.turn)).toEqual([{ input: 1000, cached: 0, output: 50, agents: 0 }, { input: 1200, cached: 1000, output: 120, agents: 0 }]);
      expect(told.at(-1)!.window?.used).toBe(1200);
      agrees();
    });

    it("files each chat's messages under it, two at once, whichever began last", async () => {
      kernel.conversations.create({ id: "chat:b", userId: "owner", title: "B" });
      let aGoes = (): void => undefined;
      let bGoes = (): void => undefined;
      let aHasIt = (): void => undefined;
      const aAsked = new Promise<void>((r) => (aHasIt = r));
      const later = (go: (r: () => void) => void, then: () => ModelResponse) => () => new Promise<ModelResponse>((r) => go(() => r(then())));
      answers = [
        later((r) => ((aGoes = r), aHasIt()), answer(1000, 0, 10)),
        later((r) => ((bGoes = r), aGoes()), answer(70, 0, 7)),
      ];
      const a = say();
      await aAsked;
      const b = kernel.handleMessage("go", { owner: true, sessionId: "chat:b" });
      await a;
      bGoes();
      await b;
      expect(written().chat).toMatchObject({ input: 1000, output: 10 });
      expect(kernel.spend.ofChat("chat:b")).toMatchObject({ chat: { input: 70, output: 7 }, turn: { use: { input: 70 } } });
      agrees();
    });

    it("files what a turn does after the owner's yes under its chat", async () => {
      kernel.registry.register({ name: "test.risk", description: "risk", inputSchema: { type: "object" } }, (() => "done") as never, { floor: "risky" } as never);
      const risky: ModelResponse = { ...answer(1000, 0, 50)(), content: [{ type: "tool_use", id: "r1", name: "test.risk", input: {} }], stopReason: "tool_use" };
      answers = [() => risky, answer(1200, 1000, 70)];
      await say();
      const [ask] = kernel.approvals.pending();
      await kernel.approve(ask!.id, "owner", { surface: "dashboard" });
      await vi.waitFor(() => expect(written().turn!.use).toEqual({ input: 1200, cached: 1000, output: 120, agents: 0 }));
      agrees();
    });

    it("counts an answer asked for again once, and a failed turn's messages", async () => {
      router.wait = async () => undefined;
      answers = [() => Promise.reject(new Error("529 overloaded")), answer(1000, 0, 50, true), () => Promise.reject(new Error("no"))];
      await say().catch(() => undefined);
      expect(written().turn!.use).toEqual({ input: 1000, cached: 0, output: 50, agents: 0 });
      agrees();
    });
  });

  it("counts what KOS does beside a turn to the chat and not to the turn", async () => {
    onSdk(async function* () {
      yield start("m1", usage(100, 0, 0, 1));
      yield end(10);
      yield account(100, 0, 0, 10);
    });
    await say();
    kernel.spend.record({ conversationId: CHAT, task: "cheap", provider: "anthropic", model: MODEL, inputTokens: 30, outputTokens: 3 });
    kernel.tokens.told(CHAT);
    expect(told.at(-1)).toMatchObject({ chat: { input: 130, output: 13 }, turn: { input: 100, output: 10 }, window: { used: 100 } });
  });

  it("does not say how full the window is once the chat is cut, until its next message", async () => {
    onSdk(async function* () {
      yield start("m1", usage(100, 0, 0, 1));
      yield end(10);
      yield account(100, 0, 0, 10);
    });
    await say();
    expect(told.at(-1)!.window).toBeDefined();
    kernel.clearSession(CHAT);
    expect(told.at(-1)).toEqual({ chat: { input: 100, cached: 0, output: 10, agents: 0 }, turn: { input: 100, cached: 0, output: 10, agents: 0 } });
  });

  it("does not once KOS folds the chat itself, nor when it is cut under a turn that says nothing after", async () => {
    onSdk(async function* () {
      yield start("m1", usage(100, 0, 0, 1));
      yield end(10);
      yield account(100, 0, 0, 10);
    });
    await say();
    const had = kernel.sessions.get(CHAT);
    expect(kernel.sessions.fold(CHAT, had, [{ role: "user", content: [{ type: "text", text: "A summary." }] }])).toBe(true);
    expect(told.at(-1)!.window).toBeUndefined();

    sdk.script = async function* () {
      yield start("m2", usage(300, 0, 0, 1));
      yield end(10);
      kernel.sessions.clear(CHAT);
      yield account(300, 0, 0, 10);
    };
    await say();
    expect(told.at(-1)!.window).toBeUndefined();
    expect(written().context).toBeUndefined();
    agrees();
  });

  it("keeps no size of a turn cut under it, whatever it sends after, nor an older turn's when its own is of no row", async () => {
    onSdk(async function* () {
      yield start("m1", usage(300, 0, 0, 1));
      yield end(10);
      kernel.sessions.clear(CHAT);
      yield start("m2", usage(320, 0, 0, 1));
      yield end(10);
      yield account(620, 0, 0, 20);
    });
    await say();
    // Said while it ran, true of what it sent.
    expect(told.some((t) => t.window?.used === 320)).toBe(true);
    expect(told.at(-1)!.window).toBeUndefined();

    kernel.settings.set(BEHAVIOUR_KEY, { engine: "api" });
    const reply = (inputTokens: number, content: ModelResponse["content"]): ModelResponse => ({ content, stopReason: content[0]!.type === "tool_use" ? "tool_use" : "end_turn", usage: { inputTokens, outputTokens: 1 }, model: MODEL });
    answers = [() => reply(200, [{ type: "tool_use", id: "t1", name: "test.look", input: {} }]), () => (kernel.sessions.clear(CHAT), reply(210, [{ type: "text", text: "Done." }]))];
    await say();
    expect(told.at(-1)!.window).toBeUndefined();

    onSdk(async function* () {
      yield start("m3", usage(90, 0, 0, 1));
      yield account(90, 0, 0, 1);
    });
    await say();
    expect(told.at(-1)!.window?.used).toBe(90);
    sdk.script = async function* () {
      yield { type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: { id: "m4", model: "someone-elses-name", usage: usage(150, 0, 0, 1) } } };
      yield { ...account(150, 0, 0, 1), modelUsage: { [MODEL]: { inputTokens: 140, outputTokens: 1 }, "claude-haiku-4-5": { inputTokens: 10, outputTokens: 0 } } };
    };
    await say();
    expect(told.at(-1)!.window).toBeUndefined();
  });

  it("starts at nothing for a chat made again under an old one's id", () => {
    kernel.spend.record({ conversationId: "agent:recap", task: "reasoning", provider: "anthropic", model: MODEL, inputTokens: 900, outputTokens: 1, turn: 1, contextTokens: 900, at: Date.now() - 60_000 });
    expect(kernel.tokens.of("agent:recap")?.chat.input).toBe(900);
    kernel.conversations.create({ id: "agent:recap", userId: "owner", title: "Recap" });
    expect(kernel.tokens.of("agent:recap")).toBeUndefined();
  });

  it("is read by who holds the dashboard's token, one chat at a time", async () => {
    kernel.spend.record({ conversationId: CHAT, task: "reasoning", provider: "anthropic", model: MODEL, inputTokens: 30, outputTokens: 3, contextTokens: 30 });
    const server = createDashboardServer(kernel, { token: "secret" });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as { port: number };
    const read = (id: string, headers = {}): Promise<Response> => fetch(`http://127.0.0.1:${port}/api/context?conversationId=${encodeURIComponent(id)}`, { headers });
    const mine = { authorization: "Bearer secret" };
    expect((await read(CHAT)).status).toBe(401);
    expect(((await (await read(CHAT, mine)).json()) as { tokens: ChatTokens }).tokens).toEqual(kernel.tokens.of(CHAT));
    expect(((await (await read("chat:other", mine)).json()) as { tokens?: ChatTokens }).tokens).toBeUndefined();
    await new Promise((r) => server.close(r));
  });

  it("is not told on a surface that draws a turn, where a room's others may read", () => {
    const adapter = { name: "test", onMessage: () => undefined, onDecision: () => undefined, start: async () => undefined, stop: async () => undefined, send: async () => undefined };
    const runtime = connectChannel(adapter as never, kernel, { ownerRecipientId: "1" }) as unknown as { watchTurn: (ctx: object, listener: (e: ProgressEvent) => void) => () => void };
    const heard: string[] = [];
    runtime.watchTurn({ channel: "test", userId: "owner", conversationId: CHAT }, (e) => void heard.push(e.kind));
    kernel.progress.emit({ kind: "tokens", conversationId: CHAT, tokens: { chat: { input: 1, cached: 0, output: 0, agents: 0 } } });
    kernel.progress.emit({ kind: "note", conversationId: CHAT, text: "hello" });
    expect(heard).toEqual(["note"]);
  });
});
