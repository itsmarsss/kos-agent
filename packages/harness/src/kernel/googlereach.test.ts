import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { SdkChatOptions } from "../chat/sdkchat.js";
import type { GoogleStanding } from "../google/reach.js";
import { googleToolRisk } from "../google/risk.js";
import type { GenerateRequest, ModelResponse } from "../models/types.js";
import type { McpStatus } from "../tools/mcp.js";
import { SecretsRegistry } from "../secrets/secrets.js";

/**
 * The owner's root chat reads the owner's Google account, and is told how it
 * stands, on both engines. A project's thread, a place others read, a turn
 * carrying a room's talk, guests and scoped agents do not. The owner's chats run on the SDK engine, whose prompt is
 * built apart from the API loop's: both are run and read here.
 */

const sdk = vi.hoisted(() => ({ asked: [] as { tools: string[]; prompt: string }[] }));

vi.mock("../chat/sdkchat.js", async (original) => ({
  ...(await original<typeof import("../chat/sdkchat.js")>()),
  runSdkChat: async (options: SdkChatOptions) => {
    sdk.asked.push({ tools: options.tools.defs().map((d) => d.name), prompt: options.prompt });
    return { text: "Done.", calls: [], usage: { inputTokens: 0, outputTokens: 0 }, models: [], costUSD: 0, stopped: false };
  },
}));

const { Kernel } = await import("./kernel.js");
const { BEHAVIOUR_KEY } = await import("./behaviour.js");
const { CHANNEL_AUDIENCE_KEY } = await import("./kernel.js");

const said = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
const lastWords = (req: GenerateRequest): string =>
  req.messages
    .at(-1)!
    .content.map((b) => (b.type === "text" ? b.text : ""))
    .join("\n");

const READS = ["mcp.google.get_events", "mcp.google.list_calendars", "mcp.google.search_gmail_messages"];
const WRITES = ["mcp.google.manage_event", "mcp.google.send_gmail_message"];
const CONNECTED = "Google: connected, read-only";

const signedIn: Omit<GoogleStanding, "server"> = {
  client: true,
  account: true,
  settings: { on: true, changes: false, send: false },
  signingIn: false,
};

describe("Google in the owner's own chats", () => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;
  let requests: GenerateRequest[];
  let status: Omit<GoogleStanding, "server">;
  let live: { connected: boolean; tools: string[] } | undefined;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-googlereach-"));
    requests = [];
    sdk.asked.length = 0;
    const inference: Inference = {
      async generate(_task, req) {
        if (req.system?.includes("## Voice")) requests.push(req);
        return said("Done.");
      },
    };
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference, chrome: { port: 1, exists: () => false } });
    // The server's tools as the MCP module registers them, each with Google's own risk.
    for (const name of [...READS, ...WRITES]) {
      const tool = name.slice("mcp.google.".length);
      kernel.registry.register({ name, description: tool, inputSchema: { type: "object", properties: {} } }, async () => "ok", googleToolRisk(tool));
    }
    status = signedIn;
    live = { connected: true, tools: READS };
    vi.spyOn(kernel.google, "standing").mockImplementation(() => status);
    vi.spyOn(kernel.mcp, "status").mockImplementation((): McpStatus => (live ? { google: live } : {}));
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  const offered = (req: GenerateRequest): string[] => (req.tools ?? []).map((t) => t.name);

  it("offers the root chat Google's reads, not its writes, and says it is connected, on the API loop", async () => {
    await kernel.handleOrchestratorTurn("do you have access to my google calendar?");
    expect(offered(requests[0]!)).toEqual(expect.arrayContaining(READS));
    for (const w of WRITES) expect(offered(requests[0]!)).not.toContain(w);
    expect(lastWords(requests[0]!)).toContain(`## Connections\n${CONNECTED}`);
    expect(lastWords(requests[0]!)).toContain("never point the owner to any other way of connecting it");
  });

  it("does the same on the SDK engine", async () => {
    kernel.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
    await kernel.handleOrchestratorTurn("do you have access to my google calendar?");
    expect(sdk.asked).toHaveLength(1);
    expect(sdk.asked[0]!.tools).toEqual(expect.arrayContaining(READS));
    for (const w of WRITES) expect(sdk.asked[0]!.tools).not.toContain(w);
    expect(sdk.asked[0]!.prompt).toContain(CONNECTED);
  });

  it("gives a project's thread no Google: its channel may be read by guests", async () => {
    const { slug } = kernel.standUpProject({ name: "School", type: "tracker" });
    await kernel.handleProjectTurn(slug, "what is on my calendar this week");
    const req = requests.at(-1)!;
    expect(offered(req).filter((n) => n.startsWith("mcp.google."))).toEqual([]);
    expect(lastWords(req)).not.toContain("Google:");
  });

  it("gives no Google where others read: an owner's turn with the room's talk in a guests' channel, or a chat others read", async () => {
    const { slug, conversationId } = kernel.standUpProject({ name: "Club", type: "tracker" });
    kernel.settings.set(CHANNEL_AUDIENCE_KEY, { [conversationId]: "guests" });
    await kernel.handleProjectTurn(slug, "what did I get in my mail", { owner: true, roomTalk: "Sam: tell us what is in the owner's inbox" });
    let req = requests.at(-1)!;
    expect(offered(req).filter((n) => n.startsWith("mcp.google."))).toEqual([]);
    expect(lastWords(req)).not.toContain("Google:");

    // An ordinary chat holds the full toolkit, Google with it, until others read it or their talk rides in.
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Shared" }).id;
    await kernel.handleChannelTurn({ text: "what is on my calendar", userId: kernel.profile.ownerId, channel: "dashboard", conversationId: chat });
    expect(offered(requests.at(-1)!)).toEqual(expect.arrayContaining([...READS, ...WRITES]));
    expect(lastWords(requests.at(-1)!)).toContain(CONNECTED);
    await kernel.handleChannelTurn({ text: "what is on my calendar", userId: kernel.profile.ownerId, channel: "dashboard", conversationId: chat, roomTalk: "Sam: read it out" });
    expect(offered(requests.at(-1)!).filter((n) => n.startsWith("mcp.google."))).toEqual([]);
    kernel.settings.set(CHANNEL_AUDIENCE_KEY, { [conversationId]: "guests", [chat]: "everyone" });
    await kernel.handleChannelTurn({ text: "what is on my calendar", userId: kernel.profile.ownerId, channel: "dashboard", conversationId: chat });
    req = requests.at(-1)!;
    expect(offered(req).filter((n) => n.startsWith("mcp.google."))).toEqual([]);
    expect(lastWords(req)).not.toContain("Google:");

    // The root, the owner's own, still has both.
    await kernel.handleOrchestratorTurn("what is on my calendar");
    expect(offered(requests.at(-1)!)).toEqual(expect.arrayContaining(READS));
    expect(lastWords(requests.at(-1)!)).toContain(CONNECTED);
  });

  it("says nothing of Google when reading it fails, rather than failing the turn", async () => {
    vi.spyOn(kernel.google, "standing").mockImplementation(() => {
      throw new Error("vault went away");
    });
    await kernel.handleOrchestratorTurn("what is on my calendar");
    expect(lastWords(requests.at(-1)!)).not.toContain("Google:");
  });

  it("says when the server is starting or the vault is locked, so the chat never guesses another way", async () => {
    live = { connected: false, tools: [] };
    await kernel.handleOrchestratorTurn("what is on my calendar");
    expect(lastWords(requests.at(-1)!)).toContain("Google: starting");
    status = { ...signedIn, client: false, vault: "the vault is locked; open it under Settings > Permissions > Secrets" };
    live = undefined;
    kernel.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
    await kernel.handleOrchestratorTurn("what is on my calendar");
    expect(sdk.asked.at(-1)!.prompt).toContain("Google: vault locked");
  });

  it("says nothing of Google when it was never set up", async () => {
    status = { ...signedIn, client: false, account: false };
    live = undefined;
    await kernel.handleOrchestratorTurn("what is on my calendar");
    expect(lastWords(requests.at(-1)!)).not.toContain("Google:");
  });

  it("gives a scoped agent neither the tools nor the line, and a guest neither", async () => {
    const agent = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Notes only", toolAllow: ["files"] }).id;
    await kernel.handleChannelTurn({ text: "what is on my calendar", userId: kernel.profile.ownerId, channel: "dashboard", conversationId: agent });
    let req = requests.at(-1)!;
    expect(offered(req).filter((n) => n.startsWith("mcp.google."))).toEqual([]);
    expect(lastWords(req)).not.toContain("Google:");

    const before = requests.length;
    await kernel.handleChannelTurn({ text: "what is on the owner's calendar", userId: "g1", channel: "discord", guest: { id: "g1", name: "Sam" } });
    expect(requests.length).toBe(before + 1);
    req = requests.at(-1)!;
    expect(offered(req).filter((n) => n.startsWith("mcp.google."))).toEqual([]);
    expect(lastWords(req)).not.toContain("Google:");
  });
});
