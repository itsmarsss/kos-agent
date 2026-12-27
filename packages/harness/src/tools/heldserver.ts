import { StdioClientTransport, type StdioServerParameters } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";

import { Refusals } from "../sandbox/refused.js";

/**
 * A server held by the sandbox, over stdio. One that ends before it has
 * answered anything fails with what it was refused, not "Connection
 * closed": its first request is answered with that, in its place.
 */
export class HeldServer extends StdioClientTransport {
  private readonly refusals: Refusals;
  private waiting: string | number | undefined;

  constructor(parameters: StdioServerParameters) {
    super({ ...parameters, stderr: "pipe" });
    this.refusals = new Refusals(parameters.cwd ?? process.cwd());
    this.stderr!.on("data", (chunk: Buffer) => this.refusals.hear(chunk));
  }

  override async start(): Promise<void> {
    const answered = this.onmessage;
    const closed = this.onclose;
    this.onmessage = (message) => {
      this.waiting = undefined;
      answered?.(message);
    };
    this.onclose = () => {
      const said = this.refusals.said();
      if (this.waiting !== undefined && said) answered?.({ jsonrpc: "2.0", id: this.waiting, error: { code: -32000, message: said } });
      closed?.();
    };
    await super.start();
  }

  override async send(message: JSONRPCMessage): Promise<void> {
    if ("method" in message && message.method === "initialize" && "id" in message) this.waiting = message.id;
    await super.send(message);
  }
}
