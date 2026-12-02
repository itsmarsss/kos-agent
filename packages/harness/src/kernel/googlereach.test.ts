import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { SdkChatOptions } from "../chat/sdkchat.js";
import type { GoogleStatus } from "../google/connection.js";
import { googleToolRisk } from "../google/risk.js";
import type { GenerateRequest, ModelResponse } from "../models/types.js";
import type { McpStatus } from "../tools/mcp.js";
import { SecretsRegistry } from "../secrets/secrets.js";

/**
 * The owner's root chat and a project's thread read the owner's Google
 * account, and are told how it stands, on both engines. Guests and scoped
 * agents are not. The owner's chats run on the SDK engine, whose prompt is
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

const said = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
const lastWords = (req: GenerateRequest): string =>
  req.messages
    .at(-1)!
    .content.map((b) => (b.type === "text" ? b.text : ""))
    .join("\n");

const READS = ["mcp.google.get_events", "mcp.google.list_calendars", "mcp.google.search_gmail_messages"];
const WRITES = ["mcp.google.manage_event", "mcp.google.send_gmail_message"];
const CONNECTED = "Google: connected, read-only";

const signedIn: GoogleStatus = {
  client: { id: "client-1.apps.googleusercontent.com" },
  account: { email: "owner@example.com", scopes: [] } as unknown as GoogleStatus["account"],
  email: "owner@example.com",
  settings: { on: true, changes: false, send: false },
  missing: [],
  signingIn: false,
  jail: "kos",
  redirectUri: "http://localhost:1/oauth2callback",
};

describe("Google in the owner's own chats", () => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;
  let requests: GenerateRequest[];
  let status: GoogleStatus;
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
    vi.spyOn(kernel.google, "status").mockImplementation(() => status);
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

  it("offers a project's thread the same reads", async () => {
    const { slug } = kernel.standUpProject({ name: "School", type: "tracker" });
    await kernel.handleProjectTurn(slug, "what is on my calendar this week");
    const req = requests.at(-1)!;
    expect(offered(req)).toEqual(expect.arrayContaining(READS));
    for (const w of WRITES) expect(offered(req)).not.toContain(w);
    expect(lastWords(req)).toContain(CONNECTED);
  });

  it("says when the server is starting or the vault is locked, so the chat never guesses another way", async () => {
    live = { connected: false, tools: [] };
    await kernel.handleOrchestratorTurn("what is on my calendar");
    expect(lastWords(requests.at(-1)!)).toContain("Google: starting");
    status = { ...signedIn, client: null, vault: "the vault is locked; open it under Settings > Permissions > Secrets" };
    live = undefined;
    kernel.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
    await kernel.handleOrchestratorTurn("what is on my calendar");
    expect(sdk.asked.at(-1)!.prompt).toContain("Google: vault locked");
  });

  it("says nothing of Google when it was never set up", async () => {
    status = { ...signedIn, client: null, account: null, email: null };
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
