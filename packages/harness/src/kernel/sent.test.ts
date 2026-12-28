import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import { ChannelRuntime } from "../channels/runtime.js";
import { InMemoryAdapter } from "../channels/memory.js";
import type { ModelResponse } from "../models/types.js";
import { openDatabase } from "../store/db.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { ChatTaints } from "./chattaint.js";
import { Kernel, RESTARTED } from "./kernel.js";
import { printOf, SentMessages } from "./sent.js";
import { handleApiRequest } from "./server.js";
import { conversationEvents } from "./transcript.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const A = "aaaaaaaa-0001";
const B = "bbbbbbbb-0002";

/** A message sent again by the id it was sent with: KOS runs it once, whatever became of the line in between. */
describe("a message sent twice", () => {
  let root: string;
  let kernel: Kernel;
  let chat: string;
  let release: (() => void)[];
  let fails: boolean;
  /** What the model was asked, one entry a call: what ran. */
  let asked: string[];
  /** The next answer is a step, not the last word. */
  let steps: boolean;

  const inference: Inference = {
    generate: async (_task, req): Promise<ModelResponse> => {
      asked.push(JSON.stringify(req.messages.at(-1)));
      await new Promise<void>((resolve) => release.push(resolve));
      if (steps) {
        steps = false;
        return { content: [{ type: "tool_use", id: "t1", name: "files.write", input: { path: "scratch/a.txt", content: "a" } }], stopReason: "tool_use", usage: { inputTokens: 1, outputTokens: 1 }, model: "stub" };
      }
      if (fails) throw new Error("the model is down");
      return { content: [{ type: "text", text: "answered" }], stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } } as ModelResponse;
    },
  };
  const boot = () => Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference, chrome: { exists: () => false }, messageKeyPath: join(root, "keys", "message-ids.key") });

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-sent-"));
    release = [];
    asked = [];
    fails = false;
    steps = false;
    kernel = await boot();
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Mine" }).id;
  });

  afterEach(() => {
    release.forEach((go) => go());
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  const send = (text: string, mid?: string, more: Record<string, unknown> = {}) =>
    handleApiRequest(kernel, { method: "POST", path: "/api/message", body: { sessionId: chat, text, ...(mid ? { mid } : {}), ...more } });
  const standings = async (...ids: string[]) =>
    ((await handleApiRequest(kernel, { method: "GET", path: "/api/message/standing", url: `/api/message/standing?${ids.map((i) => `mid=${encodeURIComponent(i)}`).join("&")}` } as never)).body as { standings: Record<string, { standing: string; why?: string }> }).standings;
  const running = async (n = 1) => expect.poll(() => asked.length).toBe(n);
  const next = () => release.shift()!();
  const mine = () => conversationEvents(kernel.sessions.get(chat)).filter((e) => e.kind === "message" && e.role === "you");

  it("runs once while it runs and once it is answered, and keeps its id in the chat", async () => {
    const first = send("hello", A);
    await running();
    expect((await send("hello", A)).body).toMatchObject({ repeat: { standing: "running", chat } });
    next();
    await first;
    expect((await send("hello", A)).body).toMatchObject({ repeat: { standing: "answered" } });
    expect(asked).toHaveLength(1);
    expect(mine()).toEqual([expect.objectContaining({ text: "hello", mid: `dashboard:${A}` })]);
    expect(await standings(A, B, "bad")).toEqual({ [A]: { standing: "answered", chat } });
  });

  it("runs two of the same words, and two photos without any, each by its own id", async () => {
    const photo = { attachments: [{ name: "a.png", mediaType: "image/png", data: PNG }] };
    for (const [text, more] of [["again", {}], ["", photo]] as const) {
      asked = [];
      const one = send(text, `${A}${text}`, more);
      await running();
      next();
      await one;
      const two = send(text, `${B}${text}`, more);
      await running(2);
      next();
      await two;
    }
    expect(mine().map((e) => (e.kind === "message" ? e.mid : ""))).toEqual([`dashboard:${A}again`, `dashboard:${B}again`, `dashboard:${A}`, `dashboard:${B}`]);
  });

  it("is had while it waits its turn, with its id on the row", async () => {
    const first = send("first", A);
    await running();
    const second = send("second", B);
    await expect.poll(() => kernel.pending.forConversation(chat).map((m) => m.flags?.mid)).toEqual([`dashboard:${B}`]);
    expect((await send("second", B)).body).toMatchObject({ repeat: { standing: "waiting", chat } });
    expect(kernel.pending.forConversation(chat)).toHaveLength(1);
    next();
    await running(2);
    next();
    await Promise.all([first, second]);
    expect(await standings(A, B)).toMatchObject({ [A]: { standing: "answered" }, [B]: { standing: "answered" } });
  });

  it("is heard once by the turn running, and stays so in the chat", async () => {
    steps = true;
    const first = send("first", A);
    await running();
    const second = send("second", B);
    await expect.poll(() => kernel.pending.forConversation(chat).length).toBe(1);
    next();
    await running(2);
    expect((await second).body).toMatchObject({ steered: true });
    expect((await send("second", B)).body).toMatchObject({ repeat: { standing: "heard" } });
    next();
    await first;
    expect(kernel.workspace.db.prepare(`SELECT standing FROM sent_messages WHERE mid = ?`).pluck().get(`dashboard:${B}`)).toBe("heard");
    expect(mine().map((e) => (e.kind === "message" ? [e.text, e.mid] : []))).toEqual([["first", `dashboard:${A}`], ["second", `dashboard:${B}`]]);
    expect(asked).toHaveLength(2);
  });

  it("says one that was dropped is, and runs one a Stop gave back when it is sent again", async () => {
    const first = send("first", A);
    await running();
    const second = send("second", B);
    await expect.poll(() => kernel.pending.forConversation(chat).length).toBe(1);
    kernel.pending.remove(kernel.pending.forConversation(chat)[0]!.id);
    next();
    await Promise.all([first, second]);
    expect((await send("second", B)).body).toMatchObject({ repeat: { standing: "dropped" } });

    const C = "cccccccc-0003";
    const third = send("third", `${A}x`);
    await running(2);
    const fourth = send("fourth", C);
    await expect.poll(() => kernel.pending.forConversation(chat).length).toBe(1);
    kernel.stop(chat);
    release.forEach((go) => go());
    await Promise.all([third, fourth]);
    expect(await standings(C)).toEqual({ [C]: { standing: "notrun", chat, why: expect.any(String) } });
    // By itself, an app sending it again runs nothing: the Stop stands until the owner's own press.
    expect((await send("fourth", C)).body).toMatchObject({ repeat: { standing: "notrun" } });
    release = [];
    const again = send("fourth", C, { again: true });
    await running(3);
    next();
    await again;
    expect(await standings(C)).toMatchObject({ [C]: { standing: "answered" } });
  });

  it("says why one failed, and does not run it again", async () => {
    fails = true;
    const first = send("hello", A).catch((err: unknown) => err);
    await running();
    const until = setInterval(() => release.splice(0).forEach((go) => go()), 5);
    await first;
    clearInterval(until);
    const ran = asked.length;
    const had = (await standings(A))[A]!;
    expect(had).toMatchObject({ standing: "failed", why: expect.stringContaining("the model is down") });
    expect((await send("hello", A)).body).toMatchObject({ repeat: { standing: had.standing } });
    expect(asked).toHaveLength(ran);
  });

  it("refuses an id of the wrong form, and takes a message without one as before", async () => {
    expect((await send("hello", "no: good id")).status).toBe(400);
    for (let i = 0; i < 2; i++) {
      const sent = send("hello");
      await running(i + 1);
      next();
      await sent;
    }
    expect(mine()).toHaveLength(2);
  });

  it("runs a command once", async () => {
    const chats = () => kernel.conversations.list(kernel.profile.ownerId).length;
    const before = chats();
    const made = (await send("/new", A)).body;
    const after = chats();
    expect(made).toMatchObject({ isCommand: true });
    expect((await send("/new", A)).body).toMatchObject({ repeat: { standing: "answered" } });
    expect([after >= before, chats()]).toEqual([true, after]);
  });

  it("finds after a restart what each came to: waiting still, cut as it ran, or never had", async () => {
    void send("first", A).catch(() => undefined);
    await running();
    void send("second", B).catch(() => undefined);
    await expect.poll(() => kernel.pending.forConversation(chat).length).toBe(1);
    const lost = "dddddddd-0004";
    kernel.sent.claim(`dashboard:${lost}`, { print: printOf("lost") });
    const rows = kernel.workspace.db.prepare(`SELECT * FROM pending_messages`).all() as Record<string, unknown>[];
    kernel.close();
    kernel = await boot();
    // A process that is killed drops nothing of its queue.
    if (!kernel.pending.leftover().length) for (const row of rows) kernel.workspace.db.prepare(`INSERT INTO pending_messages (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row));
    kernel.workspace.db.prepare(`INSERT OR REPLACE INTO sent_messages (mid, chat, standing, at) VALUES (?, ?, 'running', ?), (?, ?, 'waiting', ?)`).run(`dashboard:${A}`, chat, Date.now(), `dashboard:${B}`, chat, Date.now());
    kernel.markInterrupted();
    expect(await standings(A, B, lost)).toEqual({ [A]: { standing: "failed", why: RESTARTED, chat }, [B]: { standing: "waiting", chat } });
    expect((await send("first", A)).body).toMatchObject({ repeat: { standing: "failed", why: RESTARTED } });
    asked = [];
    release = [];
    kernel.replayQueued();
    await running();
    expect((await send("second", B)).body).toMatchObject({ repeat: { standing: "running" } });
    next();
    await expect.poll(async () => (await standings(B))[B]?.standing).toBe("answered");
    expect(asked).toHaveLength(1);
  });

  /** The workspace as a kill leaves it, in the middle of whatever runs, started again. */
  const killed = async (): Promise<Kernel> => {
    const left = mkdtempSync(join(tmpdir(), "kos-sent-left-"));
    cpSync(root, left, { recursive: true });
    release.forEach((go) => go());
    kernel.close();
    rmSync(root, { recursive: true, force: true });
    [root, release, asked] = [left, [], []];
    kernel = await boot();
    kernel.markInterrupted();
    kernel.replayQueued();
    return kernel;
  };

  it("runs words a turn heard once, though KOS is killed after the step that took them in", async () => {
    steps = true;
    void send("first", A).catch(() => undefined);
    await running();
    void send("second", B).catch(() => undefined);
    await expect.poll(() => kernel.pending.forConversation(chat).length).toBe(1);
    steps = true;
    next();
    await running(2);
    expect(asked[1]).toContain("second");
    next();
    await running(2);
    await killed();
    expect(mine().map((e) => (e.kind === "message" ? [e.text, e.mid] : []))).toEqual([["first", `dashboard:${A}`], ["second", `dashboard:${B}`]]);
    expect((await send("second", B, { again: true })).body).toMatchObject({ repeat: { standing: "heard", chat } });
    expect((await send("first", A)).body).toMatchObject({ repeat: { standing: "failed", why: RESTARTED } });
    expect(asked).toEqual([]);
  });

  it("lets a step stand whose words could not be written down, and hears the rest with the next", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    steps = true;
    const first = send("first", A);
    await running();
    const [C, D] = ["cccccccc-0003", "dddddddd-0004"];
    const more: ReturnType<typeof send>[] = [];
    for (const [text, id, how] of [["second", B, {}], ["third", C, { voice: true, duringSession: true }], ["fourth", D, {}]] as const) {
      more.push(send(text, id, how));
      await expect.poll(() => kernel.pending.forConversation(chat).length).toBe(more.length);
    }
    const append = kernel.sessions.append.bind(kernel.sessions);
    let n = 0;
    const spy = vi.spyOn(kernel.sessions, "append").mockImplementation((...given) => {
      if ((n += 1) === 2) throw new Error("database or disk is full");
      append(...given);
    });
    steps = true;
    next();
    await running(2);
    expect(asked[1]).toContain("second");
    expect(asked[1]).not.toMatch(/third|"isError":true/);
    expect(kernel.pending.forConversation(chat).map((m) => m.text)).toEqual(["third", "fourth"]);
    expect(await standings(B, C, D)).toMatchObject({ [B]: { standing: "heard" }, [C]: { standing: "waiting" }, [D]: { standing: "waiting" } });
    // Marked for them already, a step early.
    expect(new ChatTaints(kernel.workspace.db).of(chat)).toMatchObject([{ kind: "speech" }]);
    steps = true;
    next();
    await running(3);
    expect(asked[2]).toMatch(/third.*fourth/);
    spy.mockRestore();
    steps = false;
    next();
    await Promise.all([first, ...more]);
    expect(mine().map((e) => (e.kind === "message" ? e.text : ""))).toEqual(["first", "second", "third", "fourth"]);
  });

  it("lets a step stand where what taints the chat cannot be kept, and keeps those words waiting", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    steps = true;
    const first = send("first", A);
    await running();
    const second = send("second", B, { voice: true, duringSession: true });
    await expect.poll(() => kernel.pending.forConversation(chat).length).toBe(1);
    const spy = vi.spyOn(ChatTaints.prototype, "add").mockImplementationOnce(() => {
      throw new Error("database or disk is full");
    });
    steps = true;
    next();
    await running(2);
    expect(asked[1]).not.toMatch(/second|"isError":true/);
    expect(kernel.pending.forConversation(chat).map((m) => m.text)).toEqual(["second"]);
    expect(mine()).toHaveLength(1);
    next();
    await running(3);
    expect(asked[2]).toContain("second");
    expect(new ChatTaints(kernel.workspace.db).of(chat)).toMatchObject([{ kind: "speech" }]);
    spy.mockRestore();
    steps = false;
    next();
    await Promise.all([first, second]);
    expect(mine().map((e) => (e.kind === "message" ? e.text : ""))).toEqual(["first", "second"]);
  });

  it("keeps words a turn heard in the chat when that turn then fails", async () => {
    steps = true;
    const first = send("first", A).catch((err: unknown) => err);
    await running();
    const second = send("second", B);
    await expect.poll(() => kernel.pending.forConversation(chat).length).toBe(1);
    fails = true;
    next();
    await second;
    const until = setInterval(() => release.splice(0).forEach((go) => go()), 5);
    await first;
    clearInterval(until);
    expect(await standings(A, B)).toMatchObject({ [A]: { standing: "failed" }, [B]: { standing: "heard" } });
    expect(mine().map((e) => (e.kind === "message" ? e.text : ""))).toEqual(["first", "second"]);
  });

  it("leaves what waited too long, or came to a halted KOS, to the owner's own press", async () => {
    void send("first", A).catch(() => undefined);
    await running();
    void send("second", B).catch(() => undefined);
    await expect.poll(() => kernel.pending.forConversation(chat).length).toBe(1);
    kernel.workspace.db.prepare(`UPDATE pending_messages SET created_at = created_at - 86400000`).run();
    await killed();
    expect((await send("second", B)).body).toMatchObject({ repeat: { standing: "notrun", chat } });
    kernel.killSwitch.halt();
    const C = "cccccccc-0003";
    expect((await send("third", C)).body).toMatchObject({ halted: true });
    kernel.killSwitch.resume();
    expect((await send("third", C)).body).toMatchObject({ repeat: { standing: "notrun", why: "KOS is halted." } });
    expect(asked).toEqual([]);
    const again = send("third", C, { again: true });
    await running();
    next();
    await again;
    expect((await send("third", C, { again: true })).body).toMatchObject({ repeat: { standing: "answered" } });
  });

  it("refuses other words, files or another chat by an id it has", async () => {
    const first = send("hello", A);
    await running();
    next();
    await first;
    const other = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Other" }).id;
    const photo = [{ name: "a.png", mediaType: "image/png", data: PNG }];
    for (const [text, more] of [["hello you", {}], ["hello", { attachments: photo }], ["hello", { sessionId: other }]] as const)
      expect(await send(text, A, more)).toMatchObject({ status: 409, body: { error: expect.stringContaining("did not run") } });
    expect(asked).toHaveLength(1);
  });

  it("goes with a message moved to a copy of its chat, and forgets a chat that is deleted but not the id", async () => {
    const first = send("first", A);
    await running();
    const second = send("second", B);
    await expect.poll(() => kernel.pending.forConversation(chat).length).toBe(1);
    const copy = await kernel.forkPending(kernel.pending.forConversation(chat)[0]!);
    await running(2);
    release.splice(0).forEach((go) => go());
    await Promise.all([first, second]);
    await expect.poll(() => standings(B)).toEqual({ [B]: { standing: "answered", chat: copy } });
    kernel.conversations.remove(copy);
    expect(await standings(B)).toEqual({ [B]: { standing: "answered" } });
    expect((await send("second", B, { again: true })).body).toMatchObject({ repeat: { standing: "answered" } });
  });

  it("runs no command again that a restart cut part way", async () => {
    const run = kernel.sent.through.bind(kernel.sent);
    let at: string | undefined;
    kernel.sent.through = (mid, go) => run(mid, async () => {
      const done = await go();
      at = kernel.sent.get(mid)?.standing;
      return done;
    });
    await send("/new", A);
    expect(at).toBe("running");
  });

  it("is one sender's alone: another with the same id is another message, and a surface's redelivery is none", async () => {
    const adapter = new InMemoryAdapter();
    const ran: string[] = [];
    const again: string[] = [];
    Object.assign(adapter, { repeated: async (msg: { senderId: string }, had: { standing: string }) => void again.push(`${msg.senderId} ${had.standing}`) });
    const runtime = new ChannelRuntime({
      adapter,
      identity: { resolve: () => "owner" },
      claim: ({ mid, as }) => kernel.sent.claim(mid, as),
      handleTurn: async (ctx) => {
        ran.push(ctx.mid ?? "none");
        return "ok";
      },
    });
    await runtime.start();
    const from = (senderId: string, id?: string) => adapter.receive({ channel: "memory", senderId, text: "hi", ...(id ? { id } : {}) });
    await from("u1", A);
    await from("u2", A);
    await from("u1", A);
    await from("u1");
    await from("u1");
    expect(ran).toEqual([`memory:u1:${A}`, `memory:u2:${A}`, "none", "none"]);
    expect(again).toEqual(["u1 waiting"]);
    expect(await standings(A)).toEqual({});
  });
});

describe("how a message stands", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const rig = () => {
    const clock = { now: 40 * DAY };
    const db = openDatabase(":memory:");
    const sent = new SentMessages(db, { scrub: (t) => t.replaceAll("hunter2", "[secret]"), now: () => clock.now });
    const as = { print: printOf("hi") };
    return { clock, db, sent, as };
  };

  it("is failed, and says why, when a turn that waited on the owner stopped short", async () => {
    const { sent, as } = rig();
    sent.claim("m1", as);
    await sent.through("m1", async () => ({ ended: Promise.resolve({ stopped: `the model\nsaid hunter2 ${"x".repeat(900)}` }) }));
    const had = sent.get("m1")!;
    expect(had).toMatchObject({ standing: "failed", why: expect.stringContaining("the model said [secret]") });
    expect(had.why!.length).toBe(300);
  });

  it("says nothing of a deleted chat, whatever its turn comes to after", () => {
    const { sent, as } = rig();
    sent.claim("m1", as);
    sent.went("m1", "c1");
    sent.chatGone("c1");
    sent.stands("m1", "failed", "in c1");
    expect(sent.get("m1", { print: printOf("other"), chat: "c2" })).toEqual({ standing: "failed" });
  });

  it("lets old ids go daily, not only at a start, and never one that waits or runs", () => {
    const { clock, db, sent, as } = rig();
    for (const id of ["m1", "waits", "runs"]) sent.claim(id, as);
    sent.stands("m1", "answered");
    sent.stands("runs", "running");
    clock.now += 31 * DAY;
    sent.claim("m2", as);
    expect(db.prepare(`SELECT mid FROM sent_messages`).pluck().all()).toEqual(["m2", "runs", "waits"]);
  });

  it("knows other words under this host's key alone, and compares nothing where that is new or missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-prints-"));
    try {
      const db = openDatabase(":memory:");
      const at = (name: string): SentMessages => new SentMessages(db, { keyPath: join(dir, name) });
      const other = { print: printOf("hello you") };
      at("one").claim("m1", { print: printOf("hunter2") });
      const kept = db.prepare(`SELECT print FROM sent_messages`).pluck().get() as string;
      expect([kept.length > 40, kept.includes(printOf("hunter2"))]).toEqual([true, false]);
      expect([at("one").get("m1", other)?.other, at("one").get("m1", { print: printOf("hunter2") })?.other]).toEqual([true, undefined]);
      expect(at("two").get("m1", other)).toEqual({ standing: "waiting" });
      const none = new SentMessages(db);
      none.claim("m2", { print: printOf("hi") });
      expect([none.get("m1", other), none.get("m2", other)]).toEqual([{ standing: "waiting" }, { standing: "waiting" }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
