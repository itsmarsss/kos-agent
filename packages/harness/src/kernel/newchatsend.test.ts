import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CHAT_COMMANDS, NEEDS_CHAT } from "@kos/shared";

import type { Inference } from "../agent/loop.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Kernel } from "./kernel.js";
import { handleApiRequest } from "./server.js";

/** `POST /api/message` with `newChat`: typed where no chat is open, so nothing it says is about the chat it is sent to. */
describe("words typed on New chat", () => {
  let root: string;
  let kernel: Kernel;
  let main: string;
  const asked = vi.fn();

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-newchat-"));
    asked.mockClear();
    const inference: Inference = { generate: async () => (asked(), { content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" }) };
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference, chrome: { exists: () => false } });
    main = ((await handleApiRequest(kernel, { method: "GET", path: "/api/status" })).body as { orchestratorId: string }).orchestratorId;
  });
  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  const send = (text: string, more: Record<string, unknown> = {}) => handleApiRequest(kernel, { method: "POST", path: "/api/message", body: { sessionId: main, text, ...more } });
  const FILE = { attachments: [{ name: "notes.md", mediaType: "text/markdown", data: Buffer.from("words").toString("base64") }] };
  const aboutAChat = CHAT_COMMANDS.filter((c) => !c.noChat);

  it("runs no command about a chat, by any name in the table, with a file beside it or none", async () => {
    await send("hello");
    asked.mockClear();
    const run = vi.spyOn(kernel, "runCommandIn");
    const before = JSON.stringify([kernel.conversations.get(main), kernel.sessions.get(main), kernel.chatMode(main)]);
    const names = aboutAChat.flatMap((c) => [c.name, ...(c.aliases ?? []), ...(c.also ?? [])]);
    expect(names).toEqual(expect.arrayContaining(["mode", "clear", "reset", "done", "close", "instructions", "title", "summarize", "yes", "no"]));
    for (const name of names) {
      for (const words of [`/${name}`, `  /${name.toUpperCase()} auto`]) {
        for (const more of [{}, FILE]) expect(await send(words, { newChat: true, ...more }), words).toEqual({ status: 409, body: { error: NEEDS_CHAT } });
      }
    }
    expect([run.mock.calls.length, asked.mock.calls.length]).toEqual([0, 0]);
    expect(JSON.stringify([kernel.conversations.get(main), kernel.sessions.get(main), kernel.chatMode(main)])).toBe(before);
  });

  it("runs one about no chat, takes other words as a message, and heard ones never as a command", async () => {
    expect((await send("/status", { newChat: true })).body).toMatchObject({ isCommand: true });
    expect((await send("/etc/hosts is broken", { newChat: true })).body).not.toHaveProperty("isCommand");
    expect((await send("/mode auto", { newChat: true, voice: true })).body).not.toHaveProperty("isCommand");
    expect(kernel.chatMode(main).mode).toBe("ask");
  });

  it("does as before for a page that says nothing of it", async () => {
    expect((await send("/mode auto")).body).toMatchObject({ isCommand: true });
    expect(kernel.chatMode(main).mode).toBe("auto");
  });
});
