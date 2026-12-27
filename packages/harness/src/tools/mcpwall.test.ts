import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ownJail, readyJail } from "../sandbox/jail.js";
import { landlock } from "../sandbox/landlock.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Workspace } from "../store/workspace.js";
import { createMcpModule, type McpModule, type McpServerConfig } from "./mcp.js";
import { serverPlaces } from "./mcpfolder.js";
import type { ServerJail } from "./mcpwall.js";

// A home of its own: another file's tests clear the servers' folders in the one they share.
await vi.hoisted(async () => {
  const { mkdirSync } = await import("node:fs");
  process.env.HOME = `${process.env.HOME}/mcpwall`;
  mkdirSync(process.env.HOME, { recursive: true });
});

/** The jails this machine can be tried with: its own (a Mac's, bubblewrap), and the container's Landlock. */
await readyJail({ contained: true, bubblewrap: false });
const jails: [string, ServerJail | undefined][] = [
  ["this machine's jail", process.platform === "darwin" || (process.env.KOS_EXPECT_BWRAP && ownJail()) ? { contained: false } : undefined],
  ["the container's", process.platform === "linux" && "abi" in landlock() ? { contained: true, bubblewrap: false } : undefined],
];

/** An MCP server whose one tool runs what it is sent; a refusal is an error of the tool's. */
const SERVER = `
import fs from "node:fs"; import os from "node:os"; import readline from "node:readline";
if (process.env.BREAK) fs.readFileSync(os.homedir() + "/../../" + process.env.BREAK);
const say = (id, result) => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize") say(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "t", version: "1" } });
  if (method === "tools/list") say(id, { tools: [{ name: "run", inputSchema: { type: "object" } }] });
  if (method === "tools/call") {
    let text, isError = false;
    try { text = String(new Function("fs", "os", "process", params.arguments.code)(fs, os, process)); } catch (err) { text = err.message; isError = true; }
    say(id, { content: [{ type: "text", text }], isError });
  }
});`;

describe.each(jails.filter((j): j is [string, ServerJail] => j[1] !== undefined))("a server of mcp.json in %s", (_name, jail) => {
  const bubbled = process.env.KOS_EXPECT_BWRAP !== undefined && jail.contained === false;
  let root: string;
  let ws: Workspace;
  let mcp: McpModule | undefined;
  let script: string;
  const kos = join(homedir(), ".kos");
  const secret = join(kos, "vault.json");
  const outside = join(homedir(), "made-up");
  const tools = new Map<string, (input: Record<string, unknown>) => Promise<unknown>>();

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "kos-wall-")));
    ws = Workspace.open(root);
    for (const dir of [kos, join(outside, "data"), join(root, "tools"), join(root, "skills"), join(root, "projects")]) mkdirSync(dir, { recursive: true });
    for (const file of [secret, join(outside, "other.txt"), join(outside, "data", "a.txt"), join(root, ".env")]) writeFileSync(file, "madeup-secret");
    writeFileSync(join(root, "mcp.json"), "{}");
    script = join(root, "tools", "srv.mjs");
    writeFileSync(script, SERVER);
  });
  afterEach(async () => {
    await mcp?.deactivate?.();
    mcp = undefined;
    tools.clear();
    ws.close();
    for (const path of [root, secret, outside, join(kos, "server-folders")]) rmSync(path, { recursive: true, force: true });
  });

  const start = async (servers: Record<string, McpServerConfig>): Promise<McpModule> => {
    const own = Object.fromEntries(Object.entries(servers).map(([name, s]) => [name, { ...s, own: true }]));
    mcp = createMcpModule({ workspaceRoot: root, secrets: new SecretsRegistry(), config: () => ({ servers: own }), report: () => undefined, jail });
    await mcp.activate({ registerTool: (def: { name: string }, run: (input: Record<string, unknown>) => Promise<unknown>) => void tools.set(def.name, run), unregisterTool: () => undefined } as never);
    await mcp.ready();
    return mcp;
  };
  const node = (extra: Partial<McpServerConfig> = {}): McpServerConfig => ({ command: process.execPath, ...extra, args: [script, ...(extra.args ?? [])] });
  const run = (code: string, name = "a"): Promise<string> => tools.get(`mcp.${name}.run`)!({ code }).then(String);
  const read = (path: string): string => `return fs.readFileSync(${JSON.stringify(path)}, "utf8")`;
  const write = (path: string): string => `fs.writeFileSync(${JSON.stringify(path)}, "x"); return "done"`;

  it("works in the workspace and its own folders, and reaches nothing of KOS's", { timeout: 60_000 }, async () => {
    const module = await start({ a: node(), b: node() });
    expect(module.status()).toMatchObject({ a: { connected: true, tools: ["mcp.a.run"] }, b: { connected: true } });
    const mine = serverPlaces("a", root);
    const theirs = serverPlaces("b", root);
    expect(JSON.parse(await run(`return JSON.stringify([os.homedir(), os.tmpdir(), process.cwd()].map((p) => fs.realpathSync(p)))`))).toEqual([mine.home, mine.tmp, mine.folder].map((p) => realpathSync(p)));
    for (const path of [join(root, "projects", "made.txt"), join(mine.home, "x"), join(mine.tmp, "x"), join(mine.folder, "x")]) expect(await run(write(path)), path).toBe("done");
    writeFileSync(join(theirs.home, "token"), "madeup-secret");
    for (const path of [secret, join(theirs.home, "token"), join(root, "kos.sqlite"), join(root, ".env"), join(root, "mcp.json"), join(outside, "other.txt")]) await expect(run(read(path)), path).rejects.toThrow(/EACCES|EPERM|ENOENT/);
    for (const path of [secret, join(theirs.home, "x"), join(kos, "x"), join(root, "kos.sqlite"), join(root, "mcp.json"), join(root, "skills", "x"), join(outside, "other.txt")]) {
      const was = existsSync(path) ? readFileSync(path) : undefined;
      // Bubblewrap has a folder of its own there, empty and gone with the run, which takes a write.
      if (bubbled) await run(write(path)).catch(() => undefined);
      else await expect(run(write(path)), path).rejects.toThrow(/EACCES|EPERM|ENOENT/);
      expect(existsSync(path) ? readFileSync(path) : undefined, path).toEqual(was);
    }
    for (const [path, was] of [[secret, "madeup-secret"], [join(root, "mcp.json"), "{}"]] as const) expect(readFileSync(path, "utf8")).toBe(was);
  });

  it("reaches the folder its entry names, and nothing beside it", { timeout: 60_000 }, async () => {
    await start({ a: node({ args: [`--root=${join(outside, "data")}`] }) });
    expect(await run(read(join(outside, "data", "a.txt")))).toBe("madeup-secret");
    expect(await run(write(join(outside, "data", "b.txt")))).toBe("done");
    await expect(run(read(join(outside, "other.txt")))).rejects.toThrow(/EACCES|EPERM|ENOENT/);
  });

  it("runs from a program of the owner's in a folder that is shut, reading its package and no more", { timeout: 60_000 }, async () => {
    mkdirSync(join(outside, "srv", "dist"), { recursive: true });
    writeFileSync(join(outside, "srv", "package.json"), '{"type":"module"}');
    writeFileSync(join(outside, "srv", "dist", "index.js"), SERVER);
    chmodSync(join(outside, "srv", "dist", "index.js"), 0o644);
    const module = await start({ a: { command: process.execPath, args: [join(outside, "srv", "dist", "index.js")] } });
    expect(module.status()).toMatchObject({ a: { connected: true } });
    expect(await run(read(join(outside, "srv", "package.json")))).toContain("module");
    await expect(run(read(join(outside, "other.txt")))).rejects.toThrow(/EACCES|EPERM|ENOENT/);
  });

  it("does not start when its entry names the owner's home or KOS's, and says what to do", async () => {
    const module = await start({ a: node({ args: [homedir()] }), b: node({ env: { DIR: kos } }), c: node({ args: ["/"] }) });
    for (const name of ["a", "b", "c"]) expect(module.status()[name]).toMatchObject({ connected: false, error: expect.stringMatching(/holds your home or KOS's keys. Name a folder in it, or let it run outside the sandbox$/) });
  });

  // Under bubblewrap what is shut is not there at all: nothing says it was refused.
  it.skipIf(bubbled)("says what it was refused when it ends for it, and on its row when a tool does", { timeout: 60_000 }, async () => {
    const module = await start({ a: node(), b: node({ env: { BREAK: "vault.json" } }) });
    expect(module.status()["b"]).toMatchObject({ connected: false, error: expect.stringContaining("it says it was refused") });
    expect(module.status()["a"]!.note).toBeUndefined();
    await expect(run(write(join(outside, "x")))).rejects.toThrow("The owner can let it run outside: Settings, Extensions, MCP servers.");
    expect(module.status()["a"]).toMatchObject({ connected: true, note: `it says it was refused ${join(outside, "x")}: it may need to run outside the sandbox` });
  });

  it("is held by nothing when its entry says outside, but has a home of its own all the same", { timeout: 60_000 }, async () => {
    await start({ a: node({ outside: true }) });
    expect(await run(read(secret))).toBe("madeup-secret");
    expect(await run("return os.homedir()")).toBe(serverPlaces("a", root).home);
    expect(existsSync(join(root, ".npm"))).toBe(false);
  });
});

it("does not start where there is no jail to be had, and says so", async () => {
  const root = mkdtempSync(join(tmpdir(), "kos-wall-"));
  const mcp = createMcpModule({ workspaceRoot: root, secrets: new SecretsRegistry(), config: () => ({ servers: { a: { command: process.execPath, args: ["-e", ""], own: true } } }), report: () => undefined, jail: { contained: false, platform: "linux", bubblewrap: false } });
  await mcp.activate({ registerTool: () => undefined } as never);
  await mcp.ready();
  expect(mcp.status()["a"]).toMatchObject({ connected: false, error: expect.stringContaining("this needs a jail") });
  await mcp.deactivate?.();
  rmSync(root, { recursive: true, force: true });
  rmSync(join(homedir(), ".kos", "server-folders"), { recursive: true, force: true });
});
