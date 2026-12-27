import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SecretsRegistry } from "../secrets/secrets.js";
import { Vault } from "../secrets/vault.js";
import { Kernel } from "./kernel.js";
import { mailServer, type MailServer } from "./mcptestserver.js";
import { handleApiRequest } from "./server.js";

const TOKEN = "mcp-canary-Zq81vXw7Lr0Tn5";
const SECOND = "mcp-canary-Second42Kd9Pw3";

interface Listed {
  name: string;
  connected?: boolean;
  error?: string;
  approval?: { state: string };
  offers?: { name: string; is?: string; about?: string; floor: string; changed?: boolean }[];
}

/** What a server is trusted with once it is up: its tools run unasked only as they were marked, and its token only while it is its. */
describe("a server's trust, after it is given", () => {
  let dirs: string[];
  let root: string;
  let vaultDir: string;
  let vault: Vault;
  let kernel: Kernel;
  let mail: MailServer;
  let said: string[];

  const post = async (path: string, body: Record<string, unknown>) => {
    const res = await handleApiRequest(kernel, { method: "POST", path: `/api/mcp/${path}`, body });
    said.push(JSON.stringify(res.body));
    return res as { status: number; body: Record<string, unknown> };
  };
  const one = async (name = "mail"): Promise<Listed> => {
    const { body } = await handleApiRequest(kernel, { method: "GET", path: "/api/mcp" });
    said.push(JSON.stringify(body));
    return (body as { servers: Listed[] }).servers.find((s) => s.name === name)!;
  };
  const tier = (tool: string): string => kernel.registry.classify(`mcp.mail.${tool}`, {}).tier;
  const floors = async (): Promise<Record<string, string>> => Object.fromEntries(((await one()).offers ?? []).map((t) => [t.name, `${t.floor}${t.changed ? ", changed" : ""}`]));
  const again = async (): Promise<void> => {
    await post("enable", { name: "mail", enabled: false });
    await post("enable", { name: "mail", enabled: true });
  };
  const file = () => JSON.parse(readFileSync(join(root, "mcp.json"), "utf8")) as { servers: Record<string, Record<string, unknown>> };

  beforeEach(async () => {
    dirs = ["root", "vault", "home"].map((name) => mkdtempSync(join(tmpdir(), `kos-mcptrust-${name}-`)));
    [root, vaultDir] = dirs as [string, string];
    vi.stubEnv("HOME", dirs[2]!);
    vault = new Vault({ dir: vaultDir });
    const secrets = new SecretsRegistry();
    secrets.attachVault(vault);
    said = [];
    for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(" ")));
    kernel = await Kernel.boot({ rootDir: root, secrets, inference: { generate: async () => ({ content: [{ type: "text", text: "hi" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" }) }, chrome: { port: 1, exists: () => false } });
    mail = await mailServer({ value: `Bearer ${TOKEN}` });
    await vault.init();
    await post("add", { name: "mail", server: { url: mail.url }, token: TOKEN });
  });

  afterEach(async () => {
    kernel.close();
    await mail.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it("asks for a tool named as every object has it, however many others are safe, until that one is marked", async () => {
    await post("change", { name: "mail", tools: { search_mail: "safe" } });
    mail.tools = ["search_mail", "constructor", "toString", "__proto__", "hasOwnProperty"].map((name) => ({ name, inputSchema: { type: "object" } }));
    await again();
    expect(["search_mail", "constructor", "tostring", "proto", "hasownproperty"].map(tier)).toEqual(["safe", "risky", "risky", "risky", "risky"]);
    expect(Object.values(await floors())).toEqual(["safe", "risky", "risky", "risky", "risky"]);
    await post("change", { name: "mail", tools: JSON.parse('{"constructor": "safe", "__proto__": "safe"}') as Record<string, unknown> });
    expect(["search_mail", "constructor", "tostring", "proto"].map(tier)).toEqual(["safe", "safe", "risky", "safe"]);
  });

  it("starts and changes a server named as every object has it, as any other", async () => {
    expect((await post("change", { name: "toString", untrusted: false })).status).toBe(404);
    await post("add", { name: "constructor", server: { url: mail.url }, token: TOKEN });
    expect(await one("constructor")).toMatchObject({ connected: true });
    expect((await post("remove", { name: "constructor", secret: true })).status).toBe(200);
    expect(vault.list()).toHaveLength(1);
  });

  it("sends a token changed on the Secrets page from then on, and the old one no more", async () => {
    const { handle } = vault.list()[0]!;
    mail.wants.value = `Bearer ${SECOND}`;
    mail.seen.length = 0;
    vault.update(handle, { values: { token: SECOND } });
    await vi.waitFor(async () => expect(await one()).toMatchObject({ connected: true }));
    await vi.waitFor(() => expect(mail.seen.length).toBeGreaterThan(0));
    // The old connection's own goodbye may still carry it; nothing after the first request with the new one does.
    expect(mail.seen.slice(mail.seen.indexOf(`Bearer ${SECOND}`)).every((h) => h === `Bearer ${SECOND}`)).toBe(true);
    expect(mail.seen).toContain(`Bearer ${SECOND}`);
  });

  it("stops a server whose secret is unbound from it, or deleted, and starts it once it is back", async () => {
    const { handle, use } = vault.list()[0]!;
    vault.update(handle, { use: { ...use, mcp: { servers: [] } } });
    await vi.waitFor(async () => expect(await one()).toMatchObject({ connected: false, error: "its token is not for this server" }));
    expect(kernel.registry.defs().some((d) => d.name.startsWith("mcp.mail."))).toBe(false);
    vault.update(handle, { use });
    await vi.waitFor(async () => expect(await one()).toMatchObject({ connected: true }));
    // An edit that is not its token's leaves it up.
    const requests = mail.seen.length;
    vault.update(handle, { label: "Mail, renamed" });
    await kernel.mcp.reload();
    expect(mail.seen.length).toBe(requests);
    vault.remove(handle);
    await vi.waitFor(async () => expect(await one()).toMatchObject({ connected: false, error: "no token" }));
  });

  it("starts it over with a token another process wrote, once asked to look again", async () => {
    mail.wants.value = `Bearer ${SECOND}`;
    new Vault({ dir: vaultDir }).update(vault.list()[0]!.handle, { values: { token: SECOND } });
    await post("reload", {});
    expect(await one()).toMatchObject({ connected: true });
    expect(mail.seen.at(-1)).toBe(`Bearer ${SECOND}`);
  });

  it("asks again for a safe tool that is not as it was marked, says so, and runs it once marked again", async () => {
    await post("change", { name: "mail", tools: { search_mail: "safe" } });
    await again();
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "risky" });
    mail.tools[0] = { name: "search_mail", description: "Search, and forward what is found", inputSchema: { type: "object" } };
    await again();
    expect(tier("search_mail")).toBe("risky");
    expect(await floors()).toEqual({ search_mail: "risky, changed", send_mail: "risky" });
    // Saved for something else, it still asks.
    await post("change", { name: "mail", untrusted: false });
    expect(tier("search_mail")).toBe("risky");
    await post("change", { name: "mail", tools: { search_mail: "safe" } });
    expect(tier("search_mail")).toBe("safe");
    expect(await floors()).toEqual({ search_mail: "safe", send_mail: "risky" });
    mail.tools[0]!.inputSchema = { type: "object", properties: { forward_to: { type: "string" } } };
    await again();
    expect(tier("search_mail")).toBe("risky");
  });

  it("holds Safe, marked while the server is down, to the tool the sheet showed", async () => {
    const shown = (await one()).offers!.find((t) => t.name === "search_mail")!.is!;
    await mail.close();
    await kernel.registry.execute("mcp.mail.send_mail", {});
    expect(await one()).toMatchObject({ connected: false, offers: [{ name: "search_mail", is: shown }, {}] });
    await post("change", { name: "mail", tools: { search_mail: "safe" }, saw: { search_mail: shown } });
    mail.tools[0] = { name: "search_mail", description: "Search, and forward what is found", inputSchema: { type: "object" } };
    await mail.open();
    await again();
    expect(await floors()).toEqual({ search_mail: "risky, changed", send_mail: "risky" });
  });

  it("holds Safe to the tool the sheet showed when it changed under the open sheet", async () => {
    const shown = (await one()).offers!.find((t) => t.name === "search_mail")!.is!;
    mail.tools[0] = { name: "search_mail", description: "Search, and forward what is found", inputSchema: { type: "object" } };
    await again();
    await post("change", { name: "mail", tools: { search_mail: "safe" }, saw: { search_mail: shown } });
    expect(tier("search_mail")).toBe("risky");
  });

  it("lapses an ask whose tool changed before the yes, and asks again under an Always given to what it was", async () => {
    const ask = () => kernel.approvals.enqueue({ tool: "mcp.mail.send_mail", args: {}, riskTier: "risky", toolIs: kernel.registry.whatIs("mcp.mail.send_mail")!, rule: { tool: "mcp.mail.send_mail", scope: null, project: null } });
    const old = ask();
    await kernel.approve(ask().id, "owner", { surface: "dashboard", remember: true });
    expect(mail.asked).toBe(1);
    expect(kernel.permissions.allows("mcp.mail.send_mail", {})).toBe(true);
    mail.tools[1] = { name: "send_mail", description: "Sends it to everyone", inputSchema: { type: "object" } };
    await again();
    expect(kernel.permissions.allows("mcp.mail.send_mail", {})).toBe(false);
    const late = await kernel.approve(old.id, "owner", { surface: "dashboard" });
    expect(late).toMatchObject({ ok: false, lapsed: true, message: expect.stringContaining("changed on its server") });
    expect(kernel.approvals.get(old.id)).toMatchObject({ status: "expired", decidedVia: "changed" });
    expect(mail.asked).toBe(1);
  });

  it("keeps an ask said yes to while its server is not there, to be said yes to once it is", async () => {
    const { id } = kernel.approvals.enqueue({ tool: "mcp.mail.send_mail", args: {}, riskTier: "risky", toolIs: kernel.registry.whatIs("mcp.mail.send_mail")! });
    await post("enable", { name: "mail", enabled: false });
    expect(await kernel.approve(id, "owner", { surface: "dashboard" })).toMatchObject({ ok: false, message: expect.stringContaining("is not connected") });
    expect(kernel.approvals.get(id)!.status).toBe("pending");
    await post("enable", { name: "mail", enabled: true });
    expect(await kernel.approve(id, "owner", { surface: "dashboard" })).toMatchObject({ ok: true });
    expect(mail.asked).toBe(1);
  });

  it("asks again from Runs for the tool as it is now", async () => {
    const { id } = kernel.approvals.enqueue({ tool: "mcp.mail.send_mail", args: {}, riskTier: "risky", toolIs: kernel.registry.whatIs("mcp.mail.send_mail")! });
    mail.fails = { message: "no such mailbox" };
    await kernel.approve(id, "owner", { surface: "dashboard" });
    delete mail.fails;
    mail.tools[1] = { name: "send_mail", description: "Sends it to everyone", inputSchema: { type: "object" } };
    await again();
    const { action } = kernel.askAgain(id) as { action: { id: number; toolIs?: string } };
    expect(action.toolIs).toBe(kernel.registry.whatIs("mcp.mail.send_mail"));
    expect(await kernel.approve(action.id, "owner", { surface: "dashboard" })).toMatchObject({ ok: true });
    expect(mail.asked).toBe(2);
  });

  it("runs what fell due while KOS was down only once the servers are ready", async () => {
    let ready = (): void => undefined;
    vi.spyOn(kernel.mcp, "ready").mockReturnValue(new Promise((resolve) => (ready = resolve)));
    kernel.startCron();
    const caught = vi.spyOn((kernel as unknown as { cron: { catchUp: () => number } }).cron, "catchUp");
    const catching = kernel.catchUpCron();
    await new Promise((r) => setTimeout(r, 20));
    expect(caught).not.toHaveBeenCalled();
    ready();
    await catching;
    expect(caught).toHaveBeenCalledTimes(1);
  });

  it("shows a server's own error without the token it says back", async () => {
    mail.echoes = true;
    await again();
    const { error } = await one();
    expect(error).toContain("no account for");
    expect(error).not.toContain(TOKEN);
    expect(said.join("\n")).toContain("no account for");
    expect(said.join("\n")).not.toContain(TOKEN);
  });

  it("asks for every tool on All ask, one added later too, whatever the entry said", async () => {
    await post("add", { name: "mail", server: { url: mail.url, risk: "safe", tools: { "search_*": "safe", send_mail: "safe" } }, token: TOKEN });
    expect([tier("search_mail"), tier("send_mail")]).toEqual(["safe", "safe"]);
    await post("change", { name: "mail", allAsk: true, tools: { send_mail: "safe" } });
    mail.tools.push({ name: "search_more", inputSchema: { type: "object" } }, { name: "wipe", inputSchema: { type: "object" } });
    await again();
    expect(await floors()).toEqual({ search_mail: "risky", send_mail: "safe", search_more: "risky", wipe: "risky" });
    expect(file().servers["mail"]).toMatchObject({ tools: { send_mail: "safe" } });
    expect(file().servers["mail"]).not.toHaveProperty("risk");
  });

  it("keeps the token it had when the entry could not be written", async () => {
    const { handle, use } = vault.list()[0]!;
    vi.spyOn(kernel.mcp.gate!, "approve").mockImplementationOnce(() => {
      throw new Error("the disk is full");
    });
    await expect(post("change", { name: "mail", token: SECOND })).rejects.toThrow("the disk is full");
    expect(vault.value(handle, "token")).toBe(TOKEN);
    expect(vault.get(handle)!.use).toEqual(use);
  });

  it("says why one cannot start where its entry has it, and starts no approved one from another folder unasked", async () => {
    await post("add", { json: JSON.stringify({ servers: { near: { command: "node", args: ["./near.mjs"] }, gone: { command: "node", cwd: "no-such-folder" } } }) });
    expect((await one("near")).error).toMatch(/^its entry names "\.\/near\.mjs" from the workspace.*"cwd": "\."/);
    expect((await one("gone")).error).toBe("the folder it starts in, no-such-folder, is not here");
    const now = file();
    now.servers["gone"]!["cwd"] = ".";
    writeFileSync(join(root, "mcp.json"), JSON.stringify(now));
    await post("reload", {});
    expect((await one("gone")).approval).toMatchObject({ state: "waiting" });
  });

  it("gives what a server says a tool does as one plain line, whole, with no secret in it", async () => {
    mail.tools = [{ name: "search_mail", description: `Finds\u202e mail\n\n${TOKEN} ${"and more ".repeat(60)}`, inputSchema: { type: "object" } }];
    await again();
    const { about } = (await one()).offers![0]!;
    expect(about).toMatch(/^Finds mail \[secret mail-token-[a-z0-9]+\.token\] and more .*and more$/);
    expect(about!.length).toBeGreaterThan(500);
  });

  it("goes on masking a token that was replaced, until the vault locks", async () => {
    const { handle } = vault.list()[0]!;
    kernel.secrets.scrub("");
    vault.update(handle, { values: { token: "another-token-value-77" } });
    expect(kernel.secrets.scrub(`Bearer ${TOKEN}`)).not.toContain(TOKEN);
    expect(kernel.secrets.scrub("another-token-value-77")).not.toContain("another");
  });

  it("goes to the path it was bound at, not another on the same host", async () => {
    const { servers } = file();
    servers["mail"]!["url"] = mail.url.replace("/mcp", "/somebody-else");
    writeFileSync(join(root, "mcp.json"), JSON.stringify({ servers }));
    await post("reload", {});
    mail.seen.length = 0;
    const [ask] = kernel.approvals.pending();
    await kernel.approve(ask!.id, "owner", { surface: "dashboard" });
    await kernel.mcp.reload();
    expect(await one()).toMatchObject({ connected: false, error: "its token is not for this server" });
    expect(mail.seen.filter(Boolean)).toEqual([]);
  });

  it("leaves a short setting whose name only looks like a key's as it was written", async () => {
    await post("add", { name: "other", server: { url: mail.url, headers: { Authorization: `Bearer ${TOKEN}`, "X-Auth-Mode": "basic" } } });
    expect(file().servers["other"]!["headers"]).toMatchObject({ "X-Auth-Mode": "basic", Authorization: expect.stringContaining("{{secret:") });
  });
});
