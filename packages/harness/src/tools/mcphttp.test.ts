import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";

import { turnStop } from "../kernel/caller.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { callTool, inCall, patientFetch, retryAfterMs, Stopped, TooManyRequests, whyNot } from "./mcphttp.js";

describe("Retry-After", () => {
  const now = Date.parse("Sat, 26 Dec 2026 12:00:00 GMT");
  it("reads seconds and dates, and nothing else as a time", () => {
    expect(retryAfterMs("12", now)).toBe(12_000);
    expect(retryAfterMs("Sat, 26 Dec 2026 12:00:20 GMT", now)).toBe(20_000);
    expect(retryAfterMs("Sat, 26 Dec 2026 11:00:00 GMT", now)).toBe(0);
    // Digits without end are a long wait, not one that never ends.
    expect(new TooManyRequests("mail", retryAfterMs("9".repeat(400), now)).message).toBe("mail takes no more requests now (HTTP 429). Try again in more than a day.");
    for (const odd of [null, "", "soon", "-5", "1.5"]) expect(retryAfterMs(odd, now), String(odd)).toBeUndefined();
  });
});

describe("why a server is not connected", () => {
  it("says which program a command wants when it is not here", () => {
    const missing = (path: string): string => whyNot(Object.assign(new Error(`spawn ${path} ENOENT`), { code: "ENOENT", syscall: `spawn ${path}`, path }), false);
    expect(["npx", "uvx", "made-up", "constructor"].map(missing)).toEqual(["Node is not installed here", "uv is not installed here", "made-up not found", "constructor not found"]);
  });

  it("says it in KOS's words where it can be named, and never by the protocol's number", () => {
    const refused = Object.assign(new Error("spawn /made/up EACCES"), { code: "EACCES", syscall: "spawn /made/up", path: "/made/up" });
    const errors = [new Stopped(), new Stopped(1), new McpError(ErrorCode.ConnectionClosed, "Connection closed"), new McpError(ErrorCode.RequestTimeout, "Request timed out"), refused, new McpError(-32000, "no account here"), new McpError(-32601, "Method not found")];
    expect(errors.map((err) => whyNot(err, false))).toEqual(["it stopped", "it stopped with code 1", "it closed the connection", "no answer", "/made/up may not be run", "no account here", "Method not found"]);
    // A server's own are for one line of a row: cut, and with nothing unseen in them.
    expect(whyNot(new McpError(-32000, `no\u202e account\n${"x".repeat(900)}`), false)).toBe(`no account ${"x".repeat(289)}…`);
  });
});

describe("a request turned away with 429", () => {
  const open: Server[] = [];
  afterEach(() => {
    for (const server of open.splice(0)) {
      server.closeAllConnections();
      server.close();
    }
  });

  /** An MCP server that turns away the first `turns` tool calls with these headers; what it was sent, in order. */
  async function busy(turns: number, headers: Record<string, string>): Promise<{ client: Client; calls: { body: string; at: number }[] }> {
    const calls: { body: string; at: number }[] = [];
    const server = createServer((req, res) => {
      let text = "";
      req.on("data", (d) => (text += String(d)));
      req.on("end", () => {
        if (req.method !== "POST") return void res.writeHead(405).end();
        const message = JSON.parse(text) as { id?: number; method: string };
        const answer = (result: unknown): void => void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
        if (message.method === "initialize") return answer({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "s", version: "1" } });
        if (message.method !== "tools/call") return void res.writeHead(202).end();
        calls.push({ body: text, at: Date.now() });
        if (calls.length <= turns) return void res.writeHead(429, headers).end("slow down");
        answer({ content: [{ type: "text", text: "sent" }] });
      });
    });
    open.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const client = new Client({ name: "t", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as { port: number }).port}/`), { fetch: patientFetch("mail") }));
    return { client, calls };
  }
  const call = (client: Client): Promise<unknown> => callTool(client, { name: "send", arguments: { to: "x" } });

  it("is sent once more, the same, after the time named", async () => {
    const { client, calls } = await busy(1, { "retry-after": "1" });
    expect(await call(client)).toMatchObject({ content: [{ text: "sent" }] });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toBe(calls[0]!.body);
    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(950);
  });

  it("is not sent a third time, nor again after a long wait or none named: the error says how long", async () => {
    const twice = await busy(2, { "retry-after": "0" });
    await expect(call(twice.client)).rejects.toThrow(/mail takes no more requests now \(HTTP 429\)\. Try again in 1 s\./);
    expect(twice.calls).toHaveLength(2);
    const long = await busy(1, { "retry-after": "45" });
    await expect(call(long.client)).rejects.toThrow(/Try again in 45 s/);
    expect(long.calls).toHaveLength(1);
    const silent = await busy(1, {});
    await expect(call(silent.client)).rejects.toThrow(/does not say for how long/);
    expect(silent.calls).toHaveLength(1);
  });

  it("is not waited for past the call's own time", async () => {
    const { client, calls } = await busy(1, { "retry-after": "5" });
    const began = Date.now();
    await expect(inCall((options) => client.callTool({ name: "send", arguments: {} }, undefined, options), 2000)).rejects.toThrow(/Try again in 5 s/);
    expect(Date.now() - began).toBeLessThan(1500);
    expect(calls).toHaveLength(1);
  });

  it("is never sent again once the turn is stopped", async () => {
    const { client, calls } = await busy(1, { "retry-after": "1" });
    const stop = new AbortController();
    const under = turnStop.run(stop.signal, () => call(client));
    setTimeout(() => stop.abort(new Error("stopped")), 150);
    await expect(under).rejects.toThrow(/stopped/);
    await new Promise((r) => setTimeout(r, 1200));
    expect(calls).toHaveLength(1);
  });

  it("tells a server's wait as a number for Settings to show", () => {
    expect(new TooManyRequests("mail", 90_000).message).toContain("90 s");
    expect(new TooManyRequests("mail", 600_000).message).toContain("10 min");
  });
});
