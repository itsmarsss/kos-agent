import { describe, expect, it } from "vitest";

import { CdpClient, type CdpSocket } from "./cdp.js";

/**
 * Commands get ids and their replies find them; events reach every listener
 * with their session; a hang-up fails what is waiting and says so once.
 */

class FakeSocket implements CdpSocket {
  sent: Record<string, unknown>[] = [];
  open = true;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(): void {
    this.open = false;
  }
  reply(id: number, result: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify({ id, result }) });
  }
  fail(id: number, message: string): void {
    this.onmessage?.({ data: JSON.stringify({ id, error: { code: -1, message } }) });
  }
  event(method: string, params: Record<string, unknown>, sessionId?: string): void {
    this.onmessage?.({ data: JSON.stringify({ method, params, ...(sessionId ? { sessionId } : {}) }) });
  }
}

function attached(): { client: CdpClient; socket: FakeSocket; closed: () => number } {
  const socket = new FakeSocket();
  const client = new CdpClient();
  let closes = 0;
  client.attach(socket, () => closes++);
  return { client, socket, closed: () => closes };
}

describe("the CDP client", () => {
  it("numbers commands, matches replies, and carries a tab's session", async () => {
    const d = attached();
    const p1 = d.client.send("Target.getTargets");
    const p2 = d.client.send("Page.startScreencast", { format: "jpeg" }, "S1");
    expect(d.socket.sent).toEqual([
      { id: 1, method: "Target.getTargets", params: {} },
      { id: 2, method: "Page.startScreencast", params: { format: "jpeg" }, sessionId: "S1" },
    ]);
    d.socket.reply(2, {});
    d.socket.reply(1, { targetInfos: [] });
    expect(await p1).toEqual({ targetInfos: [] });
    expect(await p2).toEqual({});
  });

  it("rejects a command the browser refuses, and times nothing else out", async () => {
    const d = attached();
    const p = d.client.send("Nope.nope");
    d.socket.fail(1, "'Nope.nope' wasn't found");
    await expect(p).rejects.toThrow(/wasn't found/);
  });

  it("hands events on with their session, and tells once when the browser hangs up", async () => {
    const d = attached();
    const seen: unknown[] = [];
    d.client.on((e) => seen.push(e));
    d.socket.event("Target.targetCreated", { targetInfo: { targetId: "T1" } });
    d.socket.event("Page.screencastFrame", { data: "AAAA" }, "S1");
    expect(seen).toEqual([
      { method: "Target.targetCreated", params: { targetInfo: { targetId: "T1" } } },
      { method: "Page.screencastFrame", params: { data: "AAAA" }, sessionId: "S1" },
    ]);
    const waiting = d.client.send("Target.getTargets");
    d.socket.onclose?.();
    await expect(waiting).rejects.toThrow(/hung up/);
    expect(d.closed()).toBe(1);
    expect(d.client.open).toBe(false);
    await expect(d.client.send("Target.getTargets")).rejects.toThrow(/not connected/);
  });

  it("speaks over one open line at a time, and takes another once that one has gone", () => {
    const d = attached();
    expect(() => d.client.attach(new FakeSocket(), () => undefined)).toThrow(/already connected/);
    d.socket.onclose?.();
    const gone = new FakeSocket();
    gone.close();
    expect(() => d.client.attach(gone, () => undefined)).toThrow(/hung up/);
    d.client.attach(new FakeSocket(), () => undefined);
    expect(d.client.open).toBe(true);
  });
});
