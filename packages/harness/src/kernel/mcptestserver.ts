import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export interface TestTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

/** How a tool call is answered instead of with its name: a JSON-RPC error's words, or an HTTP status and body. */
type Failure = { message: string } | { status: number; body: string };

export interface MailServer {
  url: string;
  port: number;
  /** The token header of each request, as it came. */
  seen: (string | undefined)[];
  /** Each method taken, in order; `tools/call` only when it was let through and done. */
  did: string[];
  /** How many tool calls it was sent, done or not. */
  asked: number;
  wants: { header?: string; value: string };
  /** What it lists, read at each `tools/list`. */
  tools: TestTool[];
  /** How many tools it lists at a time; all of them when not said. */
  page?: number;
  /** Answers `initialize` with a JSON-RPC error that says back the header it was sent. */
  echoes: boolean;
  /** Gives each client a session, and refuses a request of any it does not know (404). */
  sessions?: Set<string>;
  /** How it refuses a session it does not know, when not with a 404. */
  lost?: { status: number; body: string };
  /** Every request waits for this first. */
  held?: Promise<void>;
  fails?: Failure;
  /** Takes requests and never answers them. */
  silent: boolean;
  /** Awaited before a tool call is answered. */
  before?: () => Promise<void>;
  /** Tells every client listening that its tools changed; how many there were. */
  changed: () => number;
  close: () => Promise<void>;
  /** Up again at the port it had, its sessions forgotten. */
  open: () => Promise<void>;
}

/** For tests: a small MCP server over HTTP that wants `authorization` (or `header`), and keeps what it was sent. */
export async function mailServer(wants: { header?: string; value: string }): Promise<MailServer> {
  const read = async (req: IncomingMessage): Promise<string> => {
    let text = "";
    for await (const chunk of req) text += String(chunk);
    return text;
  };
  const listening = new Set<ServerResponse>();
  let server: Server;
  let given = 0;
  const answerTo = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const text = await read(req);
    const got = req.headers[wants.header ?? "authorization"] as string | undefined;
    mail.seen.push(got);
    await mail.held;
    if (mail.silent) return;
    // It says back what it was sent, as a careless server does.
    if (got !== wants.value) return void res.writeHead(401).end(`bad token: ${got}`);
    if (req.method === "GET" && mail.sessions) {
      listening.add(res);
      res.on("close", () => listening.delete(res));
      return void res.writeHead(200, { "content-type": "text/event-stream" }).flushHeaders();
    }
    if (req.method !== "POST") return void res.writeHead(405).end();
    const message = JSON.parse(text) as { id?: number; method: string; params?: { name?: string; cursor?: string } };
    const answer = (said: Record<string, unknown>, headers: Record<string, string> = {}): void => void res.writeHead(200, { "content-type": "application/json", ...headers }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...said }));
    if (message.method === "initialize") {
      mail.did.push("initialize");
      if (mail.echoes) return answer({ error: { code: -32000, message: `no account for ${got}` } });
      const session = `s${++given}`;
      mail.sessions?.add(session);
      return answer({ result: { protocolVersion: "2025-03-26", capabilities: { tools: { listChanged: true } }, serverInfo: { name: "mail", version: "1" } } }, mail.sessions ? { "mcp-session-id": session } : {});
    }
    if (message.method === "tools/call") mail.asked += 1;
    if (mail.sessions && !mail.sessions.has(String(req.headers["mcp-session-id"]))) return void res.writeHead(mail.lost?.status ?? 404).end(mail.lost?.body ?? "Session not found");
    if (message.method === "tools/call") {
      await mail.before?.();
      const fails = mail.fails;
      if (fails && "status" in fails) return void res.writeHead(fails.status).end(fails.body);
      mail.did.push("tools/call");
      return answer(fails ? { error: { code: -32000, message: fails.message } } : { result: { content: [{ type: "text", text: `did ${message.params?.name}` }] } });
    }
    if (message.method === "ping") return answer({ result: {} });
    if (message.method === "tools/list") {
      mail.did.push("tools/list");
      const from = Number(message.params?.cursor ?? 0);
      const to = from + (mail.page ?? mail.tools.length);
      return answer({ result: { tools: mail.tools.slice(from, to), ...(to < mail.tools.length ? { nextCursor: String(to) } : {}) } });
    }
    res.writeHead(202).end();
  };
  const open = async (port: number): Promise<void> => {
    server = createServer((req, res) => void answerTo(req, res));
    await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
    mail.port = (server.address() as { port: number }).port;
    mail.url = `http://127.0.0.1:${mail.port}/mcp`;
  };
  const mail: MailServer = {
    url: "",
    port: 0,
    seen: [],
    did: [],
    asked: 0,
    wants,
    tools: ["search_mail", "send_mail"].map((name) => ({ name, inputSchema: { type: "object" } })),
    echoes: false,
    silent: false,
    changed: () => {
      for (const res of listening) res.write(`data: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" })}\n\n`);
      return listening.size;
    },
    close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(() => resolve()))),
    open: async () => {
      mail.sessions?.clear();
      await open(mail.port);
    },
  };
  await open(0);
  return mail;
}

/** For tests: once each server is up, or KOS has said why it is not. */
export async function settled(module: { status(): Record<string, { connected: boolean; error?: string }> }): Promise<void> {
  for (const until = Date.now() + 10_000; Object.values(module.status()).some((s) => !s.connected && s.error === undefined); await new Promise((r) => setTimeout(r, 5))) {
    if (Date.now() > until) throw new Error("a server is still starting");
  }
}
