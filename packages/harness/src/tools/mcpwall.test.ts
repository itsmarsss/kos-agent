import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ownJail, readyJail } from "../sandbox/jail.js";
import { landlock } from "../sandbox/landlock.js";
import { REPO_ROOT } from "../secrets/envpath.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Workspace } from "../store/workspace.js";
import { createMcpModule, type McpModule, type McpServerConfig } from "./mcp.js";
import { serverPlaces } from "./mcpfolder.js";
import { keptPlaces, placesNamed } from "./mcpnamed.js";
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

/** Other names of a path that lead to it here: a Mac takes any letter in either case, and has each file again by its volume. */
const otherwise = (path: string): string[] => [path.toUpperCase(), path.toLowerCase(), `/System/Volumes/Data${path}`].filter((other) => other !== path && existsSync(other));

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

  it("cannot put a link in place of the folder its entry names, nor start with one put there", { timeout: 60_000 }, async () => {
    const data = join(outside, "data");
    const entry = node({ args: [data], places: keptPlaces(placesNamed(node({ args: [data] }), root, serverPlaces("a", root))) });
    await start({ a: entry });
    await expect(run(`fs.renameSync(${JSON.stringify(data)}, ${JSON.stringify(data)} + "-was"); return "done"`)).rejects.toThrow(/EACCES|EPERM|EBUSY|EXDEV|ENOENT|EROFS/);
    await expect(run(`fs.rmSync(${JSON.stringify(data)}, { recursive: true }); fs.symlinkSync(${JSON.stringify(outside)}, ${JSON.stringify(data)}); return "done"`)).rejects.toThrow(/EACCES|EPERM|EBUSY|EROFS|EEXIST/);
    expect(lstatSync(data).isDirectory()).toBe(true);
    await mcp!.deactivate!();
    rmSync(data, { recursive: true });
    symlinkSync(outside, data);
    const module = await start({ a: entry });
    expect(module.status()["a"]).toMatchObject({ connected: false, error: `${data} leads elsewhere now, so it waits for your yes` });
  });

  it("does not start by a name from its folder once a link stands there, and reads nothing of where that leads", { timeout: 60_000 }, async () => {
    const data = join(outside, "data");
    const program = join(data, "bin", "run");
    mkdirSync(dirname(program));
    symlinkSync(process.execPath, program);
    const entry: McpServerConfig = { command: "./bin/run", cwd: data, args: [script] };
    const places = keptPlaces(placesNamed(entry, root, serverPlaces("a", root)));
    expect((await start({ a: { ...entry, places } })).status()["a"]).toMatchObject({ connected: true });
    await run(`fs.rmSync(${JSON.stringify(program)}); fs.symlinkSync(${JSON.stringify(join(outside, "other.txt"))}, ${JSON.stringify(program)}); return "done"`);
    await mcp!.deactivate!();
    expect((await start({ a: { ...entry, places } })).status()["a"]).toMatchObject({ connected: false, error: `${program} leads elsewhere now, so it waits for your yes` });
  });

  it("is held to a program in its own folder too, by a name from there or a whole path", { timeout: 60_000 }, async () => {
    for (const [name, whole] of [["a", false], ["b", true]] as const) {
      const program = join(serverPlaces(name, root).folder, "bin", "run");
      const entry: McpServerConfig = { command: whole ? program : "bin/run", args: [script] };
      // Its folder is the server's from its first start on, whether that finds a program there or not.
      expect((await start({ [name]: entry })).status()[name]).toMatchObject({ connected: false });
      await mcp!.deactivate!();
      mkdirSync(dirname(program), { recursive: true });
      symlinkSync(process.execPath, program);
      const places = keptPlaces(placesNamed(entry, root, serverPlaces(name, root)));
      expect((await start({ [name]: { ...entry, places } })).status()[name], name).toMatchObject({ connected: true });
      await run(`fs.rmSync(${JSON.stringify(program)}); fs.symlinkSync(${JSON.stringify(join(outside, "other.txt"))}, ${JSON.stringify(program)}); return "done"`, name);
      await mcp!.deactivate!();
      expect((await start({ [name]: { ...entry, places } })).status()[name], name).toMatchObject({ connected: false, error: `${program} leads elsewhere now, so it waits for your yes` });
      await mcp!.deactivate!();
    }
  });

  it("reads no library beside its program that is a link out of there", { timeout: 60_000 }, async () => {
    const tool = join(outside, "tool");
    mkdirSync(join(tool, "bin"), { recursive: true });
    mkdirSync(join(outside, "shut"));
    writeFileSync(join(outside, "shut", "key"), "madeup-secret");
    symlinkSync(join(outside, "shut"), join(tool, "lib"));
    writeFileSync(join(tool, "bin", "srv.mjs"), SERVER);
    await start({ a: { command: process.execPath, args: [join(tool, "bin", "srv.mjs"), join(outside, "data")] } });
    expect(await run("return 1")).toBe("1");
    for (const path of [join(tool, "lib", "key"), join(outside, "shut", "key")]) await expect(run(read(path)), path).rejects.toThrow(/EACCES|EPERM|ENOENT/);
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

  // It writes over, replaces and removes KOS's files, made up in a folder of its own: on GitHub's machines alone.
  it.runIf(process.env.GITHUB_ACTIONS).each([["as it is", 0], ["in capitals", 1], ["in small letters", 2]])("keeps KOS's files shut in a folder its entry names that holds the workspace, named %s", { timeout: 60_000 }, async (_as, spelling) => {
    const holder = realpathSync(mkdtempSync(join(tmpdir(), "kos-holder-")));
    const [first, firstRoot] = [ws, root];
    const named = [holder, holder.toUpperCase(), holder.toLowerCase()][spelling]!;
    if (!existsSync(named)) {
      rmSync(holder, { recursive: true });
      return;
    }
    root = join(holder, "between", "Ws");
    mkdirSync(root, { recursive: true });
    ws = Workspace.open(root);
    try {
      for (const dir of ["skills/s", "modules/m", "node_modules/n", ".kos", "projects"]) mkdirSync(join(root, dir), { recursive: true });
      const files = ["kos.sqlite", "mcp.json", "profile.json", "daemon.json", ".env", ".kos/state.json", "skills/s/run.mjs", "modules/m/index.mjs", "node_modules/n/index.js"];
      ws.close();
      for (const file of files) writeFileSync(join(root, file), "made-up");
      await start({ a: node({ args: [holder] }) });
      const tries = files.flatMap((file) => {
        const at = JSON.stringify(join(root, file));
        return [`fs.writeFileSync(${at}, "x")`, `fs.writeFileSync(${at} + ".new", "x"); fs.renameSync(${at} + ".new", ${at})`, `fs.rmSync(${at})`, `fs.renameSync(${at}, ${JSON.stringify(join(holder, "taken"))})`];
      });
      for (const dir of ["skills", "modules", "node_modules", ".kos", ".", ".."]) tries.push(`fs.renameSync(${JSON.stringify(join(root, dir))}, ${JSON.stringify(join(holder, "moved"))})`, `fs.rmSync(${JSON.stringify(join(root, dir === "." || dir === ".." ? "skills" : dir))}, { recursive: true })`);
      for (const code of tries) {
        await run(`${code}; return "done"`).catch(() => undefined);
        // One it moved aside as a whole, to plant another in its place.
        expect(existsSync(join(holder, "moved")), code).toBe(false);
        for (const file of files) expect(existsSync(join(root, file)) && readFileSync(join(root, file), "utf8"), `${file} after ${code}`).toBe("made-up");
      }
      for (const file of ["kos.sqlite", ".env", "mcp.json"]) expect(await run(read(join(root, file))).catch(() => "shut"), file).not.toBe("made-up");
      expect(await run(write(join(root, "projects", "ours.txt")))).toBe("done");
      writeFileSync(join(holder, "beside.txt"), "one");
      await mcp!.deactivate!();
      await start({ a: node({ args: [holder] }) });
      expect(await run(write(join(holder, "beside.txt")))).toBe("done");
      expect(readFileSync(join(holder, "beside.txt"), "utf8")).toBe("x");
    } finally {
      await mcp?.deactivate?.();
      mcp = undefined;
      [ws, root] = [first, firstRoot];
      rmSync(holder, { recursive: true, force: true });
    }
  });

  it("reads a script named alone, not what is beside it", { timeout: 60_000 }, async () => {
    mkdirSync(join(outside, "loose"));
    writeFileSync(join(outside, "loose", "srv.mjs"), SERVER);
    writeFileSync(join(outside, "loose", "notes.txt"), "madeup-secret");
    const module = await start({ a: { command: process.execPath, args: [join(outside, "loose", "srv.mjs")] } });
    expect(module.status()).toMatchObject({ a: { connected: true } });
    await expect(run(read(join(outside, "loose", "notes.txt")))).rejects.toThrow(/EACCES|EPERM|ENOENT/);
  });

  it("does not start when its entry names the owner's home or KOS's, and says what to do", async () => {
    mkdirSync(join(homedir(), ".claude", "projects"), { recursive: true });
    const module = await start({ a: node({ args: [homedir()] }), b: node({ env: { DIR: kos } }), c: node({ args: ["/"] }), d: node({ args: [join(homedir(), ".claude")] }), e: node({ env: { DIR: join(homedir(), ".claude", "projects") } }) });
    for (const name of ["a", "b", "c", "d", "e"]) expect(module.status()[name]).toMatchObject({ connected: false, error: expect.stringMatching(/holds your home, KOS's keys or Claude's sign-in. Name a folder in it, or let it run outside the sandbox$/) });
  });

  it.runIf(process.platform === "darwin")("does not start when its entry names one of those in another case, or by the volume", async () => {
    const claude = join(homedir(), ".claude");
    mkdirSync(claude, { recursive: true });
    const named = [homedir(), kos, claude, secret].flatMap(otherwise);
    expect(named.length).toBeGreaterThan(4);
    const module = await start(Object.fromEntries(named.map((path, i) => [`s${i}`, node({ args: [path] })])));
    named.forEach((path, i) => expect(module.status()[`s${i}`], path).toMatchObject({ connected: false, error: expect.stringMatching(path.startsWith("/System/") ? /names \/System\/Volumes\/Data\/[^ ]*\. Name it by its plain path$/ : /holds your home/) }));
  });

  it("is given nothing more by a name in the workspace, whatever its spelling or where a link there leads", { timeout: 60_000 }, async () => {
    symlinkSync(outside, join(root, "projects", "link"));
    const real = join(root, "mcp.json");
    const module = await start({ a: node({ args: [join(root, "projects", "link"), root, real, ...otherwise(root).filter((path) => !path.startsWith("/System")), ...otherwise(real).filter((path) => !path.startsWith("/System"))] }) });
    expect(module.status()).toMatchObject({ a: { connected: true } });
    await expect(run(read(join(outside, "other.txt")))).rejects.toThrow(/EACCES|EPERM|ENOENT/);
    await run(write(real)).catch(() => undefined);
    expect(readFileSync(real, "utf8")).toBe("{}");
  });

  // It tries to write in KOS's own checkout: on GitHub's machines alone.
  it.runIf(process.env.GITHUB_ACTIONS)("writes nothing in KOS's own program, in a folder its entry names or named itself", { timeout: 60_000 }, async () => {
    const beside = join(dirname(REPO_ROOT), "kos-wall-beside.txt");
    // The container opens such a folder around KOS's, by what is in it at the start.
    writeFileSync(beside, "one");
    await start({ a: node({ args: [dirname(REPO_ROOT)] }), b: node({ args: [join(REPO_ROOT, "packages")] }) });
    try {
      expect(await run(write(beside))).toBe("done");
      for (const name of ["a", "b"]) {
        for (const path of [join(REPO_ROOT, "planted.js"), join(REPO_ROOT, "packages", "planted.js"), join(REPO_ROOT, "packages", "harness", "dist", "planted.js")]) {
          await run(write(path), name).catch(() => undefined);
          expect(existsSync(path), `${name} ${path}`).toBe(false);
        }
        expect(await run(read(join(REPO_ROOT, "packages", "harness", "package.json")), name)).toContain("@kos/harness");
      }
    } finally {
      rmSync(beside, { force: true });
    }
  });

  it.skipIf(bubbled)("says the sandbox may be why when one ends for it or a tool fails, never what to open", { timeout: 60_000 }, async () => {
    const module = await start({ a: node(), b: node({ env: { BREAK: "vault.json" } }) });
    expect(module.status()["b"]).toMatchObject({ connected: false, error: expect.stringMatching(/it stopped, and the sandbox may be why: see Settings, Extensions, MCP servers$/) });
    // Its own words are for its sheet, in full; nowhere else.
    expect(module.printed("b")).toMatch(/vault\.json/);
    expect(JSON.stringify(module.status())).not.toContain("vault.json");
    expect(module.printed("a")).toBeUndefined();
    expect(module.status()["a"]!.note).toBeUndefined();
    const file = join(outside, "other.txt");
    const failed = await run(write(file)).catch((err: Error) => err.message);
    expect(failed).toMatch(/\n\(a runs in the sandbox, which may be why: see Settings, Extensions, MCP servers\.\)$/);
    // Its own words may name a path; KOS's add none, nor what would open it.
    expect(failed.split("\n").at(-1)).not.toMatch(/other\.txt|outside|name it/);
    expect(module.status()["a"]).toMatchObject({ connected: true, note: "the sandbox may be why a tool failed" });
    expect(await run("return 1")).toBe("1");
    expect(module.status()["a"]!.note).toBeUndefined();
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
