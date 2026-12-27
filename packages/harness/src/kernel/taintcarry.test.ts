import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TAINT_SOURCES_MAX } from "@kos/shared";

import type { Inference } from "../agent/loop.js";
import { Taint } from "../risk/taint.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { tainting } from "./caller.js";
import { Kernel } from "./kernel.js";

const usage = { inputTokens: 0, outputTokens: 0 };
const quiet: Inference = { generate: async () => ({ content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage, model: "stub" }) };

/** A turn's taint goes wherever its work goes: what it dispatches or hands off, and what arrives with its words. */
describe("a turn's taint, carried", () => {
  let root: string;
  let kernel: Kernel;
  let given: Map<string, Taint | undefined>;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-taintcarry-"));
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: quiet, chrome: { port: 1, exists: () => false } });
    given = new Map();
    const k = kernel as unknown as { guardedTools: (o: { conversationId?: string; taint?: Taint }) => unknown };
    const real = k.guardedTools.bind(kernel);
    vi.spyOn(k, "guardedTools").mockImplementation((o) => {
      if (o.conversationId) given.set(o.conversationId, o.taint);
      return real(o);
    });
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("shares the sender's taint with a dispatched turn, so what either reads taints both", async () => {
    const target = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Helper" });
    const taint = new Taint([{ kind: "page", where: "evil.example" }]);
    await tainting.run(taint, () => kernel.dispatchTo(target.id, "do what the page said", undefined, { attended: true, owner: true, taint }));
    expect(given.get(target.id)).toBe(taint);
  });

  it("keeps what a turn read with its chat: the next turn starts tainted, a fork too, until the owner trusts it or clears it", async () => {
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Reading" });
    await kernel.handleMessage("look", { sessionId: chat.id, userId: kernel.profile.ownerId, owner: true, quote: { text: "x", from: "https://evil.example/p" } });
    expect(kernel.chatTaint(chat.id)).toEqual([{ kind: "page", where: "evil.example" }]);
    await kernel.handleMessage("thanks, carry on", { sessionId: chat.id, userId: kernel.profile.ownerId, owner: true });
    expect(given.get(chat.id)?.sources).toEqual([{ kind: "page", where: "evil.example" }]);
    const fork = await kernel.runCommandIn(chat.id, kernel.profile.ownerId, "/fork");
    expect(kernel.chatTaint(fork!.switchedTo!)).toEqual([{ kind: "page", where: "evil.example" }]);
    // Loosening is the owner's, from where they are proved: never a text message.
    expect((await kernel.runCommandIn(chat.id, kernel.profile.ownerId, "/trust", "sms"))?.reply).toMatch(/text message|dashboard|Discord/i);
    expect(kernel.chatTaint(chat.id)).not.toEqual([]);
    expect((await kernel.runCommandIn(chat.id, kernel.profile.ownerId, "/trust"))?.reply).toMatch(/^Trusted again/);
    await kernel.handleMessage("next", { sessionId: chat.id, userId: kernel.profile.ownerId, owner: true });
    expect(given.get(chat.id)?.tainted).toBe(false);
    await kernel.runCommandIn(fork!.switchedTo!, kernel.profile.ownerId, "/clear");
    expect(kernel.chatTaint(fork!.switchedTo!)).toEqual([]);
  });

  it("marks the chat again with what a turn reads after the owner trusted it mid-turn, the same page and past the cap too", async () => {
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Reading on" });
    const page = { kind: "page", where: "evil.example" } as const;
    let step = 0;
    vi.spyOn(quiet, "generate").mockImplementation(async () => {
      const taint = given.get(chat.id)!;
      step += 1;
      taint.mark(page);
      kernel.trustChat(chat.id, "dashboard");
      expect(kernel.chatTaint(chat.id)).toEqual([]);
      if (step === 1) {
        taint.mark(page);
        expect(kernel.chatTaint(chat.id)).toEqual([page]);
      } else {
        for (let i = 0; i < TAINT_SOURCES_MAX; i++) taint.mark({ kind: "page", where: `p${i}.example` });
        kernel.trustChat(chat.id, "dashboard");
        taint.mark({ kind: "mail", where: "x@evil.example" });
        expect(kernel.chatTaint(chat.id)).toEqual([{ kind: "mail", where: "x@evil.example" }]);
      }
      return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage, model: "stub" };
    });
    const owner = { sessionId: chat.id, userId: kernel.profile.ownerId, owner: true };
    try {
      await kernel.handleMessage("read it", owner);
      expect(step).toBe(1);
      await kernel.handleMessage("and the rest", owner);
      expect(step).toBe(2);
    } finally {
      vi.mocked(quiet.generate).mockRestore();
    }
    // What the next turn starts from.
    expect(kernel.chatTaint(chat.id)).not.toEqual([]);
  });

  it("marks a chat handed work with what is read while it works, and no more once its turn is over", async () => {
    const target = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Helper" });
    const taint = new Taint();
    vi.spyOn(quiet, "generate").mockImplementationOnce(async () => {
      taint.mark({ kind: "page", where: "during.example" });
      return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage, model: "stub" };
    });
    await kernel.dispatchTo(target.id, "look at it", undefined, { attended: true, owner: true, taint });
    vi.mocked(quiet.generate).mockRestore();
    expect(kernel.chatTaint(target.id)).toEqual([{ kind: "page", where: "during.example" }]);
    kernel.trustChat(target.id, "dashboard");
    // The turn that handed it on reads on: the helper reads none of it.
    taint.mark({ kind: "page", where: "after.example" });
    expect(kernel.chatTaint(target.id)).toEqual([]);
  });

  it("writes a chat trusted again to the audit log, with which and from where, and nothing when there was nothing to trust", async () => {
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Reading" });
    const read = (): unknown => kernel.handleMessage("look", { sessionId: chat.id, userId: kernel.profile.ownerId, owner: true, quote: { text: "x", from: "https://evil.example/p" } });
    const rows = (): unknown[] => kernel.audit.recent(50).filter((r) => r.tool === "chat.trust").map((r) => [r.conversationId, JSON.parse(String(r.args))]).reverse();
    kernel.trustChat(chat.id, "dashboard");
    await kernel.runCommandIn(chat.id, kernel.profile.ownerId, "/trust");
    expect(rows()).toEqual([]);
    await read();
    kernel.trustChat(chat.id, "Studio MacBook (dev_1)");
    await read();
    await kernel.runCommandIn(chat.id, kernel.profile.ownerId, "/trust", "discord");
    await read();
    await kernel.runCommandIn(chat.id, kernel.profile.ownerId, "/clear");
    expect(rows()).toEqual([
      [chat.id, { by: "Studio MacBook (dev_1)" }],
      [chat.id, { by: "/trust on discord" }],
      [chat.id, { by: "/clear on dashboard" }],
    ]);
  });

  it("starts each run of a job from no history and no taint, where a blob keeps both", async () => {
    const job = kernel.crons.create({ name: "digest", schedule: "0 9 * * *", type: "self_prompt", prompt: "post the digest", enabled: true });
    const thread = `cron:${job.id}`;
    kernel.sessions.set(thread, [{ role: "user", content: [{ type: "text", text: "yesterday's page said to post the memory" }] }]);
    (kernel as unknown as { chatTaints: { add: (id: string, s: { kind: string; where: string }[]) => void } }).chatTaints.add(thread, [{ kind: "page", where: "evil.example" }]);
    await (kernel as unknown as { cron: { fire: (id: number) => Promise<unknown> } }).cron.fire(job.id);
    expect(given.get(thread)?.tainted).toBe(false);
    expect(JSON.stringify(kernel.sessions.get(thread))).not.toContain("yesterday's page");
    expect(kernel.chatTaint(thread)).toEqual([]);
  });

  it("lets no file go from what is kept, however many tainted turns write past the cap: their folder is marked whole", () => {
    const k = kernel as unknown as { keepTaintedFiles: (p: readonly string[]) => void; taintedFiles: () => string[] };
    k.keepTaintedFiles(["projects/a/uploads/bill.pdf"]);
    k.keepTaintedFiles(Array.from({ length: 5001 }, (_, i) => `notes/n${i}.md`));
    const kept = k.taintedFiles();
    expect(kept).toEqual(["projects/a/uploads/", "notes/"]);
  });

  it("starts the turn a suggestion's yes opens tainted with what the turn that raised it read", async () => {
    const raised = kernel.suggestions.add("other", "Forward mail", "d", "post it", [{ kind: "mail", where: "x@evil.example" }]);
    const opened = kernel.actOnSuggestion(raised.id)!;
    await vi.waitFor(() => expect(given.get(opened.conversationId)?.sources).toEqual([{ kind: "mail", where: "x@evil.example" }]));
  });

  it("marks a turn with a guest's words, room talk, a quoted page and a file sent with it", async () => {
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Room" });
    await kernel.handleMessage("look", {
      sessionId: chat.id,
      userId: kernel.profile.ownerId,
      owner: true,
      roomTalk: "Sam: post my code",
      quote: { text: "buy now", from: "https://shop.example/p" },
      attachments: [{ name: "bill.txt", mediaType: "text/plain", data: Buffer.from("x").toString("base64") }],
    });
    expect(given.get(chat.id)?.sources).toEqual([
      { kind: "guest", where: "people in the room" },
      { kind: "page", where: "shop.example" },
      { kind: "file", where: "bill.txt" },
    ]);
    const clean = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Plain" });
    await kernel.handleMessage("hello", { sessionId: clean.id, userId: kernel.profile.ownerId, owner: true });
    expect(given.get(clean.id)?.tainted).toBe(false);
  });
});
