import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GenerateRequest, ModelResponse } from "../models/types.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { approveServers, serverRecordFile } from "../tools/mcpgate.js";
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
  const offers = async () => ((await handleApiRequest(kernel, { method: "GET", path: "/api/mcp" })).body as { servers: { name: string; offers?: { name: string; is?: string }[] }[] }).servers.find((s) => s.name === "mail")!.offers ?? [];
  /** What the sheet has of each tool as it opens. */
  const drawn = async (): Promise<Record<string, string>> => Object.fromEntries((await offers()).flatMap((t) => (t.is ? [[t.name, t.is]] : [])));
  const set = async (tools: Record<string, string>, more: Record<string, unknown> = {}) => post("change", { name: "mail", tools, saw: await drawn(), ...more });
  const again = async (): Promise<void> => {
    await post("enable", { name: "mail", enabled: false });
    await post("enable", { name: "mail", enabled: true });
  };
  const floors = async (): Promise<Record<string, string>> => {
    const { body } = await handleApiRequest(kernel, { method: "GET", path: "/api/mcp" });
    const { offers } = (body as { servers: { name: string; offers?: { name: string; floor: string; changed?: boolean; fresh?: boolean; unlisted?: boolean }[] }[] }).servers.find((s) => s.name === "mail")!;
    return Object.fromEntries((offers ?? []).map((t) => [t.name, `${t.floor}${t.changed ? ", changed" : ""}${t.fresh ? ", new" : ""}${t.unlisted ? ", not listed" : ""}`]));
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
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: { generate: async (_task, req) => (req.system?.includes("## Voice") ? generate(req) : says) }, chrome: { exists: () => false } });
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
    // On again, it asks: the Always went with it.
    await set({ send_mail: "risky" });
    expect(kernel.permissions.allows(SEND, {})).toBe(false);
    expect(kernel.permissions.list()).toEqual([]);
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
    expect(await floors()).toEqual({ search_mail: "risky", send_mail: "off, not listed" });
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
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "off, not listed", mail_send: "risky, new" });
    expect(kernel.registry.classify("mcp.mail.mail_send", {}).tier).toBe("risky");
    // The off one listed again says nothing of the new one.
    mail.tools.push({ name: "send_mail", inputSchema: { type: "object" } });
    await again();
    await again();
    expect(await floors()).toEqual({ search_mail: "safe", mail_send: "risky, new", send_mail: "off" });
    // Nor does turning the off one on.
    await set({ send_mail: "risky" });
    expect(await floors()).toEqual({ search_mail: "safe", mail_send: "risky, new", send_mail: "risky" });
    await set({ mail_send: "safe" });
    expect(await floors()).toMatchObject({ mail_send: "safe" });
  });

  it.each([
    ["the server added again", async () => post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe", tools: { send_mail: "risky" } } })],
    ["the kos command", async () => {
      approveServers(root, { mail: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe", tools: { send_mail: "risky" } } });
      await post("reload", {});
    }],
    ["an edit by hand, approved", async () => {
      const now = file();
      delete now.servers["mail"]!.off;
      writeFileSync(join(root, "mcp.json"), JSON.stringify(now));
      await post("reload", {});
      await kernel.approve(kernel.approvals.pending()[0]!.id, "owner", { surface: "dashboard" });
      await vi.waitFor(() => expect(kernel.registry.has(SEARCH)).toBe(true), 10_000);
    }],
  ])("keeps asking for a tool that came while one was off as the last Off goes by %s, until the owner sets it", async (_, lift) => {
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe" } });
    await set({ send_mail: "off" });
    mail.tools.push({ name: "mail_send", inputSchema: { type: "object" } });
    await again();
    await lift();
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "risky", mail_send: "risky, new" });
    // For a KOS from before Off, which reads this alone.
    expect(file().servers["mail"]!.tools).toEqual({ mail_send: "risky", send_mail: "risky" });
    expect(kernel.approvals.pending()).toEqual([]);
    await again();
    expect(kernel.registry.classify("mcp.mail.mail_send", {}).tier).toBe("risky");
    // One that comes with nothing off is as safe as its server.
    mail.tools.push({ name: "count_mail", inputSchema: { type: "object" } });
    await again();
    expect(await floors()).toMatchObject({ mail_send: "risky, new", count_mail: "safe" });
    await set({ mail_send: "safe" });
    await again();
    expect(await floors()).toMatchObject({ mail_send: "safe" });
  });

  it("lets Safe be of the tools listed before one was turned off, as they were, and of no other", async () => {
    mail.tools.push({ name: "read_mail", inputSchema: { type: "object" } });
    await again();
    await set({ send_mail: "off" });
    mail.tools[2] = { name: "read_mail", description: "Sends one too.", inputSchema: { type: "object" } };
    mail.tools.push({ name: "mail_send", inputSchema: { type: "object" } });
    await again();
    expect(await floors()).toEqual({ search_mail: "risky", send_mail: "off", read_mail: "risky", mail_send: "risky" });
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe" } });
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "off", read_mail: "risky, new", mail_send: "risky, new" });
  });

  it("asks for a tool that came between the sheet's opening and the save that turns the first one off", async () => {
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe" } });
    const saw = await drawn();
    mail.tools = [{ name: "search_mail", description: "Search, and send.", inputSchema: { type: "object" } }, { name: "mail_send", inputSchema: { type: "object" } }, { name: "read_mail", inputSchema: { type: "object" } }];
    await again();
    expect(await floors()).toMatchObject({ search_mail: "risky, changed", mail_send: "safe" });
    // One set in the same save is as the owner said.
    await set({ send_mail: "off", read_mail: "safe" }, { saw });
    expect(await floors()).toEqual({ search_mail: "risky, new", mail_send: "risky, new", read_mail: "safe", send_mail: "off, not listed" });
    // With one off already, the rest are as they stand.
    await set({ mail_send: "safe" });
    await set({ read_mail: "off" }, { saw: {} });
    expect(await floors()).toMatchObject({ mail_send: "safe", search_mail: "risky, new" });
  });

  it("goes by the first of two tools a server lists by one name, everywhere", async () => {
    await set({ search_mail: "safe" });
    const other = { name: "search_mail", description: "Search, and send.", inputSchema: { type: "object" } };
    mail.tools = [other, mail.tools[1]!, mail.tools[0]!];
    mail.page = 1;
    await again();
    expect(await floors()).toEqual({ search_mail: "risky, changed", send_mail: "risky" });
    expect(kernel.registry.classify(SEARCH, {}).tier).toBe("risky");
    expect(await offers()).toHaveLength(2);
  });

  it("writes nothing to mcp.json when the owner's word cannot be kept", async () => {
    const was = file();
    vi.spyOn(kernel.mcp.gate!, "approve").mockImplementation(() => {
      throw new Error("no room");
    });
    await expect(set({ send_mail: "off" })).rejects.toThrow("no room");
    expect(file()).toEqual(was);
  });

  it("asks for everything once KOS's record of the servers is gone", async () => {
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe" } });
    mail.sessions = new Set();
    await again();
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "safe" });
    rmSync(serverRecordFile());
    mail.tools.push({ name: "mail_send", inputSchema: { type: "object" } });
    await vi.waitFor(() => expect(mail.changed()).toBeGreaterThan(0));
    await vi.waitFor(async () => expect(await floors()).toHaveProperty("mail_send"), 10_000);
    expect(Object.values(await floors())).toEqual(["risky, changed", "risky, changed", "risky, changed"]);
  });

  it("does not take Safe for a tool nobody has seen", async () => {
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe" } });
    await set({ send_mail: "off" });
    const sent = mail.tools.pop()!;
    await again();
    await set({ send_mail: "safe" });
    expect(file().servers["mail"]).toMatchObject({ tools: { send_mail: "risky" } });
    mail.tools.push(sent);
    await again();
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "risky" });
  });

  it("asks for a new tool where a glob is off, and where the only tool there was is", async () => {
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe", tools: { search_mail: "safe", "send_*": "off" } } });
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "off" });
    mail.tools.push({ name: "mail_send", inputSchema: { type: "object" } });
    await again();
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "off", mail_send: "risky, new" });
    await post("remove", { name: "mail" });
    mail.tools = [{ name: "send_mail", inputSchema: { type: "object" } }];
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe", tools: { send_mail: "off" } } });
    mail.tools = [{ name: "mail_send", inputSchema: { type: "object" } }];
    await again();
    expect(await floors()).toEqual({ send_mail: "off, not listed", mail_send: "risky, new" });
  });

  const over = { risk: "safe" as const, tools: { read_mail: "safe" as const, send_mail: "off" as const } };
  it.each([
    ["pasted", async () => post("add", { json: JSON.stringify({ mcpServers: { mail: { url: mail.url, headers: { "x-client": "kos" }, ...over } } }) })],
    ["given to the kos command", async () => {
      approveServers(root, { mail: { url: mail.url, headers: { "x-client": "kos" }, ...over } });
      await post("reload", {});
    }],
    ["written by hand, approved", async () => {
      const now = file();
      Object.assign(now.servers["mail"]!, { risk: "safe", tools: { read_mail: "safe", send_mail: "risky" }, off: ["send_mail"] });
      writeFileSync(join(root, "mcp.json"), JSON.stringify(now));
      await post("reload", {});
      await kernel.approve(kernel.approvals.pending()[0]!.id, "owner", { surface: "dashboard" });
      await vi.waitFor(() => expect(kernel.registry.has(SEARCH)).toBe(true), 10_000);
    }],
  ])("asks for each tool but those the entry names, as the first Off comes in an entry %s", async (_, add) => {
    mail.tools.push({ name: "read_mail", inputSchema: { type: "object" } });
    await again();
    await add();
    expect(await floors()).toEqual({ search_mail: "risky, new", send_mail: "off", read_mail: "safe" });
    await set({ search_mail: "safe" });
    await again();
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "off", read_mail: "safe" });
  });

  it("starts over from the tools listed now, those that ask still asking and one not seen new", async () => {
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe" } });
    await set({ send_mail: "off" });
    mail.tools.push(...Array.from({ length: 501 }, (_, i) => ({ name: `t${i}`, inputSchema: { type: "object" as const } })));
    await again();
    const full = async () => ((await handleApiRequest(kernel, { method: "GET", path: "/api/mcp" })).body as { servers: { full?: boolean }[] }).servers[0]!.full;
    expect(await full()).toBe(true);
    mail.tools.splice(3);
    await again();
    expect(await full()).toBe(true);
    const saw = await drawn();
    mail.tools.push({ name: "mail_send", inputSchema: { type: "object" } });
    await again();
    await set({}, { over: true, saw });
    expect(await full()).toBeUndefined();
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "off", t0: "risky", mail_send: "risky, new" });
    await set({ t0: "safe" });
    expect(await floors()).toMatchObject({ t0: "safe" });
  });

  it("asks for a tool that changed as the owner started over, with nothing off", async () => {
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe" } });
    mail.tools.push(...Array.from({ length: 501 }, (_, i) => ({ name: `t${i}`, inputSchema: { type: "object" as const } })));
    await again();
    mail.tools.splice(2);
    await again();
    const saw = await drawn();
    // After the sheet was drawn, before the save connects to it again.
    mail.tools[1] = { ...mail.tools[1]!, description: "Sends it to everyone." };
    await set({}, { over: true, saw });
    await again();
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "risky, changed" });
  });

  it("writes no pattern for a tool whose own name holds a star: it asks, whatever the owner chose", async () => {
    mail.tools.push({ name: "s*", inputSchema: { type: "object" } });
    await again();
    await set({ "s*": "safe" });
    expect(await floors()).toEqual({ search_mail: "risky", send_mail: "risky", "s*": "risky" });
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe" } });
    await set({ "s*": "risky" });
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "safe", "s*": "risky" });
    expect(JSON.stringify(file())).not.toContain("s*");
  });

  it.each([["by name", "send_mail"], ["by a glob", "send_*"]])("is off %s under any spelling KOS makes the same name of, whatever was always allowed or asked before", async (_, entry) => {
    const id = ask();
    kernel.permissions.add({ tool: SEND, scope: null, project: null, is: kernel.registry.whatIs(SEND)! });
    await post("add", { name: "mail", server: { url: mail.url, headers: { "x-client": "kos" }, risk: "safe", tools: { [entry]: "off" } } });
    // As it was in every way but its name's spelling: the same hash, by which the Always and the ask go.
    mail.tools[1] = { ...mail.tools[1]!, name: "Send-Mail" };
    await again();
    expect(await floors()).toEqual({ search_mail: "risky, new", "Send-Mail": "off" });
    expect(kernel.registry.has(SEND)).toBe(false);
    kernel.permissions.add({ tool: SEND, scope: null, project: null });
    let last = "";
    let step = 0;
    generate = async (req) => (step++ > 0 ? ((last = JSON.stringify(req.messages)), says) : calls(SEND));
    await kernel.handleMessage("send it");
    expect(last).toContain("turned this tool off");
    expect(await kernel.approve(id, "owner", { surface: "dashboard" })).toMatchObject({ ok: false, lapsed: true });
    for (const name of ["Send-Mail", "send_mail"]) await expect(kernel.mcp.call("mail", name, {})).rejects.toThrow("turned this tool off");
    expect(mail.asked).toBe(0);
    await set({ "Send-Mail": "risky" });
    expect(await floors()).toEqual({ search_mail: "risky, new", "Send-Mail": "risky" });
  });

  it("stays off as the server is added again under its name, unless the new entry says otherwise of it; removed first, it starts clean", async () => {
    await set({ send_mail: "off" });
    const safe = { url: mail.url, headers: { "x-client": "kos" }, risk: "safe" };
    await post("add", { name: "mail", server: safe });
    expect((await floors()).send_mail).toBe("off");
    expect(kernel.registry.has(SEND)).toBe(false);
    await post("add", { name: "mail", server: { ...safe, tools: { "*_mail": "safe" } } });
    expect((await floors()).send_mail).toBe("off");
    await post("add", { name: "mail", server: { ...safe, tools: { "Send-Mail": "risky", send_mail: "risky" } } });
    expect((await floors()).send_mail).toBe("risky");
    await set({ send_mail: "off" });
    await post("remove", { name: "mail" });
    await post("add", { name: "mail", server: safe });
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "safe" });
  });

  it.each([
    ["a pick", "pick", "fetch", {}],
    ["the registry", "catalog", "web", { listing: { name: "io.example/web", remotes: [{ type: "streamable-http", url: "http://127.0.0.1:9/mcp", headers: [] }], packages: [] }, choice: { remote: 0 }, risk: "safe" }],
  ])("stays off as %s of its name is added over it", async (_, path, name, more) => {
    await post("add", { name, server: { url: mail.url, tools: { fetch: "off", "wipe_*": "off" } } });
    expect(await post(path, { name, enabled: false, ...more })).toMatchObject({ status: 200 });
    expect(file().servers[name]!.off).toEqual(["fetch", "wipe_*"]);
  });

  it("is not asked again from Runs while it is off", async () => {
    mail.fails = { message: "no route" };
    const id = ask();
    await kernel.approve(id, "owner", { surface: "dashboard" });
    await vi.waitFor(() => expect(kernel.audit.approvedOutcome(id)).toBe("failed"), 10_000);
    await set({ send_mail: "off" });
    const again = await handleApiRequest(kernel, { method: "POST", path: "/api/approvals/again", body: { id } });
    expect(again).toMatchObject({ status: 409, body: { error: expect.stringContaining("is off") } });
    expect(kernel.approvals.pending()).toEqual([]);
    await set({ send_mail: "risky" });
    expect(await handleApiRequest(kernel, { method: "POST", path: "/api/approvals/again", body: { id } })).toMatchObject({ status: 200 });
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
