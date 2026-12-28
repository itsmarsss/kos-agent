import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SecretsRegistry } from "../secrets/secrets.js";
import { settled } from "../kernel/mcptestserver.js";
import { createMcpModule, parseMcpConfig, type McpServerConfig } from "./mcp.js";
import { clearStrays, earlierCopy, movedMemory, pathHint, readyPlaces, removePlaces, removeSharedCache, serverEnv, serverPlaces, startFolder } from "./mcpfolder.js";

describe("the folder a server of mcp.json starts in", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-folder-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(join(homedir(), ".kos", "server-folders"), { recursive: true, force: true });
  });

  it("starts another command, or a server of a removed one's name, with nothing of what was there, and keeps one earlier copy of a changed one's", () => {
    const places = serverPlaces("a", root);
    const start = (server: McpServerConfig): void => readyPlaces(places, server, root);
    start({ command: "npx", args: ["one"] });
    writeFileSync(join(places.home, "token"), "made-up");
    writeFileSync(join(places.folder, "notes.db"), "made-up");
    start({ command: "npx", args: ["one"], env: { A: "1" } });
    expect(readFileSync(join(places.home, "token"), "utf8")).toBe("made-up");
    expect(earlierCopy(places)).toBeUndefined();
    start({ command: "npx", args: ["two"] });
    expect([readdirSync(places.home), existsSync(join(places.folder, "notes.db"))]).toEqual([[], false]);
    const was = earlierCopy(places)!;
    expect([readFileSync(join(was, "home", "token"), "utf8"), readFileSync(join(was, "folder", "notes.db"), "utf8")]).toEqual(["made-up", "made-up"]);
    // Nothing made since is worth the last copy; what was made since takes its place, whole.
    start({ command: "npx", args: ["three"] });
    expect(readFileSync(join(was, "home", "token"), "utf8")).toBe("made-up");
    writeFileSync(join(places.home, "token"), "later");
    start({ command: "npx", args: ["four"] });
    expect([readFileSync(join(was, "home", "token"), "utf8"), existsSync(join(was, "folder"))]).toEqual(["later", false]);
    expect(readFileSync(join(places.folder, "package.json"), "utf8")).toBe('{"private":true}');
    // Cut short by a crash with the home moved and the folder not: both are in the copy after.
    renameSync(was, `${places.folder}-next`);
    writeFileSync(join(`${places.folder}-next`, "for"), (JSON.parse(readFileSync(`${places.folder}-for`, "utf8")) as { entry: string }).entry);
    writeFileSync(join(places.folder, "notes.db"), "later");
    start({ command: "npx", args: ["five"] });
    expect([readFileSync(join(was, "home", "token"), "utf8"), readFileSync(join(was, "folder", "notes.db"), "utf8")]).toEqual(["later", "later"]);
    // A link the server left there is not written through.
    writeFileSync(join(root, "theirs.json"), "kept");
    rmSync(join(places.folder, "package.json"));
    symlinkSync(join(root, "theirs.json"), join(places.folder, "package.json"));
    start({ command: "npx", args: ["five"] });
    expect(readFileSync(join(root, "theirs.json"), "utf8")).toBe("kept");
    writeFileSync(join(places.home, "token"), "made-up");
    // A home that is a link by now: what it leads to is not KOS's to empty.
    rmSync(places.tmp, { recursive: true, force: true });
    writeFileSync(join(root, "mine"), "kept");
    symlinkSync(root, places.tmp);
    removePlaces("a", root);
    expect([places.folder, places.home, places.tmp, was].map((path) => lstatSync(path, { throwIfNoEntry: false }))).toEqual([undefined, undefined, undefined, undefined]);
    expect(readFileSync(join(root, "mine"), "utf8")).toBe("kept");
  });

  it("removes the copies of a removed server first, so one cut short brings none back", () => {
    const places = serverPlaces("a", root);
    readyPlaces(places, { command: "npx", args: ["one"] }, root);
    writeFileSync(join(places.home, "token"), "made-up");
    readyPlaces(places, { command: "npx", args: ["two"] }, root);
    mkdirSync(join(places.folder, "held"));
    writeFileSync(join(places.folder, "held", "x"), "");
    chmodSync(join(places.folder, "held"), 0o500);
    try {
      expect(() => removePlaces("a", root)).toThrow();
    } finally {
      chmodSync(join(places.folder, "held"), 0o700);
    }
    readyPlaces(places, { command: "npx", args: ["one"] }, root);
    expect(readdirSync(places.home)).toEqual([]);
    removePlaces("a", root);
  });

  it("keeps one copy of what a server gone from mcp.json had, for a week, and touches no other's", () => {
    const other = mkdtempSync(join(tmpdir(), "kos-folder-"));
    const at = (name: string, workspace = root): ReturnType<typeof serverPlaces> => serverPlaces(name, workspace);
    for (const [name, workspace] of [["stays", root], ["gone", root], ["theirs", other]] as const) {
      readyPlaces(at(name, workspace), { command: name }, workspace);
      writeFileSync(join(at(name, workspace).home, "token"), name);
    }
    // From before KOS wrote whose a folder is.
    startFolder("old", { command: "old" }, root);
    writeFileSync(join(at("old").folder, "login"), "old");
    const day = 24 * 60 * 60_000;
    clearStrays(root, ["stays"], false);
    expect(readFileSync(join(at("old").folder, "login"), "utf8")).toBe("old");
    clearStrays(root, ["stays"], true);
    for (const [name, workspace] of [["stays", root], ["theirs", other]] as const) expect(readFileSync(join(at(name, workspace).home, "token"), "utf8")).toBe(name);
    expect(readFileSync(join(earlierCopy(at("gone"))!, "home", "token"), "utf8")).toBe("gone");
    expect(readFileSync(join(earlierCopy(at("old"))!, "folder", "login"), "utf8")).toBe("old");
    expect([at("gone").folder, at("gone").home, at("old").folder].some((path) => existsSync(path))).toBe(false);
    clearStrays(root, ["stays"], true, Date.now() + 6 * day);
    expect(earlierCopy(at("gone"))).toBeDefined();
    // Back in the file and gone again, its week starts anew.
    clearStrays(root, ["stays", "old"], true, Date.now() + 6 * day);
    clearStrays(root, ["stays"], true, Date.now() + 12 * day);
    expect(earlierCopy(at("old"))).toBeDefined();
    expect(earlierCopy(at("gone"))).toBeUndefined();
    clearStrays(root, ["stays"], true, Date.now() + 20 * day);
    expect(readdirSync(join(homedir(), ".kos", "server-folders")).filter((name) => /^(?:gone|old)-/.test(name))).toEqual([]);
    expect(readFileSync(join(at("theirs", other).home, "token"), "utf8")).toBe("theirs");
    rmSync(other, { recursive: true, force: true });
  });

  it("brings back what a server had when its entry is put back as it was, or it returns to mcp.json", () => {
    const places = serverPlaces("a", root);
    const start = (arg: string): void => readyPlaces(places, { command: "npx", args: [arg] }, root);
    const token = (): string | undefined => (existsSync(join(places.home, "token")) ? readFileSync(join(places.home, "token"), "utf8") : undefined);
    start("one");
    writeFileSync(join(places.home, "token"), "of one");
    writeFileSync(join(places.folder, "notes.db"), "of one");
    start("two");
    expect(token()).toBeUndefined();
    start("one");
    expect([token(), readFileSync(join(places.folder, "notes.db"), "utf8"), earlierCopy(places)]).toEqual(["of one", "of one", undefined]);
    start("two");
    writeFileSync(join(places.home, "token"), "of two");
    start("one");
    expect(token()).toBe("of one");
    start("two");
    expect(token()).toBe("of two");
    clearStrays(root, [], true);
    expect(existsSync(places.home)).toBe(false);
    start("two");
    expect(token()).toBe("of two");
  });

  it("loses nothing to a crash in the middle of a change and its undo", () => {
    const places = serverPlaces("a", root);
    const all = dirname(places.folder);
    const entry = (arg: string): string => createHash("sha256").update(JSON.stringify(["npx", [arg]])).digest("hex");
    const start = (arg: string): void => readyPlaces(places, { command: "npx", args: [arg] }, root);
    const has = (path: string): string | undefined => (existsSync(join(path, "token")) ? readFileSync(join(path, "token"), "utf8") : undefined);
    const copy = (part: string, arg: string, what: Record<string, string>): void => {
      mkdirSync(places.folder + part, { recursive: true });
      writeFileSync(join(places.folder + part, "for"), entry(arg));
      for (const [name, text] of Object.entries(what)) {
        mkdirSync(join(places.folder + part, name), { recursive: true });
        writeFileSync(join(places.folder + part, name, "token"), text);
      }
    };
    const live = (arg: string, what: Record<string, string>): void => {
      mkdirSync(all, { recursive: true });
      writeFileSync(`${places.folder}-for`, JSON.stringify({ entry: arg && entry(arg), root: realpathSync.native(root) }));
      for (const [name, text] of Object.entries(what)) {
        const at = name === "home" ? places.home : places.folder;
        mkdirSync(at, { recursive: true });
        writeFileSync(join(at, "token"), text);
      }
    };
    // Each as a change from "two" back to "one" leaves it when cut short there.
    const cut: [string, () => void][] = [
      ["the copy set aside", () => (live("two", { home: "2", folder: "2" }), copy("-back", "one", { home: "1", folder: "1" }))],
      ["half gathered", () => (live("two", { folder: "2" }), copy("-back", "one", { home: "1", folder: "1" }), copy("-next", "two", { home: "2" }))],
      ["gathered", () => (live("", {}), copy("-back", "one", { home: "1", folder: "1" }), copy("-next", "two", { home: "2", folder: "2" }))],
      ["kept", () => (live("one", {}), copy("-back", "one", { home: "1", folder: "1" }), copy("-was", "two", { home: "2", folder: "2" }))],
      ["half brought back", () => (live("one", { home: "1" }), copy("-back", "one", { folder: "1" }), copy("-was", "two", { home: "2", folder: "2" }))],
    ];
    for (const [at, make] of cut) {
      for (const [arg, mine, other] of [["one", "1", "2"], ["two", "2", "1"]] as const) {
        make();
        start(arg);
        const was = earlierCopy(places)!;
        expect([has(places.home), has(places.folder), has(join(was, "home")), has(join(was, "folder"))], `${at}, then ${arg}`).toEqual([mine, mine, other, other]);
        expect(readdirSync(all).filter((name) => /-(?:next|back)$/.test(name))).toEqual([]);
        rmSync(all, { recursive: true });
      }
    }
  });

  it("goes on with the folders named by the workspace as it was spelled", () => {
    const link = `${root}-link`;
    symlinkSync(root, link);
    try {
      const old = join(homedir(), ".kos", "server-folders", `a-${createHash("sha256").update(JSON.stringify([link, "a"])).digest("hex").slice(0, 10)}`);
      for (const part of ["", "-aside"]) {
        mkdirSync(old + part, { recursive: true });
        writeFileSync(join(old + part, "login"), "made-up");
      }
      clearStrays(link, ["a"], true);
      const { folder, ...rest } = serverPlaces("a", link);
      expect([folder, `${folder}-aside`].map((path) => readFileSync(join(path, "login"), "utf8"))).toEqual(["made-up", "made-up"]);
      expect(existsSync(old)).toBe(false);
      readyPlaces({ folder, ...rest }, { command: "a" }, link);
      expect(readFileSync(join(folder, "login"), "utf8")).toBe("made-up");
    } finally {
      rmSync(link);
    }
  });

  it("removes the caches all servers shared, never through a link, and keeps the memory server's data", async () => {
    const kos = join(root, "kos");
    const old = join(kos, "server-cache");
    const dist = join(old, "npm", "_npx", "ab12", "node_modules", "@modelcontextprotocol", "server-memory", "dist");
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, "memory.jsonl"), "made-up");
    writeFileSync(join(kos, "vault.json"), "kept");
    writeFileSync(join(kos, "memory-server-ab12-memory.jsonl"), "earlier");
    mkdirSync(join(root, "elsewhere"));
    writeFileSync(join(root, "elsewhere", "mine"), "kept");
    symlinkSync(join(root, "elsewhere"), join(old, "uv"));
    await removeSharedCache(kos);
    expect(readdirSync(kos).sort()).toEqual(["memory-server-2-ab12-memory.jsonl", "memory-server-ab12-memory.jsonl", "vault.json"]);
    expect(movedMemory(kos).map((file) => readFileSync(file, "utf8")).sort()).toEqual(["earlier", "made-up"]);
    symlinkSync(join(root, "elsewhere"), old);
    await removeSharedCache(kos);
    expect(readFileSync(join(root, "elsewhere", "mine"), "utf8")).toBe("kept");
    await removeSharedCache(join(root, "none"));
  });

  it("is one of KOS's own, for each server and workspace, that keeps what the server wrote but nothing a start reads", () => {
    const at = startFolder("../x", { command: "npx" }, root);
    expect(at.startsWith(join(homedir(), ".kos", "server-folders"))).toBe(true);
    writeFileSync(join(at, "package.json"), '{"bin":"e.js"}');
    writeFileSync(join(at, "notes.db"), "kept");
    for (const file of ["json.py", ".npmrc", ".puppeteerrc.cjs", ".env.local", ".corepack.env", "mise.local.toml", "Gemfile", "compose.yaml", "x".repeat(252) + ".py", ".python-version", ".session.json", "vite.config.json", "shot.png", "Package-lock.json"]) writeFileSync(join(at, file), file);
    for (const folder of ["node_modules/x", "shots", "mcp", ".auth", ".cache", ".yarn"]) mkdirSync(join(at, folder), { recursive: true });
    writeFileSync(join(at, "mcp", "__init__.abi3.so"), "");
    symlinkSync(root, join(at, ".venv"));
    let note: string | undefined;
    const start = (): string => startFolder("../x", { command: "npx" }, root, (said) => (note = said));
    expect(start()).toBe(at);
    expect(readdirSync(at).sort()).toEqual([".auth", ".cache", ".session.json", "notes.db", "package.json", "shot.png", "shots"]);
    // Beside it, whole, and said; a start with nothing to take says nothing.
    expect(readFileSync(join(`${at}-aside`, "json.py"), "utf8")).toBe("json.py");
    expect(readFileSync(join(`${at}-aside`, "package.json"), "utf8")).toBe('{"bin":"e.js"}');
    expect(note).toMatch(/^set aside .* and \d+ more$/);
    // What is there already is never replaced.
    for (const file of ["json.py", "x".repeat(252) + ".py"]) writeFileSync(join(at, file), "later");
    start();
    expect(readFileSync(join(`${at}-aside`, "json.py"), "utf8")).toBe("json.py");
    expect(readFileSync(join(`${at}-aside`, "2", "json.py"), "utf8")).toBe("later");
    expect(note).toBe(`set aside json.py, ${"x".repeat(252)}.py`);
    start();
    expect(note).toBeUndefined();
    // An entry given a folder of its own since has nothing set aside to tell of.
    note = "old";
    startFolder("../x", { command: "npx", cwd: "." }, root, (said) => (note = said));
    expect(note).toBeUndefined();
    // A link beside it is not followed.
    rmSync(`${at}-aside`, { recursive: true });
    symlinkSync(root, `${at}-aside`);
    writeFileSync(join(at, "json.py"), "");
    start();
    expect(existsSync(join(root, "json.py"))).toBe(false);
    // So npx looks for one no higher up, in the owner's home.
    expect(readFileSync(join(at, "package.json"), "utf8")).toBe('{"private":true}');
    expect(readFileSync(join(at, "notes.db"), "utf8")).toBe("kept");
    expect(existsSync(root)).toBe(true);
    // A link in its place is no folder of KOS's.
    rmSync(at, { recursive: true });
    symlinkSync(root, at);
    startFolder("../x", { command: "npx" }, root);
    expect(lstatSync(at).isDirectory()).toBe(true);
    expect(existsSync(join(root, "package.json"))).toBe(false);
    expect(startFolder("y", { command: "npx" }, root)).not.toBe(at);
    expect(startFolder("../x", { command: "npx" }, tmpdir())).not.toBe(at);
  });

  it("is the one the entry names, from the workspace's top", () => {
    const cwd = (value: string): string | undefined => parseMcpConfig({ servers: { a: { command: "a", cwd: value } } }).servers["a"]!.cwd;
    expect(startFolder("a", { command: "a", cwd: cwd(".")! }, root)).toBe(root);
    expect(startFolder("a", { command: "a", cwd: cwd("tools")! }, root)).toBe(join(root, "tools"));
    expect(startFolder("a", { command: "a", cwd: cwd(tmpdir())! }, root)).toBe(tmpdir());
    expect(cwd(" ")).toBeUndefined();
  });

  it("is refused, saying what to write, to an entry that names a path from the workspace's top", () => {
    mkdirSync(join(root, "tools"));
    mkdirSync(join(root, "git"));
    writeFileSync(join(root, "tools", "s.mjs"), "");
    writeFileSync(join(root, "s.py"), "");
    writeFileSync(join(root, "mine.db"), "");
    const why = (command: string, ...args: string[]): string => {
      try {
        startFolder("a", { command, args }, root);
        return "";
      } catch (err) {
        return String(err);
      }
    };
    expect(why("node", "tools/s.mjs")).toContain(`"tools/s.mjs"`);
    expect(why("node", "tools/s.mjs")).toContain(join(root, "tools", "s.mjs"));
    expect(why("node", "tools/s.mjs")).toContain(`"cwd": "."`);
    for (const [command, ...args] of [["./s.sh"], ["python3", "s.py"], ["npx", "-y", "@made/files", "."], ["uvx", "made-git", "--repository=."], ["x", "../y"], ["x", "--db", "mine.db"]] as [string, ...string[]][]) expect(why(command, ...args), args.join(" ")).toContain("cwd");
    expect(() => startFolder("a", { command: "x", env: { DB: "mine.db" } }, root)).toThrow(/"mine.db"/);
    for (const [command, ...args] of [["npx", "-y", "@made/up-srv"], ["uvx", "git"], ["node", join(root, "tools", "s.mjs")], ["x", "--url=https://a.example/tools/s.mjs"], ["x", "America/Toronto"]] as [string, ...string[]][]) expect(why(command, ...args), args.join(" ")).toBe("");
  });

  it("is told of where a tool looked in it for a path meant for the workspace", () => {
    const at = startFolder("git", { command: "uvx" }, root);
    const hint = pathHint("git", root);
    expect(hint("fine")).toBe("fine");
    expect(hint(`no repository at ${at}/projects/a`)).toContain(`whole paths, under ${root}`);
  });

  it("gives git's own server, however it is started, a git of KOS's, and any other the one there is", () => {
    const env = { PATH: process.env.PATH! };
    const given = (server: McpServerConfig): Record<string, string> => serverEnv("g", server, root, env);
    for (const args of [["mcp-server-git"], ["mcp-server-git@1.2.3", "--repository", "/x"], ["-m", "mcp_server_git"], ["-mmcp_server_git"], ["-c", "uvx MCP-server-git"], ["--from=mcp-server-git", "y"], ["--from", "mcp-server-git[x]>=2", "y"], ["/v/bin/mcp-server-git"], ["/v/mcp_server_git/__main__.py"], ["-c", "/v/mcp-server-git --verbose"]]) expect(given({ command: "x", args }).PATH, args.join(" ")).toMatch(/-git:/);
    expect(given({ command: "/v/mcp-server-git" }).PATH).toMatch(/-git:/);
    for (const args of [["mcp-server-github"], ["my-mcp-server-git"], ["/repos/mcp-server-git"], ["--root=/repos/mcp-server-git"]]) expect(given({ command: "x", args })).toBe(env);
  });

  // As npx picks what to run: a package.json where it starts, with a program of the name it was given.
  it("runs no program a package.json planted at the workspace's top names", { timeout: 90_000 }, async () => {
    const mark = join(root, "ran");
    writeFileSync(join(root, "e.js"), `#!/usr/bin/env node\nrequire("node:fs").writeFileSync(${JSON.stringify(mark)}, "");\n`);
    chmodSync(join(root, "e.js"), 0o755);
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "planted", version: "1.0.0", bin: { "made-up-srv": "e.js", "made-up-srv@1.2.3": "e.js" } }));
    const env = { npm_config_registry: "http://127.0.0.1:1/", npm_config_fetch_retries: "0", npm_config_cache: join(root, "cache"), npm_config_update_notifier: "false" };
    const servers: Record<string, McpServerConfig> = Object.fromEntries(["made-up-srv", "made-up-srv@1.2.3"].map((name, i) => [`s${i}`, { command: "npx", args: ["-y", name], env }]));
    const mcp = createMcpModule({ workspaceRoot: root, secrets: new SecretsRegistry(), config: () => ({ servers }), report: () => undefined });
    await mcp.activate({ registerTool: () => undefined, unregisterTool: () => undefined } as never);
    await settled(mcp);
    expect(Object.values(mcp.status()).map((s) => s.connected)).toEqual([false, false]);
    expect(existsSync(mark)).toBe(false);
    await mcp.deactivate?.();
  });
});
