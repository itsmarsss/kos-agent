import { describe, expect, it, vi } from "vitest";

import type { CanUseTool } from "@anthropic-ai/claude-agent-sdk";

import type { ToolBox } from "../agent/loop.js";

/**
 * The turn as the SDK runs it, with the SDK played by a script: a query that
 * calls KOS's tools step by step, can be interrupted, and reports its turns.
 * What is under test is KOS's side: when a full query ends, what the fresh
 * one is given, that the step limit is the turn's, and whose words are whose.
 */

type Handler = (args: Record<string, unknown>) => Promise<{ content: { type: string; text?: string }[] }>;
type Script = (q: Fake, tools: Map<string, Handler>) => AsyncGenerator<Record<string, unknown>>;
interface Fake {
  options: Record<string, unknown>;
  prompt: string;
  interrupted: boolean;
  /** The stream was closed: left by its reader, or run to its end. */
  closed: boolean;
}

const run = vi.hoisted(() => ({ script: undefined as Script | undefined, queries: [] as Fake[] }));

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  tool: (name: string, _d: string, _s: unknown, handler: Handler) => ({ name, handler }),
  createSdkMcpServer: ({ tools }: { tools: { name: string; handler: Handler }[] }) => ({ tools: new Map(tools.map((t) => [t.name, t.handler])) }),
  query: ({ prompt, options }: { prompt: AsyncIterable<{ message: { content: { type: string; text?: string }[] } }>; options: Record<string, unknown> }) => {
    const q: Fake = { options, prompt: "", interrupted: false, closed: false };
    run.queries.push(q);
    const tools = (options["mcpServers"] as Record<string, { tools: Map<string, Handler> }>)["kos"]!.tools;
    const stream = (async function* () {
      try {
        for await (const m of prompt) q.prompt = m.message.content.map((b) => b.text ?? `[${b.type}]`).join("\n");
        yield* run.script!(q, tools);
      } finally {
        q.closed = true;
      }
    })();
    return Object.assign(stream, { interrupt: async () => void (q.interrupted = true) });
  },
}));

const { runSdkChat, sdkCallMessages, STOP_ACCOUNT_MS } = await import("./sdkchat.js");
const { STOPPED_RESULT, STOPPED_UNRUN } = await import("../kernel/guarded.js");
const { REPLY } = await import("../kernel/voice.js");
const { assembleSystemPrompt } = await import("../kernel/context.js");
const { SCREEN_HANDOFF } = await import("../agent/screen.js");

/** Never settles: the SDK's stream as it is for the two seconds after an abort, or a tool still running. */
const hang = (): Promise<never> => new Promise<never>(() => undefined);
/** Settles within `ms`, or says the turn was held. */
const within = <T>(ms: number, p: Promise<T>): Promise<T> =>
  Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`held past ${ms}ms`)), ms))]);

const picture = { data: "SU1H", mediaType: "image/jpeg" };
const box = (names: string[], answer: (name: string) => { content: string; images?: typeof picture[] }): ToolBox => ({
  defs: () => names.map((name) => ({ name, description: name, inputSchema: { type: "object", properties: {} } })),
  execute: async (name) => ({ ...answer(name), isError: false }),
});
const result = (turns: number, subtype = "success") => ({ type: "result", subtype, num_turns: turns, modelUsage: {}, total_cost_usd: 0, ...(subtype === "success" ? { result: "done" } : {}) });

/** Steps until `total` have been taken across queries, an interrupt ending the query it lands in. */
const steps = (total: number, name = "computer_act", done = { taken: 0 }): Script =>
  async function* (q, tools) {
    let turns = 0;
    while (done.taken < total && turns < (q.options["maxTurns"] as number)) {
      if (q.interrupted) {
        yield result(turns, "error_during_execution");
        return;
      }
      await tools.get(name)!({});
      done.taken += 1;
      turns += 1;
      yield { type: "user", parent_tool_use_id: null };
    }
    if (q.interrupted || done.taken < total) {
      yield result(turns, q.interrupted ? "error_during_execution" : "error_max_turns");
      return;
    }
    yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "All done." }] } };
    yield result(turns + 1);
  };

describe("a turn on the SDK", () => {
  it("ends a query once it has taken its pictures, and carries on in a fresh one from where it was", async () => {
    run.queries = [];
    run.script = steps(5);
    let fresh = 0;
    const r = await runSdkChat({ prompt: "Owner: finish the wizard", system: "s", tools: box(["computer.act"], () => ({ content: "Clicked.", images: [picture] })), cwd: process.cwd(), picturesPerQuery: 2, maxTurns: 20, onFreshQuery: () => void (fresh += 1) });
    expect(r.calls).toHaveLength(5);
    // Told of each fresh query, so a tool that remembers what this query saw can forget it.
    expect(fresh).toBe(2);
    expect(r.text).toBe("All done.");
    expect(r.stopped).toBe(false);
    expect(run.queries.length).toBe(3);
    // The fresh query has the task, the steps so far and the screen now.
    expect(run.queries[1]!.prompt).toContain("Owner: finish the wizard");
    expect(run.queries[1]!.prompt).toContain("do not repeat them or start over");
    expect(run.queries[1]!.prompt).toContain("[image]");
  });

  it("offers KOS's tools alone, not the owner's claude.ai connectors", async () => {
    run.queries = [];
    run.script = steps(1, "notify");
    await runSdkChat({ prompt: "go", system: "s", tools: box(["notify"], () => ({ content: "ok" })), cwd: process.cwd() });
    const options = run.queries[0]!.options;
    expect(options["strictMcpConfig"]).toBe(true);
    expect(options["settings"]).toEqual({ disableClaudeAiConnectors: true });
    expect(Object.keys(options["mcpServers"] as object)).toEqual(["kos"]);
    expect((options["env"] as Record<string, string>)["ENABLE_CLAUDEAI_MCP_SERVERS"]).toBe("false");
  });

  it("runs the Claude Code KOS_CLAUDE_BIN names, told not to update itself, and the SDK's own without one", async () => {
    run.queries.length = 0;
    run.script = async function* () {
      yield { type: "result", subtype: "success", result: "ok", num_turns: 1, usage: {} };
    };
    // Any absolute executable stands in: the SDK is a stub here, and nothing is started.
    await runSdkChat({ prompt: "go", system: "s", tools: box(["notify"], () => ({ content: "ok" })), cwd: process.cwd(), env: { HOME: process.cwd(), KOS_CLAUDE_BIN: process.execPath } });
    await runSdkChat({ prompt: "go", system: "s", tools: box(["notify"], () => ({ content: "ok" })), cwd: process.cwd(), env: { HOME: process.cwd() } });
    const [options, own] = run.queries.map((q) => q.options);
    expect(options!["pathToClaudeCodeExecutable"]).toBe(process.execPath);
    expect(options!["env"]).toMatchObject({ DISABLE_AUTOUPDATER: "1", DISABLE_UPDATES: "1" });
    expect(own).not.toHaveProperty("pathToClaudeCodeExecutable");
    expect(own!["env"]).not.toHaveProperty("DISABLE_UPDATES");
  });

  it("refuses a claude.ai connector's tool by name, should one reach the model anyway", async () => {
    for (const screen of [undefined, { model: "claude-sonnet-5-5" }]) {
      run.queries = [];
      run.script = steps(1, "files_read");
      await runSdkChat({ prompt: "go", system: "s", tools: box(["computer.act", "files.read"], () => ({ content: "ok" })), cwd: process.cwd(), ...(screen ? { screen } : {}) });
      const gate = run.queries[0]!.options["canUseTool"] as CanUseTool;
      const ask = (name: string, agentID?: string) =>
        gate(name, {}, { signal: new AbortController().signal, toolUseID: "t1", ...(agentID ? { agentID } : {}) } as Parameters<CanUseTool>[2]);
      for (const agentID of [undefined, "screen-1"]) {
        expect(await ask("mcp__claude_ai_Google_Calendar__authenticate", agentID)).toMatchObject({ behavior: "deny", message: expect.stringContaining("not a KOS tool") });
        expect(await ask("mcp__claude_ai_Gmail__search_gmail_messages", agentID)).toMatchObject({ behavior: "deny" });
        expect(await ask("Bash", agentID)).toMatchObject({ behavior: "deny" });
      }
    }
  });

  it("offers none of Claude Code's built-ins: KOS's own tools are named, and the base set is empty", async () => {
    run.queries = [];
    run.script = steps(1, "notify");
    await runSdkChat({ prompt: "go", system: "s", tools: box(["notify", "files.read"], () => ({ content: "ok" })), cwd: process.cwd() });
    const options = run.queries[0]!.options;
    // An allow list only approves; the base set is what exists. Empty, no built-in is offered, whatever a CLI update adds.
    expect(options["tools"]).toEqual([]);
    expect(options["allowedTools"]).toEqual(["mcp__kos__notify", "mcp__kos__files_read"]);
    expect(options["disallowedTools"]).toEqual(expect.arrayContaining(["Bash", "Read", "Write", "Task"]));
  });

  it("offers only the hand-on built-in when screen work goes to a subagent", async () => {
    run.queries = [];
    run.script = steps(1, "files_read");
    await runSdkChat({ prompt: "go", system: "s", tools: box(["computer.act", "files.read"], () => ({ content: "ok" })), cwd: process.cwd(), screen: { model: "claude-sonnet-5-5" } });
    const options = run.queries[0]!.options;
    expect(options["tools"]).toEqual(["Task", "Agent"]);
    expect(options["allowedTools"]).toEqual(["mcp__kos__files_read", "Task", "Agent"]);
    expect(options["disallowedTools"]).not.toContain("Task");
    expect(options["disallowedTools"]).toContain("Bash");
  });

  it("asks the engine for the turn's model and effort when given them, and leaves its defaults when not", async () => {
    run.queries = [];
    run.script = steps(1, "notify");
    await runSdkChat({ prompt: "go", system: "s", tools: box(["notify"], () => ({ content: "ok" })), cwd: process.cwd(), model: "claude-opus-5-5", effort: "max" });
    expect(run.queries[0]!.options).toMatchObject({ model: "claude-opus-5-5", effort: "max" });
    run.queries = [];
    run.script = steps(1, "notify");
    await runSdkChat({ prompt: "go", system: "s", tools: box(["notify"], () => ({ content: "ok" })), cwd: process.cwd() });
    expect(run.queries[0]!.options["model"]).toBeUndefined();
    expect(run.queries[0]!.options["effort"]).toBeUndefined();
  });

  it("writes no transcript to disk, in the workspace or the owner's home", async () => {
    run.queries = [];
    run.script = steps(1, "notify");
    await runSdkChat({ prompt: "go", system: "s", tools: box(["notify"], () => ({ content: "ok" })), cwd: process.cwd() });
    expect(run.queries[0]!.options["persistSession"]).toBe(false);
  });

  it("keeps Claude Code's own files outside the workspace when it signs in with a key", async () => {
    run.queries = [];
    run.script = steps(1, "notify");
    await runSdkChat({ prompt: "go", system: "s", tools: box(["notify"], () => ({ content: "ok" })), cwd: "/work/space", env: { ANTHROPIC_API_KEY: "sk-test", HOME: "/Users/me" } });
    const env = run.queries[0]!.options["env"] as Record<string, string>;
    expect(env["HOME"]).toBe("/work/space");
    expect(env["CLAUDE_CONFIG_DIR"]).toBe("/Users/me/.kos/claude");
  });

  it("holds the turn to its step limit across every fresh query, unless given a turn's own", async () => {
    run.queries = [];
    run.script = steps(50);
    const held = await runSdkChat({ prompt: "go", system: "s", tools: box(["computer.act"], () => ({ content: "Clicked.", images: [picture] })), cwd: process.cwd(), picturesPerQuery: 2, maxTurns: 5 });
    expect(held.calls.length).toBeLessThanOrEqual(5);
    expect(held.stopped).toBe(true);
    expect(run.queries.map((q) => q.options["maxTurns"])).toEqual([5, 3, 1]);
    // The owner's own screen turn: each query the whole limit, the turn its own budget.
    run.queries = [];
    run.script = steps(500);
    const long = await runSdkChat({ prompt: "go", system: "s", tools: box(["computer.act"], () => ({ content: "Clicked.", images: [picture] })), cwd: process.cwd(), picturesPerQuery: 3, maxTurns: 5, turnSteps: 20 });
    expect(long.calls).toHaveLength(20);
    expect(long.stopped).toBe(true);
    expect(run.queries.map((q) => q.options["maxTurns"])).toEqual([5, 5, 5, 5, 5, 5, 2]);
  });

  it("tells each call as it lands, and none once the turn has returned", async () => {
    run.queries = [];
    let release: () => void = () => undefined;
    run.script = async function* (_q, tools) {
      await tools.get("notify")!({});
      // A call the turn does not wait for, ending after it has returned.
      void tools.get("python_run")!({});
      yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Sent." }] } };
      yield result(1);
    };
    const told: string[] = [];
    const tools: ToolBox = {
      defs: () => ["notify", "python.run"].map((name) => ({ name, description: name, inputSchema: { type: "object", properties: {} } })),
      execute: async (name) => {
        if (name === "python.run") await new Promise<void>((r) => (release = r));
        return { content: name, isError: false };
      },
    };
    const r = await runSdkChat({ prompt: "go", system: "s", tools, cwd: process.cwd(), onCall: (c) => void told.push(c.name) });
    expect(told).toEqual(["notify"]);
    release();
    await new Promise((r) => setTimeout(r, 10));
    expect(told).toEqual(["notify"]);
    expect(r.calls.map((c) => c.name)).toEqual(["notify"]);
  });

  it("stamps each call with when it landed, onto both its messages", async () => {
    run.queries = [];
    run.script = async function* (_q, tools) {
      await tools.get("notify")!({});
      yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Sent." }] } };
      yield result(1);
    };
    const before = Date.now();
    const r = await runSdkChat({ prompt: "go", system: "s", tools: box(["notify"], () => ({ content: "sent" })), cwd: process.cwd() });
    const at = r.calls[0]?.at;
    expect(at).toBeGreaterThanOrEqual(before);
    expect(sdkCallMessages(r.calls[0]!).map((m) => m.at)).toEqual([at, at]);
  });

  it("counts only a screen's pictures, not a plot or an MCP tool's", async () => {
    run.queries = [];
    run.script = steps(4, "python_run");
    await runSdkChat({ prompt: "plot it", system: "s", tools: box(["python.run"], () => ({ content: "plotted", images: [picture] })), cwd: process.cwd(), picturesPerQuery: 2, maxTurns: 20 });
    expect(run.queries).toHaveLength(1);
  });

  it("never ends the turn's query under a screen subagent, whose report would be lost", async () => {
    run.queries = [];
    run.script = steps(4);
    await runSdkChat({ prompt: "go", system: "s", tools: box(["computer.act", "files.read"], () => ({ content: "Clicked.", images: [picture] })), cwd: process.cwd(), picturesPerQuery: 2, maxTurns: 20, screen: { model: "claude-sonnet-5-5" } });
    expect(run.queries).toHaveLength(1);
  });

  it("keeps a subagent's words out of the reply and the live text, and shows its thinking", async () => {
    run.queries = [];
    run.script = async function* () {
      yield { type: "stream_event", parent_tool_use_id: "t1", event: { delta: { text: "subagent says" } } };
      yield { type: "stream_event", parent_tool_use_id: "t1", event: { delta: { thinking: "subagent thinks" } } };
      yield { type: "assistant", parent_tool_use_id: "t1", message: { content: [{ type: "text", text: "report for the turn" }] } };
      yield { type: "stream_event", parent_tool_use_id: null, event: { delta: { text: "The price is $16." } } };
      yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "The price is $16." }] } };
      yield result(2);
    };
    const deltas: { kind: string; text: string }[] = [];
    const r = await runSdkChat({ prompt: "price?", system: "s", tools: box(["files.read"], () => ({ content: "" })), cwd: process.cwd(), onDelta: (d) => void deltas.push(d) });
    expect(r.text).toBe("The price is $16.");
    expect(deltas).toEqual([
      { kind: "reasoning", text: "subagent thinks" },
      { kind: "text", text: "The price is $16." },
    ]);
  });

  it("streams the words after a step as the stored reply joins them, and keeps the words before with the step", async () => {
    run.queries = [];
    const text = (t: string) => ({ type: "stream_event", parent_tool_use_id: null, event: { delta: { text: t } } });
    const block = (t: string) => ({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: t }] } });
    run.script = async function* (_q, tools) {
      yield text("The cart came to ");
      yield text("$80.85.");
      yield block("The cart came to $80.85.");
      await tools.get("files_read")!({});
      yield { type: "user", parent_tool_use_id: null };
      yield text("Building a fresh cart now.");
      yield block("Building a fresh cart now.");
      yield text("\nSearch mixes in ebooks.");
      yield block("\nSearch mixes in ebooks.");
      yield result(3);
    };
    let live = "";
    const r = await runSdkChat({ prompt: "cart?", system: "s", tools: box(["files.read"], () => ({ content: "ok" })), cwd: process.cwd(), onDelta: (d) => void (d.kind === "text" && (live += d.text)) });
    expect(r.text).toBe("Building a fresh cart now.\nSearch mixes in ebooks.");
    expect(r.calls[0]!.said).toBe("The cart came to $80.85.");
    // Live, the words before the step stream as they come; the surfaces move them to the step when it starts.
    expect(live).toBe(`The cart came to $80.85.${r.text}`);
  });

  it("joins two text blocks of one message live as the stored reply does", async () => {
    run.queries = [];
    const start = { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_start", content_block: { type: "text", text: "" } } };
    const text = (t: string) => ({ type: "stream_event", parent_tool_use_id: null, event: { delta: { type: "text_delta", text: t } } });
    run.script = async function* () {
      yield start;
      yield text("Found it.");
      yield start;
      yield text("Adding to the cart.");
      yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Found it." }, { type: "text", text: "Adding to the cart." }] } };
      yield result(1);
    };
    let live = "";
    const r = await runSdkChat({ prompt: "go", system: "s", tools: box([], () => ({ content: "" })), cwd: process.cwd(), onDelta: (d) => void (d.kind === "text" && (live += d.text)) });
    expect(r.text).toBe("Found it. Adding to the cart.");
    expect(live).toBe(r.text);
  });
});

const SPEND = "You spent $3,410 in October, $600 over budget. Groceries ran $180 over and dining $420 over; rent, transit and the phone bill were on plan. The two subscriptions you meant to cancel billed again, $34 together, so those are still live.";

describe("the reply on the SDK: only what follows the last step", () => {
  const say = (t: string) => ({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: t }] } });
  const use = (name: string, text?: string) => ({
    type: "assistant",
    parent_tool_use_id: null,
    message: { content: [...(text ? [{ type: "text", text }] : []), { type: "tool_use", id: `u-${name}`, name: `mcp__kos__${name}`, input: {} }] },
  });

  it("leaves the line before a call out of the reply, and keeps it with that call", async () => {
    run.queries = [];
    run.script = async function* (_q, tools) {
      yield say("I'll run the scanner.");
      yield use("skills_run");
      await tools.get("skills_run")!({});
      yield { type: "user", parent_tool_use_id: null };
      yield say("Nothing new this hour: 0 of 19,751 postings are new.");
      yield result(2);
    };
    const r = await runSdkChat({ prompt: "scan", system: "s", tools: box(["skills.run"], () => ({ content: "ok" })), cwd: process.cwd() });
    expect(r.text).toBe("Nothing new this hour: 0 of 19,751 postings are new.");
    expect(r.calls[0]!.said).toBe("I'll run the scanner.");
    // Stored with the step, as a thought: shown folded, never sent back as the model's words.
    expect(sdkCallMessages(r.calls[0]!)[0]!.content[0]).toEqual({ type: "reasoning", text: "I'll run the scanner." });
  });

  it("drops the narration of every step, in the message with the call or before it, and joins the final words", async () => {
    run.queries = [];
    run.script = async function* (_q, tools) {
      yield use("files_read", "I'll read the watch list, then fetch the tables.");
      await tools.get("files_read")!({});
      yield { type: "user", parent_tool_use_id: null };
      yield say("Now the tables.");
      yield use("http_fetch");
      await tools.get("http_fetch")!({});
      yield { type: "user", parent_tool_use_id: null };
      yield say("Nothing changed.");
      yield say("Pi 5 2GB is still out of stock.");
      yield result(3);
    };
    const r = await runSdkChat({ prompt: "watch", system: "s", tools: box(["files.read", "http.fetch"], () => ({ content: "ok" })), cwd: process.cwd() });
    expect(r.text).toBe("Nothing changed. Pi 5 2GB is still out of stock.");
    expect(r.calls.map((c) => c.said)).toEqual(["I'll read the watch list, then fetch the tables.", "Now the tables."]);
  });

  it("keeps a final answer however short, and a turn with no step whole", async () => {
    run.queries = [];
    run.script = async function* (_q, tools) {
      yield use("notify", "Posting the kickoff.");
      await tools.get("notify")!({});
      yield { type: "user", parent_tool_use_id: null };
      yield say("Sent.");
      yield result(2);
    };
    const posted = await runSdkChat({ prompt: "kickoff", system: "s", tools: box(["notify"], () => ({ content: "ok" })), cwd: process.cwd() });
    expect(posted.text).toBe("Sent.");

    run.queries = [];
    run.script = async function* () {
      yield say("It is 18:40 in Toronto.");
      yield say("Sunset was at 16:46.");
      yield result(1);
    };
    const plain = await runSdkChat({ prompt: "time?", system: "s", tools: box([], () => ({ content: "" })), cwd: process.cwd() });
    expect(plain.text).toBe("It is 18:40 in Toronto. Sunset was at 16:46.");
    expect(plain.calls).toEqual([]);
  });

  it("has no reply when the turn ends on a step, rather than the step's narration", async () => {
    run.queries = [];
    run.script = async function* (_q, tools) {
      yield use("sql", "Checking the board.");
      await tools.get("sql")!({});
      yield { type: "user", parent_tool_use_id: null };
      yield result(1, "error_max_turns");
    };
    const r = await runSdkChat({ prompt: "board", system: "s", tools: box(["sql"], () => ({ content: "[]" })), cwd: process.cwd() });
    expect(r.text).toBe("");
    expect(r.stopped).toBe(true);
    expect(r.calls[0]!.said).toBe("Checking the board.");
  });

  it("keeps an answer written before a silent save as the reply, not also as the save's narration", async () => {
    run.queries = [];
    run.script = async function* (_q, tools) {
      yield use("sql", "I'll add it up.");
      await tools.get("sql")!({});
      yield { type: "user", parent_tool_use_id: null };
      yield use("memory_remember", SPEND);
      await tools.get("memory_remember")!({});
      yield { type: "user", parent_tool_use_id: null };
      yield result(3);
    };
    const r = await runSdkChat({ prompt: "spend?", system: "s", tools: box(["sql", "memory.remember"], () => ({ content: "ok" })), cwd: process.cwd() });
    expect(r.text).toBe(SPEND);
    expect(r.calls.map((c) => c.said)).toEqual(["I'll add it up.", undefined]);
  });

  it("says nothing of its own for a turn cut short after a save, and keeps the words with the save", async () => {
    run.queries = [];
    run.script = async function* (_q, tools) {
      yield use("memory_remember", SPEND);
      await tools.get("memory_remember")!({});
      yield { type: "user", parent_tool_use_id: null };
      yield result(1, "error_max_turns");
    };
    const r = await runSdkChat({ prompt: "spend?", system: "s", tools: box(["memory.remember"], () => ({ content: "ok" })), cwd: process.cwd() });
    expect(r).toMatchObject({ text: "", stopped: true });
    expect(r.calls[0]!.said).toBe(SPEND);
  });

  it("loses no words that arrive after their call has started: they read as said after it", async () => {
    run.queries = [];
    run.script = async function* (_q, tools) {
      yield use("sql");
      await tools.get("sql")!({});
      yield say("I'll check the board.");
      yield { type: "user", parent_tool_use_id: null };
      yield say("Nothing new.");
      yield result(2);
    };
    const r = await runSdkChat({ prompt: "board", system: "s", tools: box(["sql"], () => ({ content: "[]" })), cwd: process.cwd() });
    expect(r.text).toBe("I'll check the board. Nothing new.");
    expect(r.calls[0]!.said).toBeUndefined();
  });

  it("keeps an answer posted with buttons, and the short line after the post", async () => {
    const answer = "There's no web URL to hand you: those pages are workspace pages, not a served site, and `sites.list` is empty. The `@page:book_crm_home` form is the clickable link here. For real https links I would publish the dashboard as a site.";
    run.queries = [];
    run.script = async function* (_q, tools) {
      yield use("sites_list");
      await tools.get("sites_list")!({});
      yield { type: "user", parent_tool_use_id: null };
      yield use("pages_list");
      await tools.get("pages_list")!({});
      yield { type: "user", parent_tool_use_id: null };
      yield use("notify", answer);
      await tools.get("notify")!({});
      yield { type: "user", parent_tool_use_id: null };
      yield say("Buttons sent above, pick one.");
      yield result(4);
    };
    const r = await runSdkChat({ prompt: "hyperlink me", system: "s", tools: box(["sites.list", "pages.list", "notify"], () => ({ content: "ok" })), cwd: process.cwd() });
    expect(r.text).toBe(`${answer}\n\nButtons sent above, pick one.`);
    expect(r.calls.every((c) => c.said === undefined)).toBe(true);
  });

  it("keeps the words before a hand-on to a subagent with the subagent's first call", async () => {
    run.queries = [];
    run.script = async function* (_q, tools) {
      yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Handing this to the screen agent." }, { type: "tool_use", id: "h1", name: "Task", input: {} }] } };
      await tools.get("computer_act")!({});
      yield { type: "user", parent_tool_use_id: "h1" };
      yield { type: "user", parent_tool_use_id: null };
      yield say("The form is sent.");
      yield result(2);
    };
    const r = await runSdkChat({ prompt: "send the form", system: "s", tools: box(["computer.act"], () => ({ content: "Clicked." })), cwd: process.cwd(), screen: { model: "screen-model" } });
    expect(r.text).toBe("The form is sent.");
    expect(r.calls.map((c) => c.said)).toEqual(["Handing this to the screen agent."]);
  });

  it("puts the closing reply rule last in what it adds to the engine's prompt, with or without a screen agent", async () => {
    const system = assembleSystemPrompt({ baseSystem: "You are KOS.", profile: { name: "O", timezone: "UTC", ownerId: "o", channels: {}, preferences: {} }, projects: [], recall: { facts: [], events: [] } }).system;
    for (const screen of [undefined, { model: "screen-model" }]) {
      run.queries = [];
      run.script = steps(1, "files_read");
      await runSdkChat({ prompt: "go", system, tools: box(["computer.act", "files.read"], () => ({ content: "ok" })), cwd: process.cwd(), ...(screen ? { screen } : {}) });
      const prompt = run.queries[0]!.options["systemPrompt"] as { append: string };
      expect(prompt.append.endsWith(REPLY)).toBe(true);
      expect(prompt.append.includes(SCREEN_HANDOFF)).toBe(screen !== undefined);
    }
  });
});

describe("a turn on the SDK the owner stops", () => {
  it("ends at once while the model is answering, interrupted and aborted, with what it had said", async () => {
    run.queries = [];
    run.script = async function* () {
      yield { type: "stream_event", parent_tool_use_id: null, event: { delta: { text: "The press began in Mainz" } } };
      await hang();
    };
    const stop = new AbortController();
    const r = await within(1_500, runSdkChat({ prompt: "essay", system: "s", tools: box([], () => ({ content: "" })), cwd: process.cwd(), signal: stop.signal, onDelta: () => stop.abort() }));
    expect(r.stopped).toBe(true);
    expect(r.text).toBe("The press began in Mainz");
    expect(run.queries[0]!.interrupted).toBe(true);
    expect((run.queries[0]!.options["abortController"] as AbortController).signal.aborted).toBe(true);
  });

  it("does not wait for a call under way, and keeps it, as stopped", async () => {
    run.queries = [];
    run.script = async function* (_q, tools) {
      await tools.get("python_run")!({});
      yield result(1);
    };
    const stop = new AbortController();
    const tools: ToolBox = {
      defs: () => [{ name: "python.run", description: "p", inputSchema: { type: "object", properties: {} } }],
      execute: () => {
        setTimeout(() => stop.abort(), 10);
        return hang();
      },
    };
    const r = await within(1_500, runSdkChat({ prompt: "sleep", system: "s", tools, cwd: process.cwd(), signal: stop.signal }));
    expect(r.calls).toEqual([expect.objectContaining({ name: "python.run", result: STOPPED_RESULT, isError: true })]);
  });

  it("keeps what the guard answered at the stop, over what a stopped call is taken for", async () => {
    run.queries = [];
    run.script = async function* (_q, tools) {
      await tools.get("python_run")!({});
      yield result(1);
    };
    const stop = new AbortController();
    const tools: ToolBox = {
      defs: () => [{ name: "python.run", description: "p", inputSchema: { type: "object", properties: {} } }],
      execute: () => {
        setTimeout(() => stop.abort(), 10);
        // Its ask lapsed with the turn: answered as the stop is heard, a few steps after it.
        return new Promise((resolve) => stop.signal.addEventListener("abort", () => void Promise.resolve().then(() => undefined).then(() => resolve({ content: STOPPED_UNRUN, isError: true }))));
      },
    };
    const r = await within(1_500, runSdkChat({ prompt: "sleep", system: "s", tools, cwd: process.cwd(), signal: stop.signal }));
    expect(r.calls).toEqual([expect.objectContaining({ name: "python.run", result: STOPPED_UNRUN })]);
  });

  it("waits a moment for the stopped query's account, and keeps its cost", async () => {
    run.queries = [];
    run.script = async function* (q) {
      yield { type: "stream_event", parent_tool_use_id: null, event: { delta: { text: "Mainz" } } };
      while (!q.interrupted) await new Promise((r) => setTimeout(r, 5));
      yield { type: "stream_event", parent_tool_use_id: null, event: { delta: { text: " and then" } } };
      yield { ...result(1, "error_during_execution"), total_cost_usd: 0.25, modelUsage: { "claude-x": { inputTokens: 900, outputTokens: 40, costUSD: 0.25 } } };
      await hang();
    };
    const stop = new AbortController();
    const started = Date.now();
    const r = await runSdkChat({ prompt: "essay", system: "s", tools: box([], () => ({ content: "" })), cwd: process.cwd(), signal: stop.signal, onDelta: () => stop.abort() });
    expect(Date.now() - started).toBeLessThan(500);
    expect(r).toMatchObject({ stopped: true, text: "Mainz", costUSD: 0.25, usage: { inputTokens: 900, outputTokens: 40 } });
    expect((run.queries[0]!.options["abortController"] as AbortController).signal.aborted).toBe(true);
  });

  it("waits no more than a moment for it, and keeps what the stream showed", async () => {
    run.queries = [];
    run.script = async function* () {
      yield { type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: { id: "m1", model: "claude-x", usage: { input_tokens: 700, output_tokens: 1 } } } };
      yield { type: "stream_event", parent_tool_use_id: null, event: { delta: { text: "Mainz" } } };
      await hang();
    };
    const stop = new AbortController();
    const started = Date.now();
    const r = await runSdkChat({ prompt: "essay", system: "s", tools: box([], () => ({ content: "" })), cwd: process.cwd(), signal: stop.signal, onDelta: () => stop.abort() });
    expect(Date.now() - started).toBeGreaterThanOrEqual(STOP_ACCOUNT_MS - 100);
    expect(Date.now() - started).toBeLessThan(STOP_ACCOUNT_MS + 400);
    expect(r).toMatchObject({ stopped: true, text: "Mainz", usage: { inputTokens: 700, outputTokens: 1 } });
    // Not known, which is not nothing: no 0 for the turn, and none for its model.
    expect(r).not.toHaveProperty("costUSD");
    expect(r.models).toEqual([expect.objectContaining({ model: "claude-x", inputTokens: 700 })]);
    expect(r.models[0]).not.toHaveProperty("costUSD");
  });

  it("starts no fresh query once stopped", async () => {
    run.queries = [];
    run.script = steps(5);
    const stop = new AbortController();
    const r = await runSdkChat({ prompt: "go", system: "s", tools: box(["computer.act"], () => ({ content: "Clicked.", images: [picture] })), cwd: process.cwd(), picturesPerQuery: 1, maxTurns: 20, signal: stop.signal, onFreshQuery: () => stop.abort() });
    expect(run.queries).toHaveLength(1);
    expect(r.stopped).toBe(true);
  });

  it("closes each query it leaves, so the next one can have the tools", async () => {
    run.queries = [];
    run.script = steps(3);
    await runSdkChat({ prompt: "go", system: "s", tools: box(["computer.act"], () => ({ content: "Clicked.", images: [picture] })), cwd: process.cwd(), picturesPerQuery: 1, maxTurns: 20, signal: new AbortController().signal });
    expect(run.queries.length).toBeGreaterThan(1);
    expect(run.queries.every((q) => q.closed)).toBe(true);
  });
});

describe("screen work handed to a subagent", () => {
  it("is told before the subagent starts, so its first look is sent whole", async () => {
    let handed = 0;
    run.script = async function* () {
      yield { type: "assistant", parent_tool_use_id: null, message: { id: "m1", content: [{ type: "tool_use", id: "t1", name: "Task", input: { subagent_type: "screen" } }] } };
      yield { type: "assistant", parent_tool_use_id: "t1", message: { id: "m2", content: [{ type: "tool_use", id: "t2", name: "Task", input: {} }] } };
      yield result(1);
    };
    await runSdkChat({ prompt: "go", system: "s", tools: box(["computer.act"], () => ({ content: "ok" })), cwd: process.cwd(), maxTurns: 5, onScreenAgent: () => void (handed += 1) });
    expect(handed).toBe(1);
  });
});

it("tells a bare run its own system prompt alone, and names every session so the engine asks no model to", async () => {
  run.queries = [];
  run.script = async function* () { yield result(1); };
  const tools = box([], () => ({ content: "" }));
  await runSdkChat({ prompt: "Tidy.", system: "You tidy.", tools, cwd: "/tmp", bare: true, env: { ANTHROPIC_API_KEY: "k" } });
  await runSdkChat({ prompt: "Hello.", system: "You are KOS.", tools, cwd: "/tmp", env: { ANTHROPIC_API_KEY: "k" } });
  expect(run.queries[0]!.options).toMatchObject({ systemPrompt: "You tidy.", title: "KOS" });
  expect(run.queries[1]!.options["systemPrompt"]).toMatchObject({ type: "preset", append: "You are KOS." });
  expect(run.queries[1]!.options["title"]).toBe("KOS");
});
