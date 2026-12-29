import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { connectChannel, conversationEvents, Kernel, openDatabase, SecretsRegistry, type GenerateRequest, type Inference, type ModelResponse } from "@kos/harness";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FakeDevice } from "./device.fixture.js";
import { DeviceHub } from "./hub.js";
import { rawPublicKey } from "./keys.js";
import { DevicePanel, MAC_PANEL } from "./panel.js";
import { DeviceStore } from "./store.js";

/**
 * A long reply as it reaches the owner's devices, end to end: a real kernel,
 * the panel wired to it as the host wires it, the hub, and devices over
 * their own lines, with a model made up here that says what a test tells it.
 */

/** The model's answer, one piece at a time, as a test lets it out. */
interface Reply {
  asked: GenerateRequest;
  say(text: string): void;
  think(text: string): void;
  use(name: string, input: Record<string, unknown>): void;
  done(): void;
  fail(why: string): void;
}

interface Rig {
  kernel: Kernel;
  hub: DeviceHub;
  /** The model's next answer to one of the owner's turns, once it is asked for. */
  asked(n: number): Promise<Reply>;
  device(story?: 1): Promise<Drawn>;
  chat(): string;
  close(): void;
}

/** A device, and the story it would draw for each of the owner's words, put together from what it was sent. */
interface Drawn {
  fake: FakeDevice;
  stories: Map<string, string>;
  /** The chat's words as last shown. */
  shown(): string[];
  /** The size of everything sent to it. */
  bytes(): number;
}

const rigs: Rig[] = [];
afterEach(() => {
  for (const r of rigs.splice(0)) r.close();
});

function drawing(fake: FakeDevice): Drawn {
  const stories = new Map<string, string>();
  for (const m of ["chat.show", "chat.status", "chat.ask", "chat.settled", "chat.chats", "chat.models"]) {
    fake.answers.set(m, (params: Record<string, unknown>) => {
      if (m !== "chat.status") return { ok: true, result: {} };
      const said = String(params["said"] ?? "");
      if (params["story"] === null) stories.delete(said);
      if (typeof params["story"] === "string") stories.set(said, params["story"]);
      if (typeof params["more"] === "string") stories.set(said, [...(stories.get(said) ?? "")].slice(0, params["keep"] as number).join("") + params["more"]);
      return { ok: true, result: {} };
    });
  }
  return {
    fake,
    stories,
    shown: () => (fake.calls.filter((c) => c.method === "chat.show").at(-1)?.params["messages"] as { role: string; text?: string }[] | undefined ?? []).map((m) => `${m.role}: ${m.text ?? ""}`),
    bytes: () => fake.calls.filter((c) => c.method === "chat.status").reduce((sum, c) => sum + JSON.stringify(c.params).length, 0),
  };
}

async function rig(secrets = new SecretsRegistry()): Promise<Rig> {
  const root = mkdtempSync(join(tmpdir(), "kos-stream-"));
  const replies: Reply[] = [];
  const inference: Inference = {
    generate: (_task, request) => {
      const { onDelta } = request;
      // The namer and the memory pass are not watched: no part of the turn.
      if (!onDelta) return Promise.resolve({ content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
      return new Promise<ModelResponse>((resolve, reject) => {
        let text = "";
        const end = (content: ModelResponse["content"], stopReason: ModelResponse["stopReason"]): void => resolve({ content: [...(text ? [{ type: "text" as const, text }] : []), ...content], stopReason, usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
        request.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        replies.push({
          asked: request,
          say: (t) => {
            text += t;
            onDelta({ kind: "text", text: t });
          },
          think: (t) => onDelta({ kind: "reasoning", text: t }),
          use: (name, input) => end([{ type: "tool_use", id: `t${replies.length}`, name, input }], "tool_use"),
          done: () => end([], "end_turn"),
          fail: (why) => reject(new Error(why)),
        });
      });
    },
  };
  const kernel = await Kernel.boot({ rootDir: join(root, "ws"), secrets, inference, profileOverrides: { name: "Kenny", timezone: "UTC" } });
  const hostKey = generateKeyPairSync("ed25519").privateKey;
  const hub = new DeviceHub({ store: new DeviceStore(openDatabase(":memory:")), hostKey: { privateKey: hostKey, publicKey: rawPublicKey(hostKey) }, halted: () => false, callTimeoutMs: 2_000, log: () => undefined, scrub: (text) => secrets.scrub(text) });
  const owner = kernel.profile.ownerId;
  const current = () => {
    const c = kernel.conversationFor("mac", owner);
    return { id: c.id, title: kernel.titleOf(c.id) };
  };
  const panel = new DevicePanel(MAC_PANEL, {
    current,
    ensure: current,
    events: (id) => conversationEvents(kernel.sessions.get(id)),
    chats: () => kernel.conversations.list(owner).filter((c) => c.channel === "mac").map((c) => ({ id: c.id, title: kernel.titleOf(c.id), updatedAt: c.updatedAt })),
    switchTo: (id) => {
      kernel.conversations.setActive("mac", owner, id);
      return true;
    },
    log: () => undefined,
  });
  panel.attach(hub);
  panel.onStop((id) => void kernel.stop(id));
  await connectChannel(panel, kernel, { ownerRecipientId: "owner", identity: panel.identity(owner) }).start();
  kernel.progress.subscribe((event) => panel.watch(event));
  const made: Rig = {
    kernel,
    hub,
    asked: async (n) => {
      await vi.waitFor(() => expect(replies.length).toBeGreaterThanOrEqual(n), { timeout: 5_000 });
      return replies[n - 1]!;
    },
    device: async (story) => {
      const fake = new FakeDevice();
      if (story) fake.storyVersion = story;
      const drawn = drawing(fake);
      fake.id = hub.pair({ code: hub.issueCode().code, name: "Studio MacBook", platform: "macos", publicKey: fake.publicKey }).device;
      hub.accept(fake.socket);
      fake.hello();
      return drawn;
    },
    chat: () => current().id,
    close: () => {
      panel.attach(undefined);
      kernel.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
  rigs.push(made);
  return made;
}

const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: 5_000, interval: 10 });
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const TELL = "tell me a long story";

describe("a reply with no step in it, on the owner's devices", () => {
  it("reaches the device that asked, and the others, as it is said, and the finished chat takes its place", async () => {
    const r = await rig();
    const asking = await r.device(1);
    const other = await r.device(1);
    asking.fake.event("chat.send", { text: TELL });
    const reply = await r.asked(1);
    // Only thinking: nothing is told but that KOS has the words, and the device says Thinking.
    reply.think("A story, then.");
    await pause(50);
    expect(asking.stories.size).toBe(0);
    reply.say("Once upon a time");
    await until(() => expect(asking.stories.get(TELL)).toBe("Once upon a time"));
    await until(() => expect(other.stories.get(TELL)).toBe("Once upon a time"));
    reply.say(" there was a lamp.\n\nIt was lit.");
    await until(() => expect(asking.stories.get(TELL)).toBe("Once upon a time there was a lamp.\n\nIt was lit."));
    expect(asking.shown()).not.toContain("kos: Once upon a time there was a lamp.\n\nIt was lit.");
    const before = asking.fake.calls.length;
    reply.done();
    await until(() => expect(asking.shown()).toEqual([`you: ${TELL}`, "kos: Once upon a time there was a lamp.\n\nIt was lit."]));
    await until(() => expect(other.stories.size).toBe(0));
    // Nothing of the story is said again as it ends: the words are never drawn twice, nor taken away before the chat has them.
    expect(asking.fake.calls.slice(before).filter((c) => c.method === "chat.status" && ("more" in c.params || "story" in c.params))).toEqual([]);
    const ends = other.fake.calls.slice(-2).map((c) => c.method);
    expect(ends).toEqual(["chat.show", "chat.status"]);
  });

  it("is told whole however long, for about what its words weigh, and to a device from before pieces as it always was", async () => {
    const r = await rig();
    const asking = await r.device(1);
    const old = await r.device();
    asking.fake.event("chat.send", { text: TELL });
    const reply = await r.asked(1);
    const words = Array.from({ length: 400 }, (_, i) => `Paragraph ${i}, of a story that runs on and on and says so at some length.\n\n`);
    for (const [i, w] of words.entries()) {
      reply.say(w);
      if (i % 20 === 0) await pause(20);
    }
    const all = words.join("").trim();
    expect(all.length).toBeGreaterThan(28_000);
    await until(() => expect(asking.stories.get(TELL)).toBe(all));
    // Far less than the story each time: its words once, and a little around each piece.
    expect(asking.bytes()).toBeLessThan(all.length * 1.5);
    // The old one is told the end of it, never a piece it would not read.
    await until(() => expect(old.stories.get(TELL)?.endsWith("Paragraph 399, of a story that runs on and on and says so at some length.")).toBe(true));
    expect(old.stories.get(TELL)!.startsWith("…")).toBe(true);
    expect(old.fake.calls.some((c) => "more" in c.params)).toBe(false);
    reply.done();
    await until(() => expect(old.stories.size).toBe(0));
  });

  it("keeps the words so far, once, when the owner stops it", async () => {
    const r = await rig();
    const asking = await r.device(1);
    asking.fake.event("chat.send", { text: TELL });
    const reply = await r.asked(1);
    reply.say("Once upon a time there");
    await until(() => expect(asking.stories.get(TELL)).toBe("Once upon a time there"));
    asking.fake.event("chat.stop", { chat: r.chat() });
    await until(() => expect(asking.shown()).toEqual([`you: ${TELL}`, "kos: Once upon a time there"]));
    await pause(300);
    expect(asking.fake.calls.at(-1)!.method).toBe("chat.show");
    expect(asking.fake.calls.at(-1)!.params["notice"]).toBeUndefined();
  });

  it("is told so far to a device opened again, or back from another chat, in mid reply, and goes on from there", async () => {
    const r = await rig();
    const asking = await r.device(1);
    asking.fake.event("chat.send", { text: TELL });
    const reply = await r.asked(1);
    const chat = r.chat();
    reply.say("Once upon a time");
    await until(() => expect(asking.stories.get(TELL)).toBe("Once upon a time"));
    // Relaunched: it has nothing, and asks for the chat.
    asking.stories.clear();
    asking.fake.event("chat.open", {});
    await until(() => expect(asking.stories.get(TELL)).toBe("Once upon a time"));
    reply.say(" there was a lamp");
    await until(() => expect(asking.stories.get(TELL)).toBe("Once upon a time there was a lamp"));
    // Another chat, and a turn there too.
    const elsewhere = r.kernel.conversations.create({ userId: r.kernel.profile.ownerId, title: "Trip", channel: "mac" }).id;
    asking.fake.event("chat.switch", { conversation: elsewhere });
    asking.stories.clear();
    asking.fake.event("chat.send", { text: "and the trip?" });
    const trip = await r.asked(2);
    trip.say("To Lisbon.");
    await until(() => expect(asking.stories.get("and the trip?")).toBe("To Lisbon."));
    reply.say(", and a boy.");
    await pause(250);
    asking.stories.clear();
    asking.fake.event("chat.switch", { conversation: chat });
    await until(() => expect(asking.stories.get(TELL)).toBe("Once upon a time there was a lamp, and a boy."));
    trip.done();
    reply.done();
    await until(() => expect(asking.shown().at(-1)).toBe("kos: Once upon a time there was a lamp, and a boy."));
  });

  it("is told for words the owner said aloud as for typed ones", async () => {
    const r = await rig();
    const asking = await r.device(1);
    asking.fake.event("chat.send", { text: TELL, voice: true });
    const reply = await r.asked(1);
    reply.say("Once upon a time");
    await until(() => expect(asking.stories.get(TELL)).toBe("Once upon a time"));
    reply.done();
  });

  it("goes to the device whose words it answers when another spoke since", async () => {
    const r = await rig();
    const first = await r.device(1);
    const second = await r.device(1);
    first.fake.event("chat.send", { text: TELL });
    const reply = await r.asked(1);
    reply.say("Once");
    second.fake.event("chat.send", { text: "and a shorter one" });
    await until(() => expect(first.stories.get(TELL)).toBe("Once"));
    await until(() => expect(second.stories.get(TELL)).toBe("Once"));
    reply.done();
    const next = await r.asked(2);
    next.say("Brief.");
    await until(() => expect(second.stories.get("and a shorter one")).toBe("Brief."));
    await until(() => expect(first.stories.get("and a shorter one")).toBe("Brief."));
    next.done();
  });

  /** Everything a device was sent, as it went over the line. */
  const line = (d: Drawn): string => JSON.stringify(d.fake.calls);
  /** Made up: a long key, as an API's is, a short password and a value whose hex runs past any one piece. */
  const KEY = `sk-made-up-${"aB3_x".repeat(20)}`;
  const LONG = "0123456789abcdef".repeat(10);

  it("flows from the first words with long secrets stored, and never shows one, split however it comes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const secrets = new SecretsRegistry({ api: KEY, wifi: "tr0ub4dor", long: LONG });
    const r = await rig(secrets);
    const asking = await r.device(1);
    const other = await r.device(1);
    const old = await r.device();
    asking.fake.event("chat.send", { text: TELL });
    const reply = await r.asked(1);
    reply.say("Yes. ");
    for (const d of [asking, other, old]) await until(() => expect(d.stories.get(TELL)?.trim()).toBe("Yes."));
    const hex = Buffer.from(LONG).toString("hex");
    let whole = "Yes. ";
    for (const [value, name] of [[KEY, "api"], [hex, "long"], ["tr0ub4dor", "wifi"]] as const) {
      reply.say(`Here: ${value.slice(0, value.length / 2)}`);
      // KOS names the chat, and a job of its own ends, between the two halves.
      r.kernel.progress.emit({ kind: "renamed", conversationId: r.chat(), title: "Keys" });
      r.kernel.progress.emit({ kind: "note", conversationId: r.chat(), text: "The backup is done." });
      await pause(250);
      reply.say(`${value.slice(value.length / 2)}. `);
      whole += `Here: [secret ${name}]. `;
      for (const d of [asking, other]) await until(() => expect(d.stories.get(TELL)).toBe(whole.trim()));
      for (const d of [asking, other, old]) for (const start of [value.slice(0, value.length / 2), value.slice(value.length / 2)]) expect(line(d)).not.toContain(start);
    }
    reply.done();
    await until(() => expect(asking.shown().at(-1)).toBe(`kos: ${whole.trim()}`));
  });

  it("streams a blob's answer under its name, and once only", async () => {
    const r = await rig();
    r.kernel.roles.write({ name: "scout", description: "Looks around", brief: "You look around.", memory: "own" });
    const asking = await r.device(1);
    const old = await r.device();
    const said = "@scout what is new";
    asking.fake.event("chat.send", { text: said });
    const reply = await r.asked(1);
    reply.say("Two things");
    await until(() => expect(asking.stories.get(said)).toBe("Two things"));
    const told = (): Record<string, unknown>[] => asking.fake.calls.filter((c) => c.method === "chat.status" && ("story" in c.params || "more" in c.params)).map((c) => c.params);
    expect(told().every((p) => p["from"] === "Scout")).toBe(true);
    reply.say(" are.");
    reply.done();
    await until(() => expect(asking.fake.calls.filter((c) => c.method === "chat.show").at(-1)?.params["notice"]).toEqual({ text: "Two things are.", from: "Scout", said }));
    // An app from before names is told no story of another's as KOS's.
    old.fake.event("chat.send", { text: said });
    const again = await r.asked(2);
    again.say("Still two.");
    await pause(200);
    expect(old.stories.size).toBe(0);
    again.done();
    await until(() => expect(old.fake.calls.filter((c) => c.method === "chat.show").at(-1)?.params["notice"]).toMatchObject({ from: "Scout" }));
  });

  it("keeps the same words said in two chats apart", async () => {
    const r = await rig();
    const asking = await r.device(1);
    const other = await r.device(1);
    const first = r.chat();
    asking.fake.event("chat.send", { text: "continue" });
    const one = await r.asked(1);
    one.say("The first");
    await until(() => expect(other.stories.get("continue")).toBe("The first"));
    const second = r.kernel.conversations.create({ userId: r.kernel.profile.ownerId, title: "Trip", channel: "mac" }).id;
    asking.fake.event("chat.switch", { conversation: second });
    for (const d of [asking, other]) d.stories.clear();
    asking.fake.event("chat.send", { text: "continue" });
    const two = await r.asked(2);
    two.say("The second");
    for (const d of [asking, other]) await until(() => expect(d.stories.get("continue")).toBe("The second"));
    // The first ends in its own chat: the second goes on, piece by piece, on its own story.
    one.say(" is done.");
    one.done();
    await until(() => expect(r.kernel.laneDepth(first)).toBe(0));
    two.say(" goes on.");
    const about = (d: Drawn): string => d.fake.calls.filter((c) => c.method === "chat.status" && c.params["chat"] === second && ("story" in c.params || "more" in c.params)).reduce((has, c) => (typeof c.params["more"] === "string" ? [...has].slice(0, c.params["keep"] as number).join("") + c.params["more"] : String(c.params["story"] ?? "")), "");
    for (const d of [asking, other]) await until(() => expect(about(d)).toBe("The second goes on."));
    two.done();
  });

  it("ends and says so when the provider fails in mid reply", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await rig();
    const asking = await r.device(1);
    const other = await r.device(1);
    asking.fake.event("chat.send", { text: TELL });
    const reply = await r.asked(1);
    reply.say("Once upon");
    await until(() => expect(other.stories.get(TELL)).toBe("Once upon"));
    reply.fail("400 the model is gone");
    await until(() => expect(asking.fake.calls.some((c) => c.method === "chat.status" && typeof c.params["error"] === "string")).toBe(true));
    for (const d of [asking, other]) await until(() => expect(d.stories.size).toBe(0));
    const ended = [asking, other].map((d) => d.fake.calls.length);
    await pause(300);
    // Nothing of the story after its end.
    for (const [i, d] of [asking, other].entries()) expect(d.fake.calls.slice(ended[i]).filter((c) => "more" in c.params || typeof c.params["story"] === "string")).toEqual([]);
  });
});
