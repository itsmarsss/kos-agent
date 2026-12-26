import type { IncomingMessage, ServerResponse } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

import type { Kernel } from "../kernel/kernel.js";
import type { Caller } from "../memory/callers.js";
import { callTool, logCall } from "./call.js";
import { TOOLS } from "./tools.js";

/**
 * KOS as an MCP server, for another program the owner gave a key and a
 * grant: streamable HTTP on the host's own listener, at /mcp.
 *
 * The key is the whole gate. It is a caller's (Settings, Other apps),
 * sent as a bearer, and it must carry a grant; the dashboard's token opens
 * nothing here, and nothing is concluded from the address a request comes
 * from (behind a proxy or a container's gateway it is not the client's).
 * A browser page is refused outright: a page has no business holding a key.
 * A host with no dashboard token serves nobody here: there the dashboard's
 * own routes are open to whatever reaches the listener, and a key could
 * not be held apart from the owner. Each key calls only so often a minute,
 * and every refusal at this door is logged.
 *
 * Stateless: each request gets a server and a transport of its own and a
 * plain JSON answer, so nothing is kept between calls and a revoked key or
 * a changed grant holds from the very next one.
 */

export const MCP_PATH = "/mcp";
/** The most a request may send: a job's words, never a file. */
export const MCP_BODY_MAX = 1024 * 1024;

/** A request's body as the listener read it: parsed, or why not. */
export type ReadBody = () => Promise<{ body: unknown } | { status: number; error: string }>;

function answer(res: ServerResponse, status: number, error: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify({ error }));
}

function bearerOf(req: IncomingMessage): string | undefined {
  const auth = req.headers.authorization;
  return auth?.startsWith("Bearer ") ? auth.slice(7).trim() : undefined;
}

/** The tools, bound to one caller for one request. */
function serverFor(kernel: Kernel, caller: Caller): McpServer {
  const server = new McpServer({ name: "kos", version: "1.0.0" });
  for (const tool of TOOLS) {
    server.registerTool(tool.name, { description: tool.description, inputSchema: z.object(tool.input), annotations: { readOnlyHint: tool.kind === "read" } }, async (input: Record<string, unknown>) => {
      const { result, isError } = await callTool(kernel, caller, tool, input);
      return { content: [{ type: "text" as const, text: JSON.stringify(result) }], isError };
    });
  }
  return server;
}

/** The audit's name for a request the endpoint's door refused, whoever sent it. */
export const REFUSED = "caller.refused";

/** Put a refusal on the record, while there is room for one (ledger.refusal). */
function logRefusal(kernel: Kernel, caller: Caller | undefined, why: string): void {
  const kept = kernel.callerLedger.refusal(caller?.id ?? null);
  if (kept === "drop") return;
  kernel.audit.record({ tool: REFUSED, args: {}, result: kept === "last" ? "more refusals, not logged one by one" : why, isError: true, riskTier: "safe", ...(caller ? { userId: `caller:${caller.name}` } : {}) });
}

/** The tool calls a body asks for: one message, or a batch of them. */
function callsIn(body: unknown): { name: string; args: unknown }[] {
  return (Array.isArray(body) ? body : [body]).flatMap((message: unknown) => {
    const m = message as { method?: unknown; params?: { name?: unknown; arguments?: unknown } } | null;
    return m && m.method === "tools/call" ? [{ name: typeof m.params?.name === "string" ? m.params.name : "", args: m.params?.arguments ?? {} }] : [];
  });
}

/**
 * Serve one request. `guarded` says whether this host has a dashboard
 * token set: without one, anything that reaches the listener can also
 * press the owner's buttons, so a caller could approve its own asks, and
 * the endpoint answers nobody.
 */
export async function serveMcp(kernel: Kernel, req: IncomingMessage, res: ServerResponse, host: { guarded: boolean; read: ReadBody }): Promise<void> {
  const bearer = bearerOf(req);
  const caller = bearer ? kernel.callers.authenticate(bearer) : undefined;
  // Every refusal is on the record, under the caller when the key is one's: a line and no body, and only so many a minute.
  const refuse = (status: number, error: string, headers: Record<string, string> = {}): void => {
    logRefusal(kernel, caller, `${status}: ${error}`);
    answer(res, status, error, headers);
  };
  if (!host.guarded) return refuse(503, "KOS answers over MCP only on a host with a dashboard token set (KOS_DASHBOARD_TOKEN): without one, a key here could not be kept apart from the owner");
  if (req.headers.origin !== undefined) return refuse(403, "KOS's MCP endpoint is for programs, not for a page in a browser");
  if (!caller) return refuse(401, "unauthorized", { "www-authenticate": "Bearer" });
  const grant = caller.grant;
  if (!grant) return refuse(403, "this key shares memory only: it holds no grant to use KOS over MCP");
  // No stream is held open and no session kept, so only a call is answered.
  if (req.method !== "POST") return refuse(405, "POST only", { allow: "POST" });
  const sent = await host.read();
  if ("error" in sent) return refuse(sent.status, sent.error);
  // A body may take its time: the key and its grant are read again now that it is here, and by each call (call.ts).
  if (!kernel.callers.get(caller.id)?.grant) return refuse(401, "unauthorized", { "www-authenticate": "Bearer" });
  // A batch is as many calls as it holds.
  const calls = callsIn(sent.body);
  if (!kernel.callerLedger.withinRate(caller.id, grant.perMinute, Math.max(1, calls.length))) return refuse(429, `more than ${grant.perMinute} calls a minute: wait and try again`, { "retry-after": "60" });
  // A call the server will refuse before any tool sees it (no such tool, input its schema refuses) is logged here: nothing else would.
  for (const call of calls) {
    const tool = TOOLS.find((t) => t.name === call.name);
    if (!tool) {
      logRefusal(kernel, caller, `unknown tool ${call.name.replace(/[^a-z0-9_.-]/gi, "?").slice(0, 60)}`);
      continue;
    }
    const parsed = z.object(tool.input).safeParse(call.args);
    if (!parsed.success && kernel.callerLedger.refusal(caller.id) !== "drop") logCall(kernel, caller, tool, {}, `refused: invalid input (${parsed.error.issues.map((issue) => issue.path.join(".") || "input").join(", ")})`, true);
  }

  const server = serverFor(kernel, caller);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, sent.body);
}
