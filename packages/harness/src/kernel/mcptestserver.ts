import { createServer, type IncomingMessage, type Server } from "node:http";

export interface TestTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export interface MailServer {
  url: string;
  port: number;
  /** The token header of each request, as it came. */
  seen: (string | undefined)[];
  wants: { header?: string; value: string };
  /** What it lists, read at each `tools/list`. */
  tools: TestTool[];
  /** Answers `initialize` with a JSON-RPC error that says back the header it was sent. */
  echoes: boolean;
  close: () => Promise<void>;
}

/** For tests: a small MCP server over HTTP that wants `authorization` (or `header`), and keeps what it was sent. */
export async function mailServer(wants: { header?: string; value: string }): Promise<MailServer> {
  const read = async (req: IncomingMessage): Promise<string> => {
    let text = "";
    for await (const chunk of req) text += String(chunk);
    return text;
  };
  const mail: MailServer = {
    url: "",
    port: 0,
    seen: [],
    wants,
    tools: ["search_mail", "send_mail"].map((name) => ({ name, inputSchema: { type: "object" } })),
    echoes: false,
    close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(() => resolve()))),
  };
  const server: Server = createServer((req, res) => {
    void read(req).then((text) => {
      const got = req.headers[wants.header ?? "authorization"] as string | undefined;
      mail.seen.push(got);
      // It says back what it was sent, as a careless server does.
      if (got !== wants.value) return void res.writeHead(401).end(`bad token: ${got}`);
      if (req.method !== "POST") return void res.writeHead(405).end();
      const message = JSON.parse(text) as { id?: number; method: string };
      const answer = (said: Record<string, unknown>): void => void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...said }));
      if (message.method === "initialize" && mail.echoes) return answer({ error: { code: -32000, message: `no account for ${got}` } });
      if (message.method === "initialize") return answer({ result: { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "mail", version: "1" } } });
      if (message.method === "tools/list") return answer({ result: { tools: mail.tools } });
      res.writeHead(202).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  mail.port = (server.address() as { port: number }).port;
  mail.url = `http://127.0.0.1:${mail.port}/mcp`;
  return mail;
}
