import type { Readable, Writable } from "node:stream";

import type { CdpSocket } from "./cdp.js";

/** Chrome ends every message on its DevTools pipe with a zero byte, and wants the same of KOS. */
const END = 0;
/** The id of KOS's first question, below any a client uses. */
const HELLO_ID = 0;

/**
 * The line to a Chrome started with --remote-debugging-pipe: its commands
 * down one end, its answers up the other, both handed to that process alone
 * as it was started. Closing it closes Chrome.
 */
export class ChromePipe implements CdpSocket {
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  private up = true;
  /** The parts of a message still arriving. */
  private parts: Buffer[] = [];

  constructor(
    private readonly commands: Writable,
    private readonly answersFrom: Readable,
  ) {
    answersFrom.on("data", (chunk: Buffer) => this.receive(chunk));
    for (const end of [commands, answersFrom]) {
      end.on("error", () => this.drop());
      end.on("close", () => this.drop());
    }
    answersFrom.on("end", () => this.drop());
  }

  get open(): boolean {
    return this.up;
  }

  send(data: string): void {
    if (this.up) this.commands.write(`${data}\0`);
  }

  close(): void {
    this.onclose = null;
    this.drop();
  }

  /** Whether the Chrome at the other end answers, once it does or has gone. */
  answers(): Promise<boolean> {
    return new Promise((resolve) => {
      const settle = (up: boolean): void => {
        this.onmessage = null;
        this.onclose = null;
        resolve(up);
      };
      this.onmessage = () => settle(true);
      this.onclose = () => settle(false);
      this.send(JSON.stringify({ id: HELLO_ID, method: "Browser.getVersion" }));
    });
  }

  private receive(chunk: Buffer): void {
    let from = 0;
    for (let at = chunk.indexOf(END); at >= 0; at = chunk.indexOf(END, from)) {
      const message = Buffer.concat([...this.parts, chunk.subarray(from, at)]).toString("utf8");
      this.parts = [];
      from = at + 1;
      this.onmessage?.({ data: message });
    }
    if (from < chunk.length) this.parts.push(chunk.subarray(from));
  }

  private drop(): void {
    if (!this.up) return;
    this.up = false;
    this.parts = [];
    this.commands.destroy();
    this.answersFrom.destroy();
    this.onclose?.();
  }
}
