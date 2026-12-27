import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GenerateRequest, ModelResponse } from "../models/types.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Kernel } from "./kernel.js";
import { mailServer, type MailServer } from "./mcptestserver.js";
import { handleApiRequest } from "./server.js";

const SEND = "mcp.mail.send_mail";
const SEARCH = "mcp.mail.search_mail";
const usage = { inputTokens: 0, outputTokens: 0 };
const says: ModelResponse = { content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage, model: "stub" };
const calls = (name: string): ModelResponse => ({ content: [{ type: "tool_use", id: "t1", name, input: {} }], stopReason: "tool_use", usage, model: "stub" });

/** A tool of a server the owner turned off: KOS is not told of it, and no yes, rule or name runs it. */
describe("a server's tool that is off", () => {
  let dirs: string[];
  let root: string;
  let kernel: Kernel;
  let mail: MailServer;
  let generate: (req: GenerateRequest) => Promise<ModelResponse>;

  const post = async (path: string, body: Record<string, unknown>) => (await handleApiRequest(kernel, { method: "POST", path: `/api/mcp/${path}`, body })) as { status: number; body: Record<string, unknown> };
  const set = (tools: Record<string, string>, more: Record<string, unknown> = {}) => post("change", { name: "mail", tools, ...more });
  const again = async (): Promise<void> => {
    await post("enable", { name: "mail", enabled: false });
    await post("enable", { name: "mail", enabled: true });
  };
  const floors = async (): Promise<Record<string, string>> => {
    const { body } = await handleApiRequest(kernel, { method: "GET", path: "/api/mcp" });
    const { offers } = (body as { servers: { name: string; offers?: { name: string; floor: string; changed?: boolean }[] }[] }).servers.find((s) => s.name === "mail")!;
    return Object.fromEntries((offers ?? []).map((t) => [t.name, `${t.floor}${t.changed ? ", changed" : ""}`]));
  };
  const told = (req: GenerateRequest): string[] => (req.tools ?? []).map((t) => t.name).filter((name) => name.startsWith("mcp.mail."));
  const ask = (tool = SEND) => kernel.approvals.enqueue({ tool, args: {}, riskTier: "risky", toolIs: kernel.registry.whatIs(tool)!, rule: { tool, scope: null, project: null } }).id;
  const file = () => JSON.parse(readFileSync(join(root, "mcp.json"), "utf8")) as { servers: Record<string, { tools?: Record<string, string>; off?: string[]; risk?: string }> };

  beforeEach(async () => {
    dirs = ["root", "home"].map((name) => mkdtempSync(join(tmpdir(), `kos-mcpoff-${name}-`)));
    root = dirs[0]!;
    vi.stubEnv("HOME", dirs[1]!);
    for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    generate = async () => says;
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: { generate: async (_task, req) => (req.system?.includes("## Voice") ? generate(req) : says) }, chrome: { port: 1, exists: () => false } });
    mail = await mailServer({ header: "x-client", value: "kos" });
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" } } });
    expect(await floors()).toEqual({ search_mail: "risky", send_mail: "risky" });
  });

  afterEach(async () => {
    kernel.close();
    await mail.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it.each([["the owner's chat", true], ["a run nobody attends", false]])("is not in what the model is told, in %s", async (_, attended) => {
    await set({ send_mail: "off", search_mail: "safe" });
    let seen: string[] = [];
    generate = async (req) => ((seen = told(req)), says);
    await kernel.handleMessage("hello", { attended });
    expect(seen).toEqual([SEARCH]);
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "off" });
  });

  it("is refused by name in a turn that was told of it before, whatever was always allowed", async () => {
    kernel.permissions.add({ tool: SEND, scope: null, project: null, is: kernel.registry.whatIs(SEND)! });
    let step = 0;
    let last = "";
    generate = async (req) => {
      if (step++ > 0) return (last = JSON.stringify(req.messages)), says;
      expect(told(req)).toContain(SEND);
      await set({ send_mail: "off" });
      return calls(SEND);
    };
    await kernel.handleMessage("send it");
    expect(last).toContain("The owner turned this tool off");
    expect(mail.asked).toBe(0);
    // On again, the owner's Always stands for the tool as it was.
    await set({ send_mail: "risky" });
    expect(kernel.permissions.allows(SEND, {})).toBe(true);
  });

  it("refuses an ask that waited, on the yes that comes later, and says why", async () => {
    const { id: chat } = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Mail" });
    const { id } = kernel.approvals.enqueue({ tool: SEND, args: {}, riskTier: "risky", conversationId: chat, toolIs: kernel.registry.whatIs(SEND)! });
    await set({ send_mail: "off" });
    expect(await kernel.approve(id, "owner", { surface: "dashboard", remember: true })).toMatchObject({ ok: false, lapsed: true, message: expect.stringContaining("is off") });
    expect(kernel.approvals.get(id)).toMatchObject({ status: "expired", decidedVia: "off" });
    expect(JSON.stringify(kernel.sessions.get(chat))).toContain("the owner turned its tool off");
    expect(mail.asked).toBe(0);
  });

  it("refuses the ask a turn waits on, and tells that turn", async () => {
    let step = 0;
    let last = "";
    generate = async (req) => (step++ > 0 ? ((last = JSON.stringify(req.messages)), says) : calls(SEND));
    const { id: chat } = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Mail" });
    void kernel.handleMessage("send it", { sessionId: chat });
    await vi.waitFor(() => expect(kernel.approvals.pending()).toHaveLength(1), 10_000);
    const { id } = kernel.approvals.pending()[0]!;
    await set({ send_mail: "off" });
    expect(await kernel.approve(id, "owner", { surface: "dashboard" })).toMatchObject({ ok: false, lapsed: true });
    // The chat was answered "waiting on you" at the ask; its turn goes on behind.
    await vi.waitFor(() => expect(last).toContain("the owner turned the tool off"), 10_000);
    expect(JSON.stringify(kernel.sessions.get(chat))).not.toContain("nobody decided");
    expect(mail.asked).toBe(0);
  });

  it("is refused while its server is down or not up yet, as while it is up", async () => {
    const id = ask();
    await set({ send_mail: "off" });
    await mail.close();
    await again();
    expect(await kernel.registry.execute(SEND, {})).toMatchObject({ isError: true, content: expect.stringContaining("turned this tool off") });
    expect(await kernel.approve(id, "owner", { surface: "dashboard" })).toMatchObject({ ok: false, lapsed: true });
    await mail.open();
  });

  it("stays off on All ask, and under a server that is safe whole", async () => {
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe" } });
    await set({ send_mail: "off" });
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "off" });
    await set({}, { allAsk: true });
    expect(await floors()).toEqual({ search_mail: "risky", send_mail: "off" });
    await set({ send_mail: "risky" });
    expect(await floors()).toEqual({ search_mail: "risky", send_mail: "risky" });
    expect(file().servers["mail"]).not.toHaveProperty("off");
  });

  it("stays off by its name, described otherwise, gone, and back", async () => {
    await set({ send_mail: "off" });
    mail.tools[1] = { name: "send_mail", description: "Sends it to everyone", inputSchema: { type: "object" } };
    await again();
    expect(await floors()).toMatchObject({ send_mail: "off" });
    mail.tools.pop();
    await again();
    expect(await floors()).toEqual({ search_mail: "risky" });
    mail.tools.push({ name: "send_mail", inputSchema: { type: "object" } });
    await again();
    expect(await floors()).toMatchObject({ send_mail: "off" });
    expect(kernel.registry.has(SEND)).toBe(false);
  });

  it("asks for a tool that came as an off one went, under a server that is safe whole: it can be the same by another name", async () => {
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe" } });
    await set({ send_mail: "off" });
    mail.tools[1] = { name: "mail_send", inputSchema: { type: "object" } };
    await again();
    expect(await floors()).toEqual({ search_mail: "safe", mail_send: "risky, changed" });
    expect(kernel.registry.classify("mcp.mail.mail_send", {}).tier).toBe("risky");
    await set({ mail_send: "safe" });
    expect(await floors()).toEqual({ search_mail: "safe", mail_send: "safe" });
  });

  it("is written so that a KOS from before it asks, never runs it", async () => {
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe", tools: { "*_mail": "safe" } } });
    await set({ send_mail: "off" });
    // Such a KOS reads `tools` alone, its first match, and knows two words there.
    expect(file().servers["mail"]).toMatchObject({ risk: "safe", tools: { send_mail: "risky", "*_mail": "safe" }, off: ["send_mail"] });
    expect(Object.keys(file().servers["mail"]!.tools!)[0]).toBe("send_mail");
  });

  it("is turned on by the owner alone: off lifted in the file, the server waits for their yes", async () => {
    await set({ send_mail: "off" });
    const now = file();
    delete now.servers["mail"]!.off;
    writeFileSync(join(root, "mcp.json"), JSON.stringify(now));
    await post("reload", {});
    expect(kernel.registry.has(SEND)).toBe(false);
    expect(kernel.approvals.pending().map((a) => a.tool)).toEqual(["mcp.trust"]);
  });

  it("holds for KOS's own call of the server too", async () => {
    await set({ send_mail: "off" });
    await expect(kernel.mcp.call("mail", "send_mail", {})).rejects.toThrow("turned this tool off");
    expect(mail.asked).toBe(0);
  });
});
