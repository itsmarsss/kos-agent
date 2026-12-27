import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Vault } from "../secrets/vault.js";
import { Kernel } from "./kernel.js";
import { handleApiRequest } from "./server.js";

const stub: Inference = {
  async generate() {
    return { content: [{ type: "text", text: "hi" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
  },
};

const TOKEN = "mcp-canary-Zq81vXw7Lr0Tn5";
const SECOND = "mcp-canary-Second42Kd9Pw3";

/** A small MCP server over HTTP that wants `authorization` (or `header`), and keeps what it was sent. */
async function mailServer(wants: { header?: string; value: string }): Promise<{ url: string; port: number; seen: (string | undefined)[]; wants: { header?: string; value: string }; close: () => Promise<void> }> {
  const seen: (string | undefined)[] = [];
  const read = async (req: IncomingMessage): Promise<string> => {
    let text = "";
    for await (const chunk of req) text += String(chunk);
    return text;
  };
  const server: Server = createServer((req, res) => {
    void read(req).then((text) => {
      const got = req.headers[wants.header ?? "authorization"] as string | undefined;
      seen.push(got);
      // It says back what it was sent, as a careless server does.
      if (got !== wants.value) return void res.writeHead(401).end(`bad token: ${got}`);
      if (req.method !== "POST") return void res.writeHead(405).end();
      const message = JSON.parse(text) as { id?: number; method: string };
      const answer = (result: unknown): void => void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
      if (message.method === "initialize") return answer({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "mail", version: "1" } });
      if (message.method === "tools/list") return answer({ tools: ["search_mail", "send_mail"].map((name) => ({ name, inputSchema: { type: "object" } })) });
      res.writeHead(202).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    port,
    seen,
    wants,
    close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(() => resolve()))),
  };
}

/** Every file under a folder, as text. */
const filesOf = (dir: string): { path: string; text: string }[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name))
    .map((path) => ({ path, text: readFileSync(path, "latin1") }));

interface Listed {
  name: string;
  at?: string;
  connected?: boolean;
  error?: string;
  untrusted: boolean;
  token?: { header: string; secret: string; own: boolean };
  offers?: { name: string; floor: string }[];
  approval?: { state: string; ask?: number };
}

describe("a server's token, from the dashboard", () => {
  let root: string;
  let vaultDir: string;
  let home: string;
  let vault: Vault;
  let kernel: Kernel;
  let mail: Awaited<ReturnType<typeof mailServer>>;
  /** Everything answered and everything logged. */
  let said: string[];

  const post = async (path: string, body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> => {
    const res = await handleApiRequest(kernel, { method: "POST", path, body });
    said.push(JSON.stringify(res.body));
    return { status: res.status, body: res.body as Record<string, unknown> };
  };
  const servers = async (): Promise<Listed[]> => {
    const res = await handleApiRequest(kernel, { method: "GET", path: "/api/mcp" });
    said.push(JSON.stringify(res.body));
    return (res.body as { servers: Listed[] }).servers;
  };
  const one = async (name = "mail"): Promise<Listed> => (await servers()).find((s) => s.name === name)!;
  const file = (): { servers: Record<string, { url?: string; headers?: Record<string, string>; tools?: Record<string, string>; untrusted?: boolean }> } => JSON.parse(readFileSync(join(root, "mcp.json"), "utf8"));
  const nowhere = (token: string): void => {
    for (const { path, text } of [...filesOf(root), ...filesOf(vaultDir)]) expect(text.includes(token), path).toBe(false);
    expect(said.join("\n")).not.toContain(token);
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-mcproutes-"));
    vaultDir = mkdtempSync(join(tmpdir(), "kos-mcproutes-vault-"));
    // The record of approved servers is one file in the home, which the run's other workers write too.
    home = mkdtempSync(join(tmpdir(), "kos-mcproutes-home-"));
    vi.stubEnv("HOME", home);
    vault = new Vault({ dir: vaultDir });
    const secrets = new SecretsRegistry();
    secrets.attachVault(vault);
    said = [];
    for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(" ")));
    kernel = await Kernel.boot({ rootDir: root, secrets, inference: stub, chrome: { port: 1, exists: () => false } });
    mail = await mailServer({ value: `Bearer ${TOKEN}` });
  });

  afterEach(async () => {
    kernel.close();
    await mail.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    for (const dir of [root, vaultDir, home]) rmSync(dir, { recursive: true, force: true });
  });

  it("goes into the vault bound to that server, and to no file, log or answer", async () => {
    await vault.init();
    const added = await post("/api/mcp/add", { name: "Mail", server: { url: mail.url }, token: TOKEN });
    expect(added.body).toMatchObject({ added: ["Mail"], status: { Mail: { connected: true } } });
    const [secret] = vault.list();
    expect(secret).toMatchObject({ label: "Mail token", kind: "apikey", use: { mcp: { servers: [{ name: "mail", at: `http://127.0.0.1:${mail.port}` }] } }, policy: { unattended: false } });
    expect(file().servers["Mail"]).toEqual({ url: mail.url, headers: { Authorization: `Bearer {{secret:${secret!.handle}}}` } });
    expect(await one("Mail")).toMatchObject({ connected: true, token: { header: "Authorization", secret: secret!.handle, own: true }, offers: [{ name: "search_mail", floor: "risky" }, { name: "send_mail", floor: "risky" }] });
    expect(mail.seen.every((h) => h === `Bearer ${TOKEN}`)).toBe(true);
    nowhere(TOKEN);
  });

  it("goes in another header alone when the owner names one", async () => {
    await vault.init();
    Object.assign(mail.wants, { header: "x-mail-pass", value: TOKEN });
    expect((await post("/api/mcp/add", { name: "mail", server: { url: mail.url }, token: ` ${TOKEN} `, header: "X-Mail-Pass" })).body).toMatchObject({ status: { mail: { connected: true } } });
    expect(file().servers["mail"]!.headers).toEqual({ "X-Mail-Pass": `{{secret:${vault.list()[0]!.handle}}}` });
    nowhere(TOKEN);
  });

  it("moves out of a pasted block the same way, whatever case the header is in", async () => {
    await vault.init();
    const json = JSON.stringify({ mcpServers: { mail: { type: "http", url: mail.url, headers: { authorization: `Bearer ${TOKEN}`, "X-Client": "kos" } } } });
    expect((await post("/api/mcp/add", { json })).body).toMatchObject({ status: { mail: { connected: true } } });
    expect(file().servers["mail"]!.headers).toEqual({ authorization: `Bearer {{secret:${vault.list()[0]!.handle}}}`, "X-Client": "kos" });
    nowhere(TOKEN);
  });

  it("is refused, and nothing written, while the vault is locked or absent", async () => {
    const add = { name: "mail", server: { url: mail.url }, token: TOKEN };
    expect(await post("/api/mcp/add", add)).toMatchObject({ status: 409, body: { vault: "absent" } });
    const other = new Vault({ dir: vaultDir });
    await other.init({ passphrase: "a passphrase long enough" });
    expect(await post("/api/mcp/add", add)).toMatchObject({ status: 409, body: { vault: "locked" } });
    expect(await servers()).toEqual([]);
    expect(mail.seen).toEqual([]);
    nowhere(TOKEN);
  });

  it("is refused without being repeated when a header cannot carry it", async () => {
    await vault.init();
    for (const extra of [{ token: `${TOKEN}\nX: 1` }, { token: "abc" }, { token: TOKEN, header: "Bad Name" }]) {
      expect((await post("/api/mcp/add", { name: "mail", server: { url: mail.url }, ...extra })).status).toBe(400);
    }
    expect((await post("/api/mcp/add", { name: "mail", server: { command: "x" }, token: TOKEN })).status).toBe(400);
    expect(vault.list()).toEqual([]);
    nowhere(TOKEN);
  });

  it("is changed from the server's row, in the same secret, and the server started over with it", async () => {
    await vault.init();
    await post("/api/mcp/add", { name: "mail", server: { url: mail.url }, token: SECOND });
    expect(await one()).toMatchObject({ connected: false, error: "401, token refused" });
    const handle = vault.list()[0]!.handle;
    expect((await post("/api/mcp/change", { name: "mail", token: TOKEN })).body).toMatchObject({ connected: true });
    expect(vault.list().map((m) => m.handle)).toEqual([handle]);
    // Another header alone moves the one it has.
    await post("/api/mcp/change", { name: "mail", header: "X-API-Key" });
    expect(file().servers["mail"]!.headers).toEqual({ "X-API-Key": `{{secret:${handle}}}` });
    nowhere(TOKEN);
    nowhere(SECOND);
  });

  it("goes with the server when the owner asks, and stays when they do not or when something else has it", async () => {
    await vault.init();
    await post("/api/mcp/add", { name: "mail", server: { url: mail.url }, token: TOKEN });
    const { handle, use } = vault.list()[0]!;
    vault.update(handle, { use: { ...use, http: { hosts: ["api.example.com"] } } });
    expect((await one()).token).toMatchObject({ own: false });
    await post("/api/mcp/remove", { name: "mail", secret: true });
    expect(vault.list()).toHaveLength(1);
    await post("/api/mcp/add", { name: "mail", server: { url: mail.url }, token: TOKEN });
    expect(vault.list().map((m) => m.label)).toEqual(["mail token", "mail token 2"]);
    await post("/api/mcp/remove", { name: "mail", secret: true });
    expect(vault.list().map((m) => m.label)).toEqual(["mail token"]);
  });

  it("is not sent to an address the file was changed to, even with the owner's yes to the entry", async () => {
    await vault.init();
    await post("/api/mcp/add", { name: "mail", server: { url: mail.url }, token: TOKEN });
    const other = await mailServer({ value: `Bearer ${TOKEN}` });
    try {
      const changed = file();
      changed.servers["mail"]!.url = other.url;
      writeFileSync(join(root, "mcp.json"), JSON.stringify(changed));
      await post("/api/mcp/reload", {});
      const held = await one();
      expect(held.approval).toMatchObject({ state: "waiting" });
      expect(JSON.stringify(kernel.approvals.pending())).not.toContain(TOKEN);
      expect((await post("/api/mcp/change", { name: "mail", token: TOKEN })).status).toBe(409);
      await kernel.approve(held.approval!.ask!, "owner", { surface: "dashboard" });
      await kernel.mcp.reload();
      expect(await one()).toMatchObject({ connected: false, error: "its token is not for this server" });
      expect(other.seen).toEqual([]);
      // Set again at the new address, it goes there.
      expect((await post("/api/mcp/change", { name: "mail", token: TOKEN })).body).toMatchObject({ connected: true });
      expect(other.seen.length).toBeGreaterThan(0);
      nowhere(TOKEN);
    } finally {
      await other.close();
    }
  });

  it("sets what is outside text and which tools run unasked, each asking until then, as the owner's own word", async () => {
    await vault.init();
    await post("/api/mcp/add", { name: "mail", server: { url: mail.url, untrusted: true }, token: TOKEN });
    expect(await one()).toMatchObject({ untrusted: true });
    await post("/api/mcp/change", { name: "mail", untrusted: false, tools: { search_mail: "safe", send_mail: "risky" } });
    expect(file().servers["mail"]).toMatchObject({ tools: { search_mail: "safe" } });
    expect(await one()).toMatchObject({ untrusted: false, connected: true, approval: { state: "approved" }, offers: [{ name: "search_mail", floor: "safe" }, { name: "send_mail", floor: "risky" }] });
    await post("/api/mcp/change", { name: "mail", tools: { search_mail: "risky" } });
    expect(file().servers["mail"]).not.toHaveProperty("tools");
  });

  it("says in a few words why a server is not connected", async () => {
    await vault.init();
    await post("/api/mcp/add", { name: "bare", server: { url: mail.url } });
    await post("/api/mcp/add", { name: "gone", server: { url: "http://127.0.0.1:1/mcp" } });
    await post("/api/mcp/add", { name: "lost", server: { url: mail.url, headers: { Authorization: "Bearer {{secret:nothing-0000}}" } } });
    expect(Object.fromEntries((await servers()).map((s) => [s.name, s.error]))).toEqual({ bare: "401, needs a token", gone: "not reachable", lost: "no token" });
  });
});
