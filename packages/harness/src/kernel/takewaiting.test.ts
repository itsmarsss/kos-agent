import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Kernel, orchestratorId } from "./kernel.js";
import { printOf } from "./sent.js";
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
  const drop = (id: number, conversationId = chat) => post("/api/pending/drop", { id, conversationId });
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

  it("gives back what the owner quoted, which goes with the words wherever they are sent", async () => {
    const quote = { text: "basil, 2 euros", from: "https://shop.test/a" };
    const end = await underway();
    void send("is it dear", { quote: { ...quote, log: true } });
    await waits();
    expect((await take(row().id)).body).toEqual({ text: "is it dear", attachments: [], quote, pending: [] });
    await end();
    const { slug } = kernel.standUpProject({ name: "Bakery", type: "project" });
    for (const sessionId of [chat, `project:${slug}`, orchestratorId(kernel.profile.ownerId)]) {
      const n = asked.length;
      const over = send("is it dear", { sessionId, quote });
      await expect.poll(() => asked.length).toBe(n + 1);
      expect(asked.at(-1)).toContain("basil, 2 euros");
      release.splice(0).forEach((go) => go());
      await over;
      expect(kernel.chatTaint(sessionId)).toMatchObject([{ where: "shop.test" }]);
    }
  });

  it("drops the owner's own, its files and quote with it, and nothing of it runs", async () => {
    const end = await underway();
    const second = send("second", { mid: "bbbbbbbb-0004", quote: { text: "x", from: "https://a.test" }, attachments: [{ name: "a.pdf", mediaType: "application/pdf", data: b64("%PDF-1.4 no") }] });
    await waits();
    const mid = row().flags!.mid!;
    // Dropped whatever became of its file.
    rmSync(join(root, row().attachments[0]!.path!));
    expect(await drop(row().id)).toEqual({ status: 200, body: { pending: [] } });
    expect(kernel.sent.get(mid)?.standing).toBe("dropped");
    await end();
    expect((await second).body).toMatchObject({ dropped: true });
    expect(asked).toHaveLength(1);
  });

  it("drops another chat's, whose asker is told, and holds nothing back from the chat", async () => {
    const end = await underway();
    const passed = kernel.handleMessage("look round", { sessionId: chat, userId: kernel.profile.ownerId, from: { kind: "chat", id: "other", name: "Other" } });
    await waits();
    expect(await drop(row().id)).toEqual({ status: 200, body: { pending: [] } });
    expect((kernel as unknown as { unread: Map<string, unknown> }).unread.has(chat)).toBe(false);
    await end();
    expect(await passed).toMatchObject({ dropped: true });
    expect(asked).toHaveLength(1);
  });

  it("keeps KOS's own line after a decision, which nobody takes or drops", async () => {
    const end = await underway();
    const ask = kernel.approvals.enqueue({ tool: "files.rm", args: { path: "a.md" }, riskTier: "risky", conversationId: chat });
    const decided = kernel.deny(ask.id, undefined, { surface: "dashboard" });
    await waits();
    const { id } = row();
    for (const how of [take, drop]) expect(await how(id)).toMatchObject({ status: 409, body: { error: expect.stringContaining("your decision") } });
    const view = (await handleApiRequest(kernel, { method: "GET", path: `/api/conversations/${chat}` })).body as { pending: object[] };
    expect(view.pending).toMatchObject([{ id, kos: true }]);
    expect(view.pending[0]).not.toHaveProperty("own");
    const over = end();
    await expect.poll(() => asked.length).toBe(2);
    release.splice(0).forEach((go) => go());
    await over;
    await decided;
    expect(asked[1]).toContain(`#${ask.id}`);
  });

  it("masks a secret in where a quote came from, and tells two quotes apart under one id", async () => {
    kernel.secrets.set("reset_token", "tok-9f8e7d6c5b4a");
    const end = await underway();
    const quote = { text: "basil", from: "https://shop.test/r?t=tok-9f8e7d6c5b4a" };
    const second = send("second", { mid: "bbbbbbbb-0005", quote });
    await waits();
    expect(JSON.stringify(row().flags!.quote)).not.toContain("tok-9f8e7d6c5b4a");
    const claim = vi.spyOn(kernel.sent, "claim");
    for (const q of [quote, { ...quote, text: "sage" }, undefined]) expect((await send("second", { mid: "bbbbbbbb-0005", quote: q })).body).toMatchObject({ repeat: {} });
    expect(claim.mock.calls.map(([, as]) => as.print)).toEqual([printOf("second", undefined, quote), printOf("second", undefined, { ...quote, text: "sage" }), printOf("second")]);
    expect(new Set(claim.mock.calls.map(([, as]) => as.print)).size).toBe(3);
    await drop(row().id);
    await end();
    await second;
  });

  it("runs no command that was taken back on its way", async () => {
    const mid = "mac:1:cccccccc-0003";
    expect(kernel.takeBack(chat, mid)).toEqual({ taken: true });
    const mode = kernel.modes.of(chat);
    const ask = kernel.approvals.enqueue({ tool: "files.rm", args: {}, riskTier: "risky", conversationId: chat });
    for (const text of ["/mode auto", `/approve ${ask.id}`]) expect(await kernel.handleChannelTurn({ text, userId: kernel.profile.ownerId, channel: "mac", conversationId: chat, mid })).toMatchObject({ dropped: true });
    expect([kernel.approvals.get(ask.id)!.status, kernel.modes.of(chat)]).toEqual(["pending", mode]);
  });

  it("leaves it waiting when a file is gone, or all of it is past what a send may carry", async () => {
    const end = await underway();
    void send("read it", { attachments: [{ name: "a.pdf", mediaType: "application/pdf", data: b64("%PDF-1.4 no") }] });
    await waits();
    const { id } = row();
    const path = join(root, row().attachments[0]!.path!);
    writeFileSync(path, "%PDF-1.4 ye");
    expect(await take(id)).toMatchObject({ status: 409, body: { error: expect.stringContaining("was changed") } });
    // Sized before it is read.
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
      kernel.pending.add(chat, "about the log", [], undefined, { ...flags, quote: { text: "x", from: "the log", log: true } }),
    ];
    for (const r of rows) expect(await take(r)).toMatchObject({ status: 409, body: { error: expect.stringContaining("your own words") } });
    const view = (await handleApiRequest(kernel, { method: "GET", path: `/api/conversations/${chat}` })).body as { pending: { own?: true; quote?: unknown }[] };
    expect(view.pending.map((p) => p.own)).toEqual([true, undefined, undefined, undefined, undefined]);
    // How one was said, and about what, is told of the owner's own alone.
    expect(view.pending.some((p) => p.quote !== undefined)).toBe(false);
    const heard = kernel.pending.add(chat, "a heard one", [], undefined, { owner: true, spoken: true, duringSession: true, quote: { text: "x", from: "a page" } });
    const { pending } = (await handleApiRequest(kernel, { method: "GET", path: `/api/conversations/${chat}` })).body as { pending: Record<string, unknown>[] };
    expect(pending.at(-1)).toMatchObject({ own: true, heard: { duringSession: true }, quote: { text: "x", from: "a page" } });
    await drop(heard);
    // What no box may hold can only be dropped.
    expect(await drop(rows[0]!, other)).toMatchObject({ status: 409 });
    for (const r of rows) expect((await drop(r)).status).toBe(200);
    expect(kernel.pending.forConversation(chat).map((p) => p.id)).toEqual([id]);
    const over = end();
    await expect.poll(() => asked.length).toBe(2);
    for (const how of [take, drop]) expect(await how(id)).toEqual({ status: 409, body: { error: "KOS already started on this." } });
    release.splice(0).forEach((go) => go());
    await over;
  });
});
