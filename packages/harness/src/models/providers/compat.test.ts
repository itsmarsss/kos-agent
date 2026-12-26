import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { displayName, NAME_MAX, namedModels, OpenAICompatibleProvider, toChatMessages } from "./compat.js";

describe("an OpenAI-compatible endpoint", () => {
  let server: Server;
  let baseURL: string;
  let seen: { path: string; auth?: string; body: Record<string, unknown> }[];
  let answer: (body: Record<string, unknown>) => unknown;
  let streams = true;

  beforeEach(async () => {
    seen = [];
    answer = () => ({});
    streams = true;
    server = createServer((req, res) => {
      let raw = "";
      req.on("data", (c: Buffer) => { raw += c.toString(); });
      req.on("end", () => {
        const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        seen.push({ path: req.url ?? "", ...(req.headers.authorization ? { auth: req.headers.authorization } : {}), body });
        if (req.url === "/v1/models") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ object: "list", data: [{ id: "local-7b" }, { id: "big-70b", name: "Big 70B" }] }));
          return;
        }
        if (body["stream"] === true && streams) {
          res.writeHead(200, { "content-type": "text/event-stream" });
          const chunks = [
            { choices: [{ index: 0, delta: { content: "Hel" } }] },
            { choices: [{ index: 0, delta: { content: "lo" } }] },
            { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "files__read", arguments: '{"pa' } }] } }] },
            { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a.md"}' } }] }, finish_reason: "tool_calls" }] },
            { choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 }, model: "local-7b" },
          ];
          for (const c of chunks) res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: "local-7b", ...c })}\n\n`);
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(answer(body)));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    baseURL = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
  });
  afterEach(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("reads the whole answer of an endpoint that cannot stream, asked once", async () => {
    streams = false;
    answer = () => ({ id: "r", object: "chat.completion", created: 0, model: "local-7b", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "Whole." } }] });
    const res = await new OpenAICompatibleProvider(baseURL).generate({ messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], onDelta: () => undefined }, { model: "local-7b" }, "");
    expect(res.content).toEqual([{ type: "text", text: "Whole." }]);
    expect(seen).toHaveLength(1);
  });

  it("speaks chat completions with tools, and reads a tool call back", async () => {
    answer = () => ({
      id: "r", object: "chat.completion", created: 0, model: "local-7b",
      choices: [{ index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "files__read", arguments: '{"path":"a.md"}' } }] } }],
      usage: { prompt_tokens: 12, completion_tokens: 4 },
    });
    const p = new OpenAICompatibleProvider(baseURL);
    const res = await p.generate(
      { system: "be brief", messages: [{ role: "user", content: [{ type: "text", text: "read a.md" }] }], tools: [{ name: "files.read", description: "read", inputSchema: { type: "object" } }] },
      { model: "local-7b" },
      "k3y",
    );
    expect(res.content).toEqual([{ type: "tool_use", id: "c1", name: "files.read", input: { path: "a.md" } }]);
    expect(res.stopReason).toBe("tool_use");
    expect(res.usage).toEqual({ inputTokens: 12, outputTokens: 4 });
    expect(seen[0]).toMatchObject({ path: "/v1/chat/completions", auth: "Bearer k3y" });
    const body = seen[0]!.body as { messages: unknown[]; tools: { function: { name: string } }[]; model: string };
    expect(body.model).toBe("local-7b");
    expect(body.messages[0]).toEqual({ role: "system", content: "be brief" });
    expect(body.tools[0]!.function.name).toBe("files__read");
  });

  it("streams text to a watcher and assembles a tool call from its pieces", async () => {
    const deltas: string[] = [];
    const p = new OpenAICompatibleProvider(baseURL);
    const res = await p.generate(
      { messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], onDelta: (d) => { deltas.push(d.text); } },
      { model: "local-7b" },
      "",
    );
    expect(deltas).toEqual(["Hel", "lo"]);
    expect(res.content).toEqual([{ type: "text", text: "Hello" }, { type: "tool_use", id: "c1", name: "files.read", input: { path: "a.md" } }]);
    expect(res.usage).toEqual({ inputTokens: 7, outputTokens: 3 });
    // No key: still a request, with a placeholder the endpoint can ignore.
    expect(seen[0]!.auth).toBe("Bearer none");
  });

  it("replays a transcript the way chat completions wants it", () => {
    const msgs = toChatMessages({
      system: "s",
      messages: [
        { role: "user", content: [{ type: "text", text: "go" }] },
        { role: "assistant", content: [{ type: "text", text: "ok" }, { type: "tool_use", id: "c1", name: "sql", input: { sql: "select 1" } }] },
        { role: "user", content: [{ type: "tool_result", toolUseId: "c1", content: "1" }] },
      ],
    });
    expect(msgs.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool"]);
    expect((msgs[2] as { tool_calls: { function: { name: string } }[] }).tool_calls[0]!.function.name).toBe("sql");
    expect(msgs[3]).toEqual({ role: "tool", tool_call_id: "c1", content: "1" });
  });

  it("lists what the endpoint serves", async () => {
    expect(await new OpenAICompatibleProvider(baseURL).listModels("")).toEqual([{ id: "big-70b", name: "Big 70B" }, { id: "local-7b" }]);
  });

  it("takes a model's name for people from the list, when it gives one that is not its id", () => {
    expect(displayName({ id: "anthropic/claude-opus-4.8", name: "Anthropic: Claude Opus 4.8" })).toBe("Anthropic: Claude Opus 4.8");
    expect(displayName({ id: "meta-llama/Llama-3.3-70B", display_name: "Llama 3.3 70B" })).toBe("Llama 3.3 70B");
    expect(displayName({ id: "mistral-large-2411", name: "mistral-large-2411" })).toBeUndefined();
    expect(displayName({ id: "qwen2.5-coder-32b" })).toBeUndefined();
  });

  it("takes an endpoint's name as untrusted: no controls or bidi marks, one line, cut at 80, never another model's id", () => {
    // A right-to-left override that would draw "Opus" as the reverse of what it is.
    expect(displayName({ id: "m1", name: "Claude \u202eOpus\u202c 4.8\u200b\n\tfast" })).toBe("Claude Opus 4.8 fast");
    const long = displayName({ id: "m2", name: "A".repeat(200) })!;
    expect(long.length).toBe(NAME_MAX);
    expect(long.endsWith("…")).toBe(true);
    expect(displayName({ id: "cheap", name: "gpt-5" }, new Set(["cheap", "gpt-5"]))).toBeUndefined();
    expect(displayName({ id: "m3", name: "\u202e\u200f" })).toBeUndefined();
    expect(namedModels([{ id: "b", name: "a" }, { id: "a" }])).toEqual([{ id: "a" }, { id: "b" }]);
  });
});

describe("a tool result with pictures, for a chat-completions model", () => {
  it("follows the tool message with a user message carrying the picture", () => {
    const msgs = toChatMessages({
      system: "",
      messages: [
        { role: "assistant", content: [{ type: "tool_use", id: "c1", name: "browser.look", input: {} }] },
        { role: "user", content: [{ type: "tool_result", toolUseId: "c1", content: "The tab as it is now.", images: [{ mediaType: "image/jpeg", data: "AAAA" }] }] },
      ],
      tools: [],
    } as never);
    const tool = msgs.find((m) => m.role === "tool");
    expect(tool).toMatchObject({ tool_call_id: "c1", content: "The tab as it is now." });
    const after = msgs[msgs.indexOf(tool!) + 1] as { role: string; content: unknown[] };
    expect(after.role).toBe("user");
    expect(after.content).toEqual([
      { type: "text", text: "The picture that came with the last tool result:" },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } },
    ]);
  });
});
