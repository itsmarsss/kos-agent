import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { GenerateDelta } from "../types.js";
import { AnthropicProvider } from "./anthropic.js";

/** A stand-in for the Messages API: the events of one streamed answer, held open where the script says. */
let server: Server | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  server?.closeAllConnections();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = undefined;
});

const start = { type: "message_start", message: { id: "m1", type: "message", role: "assistant", model: "claude-x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 7, output_tokens: 1 } } };
const block = (index: number, content_block: unknown, deltas: unknown[]): unknown[] => [
  { type: "content_block_start", index, content_block },
  ...deltas.map((delta) => ({ type: "content_block_delta", index, delta })),
  { type: "content_block_stop", index },
];

async function serving(events: unknown[], finish: boolean): Promise<Record<string, unknown>[]> {
  const bodies: Record<string, unknown>[] = [];
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += String(d)));
    req.on("end", () => {
      bodies.push(JSON.parse(body) as Record<string, unknown>);
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const e of events) res.write(`event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`);
      if (finish) res.end();
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  vi.stubEnv("ANTHROPIC_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  return bodies;
}

const req = { messages: [{ role: "user" as const, content: [{ type: "text" as const, text: "a story" }] }] };

describe("a watched turn on the Anthropic API", () => {
  it("tells its words and its thinking as they arrive, then the whole message, thinking kept to echo back", async () => {
    const bodies = await serving(
      [
        start,
        ...block(0, { type: "thinking", thinking: "", signature: "" }, [{ type: "thinking_delta", thinking: "A story." }, { type: "signature_delta", signature: "sig" }]),
        ...block(1, { type: "text", text: "" }, [{ type: "text_delta", text: "Once upon" }, { type: "text_delta", text: " a time" }]),
        ...block(2, { type: "tool_use", id: "t1", name: "files_read", input: {} }, [{ type: "input_json_delta", partial_json: '{"path":' }, { type: "input_json_delta", partial_json: '"a.md"}' }]),
        { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 9 } },
        { type: "message_stop" },
      ],
      true,
    );
    const told: GenerateDelta[] = [];
    const answer = await new AnthropicProvider().generate({ ...req, onDelta: (d) => void told.push(d) }, { model: "claude-x" }, "k");
    expect(told).toEqual([{ kind: "reasoning", text: "A story." }, { kind: "text", text: "Once upon" }, { kind: "text", text: " a time" }]);
    expect(bodies[0]!["stream"]).toBe(true);
    expect(answer).toMatchObject({
      content: [
        { type: "thinking", raw: { thinking: "A story.", signature: "sig" } },
        { type: "text", text: "Once upon a time" },
        { type: "tool_use", id: "t1", name: "files_read", input: { path: "a.md" } },
      ],
      stopReason: "tool_use",
      usage: { inputTokens: 7, outputTokens: 9 },
    });
  });

  it("ends when the turn is stopped in mid answer", async () => {
    await serving([start, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Once" } }], false);
    const stop = new AbortController();
    await expect(new AnthropicProvider().generate({ ...req, signal: stop.signal, onDelta: () => stop.abort() }, { model: "claude-x" }, "k")).rejects.toThrow();
  });

  it("reads what the cache spared and a refusal from the streamed message, as from a whole one", async () => {
    const cached = { ...start, message: { ...start.message, usage: { input_tokens: 7, output_tokens: 1, cache_read_input_tokens: 900, cache_creation_input_tokens: 40 } } };
    await serving([cached, ...block(0, { type: "text", text: "" }, [{ type: "text_delta", text: "No." }]), { type: "message_delta", delta: { stop_reason: "refusal", stop_sequence: null }, usage: { output_tokens: 3 } }, { type: "message_stop" }], true);
    const answer = await new AnthropicProvider().generate({ ...req, onDelta: () => undefined }, { model: "claude-x" }, "k");
    expect(answer).toMatchObject({ stopReason: "refusal", usage: { inputTokens: 947, outputTokens: 3, cacheReadTokens: 900, cacheWriteTokens: 40 } });
  });

  it("fails with the provider's own words when it is overloaded in mid stream", async () => {
    await serving([start, ...block(0, { type: "thinking", thinking: "", signature: "" }, [{ type: "thinking_delta", thinking: "Hm" }]), { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }], true);
    await expect(new AnthropicProvider().generate({ ...req, onDelta: () => undefined }, { model: "claude-x" }, "k")).rejects.toThrow(/overloaded/i);
  });

  it("takes a whole answer from a gateway that cannot stream, and asks it plainly from then on", async () => {
    const bodies: Record<string, unknown>[] = [];
    server = createServer((r, res) => {
      let body = "";
      r.on("data", (d) => (body += String(d)));
      r.on("end", () => {
        bodies.push(JSON.parse(body) as Record<string, unknown>);
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...start.message, content: [{ type: "text", text: "Whole." }], stop_reason: "end_turn" }));
      });
    });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    vi.stubEnv("ANTHROPIC_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const provider = new AnthropicProvider();
    for (let i = 0; i < 2; i++) expect((await provider.generate({ ...req, onDelta: () => undefined }, { model: "claude-x" }, "k")).content).toEqual([{ type: "text", text: "Whole." }]);
    expect(bodies.map((b) => b["stream"] === true)).toEqual([true, false, false]);
  });
});
