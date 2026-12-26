import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { SdkChatOptions, SdkChatResult, SdkToolCall } from "../chat/sdkchat.js";
import type { ProgressEvent } from "../kernel/progress.js";
import type { ContentBlock, GenerateRequest } from "../models/types.js";

/**
 * KOS's own words, on both engines: a card and a key it writes are masked in
 * what is kept as in what streams, while the vault is locked and its values
 * can only be known by their shape. Every reader gets the one masked reply.
 */

/** The SDK engine played by the test. */
const sdk = vi.hoisted(() => ({ run: undefined as ((o: SdkChatOptions) => Promise<SdkChatResult>) | undefined }));
vi.mock("../chat/sdkchat.js", async (actual) => ({ ...(await actual<typeof import("../chat/sdkchat.js")>()), runSdkChat: (o: SdkChatOptions) => sdk.run!(o) }));

const { Kernel } = await import("../kernel/kernel.js");
const { BEHAVIOUR_KEY } = await import("../kernel/behaviour.js");
const { handleApiRequest } = await import("../kernel/server.js");
const { SecretsRegistry } = await import("./secrets.js");
const { Vault } = await import("./vault.js");

const CARD = "5555 5555 5555 4444";
const KEY = "sk-abcdefghijklmnopqrstuvwx";
/** The one value stored: found by the scrub index while locked. */
const STORED = "correct-horse-battery";
const REPLY = `The picture shows ${CARD} and ${KEY}, and ${STORED}.`;
const MASKED = "The picture shows [secret card ••4444] and [secret key], and [secret ";
const STEP = `First I read ${CARD}.`;
/** In a provider's signed thinking, in a call's input, and in a chat from before: left as they are. */
const SIGNED = { type: "thinking", thinking: "They wrote 3782 822463 10005.", signature: "c2lnbmVk" };
const INPUT = { path: "4000 0566 5566 5556.txt" };
const EARLIER = "Last week: 6011 1111 1111 1117.";

describe.each(["the API loop", "the SDK engine"] as const)("KOS's own words on %s", (engine) => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;
  let chat: string;
  /** What each turn's model was handed. */
  let handed: string[];
  let live: ProgressEvent[];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-leak-reply-"));
    handed = [];
    live = [];
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    kernel.close();
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  /** The API engine's model: a step with words and signed thinking, then the reply. */
  const inference: Inference = {
    generate: async (_task, request: GenerateRequest) => {
      const onStep = request.messages.at(-1)!.content.some((b) => b.type === "tool_result");
      if (request.tools?.some((t) => t.name === "files.read")) handed.push(JSON.stringify(request.messages));
      const content: ContentBlock[] = onStep
        ? [{ type: "text", text: REPLY }]
        : [{ type: "thinking", raw: SIGNED }, { type: "reasoning", text: STEP }, { type: "text", text: STEP }, { type: "tool_use", id: `t${String(handed.length)}`, name: "files.read", input: INPUT }];
      for (const b of content) if (b.type === "text") request.onDelta?.({ kind: "text", text: b.text });
      return { content, stopReason: onStep ? "end_turn" : "tool_use", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
    },
  };

  async function boot(vault: InstanceType<typeof Vault>): Promise<void> {
    const secrets = new SecretsRegistry();
    secrets.attachVault(vault);
    kernel = await Kernel.boot({ rootDir: join(root, "ws"), secrets, inference, chrome: { port: 1, exists: () => false } });
    kernel.settings.set(BEHAVIOUR_KEY, { engine: engine === "the SDK engine" ? "sdk" : "api" });
    writeFileSync(join(kernel.workspace.root, INPUT.path), "a picture of a table");
    kernel.progress.subscribe((e) => void live.push(e));
    sdk.run = async (o) => {
      handed.push(o.prompt);
      const call: SdkToolCall = { id: `s${String(handed.length)}`, name: "files.read", input: INPUT, result: "looked", isError: false, said: STEP };
      o.onCall?.(call);
      kept.push(JSON.stringify(kernel.sessions.get(chat)));
      o.onDelta?.({ kind: "text", text: REPLY });
      return { text: REPLY, calls: [call], usage: { inputTokens: 0, outputTokens: 0 }, models: [], costUSD: 0, stopped: false };
    };
  }
  /** What the chat held while the SDK's turn was still running. */
  const kept: string[] = [];

  async function vaultOf(how: "locked" | "unlocked"): Promise<InstanceType<typeof Vault>> {
    const dir = join(root, "vault");
    const open = new Vault({ dir });
    await open.init({ passphrase: "a long passphrase" });
    open.add({ label: "Wifi", kind: "login", values: { password: STORED } });
    if (how === "unlocked") return open;
    const locked = new Vault({ dir });
    expect(locked.status().state).toBe("locked");
    return locked;
  }

  const say = (text: string) => kernel.handleChannelTurn({ text, userId: kernel.profile.ownerId, channel: "dashboard", conversationId: chat });
  const shown = async (): Promise<string> => JSON.stringify((await handleApiRequest(kernel, { method: "GET", path: `/api/conversations/${encodeURIComponent(chat)}/messages` })).body);
  /** Every row that holds `what`, by table. */
  const rows = (what: string): string[] => {
    const db = kernel.workspace.db;
    return (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).filter(({ name }) => JSON.stringify(db.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).raw().all(), (_k, v: unknown) => (Buffer.isBuffer(v) ? v.toString("utf8") : typeof v === "bigint" ? String(v) : v)).includes(what)).map((t) => t.name);
  };

  it("keeps, shows and hands on the one masked reply while the vault is locked, and touches nothing else", async () => {
    const vault = await vaultOf("locked");
    await boot(vault);
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Pictures" }).id;
    kernel.sessions.record(chat, [{ role: "user", content: [{ type: "text", text: "hi" }] }, { role: "assistant", content: [{ type: "text", text: EARLIER }] }]);
    const told: string[] = [];
    kernel.bus.on("turn:said", (e) => void told.push(e.reply));
    kept.length = 0;

    const { reply } = await say("what is in the picture?");
    expect(reply.startsWith(MASKED)).toBe(true);
    // A channel and a mirror of the chat are told what the caller got.
    expect(told).toEqual([reply]);
    for (const text of [reply, JSON.stringify(live), await shown(), ...kept]) for (const value of [CARD, KEY, STORED]) expect(text).not.toContain(value);
    // No row holds one: the chat, the log memory reads, the search index.
    for (const value of [CARD, KEY, STORED]) expect(rows(value)).toEqual([]);
    expect(rows("[secret card ••4444] and [secret key]").length).toBeGreaterThan(1);
    // The reply once, as it was given, and the words before the step.
    const own = kernel.sessions.get(chat).slice(2);
    expect(own.at(-1)!.content).toEqual([{ type: "text", text: reply }]);
    expect(JSON.stringify(own)).toContain("First I read [secret card ••4444].");
    // Signed thinking goes back as it came; what a call was handed, and the chat from before, stay as they were.
    if (engine === "the API loop") expect(own.flatMap((m) => m.content)).toContainEqual({ type: "thinking", raw: SIGNED });
    expect(own.flatMap((m) => m.content)).toContainEqual(expect.objectContaining({ type: "tool_use", input: INPUT }));
    expect(JSON.stringify(kernel.sessions.get(chat))).toContain(EARLIER);

    // The next turn's model reads the same masked reply.
    const before = handed.length;
    await say("and the next one?");
    expect(handed[before]).toContain(reply);
    expect(handed[before]).toContain(EARLIER);
    for (const value of [CARD, KEY, STORED]) expect(handed[before]).not.toContain(value);

    // Reloaded from what is on disk.
    kernel.close();
    await boot(vault);
    expect(await shown()).toContain(reply);
    for (const value of [CARD, KEY, STORED]) expect(await shown()).not.toContain(value);
  }, 30_000);

  it("leaves a card and a key that are not stored as KOS wrote them while the vault is open, and masks what is", async () => {
    await boot(await vaultOf("unlocked"));
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Pictures" }).id;
    const { reply } = await say("what is in the picture?");
    expect(reply).toContain(`The picture shows ${CARD} and ${KEY}, and [secret `);
    expect(await shown()).toContain(reply);
    expect(rows(STORED)).toEqual([]);
  }, 30_000);
});
