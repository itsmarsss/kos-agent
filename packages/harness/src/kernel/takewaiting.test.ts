import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Inference } from "../agent/loop.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Kernel } from "./kernel.js";
import { handleApiRequest } from "./server.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const b64 = (text: string): string => Buffer.from(text).toString("base64");

/** `POST /api/pending/take`: a waiting message back in the owner's box. */
describe("a waiting message taken back", () => {
  let root: string;
  let kernel: Kernel;
  let chat: string;
  let release: (() => void)[];
  let asked: string[];

  const inference: Inference = {
    generate: async (_task, req) => {
      asked.push(JSON.stringify(req.messages.at(-1)));
      await new Promise<void>((resolve) => release.push(resolve));
      return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 }, model: "stub" };
    },
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-take-"));
    release = [];
    asked = [];
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference, chrome: { exists: () => false } });
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Mine" }).id;
  });

  afterEach(() => {
    release.forEach((go) => go());
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  const post = (path: string, body: Record<string, unknown>) => handleApiRequest(kernel, { method: "POST", path, body });
  const send = (text: string, more: Record<string, unknown> = {}) => post("/api/message", { sessionId: chat, text, ...more });
  const take = (id: number, conversationId = chat) => post("/api/pending/take", { id, conversationId });
  const waits = (n = 1) => expect.poll(() => kernel.pending.forConversation(chat).length).toBe(n);
  const row = () => kernel.pending.forConversation(chat)[0]!;
  const said = () => kernel.sessions.get(chat).filter((m) => m.role === "user").flatMap((m) => m.content.flatMap((c) => (c.type === "text" ? [c.text] : [])));
  /** A turn at work, for the next to wait behind. */
  const underway = async () => {
    const first = send("first");
    await expect.poll(() => asked.length).toBe(1);
    return async () => {
      release.splice(0).forEach((go) => go());
      await first;
    };
  };

  it("gives the words back as they stand, runs nothing, and leaves the chat free to be said again in", async () => {
    const end = await underway();
    const second = send("second", { mid: "bbbbbbbb-0002" });
    await waits();
    const mid = row().flags!.mid!;
    expect(await take(row().id)).toEqual({ status: 200, body: { text: "second", attachments: [], pending: [] } });
    expect((await second).body).toMatchObject({ dropped: true });
    expect(kernel.sent.get(mid)?.standing).toBe("dropped");
    await end();
    expect(said()).toEqual(["first"]);
    expect(asked).toHaveLength(1);
    const again = post("/api/conversations/rewind", { sessionId: chat, index: 0, text: "first, again" });
    await expect.poll(() => asked.length).toBe(2);
    release.splice(0).forEach((go) => go());
    expect((await again).status).toBe(200);
  });

  it("holds nothing back from the chat in the same breath: it can be cut with the message gone", async () => {
    const end = await underway();
    void send("second");
    await waits();
    await take(row().id);
    const unread = (kernel as unknown as { unread: Map<string, unknown> }).unread;
    expect(unread.has(chat)).toBe(false);
    await end();
  });

  it("gives files back as they were sent, each its own, not what a model takes of them", async () => {
    const end = await underway();
    const files = [
      { name: "a.pdf", mediaType: "application/pdf", data: b64("%PDF-1.4 not one that reads") },
      { name: "image.png", mediaType: "image/png", data: PNG },
      { name: "image.png", mediaType: "image/png", data: b64("another of that name") },
      { name: "list.txt", mediaType: "text/plain", data: b64("milk") },
    ];
    void send("", { attachments: files, voice: true, duringSession: true });
    await waits();
    expect(row().attachments[0]!.mediaType).toBe("text/plain");
    expect((await take(row().id)).body).toEqual({ text: "", attachments: files, heard: { duringSession: true }, pending: [] });
    await end();
    expect(asked).toHaveLength(1);
  });

  it("leaves it waiting when a file is gone, or all of it is past what a send may carry", async () => {
    const end = await underway();
    void send("read it", { attachments: [{ name: "a.pdf", mediaType: "application/pdf", data: b64("%PDF-1.4 no") }] });
    await waits();
    const { id } = row();
    expect(() => kernel.takeWaiting(chat, id, 20)).toThrow("too big");
    rmSync(join(root, row().attachments[0]!.path!));
    expect(await take(id)).toMatchObject({ status: 409, body: { error: expect.stringContaining("still waits") } });
    await waits();
    const over = end();
    await expect.poll(() => asked.length).toBe(2);
    release.splice(0).forEach((go) => go());
    await over;
    await expect.poll(said).toContain("read it");
  });

  it("refuses one that began, one of another chat, and one that is not the owner's own words alone", async () => {
    const end = await underway();
    void send("second");
    await waits();
    const { id } = row();
    const other = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Other" }).id;
    expect(await take(id, other)).toMatchObject({ status: 409 });
    await waits();
    const flags = { owner: true };
    const from = { kind: "chat" as const, id: other, name: "Other" };
    const rows = [
      kernel.pending.add(chat, "a guest's", [], { via: "discord", from: { kind: "guest", id: "1", name: "Al" } }, { guest: { id: "1", name: "Al" } }),
      kernel.pending.add(chat, "a chat's", [], { via: "dispatch", from }, { from }),
      kernel.pending.add(chat, "an ask", [], undefined, { ...flags, tainted: [{ kind: "artifact", where: "q3" }] }),
      kernel.pending.add(chat, "about a page", [], undefined, { ...flags, quote: { text: "x", from: "https://a.test" } }),
    ];
    for (const r of rows) expect(await take(r)).toMatchObject({ status: 409, body: { error: expect.stringContaining("your own words") } });
    const view = (await handleApiRequest(kernel, { method: "GET", path: `/api/conversations/${chat}` })).body as { pending: { own?: true }[] };
    expect(view.pending.map((p) => p.own)).toEqual([true, undefined, undefined, undefined, undefined]);
    rows.forEach((r) => kernel.pending.remove(r));
    const over = end();
    await expect.poll(() => asked.length).toBe(2);
    expect(await take(id)).toEqual({ status: 409, body: { error: "that message has already started running" } });
    release.splice(0).forEach((go) => go());
    await over;
  });
});
