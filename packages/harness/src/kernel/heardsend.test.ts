import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { ModelResponse } from "../models/types.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Kernel } from "./kernel.js";
import { handleApiRequest } from "./server.js";

const said = (content: ModelResponse["content"], stopReason: ModelResponse["stopReason"] = "end_turn"): ModelResponse => ({ content, stopReason, usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });

/** `POST /api/message` with `voice`: what a dashboard's microphone heard, taken as a device's heard words are. */
describe("words heard by the dashboard's microphone", () => {
  let root: string;
  let kernel: Kernel;
  let chat: string;
  /** What the model says next; "ok" once it runs out. */
  let script: ModelResponse[];
  let asked: string[];

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-heard-"));
    script = [];
    asked = [];
    const inference: Inference = { generate: async (_task, req) => (asked.push(JSON.stringify(req)), script.shift() ?? said([{ type: "text", text: "ok" }])) };
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference, chrome: { exists: () => false } });
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Mine" }).id;
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  const send = (text: string, more: Record<string, unknown> = {}, sessionId = chat) => handleApiRequest(kernel, { method: "POST", path: "/api/message", body: { sessionId, text, ...more } });
  const spoken = (id = chat) => kernel.sessions.get(id).filter((m) => m.role === "user" && m.origin?.spoken).length;

  it("reads no command in them, and keeps the mark on the message", async () => {
    expect((await send("/mode auto", { voice: true })).body).not.toHaveProperty("isCommand");
    expect(kernel.chatMode(chat).mode).toBe("ask");
    expect(spoken()).toBe(1);
    expect(kernel.chatTaint(chat)).toEqual([]);
    // Typed, the same words are the command.
    expect((await send("/mode auto")).body).toMatchObject({ isCommand: true });
  });

  it("taints the turn that takes words heard over a session, by the page's word or the host's own record", async () => {
    await send("open the report", { voice: true, duringSession: true });
    expect(kernel.chatTaint(chat)).toEqual([{ kind: "speech" }]);
    expect(asked.at(-1)).toContain("Heard by the microphone while KOS worked");

    const other = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Other" }).id;
    const ages: unknown[] = [];
    kernel.setHeardOverWork((ago) => (ages.push(ago), true));
    // The page saying otherwise changes nothing: the host's record stands.
    await send("open the report", { voice: true, duringSession: false, heardAgo: [90_000] }, other);
    expect(ages).toEqual([[90_000]]);
    expect(kernel.chatTaint(other)).toEqual([{ kind: "speech" }]);
  });

  it("carries both marks into a project's chat and KOS's own", async () => {
    const project = kernel.standUpProject({ name: "Sheds", type: "tracker" }).conversationId;
    const main = ((await handleApiRequest(kernel, { method: "GET", path: "/api/status" })).body as { orchestratorId: string }).orchestratorId;
    for (const id of [project, main]) {
      await send("/mode auto", { voice: true, duringSession: true }, id);
      expect(kernel.chatMode(id).mode).toBe("ask");
      expect(spoken(id)).toBe(1);
      expect(kernel.chatTaint(id)).toEqual([{ kind: "speech" }]);
    }
  });

  it("still asks under Auto for what words heard over a session lead to", async () => {
    kernel.setChatMode(chat, { mode: "auto" });
    script = [said([{ type: "tool_use", id: "t1", name: "files.rm", input: { path: "projects/x.txt" } }], "tool_use")];
    void send("delete it", { voice: true, duringSession: true });
    await expect.poll(() => kernel.approvals.pending().map((a) => a.taint)).toEqual([[{ kind: "speech" }]]);
  });

  it("takes the flag only when it is true, and only to tighten: anything else is a typed send, no more trusted than one without it", async () => {
    // A mark without the voice is no mark, and nothing but true is the voice.
    for (const voice of [undefined, false, "true", 1, {}, null]) {
      await send("hello", { voice, duringSession: true, heardAgo: "x", spoken: false });
    }
    expect(spoken()).toBe(0);
    expect(kernel.chatTaint(chat)).toEqual([]);
    // A chat already tainted stays so, whatever a send says of itself.
    await send("over there", { voice: true, duringSession: true });
    for (const more of [{}, { voice: false, duringSession: false }, { voice: true, duringSession: false, heardAgo: [0] }]) await send("carry on", more);
    expect(kernel.chatTaint(chat)).toEqual([{ kind: "speech" }]);
  });

  it("says on the status that KOS works a device, for the page to keep the room's words out of a draft", async () => {
    const status = async () => (await handleApiRequest(kernel, { method: "GET", path: "/api/status" })).body;
    expect(await status()).not.toHaveProperty("overWork");
    kernel.setHeardOverWork(() => true);
    expect(await status()).toMatchObject({ overWork: true });
  });

  it("keeps both marks when a waiting one is asked in a copy of the chat, and the mark when it is asked again", async () => {
    const waiting = kernel.pending.add(chat, "/mode auto", [], { via: "dashboard", spoken: true }, { owner: true, spoken: true, duringSession: true });
    const fork = await kernel.forkPending(kernel.pending.get(waiting)!);
    await expect.poll(() => spoken(fork)).toBe(1);
    expect(kernel.chatTaint(fork)).toEqual([{ kind: "speech" }]);
    expect(kernel.chatMode(fork).mode).toBe("ask");

    await send("/mode auto", { voice: true });
    await kernel.rewind(chat, 0, { owner: true });
    expect([spoken(), kernel.chatMode(chat).mode]).toEqual([1, "ask"]);
  });

  it("marks words said again as the page heard them, and leaves an overheard message's mark on an edit of it", async () => {
    const again = (body: Record<string, unknown>) => handleApiRequest(kernel, { method: "POST", path: "/api/conversations/rewind", body: { sessionId: chat, index: 0, ...body } });
    await send("open the report");
    await again({ text: "open the other", voice: true });
    expect([spoken(), kernel.chatTaint(chat)]).toEqual([1, []]);
    await again({ text: "typed now" });
    expect(spoken()).toBe(0);
    await again({ text: "open it", voice: true, duringSession: true });
    expect(kernel.chatTaint(chat)).toEqual([{ kind: "speech" }]);
    await again({ text: "open it, please" });
    expect([spoken(), asked.at(-1)]).toEqual([1, expect.stringContaining("Heard by the microphone while KOS worked")]);
  });
});
