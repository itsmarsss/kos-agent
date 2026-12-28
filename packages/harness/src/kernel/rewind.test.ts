import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SdkChatOptions, SdkChatResult, SdkToolCall } from "../chat/sdkchat.js";
import type { GenerateRequest, ModelMessage, ModelResponse } from "../models/types.js";

/** Both engines played by the test: the SDK, and the loop's model. */
const sdk = vi.hoisted(() => ({ run: undefined as ((o: SdkChatOptions) => Promise<SdkChatResult>) | undefined }));
vi.mock("../chat/sdkchat.js", async (actual) => ({
  ...(await actual<typeof import("../chat/sdkchat.js")>()),
  runSdkChat: (o: SdkChatOptions) => sdk.run!(o),
}));

const { Kernel } = await import("./kernel.js");
const { SecretsRegistry } = await import("../secrets/secrets.js");
const { BEHAVIOUR_KEY } = await import("./behaviour.js");

const usage = { inputTokens: 0, outputTokens: 0 };
const WORKING = "This chat is working: stop it or wait, then try again.";
const picture = { type: "image" as const, name: "cat.png", mediaType: "image/png", data: "aGk=" };
const says = (m: ModelMessage): string => m.content.map((b) => (b.type === "text" ? b.text : b.type)).join("+");

/** Edit, retry and copy while a chat is at work, and a message sent again with its files. */
describe.each(["api", "sdk"] as const)("a message asked again, on the %s engine", (engine) => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;
  let chat: string;
  /** What the engine was sent, a turn each: its words and its pictures. */
  let sent: { words: string; pictures: string[] }[];
  /** Holds the turn whose words these are until let go; it takes a step first where the engine writes them as they land. */
  let hold: Map<string, Promise<void>>;

  /** One turn of either engine: said, held if the test says so, answered. */
  const turn = async (words: string, pictures: string[]): Promise<string> => {
    sent.push({ words, pictures });
    for (const [text, until] of hold) if (words.includes(text)) await until;
    return `answer ${sent.length}`;
  };

  beforeEach(async () => {
    sent = [];
    hold = new Map();
    root = mkdtempSync(join(tmpdir(), "kos-rewind-"));
    const api = {
      async generate(_task: unknown, req: GenerateRequest): Promise<ModelResponse> {
        const last = req.messages.at(-1)!;
        if (says(last).includes("run the risky one")) return { content: [{ type: "tool_use", id: "t1", name: "danger.run", input: {} }], stopReason: "tool_use", usage, model: "stub" };
        const text = await turn(says(last), last.content.flatMap((b) => (b.type === "image" ? [b.data] : [])));
        return { content: [{ type: "text", text }], stopReason: "end_turn", usage, model: "stub" };
      },
    };
    sdk.run = async (o) => {
      const made: SdkToolCall[] = [{ id: `s${sent.length}`, name: "files.read", input: { path: "a.md" }, result: "read", isError: false }];
      for (const call of made) o.onCall?.(call);
      const text = await turn(o.prompt, (o.attachments ?? []).map((a) => a.data));
      return { text, calls: made, usage, models: [], costUSD: 0, stopped: false };
    };
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: api, chrome: { exists: () => false } });
    kernel.settings.set(BEHAVIOUR_KEY, { engine });
    kernel.registry.register({ name: "danger.run", description: "d", inputSchema: { type: "object" } }, () => "cleared", { floor: "risky" });
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Garden" }).id;
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  const say = (text: string, extra: object = {}): ReturnType<typeof kernel.handleMessage> => kernel.handleMessage(text, { sessionId: chat, userId: kernel.profile.ownerId, owner: true, ...extra });
  const spoken = (id = chat): string[] => kernel.sessions.get(id).map(says).filter((s) => !s.startsWith("tool_"));
  /** A turn begun and held at work; what lets it go. */
  const atWork = async (text: string): Promise<{ done: ReturnType<typeof say>; go: () => void }> => {
    let go = (): void => undefined;
    hold.set(text, new Promise((r) => (go = r)));
    const done = say(text);
    await vi.waitFor(() => expect(sent.at(-1)?.words).toContain(text));
    return { done, go };
  };

  it("is refused while the chat works, by every door, and the turn keeps what it stands on", async () => {
    await say("plant basil");
    const { done, go } = await atWork("and mint");
    const before = kernel.sessions.get(chat);
    for (const opts of [{}, { text: "plant dill" }, { cut: true }]) await expect(kernel.rewind(chat, 0, { owner: true, ...opts })).rejects.toThrow(WORKING);
    const typed = await kernel.handleChannelTurn({ text: "/retry", userId: kernel.profile.ownerId, channel: "discord", conversationId: chat });
    expect(typed.reply).toBe(WORKING);
    expect(kernel.sessions.get(chat)).toEqual(before);
    go();
    await done;
    expect(spoken()).toEqual(["plant basil", "answer 1", "and mint", "answer 2"]);
    await kernel.rewind(chat, 1, { owner: true, text: "and dill" });
    expect(spoken()).toEqual(["plant basil", "answer 1", "and dill", "answer 3"]);
  });

  it("lets one of two pressed at once through", async () => {
    await say("plant basil");
    const both = await Promise.allSettled([kernel.rewind(chat, 0, { owner: true }), kernel.rewind(chat, 0, { owner: true, text: "plant dill" })]);
    expect(both.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    expect(spoken()).toEqual(["plant basil", "answer 2"]);
  });

  it("copies a chat at work as it stands, and neither writes in the other", async () => {
    await say("plant basil");
    const { done, go } = await atWork("and mint");
    const copy = (await kernel.rewind(chat, 1, { owner: true, forkTitle: "Copy" })).conversationId;
    const edited = (await kernel.rewind(chat, 1, { owner: true, forkTitle: "Edited", text: "and dill" })).conversationId;
    const copied = kernel.sessions.get(copy);
    expect(spoken(copy)).toEqual(["plant basil", "answer 1", "and mint"]);
    go();
    await done;
    expect(spoken()).toEqual(["plant basil", "answer 1", "and mint", "answer 2"]);
    expect(kernel.sessions.get(copy)).toEqual(copied);
    expect(spoken(edited)).toEqual(["plant basil", "answer 1", "and dill", "answer 3"]);
  });

  it("is refused while a message waits, which then runs on the history it was said after", async () => {
    await say("plant basil");
    const { done, go } = await atWork("and mint");
    // Another chat's words wait for a turn of their own.
    const queued = kernel.handleMessage("water it", { sessionId: chat, userId: kernel.profile.ownerId, from: { kind: "chat", name: "Main" } });
    await vi.waitFor(() => expect(kernel.pending.forConversation(chat)).toHaveLength(1));
    await expect(kernel.rewind(chat, 0, { owner: true })).rejects.toThrow(WORKING);
    go();
    await Promise.all([done, queued]);
    expect(spoken()).toEqual(["plant basil", "answer 1", "and mint", "answer 2", "water it", "answer 3"]);
  });

  it("cuts nothing while KOS is halted, which would run nothing after it", async () => {
    await say("plant basil");
    const before = kernel.sessions.get(chat);
    kernel.killSwitch.halt();
    await expect(kernel.rewind(chat, 0, { owner: true })).rejects.toThrow("KOS is halted: resume it, then try again.");
    expect(kernel.sessions.get(chat)).toEqual(before);
  });

  it("shows the model the picture and the file it came with, and marks the turn with them", async () => {
    const file = { type: "file" as const, name: "notes.txt", text: "sow in May" };
    kernel.sessions.set(chat, [
      { role: "user", content: [{ type: "text", text: "what is this" }, picture, file] },
      { role: "assistant", content: [{ type: "text", text: "A dog." }] },
    ]);
    for (const opts of [{}, { text: "and what is this" }]) {
      await kernel.rewind(chat, 0, { owner: true, ...opts });
      expect(sent.at(-1)!.pictures).toEqual([picture.data]);
      if (engine === "sdk") expect(sent.at(-1)!.words).toContain("sow in May");
      expect(kernel.sessions.get(chat)[0]!.content).toEqual([{ type: "text", text: opts.text ?? "what is this" }, picture, file]);
    }
    expect(kernel["chatTaints"].of(chat)).toEqual(expect.arrayContaining([{ kind: "file", where: "cat.png" }, { kind: "file", where: "notes.txt" }]));
  });

  it("asks a picture sent alone again", async () => {
    kernel.sessions.set(chat, [
      { role: "user", content: [{ type: "text", text: "" }, picture] },
      { role: "assistant", content: [{ type: "text", text: "A dog." }] },
    ]);
    await kernel.rewind(chat, 0, { owner: true });
    expect(sent.at(-1)!.pictures).toEqual([picture.data]);
  });

  if (engine === "api")
    it("is refused while an ask waits on the owner, which then runs in the chat it was asked in", async () => {
      await say("plant basil");
      const asked = await say("run the risky one");
      expect(asked.suspended).toBe(true);
      const [ask] = kernel.approvals.pending();
      const before = kernel.sessions.get(chat);
      for (const opts of [{}, { cut: true }]) await expect(kernel.rewind(chat, 0, { owner: true, ...opts })).rejects.toThrow("This chat waits on your decision: decide it, then try again.");
      expect(kernel.sessions.get(chat)).toEqual(before);
      await kernel.approve(ask!.id, undefined, { surface: "dashboard" });
      await asked.ended;
      expect(spoken().slice(0, 3)).toEqual(["plant basil", "answer 1", "run the risky one"]);
      await kernel.rewind(chat, 0, { owner: true });
      expect(spoken()[0]).toBe("plant basil");
    });

  it("counts /retry's message as the page does, past an approval's resume", async () => {
    const { RESUME_HEAD } = await import("./decisions.js");
    kernel.sessions.set(chat, [
      { role: "user", content: [{ type: "text", text: "plant basil" }] },
      { role: "user", content: [{ type: "text", text: `${RESUME_HEAD} the pending action:\n#7 danger.run approved, ran` }] },
      { role: "assistant", content: [{ type: "text", text: "done" }] },
    ]);
    await kernel.handleChannelTurn({ text: "/retry", userId: kernel.profile.ownerId, channel: "discord", conversationId: chat });
    await vi.waitFor(() => expect(spoken()).toEqual(["plant basil", "answer 1"]));
  });
});
