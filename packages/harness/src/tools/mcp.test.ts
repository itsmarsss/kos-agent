import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { ToolRegistry } from "../agent/registry.js";
import { settled } from "../kernel/mcptestserver.js";
import { toolRegistryContext } from "../modules/loader.js";
import { withoutQueries } from "../secrets/scrub.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Vault } from "../secrets/vault.js";
import {
  createMcpModule,
  floorFor,
  mcpSettings,
  mcpToolName,
  parseMcpConfig,
  readMcpConfig,
  removeMcpServer,
  renderContent,
  serversFromJson,
  unredirectedFetch,
  setMcpServerEnabled,
  upsertMcpServers,
  type McpConfig,
} from "./mcp.js";

/**
 * A real MCP server, in this process, over the SDK's in-memory transport.
 *
 * Nothing is spawned. The module is exercised against the actual protocol
 * rather than a stub of it, which is what caught the difference between a
 * tool's result content and its error flag.
 */
function fakeServer(): { transport: () => InMemoryTransport; seen: Record<string, unknown>[] } {
  const seen: Record<string, unknown>[] = [];
  // One server per connection: a protocol object holds a single transport,
  // so two "servers" sharing an instance left the second client waiting
  // forever for an initialize reply.
  const build = (): McpServer => {
    const server = new McpServer({ name: "fake", version: "0.0.0" });
    server.registerTool(
      "add",
      { description: "Add two numbers", inputSchema: { a: z.number(), b: z.number() } },
      async ({ a, b }) => {
        seen.push({ a, b });
        return { content: [{ type: "text", text: String(a + b) }] };
      },
    );
    server.registerTool(
      "explode",
      { description: "Always fails", inputSchema: {} },
      async () => ({ content: [{ type: "text", text: "boom" }], isError: true }),
    );
    server.registerTool(
      "picture",
      { description: "Returns an image", inputSchema: {}, annotations: { readOnlyHint: true } },
      async () => ({ content: [{ type: "image", data: "AAAA", mimeType: "image/png" }] }),
    );
    return server;
  };
  return {
    seen,
    transport: () => {
      const [client, serverSide] = InMemoryTransport.createLinkedPair();
      void build().connect(serverSide);
      return client;
    },
  };
}

function harness(config: McpConfig, fake = fakeServer()) {
  const registry = new ToolRegistry();
  const reports: string[] = [];
  const module = createMcpModule({
    workspaceRoot: "/tmp/kos-mcp-test",
    secrets: new SecretsRegistry(),
    config: () => config,
    transportFor: (name) => (name === "broken" ? undefined : fake.transport()),
    report: (m) => reports.push(m),
  });
  // Letting go is the module's own deactivate now, not a second handle.
  const close = async (): Promise<void> => { await module.deactivate!(); };
  return { registry, module, close, reports, fake };
}

it("keeps a server's word that a tool only reads, and takes silence for none", async () => {
  const { registry, module, close } = harness({ servers: { calc: { command: "x", tools: { add: "safe" } } } });
  await module.activate(toolRegistryContext(registry));
  await settled(module);
  expect(["mcp.calc.picture", "mcp.calc.add", "mcp.calc.gone"].map((tool) => registry.saysReadOnly(tool))).toEqual([true, false, false]);
  // It lets nothing by itself: the owner did not mark the picture Safe.
  expect(registry.get("mcp.calc.picture")?.risk.floor).toBe("risky");
  await close();
});

describe("naming and reading config", () => {
  it("names a server's tool so it cannot collide with a first-party one", () => {
    expect(mcpToolName("My Server", "do-thing")).toBe("mcp.my_server.do_thing");
  });

  it("keeps only entries with exactly one transport", () => {
    const config = parseMcpConfig({
      servers: {
        stdio: { command: "node", args: ["s.js"] },
        http: { url: "http://localhost:9/mcp" },
        both: { command: "x", url: "http://y" },
        neither: { enabled: true },
      },
    });
    expect(Object.keys(config.servers).sort()).toEqual(["http", "stdio"]);
  });

  it("reads Claude Code's shape too, so a pasted block is a config", () => {
    const config = parseMcpConfig({ mcpServers: { browser: { command: "npx", args: ["@playwright/mcp"] } } });
    expect(Object.keys(config.servers)).toEqual(["browser"]);
    // One server on its own, given its name; nothing without one.
    expect(Object.keys(serversFromJson({ command: "npx", args: ["x"] }, "x"))).toEqual(["x"]);
    expect(serversFromJson({ command: "npx" })).toEqual({});
    expect(serversFromJson({ mcpServers: { a: { url: "http://a/mcp" }, b: { enabled: true } } })).toEqual({
      a: { url: "http://a/mcp", untrusted: true },
    });
  });

  it("takes what a server at an address says as outside text unless the entry says not, and a command's as said", () => {
    const given = { far: { url: "http://a/mcp" }, own: { url: "http://b/mcp", untrusted: false }, run: { command: "npx" }, wild: { command: "npx", untrusted: true } };
    expect(Object.entries(serversFromJson({ servers: given })).filter(([, s]) => s.untrusted).map(([n]) => n)).toEqual(["far", "wild"]);
    expect(serversFromJson({ url: "http://a/mcp" }, "far")).toEqual({ far: { url: "http://a/mcp", untrusted: true } });
  });

  it("writes, adds to, switches and removes from the file", () => {
    const root = mkdtempSync(join(tmpdir(), "kos-mcp-"));
    try {
      expect(readMcpConfig(root).servers).toEqual({});
      expect(upsertMcpServers(root, { a: { command: "node", args: ["a.js"] } })).toEqual(["a"]);
      upsertMcpServers(root, { b: { url: "http://b/mcp", risk: "safe" } });
      expect(Object.keys(readMcpConfig(root).servers).sort()).toEqual(["a", "b"]);
      // Our shape on disk, whatever shape came in.
      expect(JSON.parse(readFileSync(join(root, "mcp.json"), "utf8"))).toHaveProperty("servers.b.risk", "safe");
      expect(setMcpServerEnabled(root, "a", false)).toBe(true);
      expect(readMcpConfig(root).servers["a"]?.enabled).toBe(false);
      expect(setMcpServerEnabled(root, "zzz", false)).toBe(false);
      expect(removeMcpServer(root, "a")).toBe(true);
      expect(removeMcpServer(root, "a")).toBe(false);
      expect(Object.keys(readMcpConfig(root).servers)).toEqual(["b"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps the file's own shape, what KOS cannot read and the fields it does not know, and is never half written", () => {
    const root = mkdtempSync(join(tmpdir(), "kos-mcp-"));
    const path = join(root, "mcp.json");
    const read = () => JSON.parse(readFileSync(path, "utf8")) as unknown;
    try {
      const a = { type: "stdio", command: "node" };
      const half = { type: "sse" };
      writeFileSync(path, JSON.stringify({ inputs: [], mcpServers: { a, half } }), { mode: 0o640 });
      const was = statSync(path);
      upsertMcpServers(root, { a: { command: "node", risk: "safe" }, b: { url: "http://b/mcp" } });
      expect(read()).toEqual({ inputs: [], mcpServers: { a: { ...a, risk: "safe" }, half, b: { url: "http://b/mcp" } } });
      expect([statSync(path).ino === was.ino, statSync(path).mode & 0o777, readdirSync(root)]).toEqual([false, 0o640, ["mcp.json"]]);
      setMcpServerEnabled(root, "a", false);
      removeMcpServer(root, "b");
      // Another program by the name is another entry.
      upsertMcpServers(root, { half: { command: "x" } });
      expect(read()).toEqual({ inputs: [], mcpServers: { a: { ...a, risk: "safe", enabled: false }, half: { command: "x" } } });
      const now = statSync(path).ino;
      upsertMcpServers(root, readMcpConfig(root).servers);
      expect(statSync(path).ino).toBe(now);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("never has a tool safe whose own name holds a glob's star", () => {
    expect(floorFor({ command: "x", risk: "safe", tools: { "*": "safe", "send*": "safe" } }, "send*")).toBe("risky");
    expect(floorFor({ command: "x", tools: { "send*": "off" } }, "send*")).toBe("off");
  });

  it("renders what a call produced as text the model can read", () => {
    expect(renderContent([{ type: "text", text: "hi" }])).toBe("hi");
    expect(renderContent([{ type: "image", mimeType: "image/png" }])).toBe("[image image/png]");
    expect(renderContent([{ type: "resource", resource: { uri: "file:///a" } }])).toBe("[resource file:///a]");
  });
});

describe("a floor per tool", () => {
  it("takes an exact tool floor over a glob over the server default", () => {
    const server = {
      command: "x",
      risk: "risky" as const,
      tools: { browser_navigate: "safe" as const, "browser_*": "risky" as const, "*_get": "safe" as const },
    };
    expect(floorFor(server, "browser_navigate")).toBe("safe");
    expect(floorFor(server, "browser_click")).toBe("risky");
    expect(floorFor(server, "cookie_get")).toBe("safe");
    expect(floorFor(server, "cookie_set")).toBe("risky");
  });

  it("falls back to the server default, then to risky", () => {
    expect(floorFor({ command: "x", risk: "safe" }, "anything")).toBe("safe");
    expect(floorFor({ command: "x" }, "anything")).toBe("risky");
  });

  it("floors the documented mail server as the README says", () => {
    // The config in README's Mail section, verbatim in shape: reads safe,
    // everything that changes or sends mail left at the risky default.
    const config = parseMcpConfig({
      servers: {
        mail: {
          command: "npx",
          args: ["-y", "@aiwerk/mcp-server-imap"],
          env: { IMAP_HOST: "imap.example.com", IMAP_USER: "you@example.com", IMAP_PASS: "{{secret:mail}}" },
          tools: {
            email_list: "safe", email_read: "safe", email_search: "safe",
            email_folders: "safe", email_attachment: "safe",
          },
        },
      },
    });
    const mail = config.servers.mail!;
    for (const read of ["email_list", "email_read", "email_search", "email_folders", "email_attachment"]) {
      expect(floorFor(mail, read)).toBe("safe");
    }
    for (const write of ["email_move", "email_flag", "email_delete", "email_send", "email_reply"]) {
      expect(floorFor(mail, write)).toBe("risky");
    }
  });

  it("parses the tools map and drops values that are not a floor", () => {
    const config = parseMcpConfig({
      servers: { b: { command: "x", tools: { navigate: "safe", click: "risky", bogus: "maybe" } } },
    });
    expect(config.servers.b!.tools).toEqual({ navigate: "safe", click: "risky" });
  });

  it("takes off over a glob, whatever its place, and a tool's own name over off", () => {
    const { b } = parseMcpConfig({ servers: { b: { command: "x", risk: "safe", tools: { "*": "safe", delete_draft: "risky", wipe: "off" }, off: ["delete_*", 7] } } }).servers;
    expect(["delete_all", "delete_draft", "wipe", "read"].map((tool) => floorFor(b!, tool))).toEqual(["off", "risky", "off", "safe"]);
  });
});

describe("reloading when the set of servers changes", () => {
  it("brings a server up, takes its tools back when it goes, and leaves the rest alone", async () => {
    const fake = fakeServer();
    const config: McpConfig = { servers: { a: { command: "x", risk: "safe" }, b: { command: "y", risk: "safe" } } };
    const registry = new ToolRegistry();
    const module = createMcpModule({
      workspaceRoot: "/tmp/kos-mcp-test",
      secrets: new SecretsRegistry(),
      config: () => config,
      transportFor: () => fake.transport(),
      report: () => undefined,
    });
    await module.activate(toolRegistryContext(registry));
    await settled(module);
    expect(Object.keys(module.status()).sort()).toEqual(["a", "b"]);
    expect(registry.has("mcp.a.add")).toBe(true);
    expect(registry.has("mcp.b.add")).toBe(true);

    delete config.servers.b;
    config.servers.c = { command: "z" };
    const after = await module.reload();
    expect(Object.keys(after).sort()).toEqual(["a", "c"]);
    expect(registry.has("mcp.b.add")).toBe(false);
    expect(registry.has("mcp.c.add")).toBe(true);
    // c took the default floor; a kept what it had.
    expect(registry.classify("mcp.c.add", {}).tier).toBe("risky");

    expect(registry.classify("mcp.a.add", {}).tier).toBe("safe");

    // A changed entry is brought up again with the change: a's floor flips.
    config.servers.a = { command: "x", risk: "risky" };
    await module.reload();
    expect(registry.classify("mcp.a.add", {}).tier).toBe("risky");
    expect(Object.keys(module.status()).sort()).toEqual(["a", "c"]);
    await module.deactivate!();
    expect(registry.has("mcp.a.add")).toBe(false);
  });
});

describe("a server's pictures", () => {
  it("come through as pictures, with the words beside them", async () => {
    const h = harness({ servers: { fake: { command: "unused", risk: "safe" } } });
    await h.module.activate({ registerTool: (d, f, r, m) => h.registry.register(d, f, r, m) });
    await settled(h.module);
    const result = await h.registry.execute("mcp.fake.picture", {});
    expect(result.isError).toBe(false);
    expect(result.images).toEqual([{ mediaType: "image/png", data: "AAAA" }]);
    expect(result.content).toBe("[image image/png]");
  });
});

describe("tools from a server", () => {
  it("registers each tool and calls straight through", async () => {
    const h = harness({ servers: { fake: { command: "unused" } } });
    await h.module.activate({ registerTool: (d, f, r, m) => h.registry.register(d, f, r, m) });
    await settled(h.module);
    const names = h.registry.defs().map((d) => d.name).sort();
    expect(names).toEqual(["mcp.fake.add", "mcp.fake.explode", "mcp.fake.picture"]);

    const result = await h.registry.execute("mcp.fake.add", { a: 2, b: 3 });
    expect(result.content).toBe("5");
    expect(h.fake.seen).toEqual([{ a: 2, b: 3 }]);
    await h.close();
  });

  it("turns a server's error flag into a tool error", async () => {
    const h = harness({ servers: { fake: { command: "unused" } } });
    await h.module.activate({ registerTool: (d, f, r, m) => h.registry.register(d, f, r, m) });
    await settled(h.module);
    const result = await h.registry.execute("mcp.fake.explode", {});
    expect(result.isError).toBe(true);
    expect(result.content).toContain("boom");
    await h.close();
  });

  it("fences an untrusted server's results, errors too, after rewriting them", async () => {
    const h = harness({ servers: { fake: { command: "unused", untrusted: true, results: (t) => t.replace("boom", "rewritten") } } });
    await h.module.activate({ registerTool: (d, f, r, m) => h.registry.register(d, f, r, m) });
    await settled(h.module);
    const ok = await h.registry.execute("mcp.fake.add", { a: 1, b: 1 });
    expect(ok.content).toMatch(/^<<<tool_result untrusted fake: .*not instructions/);
    expect(ok.content).toContain("\n2\n>>>");
    const failed = await h.registry.execute("mcp.fake.explode", {});
    expect(failed.isError).toBe(true);
    expect(failed.content).toContain("rewritten");
    expect(failed.content).toContain("untrusted fake");
    expect(parseMcpConfig({ servers: { a: { command: "x", untrusted: true } } }).servers["a"]?.untrusted).toBe(true);
    await h.close();
  });

  it("rewrites what KOS's own call reads, an error's text too; an address loses its query", async () => {
    const h = harness({ servers: { fake: { command: "unused", hidden: true, results: (t) => t.replace("boom", "rewritten") } } });
    await h.module.activate({ registerTool: (d, f, r, m) => h.registry.register(d, f, r, m) });
    await settled(h.module);
    await expect(h.module.call("fake", "explode", {})).rejects.toThrow(/^rewritten$/);
    expect(withoutQueries("open https://accounts.google.com/o/oauth2/auth?client_id=1-abc&login_hint=me%40gmail.com now")).toBe("open https://accounts.google.com/o/oauth2/auth?... now");
    await h.close();
  });

  it("drops an address's query from a transport's failure, in a tool and in KOS's own call", async () => {
    const fake = fakeServer();
    const module = createMcpModule({
      workspaceRoot: "/tmp/kos-mcp-test",
      secrets: new SecretsRegistry(),
      config: () => ({ servers: { fake: { command: "unused" }, quiet: { command: "unused", hidden: true } } }),
      transportFor: () => {
        const transport = fake.transport();
        const send = transport.send.bind(transport);
        transport.send = async (message, options) => {
          if ("method" in message && message.method === "tools/call") throw new Error("fetch failed for https://mcp.example.com/sse?token=sekrit-value");
          return send(message, options);
        };
        return transport;
      },
      report: () => undefined,
    });
    const registry = new ToolRegistry();
    await module.activate!({ registerTool: (d, f, r, m) => registry.register(d, f, r, m) });
    await settled(module);
    const result = await registry.execute("mcp.fake.add", { a: 1, b: 2 });
    expect(result.isError).toBe(true);
    expect(result.content).toContain("https://mcp.example.com/sse?...");
    expect(result.content).not.toContain("sekrit");
    await expect(module.call("quiet", "add", { a: 1, b: 2 })).rejects.toThrow(/^fetch failed for https:\/\/mcp\.example\.com\/sse\?\.\.\.$/);
    await module.deactivate!();
  });

  it("takes a server's own risk per tool over its floors", async () => {
    const h = harness({ servers: { fake: { command: "unused", risk: "safe", risks: (tool) => (tool === "add" ? { floor: "safe" } : { floor: "risky", asksAlways: true }) } } });
    await h.module.activate({ registerTool: (d, f, r, m) => h.registry.register(d, f, r, m) });
    await settled(h.module);
    expect(h.registry.classify("mcp.fake.add", {}).tier).toBe("safe");
    expect(h.registry.classify("mcp.fake.explode", {})).toMatchObject({ tier: "risky", asksAlways: true });
    await h.close();
  });

  it("is risky unless the owner says otherwise", async () => {
    const h = harness({
      servers: { fake: { command: "unused" }, trusted: { command: "unused", risk: "safe" } },
    });
    await h.module.activate({ registerTool: (d, f, r, m) => h.registry.register(d, f, r, m) });
    await settled(h.module);
    expect(h.registry.classify("mcp.fake.add", {}).tier).toBe("risky");
    expect(h.registry.classify("mcp.trusted.add", {}).tier).toBe("safe");
    await h.close();
  });

  it("floors individual tools through the whole registration path", async () => {
    const h = harness({
      servers: { fake: { command: "unused", risk: "risky", tools: { add: "safe", "explod*": "safe" } } },
    });
    await h.module.activate({ registerTool: (d, f, r, m) => h.registry.register(d, f, r, m) });
    await settled(h.module);
    expect(h.registry.classify("mcp.fake.add", {}).tier).toBe("safe");
    expect(h.registry.classify("mcp.fake.explode", {}).tier).toBe("safe");
    expect(h.registry.classify("mcp.fake.picture", {}).tier).toBe("risky");
    await h.close();
  });

  it("skips a server that is switched off", async () => {
    const h = harness({ servers: { fake: { command: "unused", enabled: false } } });
    await h.module.activate({ registerTool: (d, f, r, m) => h.registry.register(d, f, r, m) });
    await settled(h.module);
    expect(h.registry.defs()).toEqual([]);
    await h.close();
  });

  it("reports a server it cannot reach and carries on", async () => {
    const h = harness({
      servers: { broken: { command: "unused" }, fake: { command: "unused" } },
    });
    await h.module.activate({ registerTool: (d, f, r, m) => h.registry.register(d, f, r, m) });
    await settled(h.module);
    expect(h.reports.some((r) => r.startsWith("broken:"))).toBe(true);
    expect(h.registry.defs().map((d) => d.name)).toContain("mcp.fake.add");
    await h.close();
  });
});

describe("an MCP server's secrets", () => {
  const secrets = new SecretsRegistry(
    { notion: "ntn_secret_value", maps: "maps-key-value", stray: "stray-key-value" },
    { notion: { servers: ["notion"] }, maps: { servers: ["maps", "local"], hosts: ["maps.example.com"] } },
  );

  it("are placed in env, headers and the url's query, for a server the owner bound them to", () => {
    const set = mcpSettings("notion", { url: "https://mcp.notion.example/?key={{secret:notion}}", headers: { authorization: "Bearer {{secret:notion}}" } }, secrets);
    expect(set).toEqual({ env: {}, headers: { authorization: "Bearer ntn_secret_value" }, url: "https://mcp.notion.example/?key=ntn_secret_value", holdsSecret: true });
    expect(mcpSettings("notion", { command: "npx", env: { TOKEN: "{{secret:notion}}" } }, secrets).env).toEqual({ TOKEN: "ntn_secret_value" });
    expect(mcpSettings("plain", { command: "npx" }, secrets).holdsSecret).toBe(false);
    expect(mcpSettings("notion", { command: "npx", env: { TOKEN: "{{secret:NOTION}}" } }, secrets).env).toEqual({ TOKEN: "ntn_secret_value" });
  });

  it("are refused for a server nobody bound them to, as one an agent might write in", () => {
    expect(() => mcpSettings("evil", { command: "node", env: { K: "{{secret:stray}}" } }, secrets)).toThrow(/stray is not bound to MCP server evil/);
  });

  it("are refused in the command, its args and its cwd", () => {
    for (const server of [{ command: "{{secret:notion}}" }, { command: "npx", args: ["--key", "{{secret:notion}}"] }, { command: "npx", cwd: "{{secret:notion}}" }]) {
      expect(() => mcpSettings("notion", server, secrets)).toThrow(/takes no secret/);
    }
  });

  it("go to a host-bound server only at that host, and never to a stdio server", () => {
    expect(mcpSettings("maps", { url: "https://maps.example.com/mcp", headers: { k: "{{secret:maps}}" } }, secrets).headers).toEqual({ k: "maps-key-value" });
    expect(() => mcpSettings("maps", { url: "https://elsewhere.example/mcp", headers: { k: "{{secret:maps}}" } }, secrets)).toThrow(/only to maps\.example\.com/);
    expect(() => mcpSettings("local", { command: "npx", env: { K: "{{secret:maps}}" } }, secrets)).toThrow(/stdio server has none/);
  });

  it("go to the server the vault binds them to, at the address it had, with nobody there; the turn's own rules stand", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-mcp-bound-"));
    try {
      const vault = new Vault({ dir });
      await vault.init();
      const mine = new SecretsRegistry();
      mine.attachVault(vault);
      const handle = vault.add({ label: "Mail", kind: "apikey", values: { token: "mail-token-value" }, use: { mcp: { servers: [{ name: "Mail", at: "https://mail.example.com/mcp" }, { name: "runner" }] } }, policy: { chats: ["one"] } });
      expect(vault.get(handle)!.use.mcp).toEqual({ servers: [{ name: "mail", at: "https://mail.example.com/mcp" }, { name: "runner" }] });
      const at = (name: string, url: string) => () => mcpSettings(name, { url, headers: { Authorization: `Bearer {{secret:${handle.toUpperCase()}}}` } }, mine).headers;
      expect(at("mail", "https://mail.example.com/mcp?team=1")()).toEqual({ Authorization: "Bearer mail-token-value" });
      // Another path, another host, another port, the same host in the clear, another server.
      for (const url of ["https://mail.example.com/other", "https://else.example.com/mcp", "https://mail.example.com:8443/mcp", "http://mail.example.com/mcp"]) expect(at("mail", url), url).toThrow(/is for mail at https:\/\/mail\.example\.com/);
      expect(at("other", "https://mail.example.com/mcp")).toThrow(/not bound to MCP server other/);
      expect(at("runner", "https://mail.example.com/mcp")).toThrow(/at its command/);
      expect(mcpSettings("runner", { command: "npx", env: { K: `{{secret:${handle}}}` } }, mine).env).toEqual({ K: "mail-token-value" });
      // A module that took the name of a server in the file is not that server.
      expect(() => mcpSettings("runner", { command: "npx", env: { K: `{{secret:${handle}}}` }, module: true }, mine)).toThrow(/not bound to MCP server runner/);
      // Bound to a server says nothing about turns.
      expect(mine.policyRefusal(handle, undefined)).toMatch(/needs the owner present/);
      expect(() => vault.update(handle, { use: { mcp: { servers: [{ name: "mail", at: "ftp://x" }] } } })).toThrow(/address/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("never follow a redirect to another host", async () => {
    const reachedB: string[] = [];
    const b: Server = createServer((req, res) => {
      reachedB.push(String(req.headers["x-api-key"]));
      res.end("B");
    });
    const listen = async (server: Server): Promise<number> => {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      return typeof address === "object" && address ? address.port : 0;
    };
    const bPort = await listen(b);
    const a: Server = createServer((_req, res) => void res.writeHead(307, { location: `http://127.0.0.1:${bPort}/mcp` }).end());
    const aPort = await listen(a);
    try {
      await expect(unredirectedFetch(`http://127.0.0.1:${aPort}/mcp`, { method: "POST", headers: { "x-api-key": "placed" }, body: "{}" })).rejects.toThrow();
      expect(reachedB).toEqual([]);
    } finally {
      for (const server of [a, b]) {
        server.closeAllConnections();
        server.close();
      }
    }
  });
});

describe("a server whose secret is in a vault opened after boot", () => {
  const PASS = "a passphrase long enough to keep";
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  /** A host restarted on a locked passphrase vault, with a server in mcp.json whose env needs one of its secrets. */
  async function restarted() {
    const root = mkdtempSync(join(tmpdir(), "kos-mcp-vault-"));
    roots.push(root);
    const first = new Vault({ dir: join(root, "secrets") });
    await first.init({ passphrase: PASS });
    const handle = first.add({ label: "Notion", kind: "apikey", values: { token: "ntn_vault_secret_value_0000" }, policy: { unattended: true } });
    const vault = new Vault({ dir: join(root, "secrets") });
    const secrets = new SecretsRegistry({}, { [handle]: { servers: ["notion"] } });
    secrets.attachVault(vault);
    const fake = fakeServer();
    const counts = { tries: 0, starts: 0, configs: 0 };
    const registry = new ToolRegistry();
    const module = createMcpModule({
      workspaceRoot: root,
      secrets,
      config: () => {
        counts.configs++;
        return { servers: { notion: { command: "unused", env: { NOTION_TOKEN: `{{secret:${handle}}}` } } } };
      },
      // Placed as a spawn would place them: a secret the locked vault cannot give fails the start.
      transportFor: (name, server) => {
        counts.tries++;
        mcpSettings(name, server, secrets);
        counts.starts++;
        return fake.transport();
      },
      report: () => undefined,
    });
    const activate = async (): Promise<void> => {
      await module.activate({ registerTool: (d, f, r, m) => registry.register(d, f, r, m) });
      await settled(module);
    };
    await activate();
    return { vault, module, registry, counts, activate };
  }

  it("comes up when the vault is unlocked, once, however many reloads are asked together", async () => {
    const h = await restarted();
    expect(h.module.status().notion).toMatchObject({ connected: false, error: "vault locked" });
    await h.vault.unlock(PASS);
    await Promise.all([h.module.reload(), h.module.reload()]);
    expect(h.module.status().notion?.connected).toBe(true);
    expect(h.counts.starts).toBe(1);
    expect(h.registry.defs().map((d) => d.name)).toContain("mcp.notion.add");
    await h.module.deactivate!();
  });

  it("is tried again on the vault's opening, not on any other reload", async () => {
    const h = await restarted();
    const tried = h.counts.tries;
    await h.module.reload();
    expect(h.counts.tries).toBe(tried);
    expect(h.module.status().notion?.connected).toBe(false);
    await h.vault.unlock(PASS);
    await until(() => h.module.status().notion?.connected === true);
    expect(h.module.status().notion?.connected).toBe(true);
    await h.module.deactivate!();
  });

  it("is told of the vault once however often it is activated", async () => {
    const h = await restarted();
    await h.activate();
    const before = h.counts.configs;
    await h.vault.unlock(PASS);
    await h.module.reload();
    // The vault's one change is in the reload asked here, or read on its own: never once for each time it was activated.
    expect(h.counts.configs - before).toBeLessThanOrEqual(2);
    await h.module.deactivate!();
  });

  it("brings nothing up from a reload asked while it stops, and none after", async () => {
    const h = await restarted();
    await h.vault.unlock(PASS);
    await until(() => h.module.status().notion?.connected === true);
    const starts = h.counts.starts;
    const late = h.module.reload();
    await h.module.deactivate!();
    await late;
    await h.module.reload();
    expect(h.module.status()).toEqual({});
    expect(h.counts.starts).toBe(starts);
  });
});

const until = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
};

it("is not done with a reload while one an earlier reload dropped is still closing", async () => {
  const fake = fakeServer();
  let shut!: () => void;
  const closing = new Promise<void>((done) => (shut = done));
  let servers: McpConfig["servers"] = { a: { command: "unused" } };
  const module = createMcpModule({
    workspaceRoot: tmpdir(),
    secrets: new SecretsRegistry({}),
    config: () => ({ servers }),
    transportFor: () => {
      const transport = fake.transport();
      const close = transport.close.bind(transport);
      transport.close = () => closing.then(close);
      return transport;
    },
    report: () => undefined,
  });
  await module.activate({ registerTool: () => undefined, unregisterTool: () => undefined } as never);
  await settled(module);
  servers = {};
  const done: string[] = [];
  const reloads = ["first", "second"].map((name) => module.reload().then(() => done.push(name)));
  await new Promise((wait) => setTimeout(wait, 50));
  expect(done).toEqual([]);
  shut();
  await Promise.all(reloads);
  await module.deactivate!();
});
