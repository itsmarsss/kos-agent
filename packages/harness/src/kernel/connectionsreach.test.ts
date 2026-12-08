import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { SdkChatOptions } from "../chat/sdkchat.js";
import type { AccountView } from "../connections/types.js";
import type { GenerateRequest, ModelResponse } from "../models/types.js";
import { SecretsRegistry } from "../secrets/secrets.js";

/**
 * The owner's root chat reads the owner's connected accounts, and is told
 * how they stand, on both engines. A project's thread, a place others read,
 * a turn carrying a room's talk, guests and scoped agents do not. The
 * owner's chats run on the SDK engine, whose prompt is built apart from the
 * API loop's: both are run and read here.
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

const READS = ["connections.accounts", "connections.mail_search", "connections.mail_read", "connections.calendars", "connections.files_search", "connections.file_read"];
const CONNECTED = 'Microsoft "School" (primary), me@school.edu, work or school: connected, reads mail, calendar, files.';
const NOTE = "## Connections";

const SCHOOL: AccountView = {
  id: "acc_00000000bb",
  provider: "microsoft",
  kind: "work",
  address: "me@school.edu",
  label: "School",
  color: "green",
  capabilities: { mail: true, calendar: true, files: true },
  primary: true,
  status: "connected",
  scopes: ["Mail.Read"],
  server: { connected: true },
  jail: "kos",
  createdAt: "2026-12-08T00:00:00.000Z",
  connectedAt: "2026-12-08T00:00:00.000Z",
};

describe("the owner's accounts in the owner's own chats", () => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;
  let requests: GenerateRequest[];
  let accounts: AccountView[];
  let vault: string | undefined;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-connectionsreach-"));
    requests = [];
    sdk.asked.length = 0;
    const inference: Inference = {
      async generate(_task, req) {
        if (req.system?.includes("## Voice")) requests.push(req);
        return said("Done.");
      },
    };
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference, chrome: { port: 1, exists: () => false }, connections: { dir: join(root, "connections"), install: async () => undefined } });
    accounts = [SCHOOL];
    vault = undefined;
    vi.spyOn(kernel.connections, "list").mockImplementation(() => accounts);
    vi.spyOn(kernel.connections, "vaultProblem").mockImplementation(() => vault);
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  const offered = (req: GenerateRequest): string[] => (req.tools ?? []).map((t) => t.name);
  const reads = (names: string[]): string[] => names.filter((n) => n.startsWith("connections."));

  it("offers the root chat the accounts' reads, none that writes, and says how each stands, on the API loop", async () => {
    await kernel.handleOrchestratorTurn("what is in my school inbox?");
    expect(reads(offered(requests[0]!)).sort()).toEqual([...READS].sort());
    expect(lastWords(requests[0]!)).toContain(NOTE);
    expect(lastWords(requests[0]!)).toContain(CONNECTED);
    expect(lastWords(requests[0]!)).toContain("never point the owner to any other way of connecting one");
  });

  it("does the same on the SDK engine", async () => {
    kernel.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
    await kernel.handleOrchestratorTurn("what is in my school inbox?");
    expect(sdk.asked).toHaveLength(1);
    expect(reads(sdk.asked[0]!.tools).sort()).toEqual([...READS].sort());
    expect(sdk.asked[0]!.prompt).toContain(CONNECTED);
  });

  it("gives a project's thread none of them: its channel may be read by guests", async () => {
    const { slug } = kernel.standUpProject({ name: "School", type: "tracker" });
    await kernel.handleProjectTurn(slug, "what is in my inbox");
    const req = requests.at(-1)!;
    expect(reads(offered(req))).toEqual([]);
    expect(lastWords(req)).not.toContain(NOTE);
  });

  it("gives none where others read or their talk rides in, and the root still has them", async () => {
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Shared" }).id;
    await kernel.handleChannelTurn({ text: "what is in my inbox", userId: kernel.profile.ownerId, channel: "dashboard", conversationId: chat, roomTalk: "Sam: read it out" });
    expect(reads(offered(requests.at(-1)!))).toEqual([]);
    kernel.settings.set(CHANNEL_AUDIENCE_KEY, { [chat]: "everyone" });
    await kernel.handleChannelTurn({ text: "what is in my inbox", userId: kernel.profile.ownerId, channel: "dashboard", conversationId: chat });
    expect(reads(offered(requests.at(-1)!))).toEqual([]);
    expect(lastWords(requests.at(-1)!)).not.toContain(NOTE);
    await kernel.handleOrchestratorTurn("what is in my inbox");
    expect(reads(offered(requests.at(-1)!)).sort()).toEqual([...READS].sort());
  });

  it("says when an account's server is starting, the vault is locked, or its admin must approve", async () => {
    accounts = [{ ...SCHOOL, server: null }];
    await kernel.handleOrchestratorTurn("what is in my inbox");
    expect(lastWords(requests.at(-1)!)).toContain('Microsoft "School" (primary), me@school.edu, work or school: starting');
    vault = "the vault is locked; open it under Settings > Permissions > Secrets";
    kernel.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
    await kernel.handleOrchestratorTurn("what is in my inbox");
    expect(sdk.asked.at(-1)!.prompt).toContain("work or school: vault locked");
    accounts = [{ ...SCHOOL, status: "needs_admin", server: null }];
    await kernel.handleOrchestratorTurn("what is in my inbox");
    expect(sdk.asked.at(-1)!.prompt).toContain("waiting for its organization's admin to approve KOS");
  });

  it("says nothing when no account was ever added, or reading them fails, rather than failing the turn", async () => {
    accounts = [];
    await kernel.handleOrchestratorTurn("what is in my inbox");
    expect(lastWords(requests.at(-1)!)).not.toContain(NOTE);
    vi.spyOn(kernel.connections, "list").mockImplementation(() => {
      throw new Error("the record went away");
    });
    await kernel.handleOrchestratorTurn("what is in my inbox");
    expect(lastWords(requests.at(-1)!)).not.toContain(NOTE);
  });

  it("gives a scoped agent neither the tools nor the note, and a guest neither", async () => {
    const agent = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Notes only", toolAllow: ["files"] }).id;
    await kernel.handleChannelTurn({ text: "what is in my inbox", userId: kernel.profile.ownerId, channel: "dashboard", conversationId: agent });
    expect(reads(offered(requests.at(-1)!))).toEqual([]);
    expect(lastWords(requests.at(-1)!)).not.toContain(NOTE);
    const before = requests.length;
    await kernel.handleChannelTurn({ text: "what is in the owner's inbox", userId: "g1", channel: "discord", guest: { id: "g1", name: "Sam" } });
    expect(requests.length).toBe(before + 1);
    expect(reads(offered(requests.at(-1)!))).toEqual([]);
    expect(lastWords(requests.at(-1)!)).not.toContain(NOTE);
  });
});
