import { getDefaultEnvironment, StdioClientTransport, type StdioServerParameters } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { ChildProcess } from "node:child_process";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";

import { Refusals } from "../sandbox/refused.js";
import { walledEnv } from "../sandbox/walledenv.js";

/**
 * A server held by the sandbox, over stdio. One that ends before it has
 * answered anything fails with what it was refused, not "Connection
 * closed": its first request is answered with that, in its place.
 */
export class HeldServer extends StdioClientTransport {
  private readonly refusals: Refusals;
  private child: ChildProcess | undefined;
  private waiting: string | number | undefined;
  /** Why its sandbox could not be set up, once it ended for that: nothing of its own ran. */
  notRun: string | undefined;

  /** `release`: undoes what jailing it put in place, once it has ended. `why`: what is said of a refusal in place of its own words, for one whose word KOS does not pass on; why its sandbox could not be set up is KOS's. */
  constructor(parameters: StdioServerParameters, private readonly release?: () => unknown, private readonly why?: string) {
    // What the SDK adds is the host's own, and is the server's as well.
    super({ ...parameters, env: walledEnv({ ...getDefaultEnvironment(), ...parameters.env }), stderr: "pipe" });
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
      const code = this.child?.exitCode ?? null;
      const own = this.refusals.said(code);
      this.notRun = this.refusals.notRun(code);
      const said = this.notRun ?? (own && (this.why ?? own));
      if (this.waiting !== undefined && said) answered?.({ jsonrpc: "2.0", id: this.waiting, error: { code: -32000, message: said } });
      closed?.();
      this.release?.();
    };
    try {
      await super.start();
    } catch (err) {
      this.release?.();
      throw err;
    }
    this.child = this["_process"];
  }

  override async send(message: JSONRPCMessage): Promise<void> {
    if ("method" in message && message.method === "initialize" && "id" in message) this.waiting = message.id;
    await super.send(message);
  }
}
