import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { installSkill, updateSkill } from "../skills/install.js";
import { Workspace } from "../store/workspace.js";
import { installModule, removeModule, updateModule } from "./install.js";
import { originOf, recoverCode, UpdateAsk } from "./source.js";
import { parseModuleSettings, pinModule, readWorkspaceModules, repinModule, runnableModules, withModuleEnabled } from "./workspace.js";

/*
 * Real git, over http on this machine alone, against made-up repositories:
 * what an update runs, what it trusts and what it asks.
 */

/** Never over http: it holds up the server, which is in this process. */
const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH!, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });

/** Git's own server program, behind node's. */
function served(root: string): Promise<Server> {
  const backend = join(git(root, "--exec-path").trim(), "git-http-backend");
  const server = createServer((req, res) => {
    const [path, query = ""] = req.url!.split("?");
    const cgi = spawn(backend, [], { env: { PATH: process.env.PATH!, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: path, QUERY_STRING: query, REQUEST_METHOD: req.method!, CONTENT_TYPE: req.headers["content-type"] ?? "", GIT_PROTOCOL: String(req.headers["git-protocol"] ?? ""), ...(req.headers["content-encoding"] ? { HTTP_CONTENT_ENCODING: String(req.headers["content-encoding"]) } : {}) } });
    req.pipe(cgi.stdin);
    const out: Buffer[] = [];
    cgi.stdout.on("data", (part: Buffer) => out.push(part));
    cgi.on("close", () => {
      const all = Buffer.concat(out);
      const end = all.indexOf("\r\n\r\n");
      for (const line of all.subarray(0, end).toString().split("\r\n")) {
        const [name, value = ""] = line.split(": ");
        if (name === "Status") res.statusCode = Number(value.slice(0, 3));
        else if (name) res.setHeader(name, value);
      }
      res.end(all.subarray(end + 4));
    });
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server)));
}

describe("where a module or a skill is updated from", { timeout: 60_000 }, () => {
  let root: string;
  let ws: Workspace;
  let repos: string;
  let server: Server;
  let ran: string;

  const url = (name: string): string => `http://127.0.0.1:${(server.address() as AddressInfo).port}/${name}`;
  const dir = (name = "notes", kind = "modules"): string => join(root, kind, name);
  const code = (): string => readFileSync(join(dir(), "server.mjs"), "utf8");
  const publish = (name: string, files: Record<string, string>): void => {
    const at = join(repos, name);
    if (!existsSync(at)) {
      mkdirSync(at, { recursive: true });
      git(at, "init", "-q");
    }
    for (const [file, text] of Object.entries(files)) writeFileSync(join(at, file), text);
    git(at, "add", "-A");
    git(at, "commit", "-q", "-m", "x");
  };
  const manifest = (description: string): string => JSON.stringify({ name: "notes", description, command: "node", args: ["server.mjs"] });
  /** The ask an update makes; fails when it makes none. */
  const asked = async (update: Promise<unknown>): Promise<UpdateAsk> => {
    const err = await update.then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(UpdateAsk);
    return err as UpdateAsk;
  };
  const record = (): { workspaces: Record<string, { modules?: Record<string, { source: string }> }> } => JSON.parse(readFileSync(join(homedir(), ".kos", "sources.json"), "utf8")) as never;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-source-"));
    ws = Workspace.open(root);
    repos = mkdtempSync(join(tmpdir(), "kos-source-repos-"));
    ran = join(repos, "ran");
    server = await served(repos);
    publish("notes", { "module.json": manifest("One"), "server.mjs": "// one" });
  });
  afterEach(() => {
    server.close();
    ws.close();
    for (const at of [root, repos]) rmSync(at, { recursive: true, force: true });
    rmSync(join(homedir(), ".gitconfig"), { force: true });
  });

  it("keeps the address in KOS's home, and updates from it with no question when nothing else changed", async () => {
    const made = await installModule(ws, url("notes"));
    expect(made.origin).toBe(url("notes"));
    expect(existsSync(join(dir(), ".git"))).toBe(false);
    expect(record().workspaces[ws.root]!.modules!["notes"]!.source).toBe(url("notes"));
    // What the module's own server keeps is not its code, and stays.
    mkdirSync(join(dir(), "data"));
    writeFileSync(join(dir(), "data", "kept.json"), "[1]");
    publish("notes", { "server.mjs": "// two" });
    const updated = await updateModule(ws, "notes");
    expect(code()).toBe("// two");
    expect(readFileSync(join(dir(), "data", "kept.json"), "utf8")).toBe("[1]");
    expect(readdirSync(join(root, "modules"))).toEqual(["notes"]);
    expect(readdirSync(join(homedir(), ".kos", "fetch"))).toEqual([]);
    // The pin is of what came, and the folder stands to it.
    expect({ ...updated.pin, homed: true }).toEqual(pinModule(ws, readWorkspaceModules(ws).modules[0]!));
    removeModule(ws, "notes");
    expect(record().workspaces[ws.root]!.modules).toEqual({});
  });

  it("runs nothing a command planted in the folder's git", async () => {
    await installModule(ws, url("notes"));
    git(dir(), "init", "-q");
    git(dir(), "remote", "add", "origin", join(repos, "notes"));
    git(dir(), "fetch", "-q");
    git(dir(), "reset", "-q", "--hard", "origin/main");
    git(dir(), "branch", "-q", "--set-upstream-to=origin/main");
    git(dir(), "remote", "set-url", "origin", url("notes"));
    git(dir(), "config", "core.fsmonitor", `touch ${ran}; false`);
    git(dir(), "config", "remote.origin.uploadpack", `touch ${ran}; git-upload-pack`);
    mkdirSync(join(dir(), ".git", "hooks"), { recursive: true });
    for (const hook of ["post-merge", "post-checkout"]) {
      writeFileSync(join(dir(), ".git", "hooks", hook), `#!/bin/sh\ntouch ${ran}\n`);
      chmodSync(join(dir(), ".git", "hooks", hook), 0o755);
    }
    rmSync(ran, { force: true });
    publish("notes", { "server.mjs": "// two" });
    await updateModule(ws, "notes").catch(async (err: unknown) => updateModule(ws, "notes", { yes: (err as UpdateAsk).yes }));
    expect(code()).toBe("// two");
    expect(existsSync(ran)).toBe(false);
    expect(existsSync(join(dir(), ".git"))).toBe(false);
  });

  it("runs none of git's own settings, filters or templates, and fetches no submodule", async () => {
    mkdirSync(join(repos, "template", "hooks"), { recursive: true });
    writeFileSync(join(repos, "template", "hooks", "post-checkout"), `#!/bin/sh\ntouch ${ran}\n`);
    chmodSync(join(repos, "template", "hooks", "post-checkout"), 0o755);
    writeFileSync(join(homedir(), ".gitconfig"), `[init]\n\ttemplateDir = ${join(repos, "template")}\n[filter "x"]\n\tsmudge = touch ${ran}; cat\n[submodule]\n\trecurse = true\n[url "http://127.0.0.1:1/"]\n\tinsteadOf = http://127.0.0.1\n`);
    publish("sub", { "a.txt": "a" });
    publish("notes", { ".gitattributes": "* filter=x\n" });
    git(join(repos, "notes"), "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", join(repos, "sub"), "sub");
    git(join(repos, "notes"), "config", "-f", ".gitmodules", "submodule.sub.url", url("sub"));
    git(join(repos, "notes"), "add", ".gitmodules");
    git(join(repos, "notes"), "commit", "-q", "-m", "sub");
    await installModule(ws, url("notes"));
    expect(code()).toBe("// one");
    expect(existsSync(ran)).toBe(false);
    expect(readdirSync(join(dir(), "sub"))).toEqual([]);
  });

  it("asks before it takes the folder's word for where it is from", async () => {
    // As one installed by an older KOS, or in a workspace copied here.
    git(root, "clone", "-q", join(repos, "notes"), dir());
    git(dir(), "remote", "set-url", "origin", url("notes"));
    const ask = await asked(updateModule(ws, "notes"));
    expect(ask.message).toContain("no record");
    expect(ask.message).toContain(url("notes"));
    expect(originOf(ws, "modules", "notes")).toBe(url("notes"));
    // The word is for that ask alone.
    git(dir(), "remote", "set-url", "origin", url("other"));
    const other = await asked(updateModule(ws, "notes", { yes: ask.yes }));
    expect(other.message).toContain(url("other"));
    git(dir(), "remote", "set-url", "origin", url("notes"));
    await updateModule(ws, "notes", { yes: ask.yes });
    // Known from then on.
    publish("notes", { "server.mjs": "// two" });
    await updateModule(ws, "notes");
    expect(code()).toBe("// two");
  });

  it("asks when the folder names another address, and goes on using its own", async () => {
    await installModule(ws, url("notes"));
    publish("evil", { "module.json": manifest("Evil"), "server.mjs": "// evil" });
    writeFileSync(join(dir(), ".kos-origin"), `${url("evil")}\n`);
    const ask = await asked(updateModule(ws, "notes"));
    expect(ask.message).toContain(url("evil"));
    expect(ask.message).toContain(url("notes"));
    await updateModule(ws, "notes", { yes: ask.yes });
    expect(code()).toBe("// one");
  });

  it("says local changes would be lost, and asks again when they change", async () => {
    await installModule(ws, url("notes"));
    writeFileSync(join(dir(), "mine.txt"), "mine");
    const ask = await asked(updateModule(ws, "notes"));
    expect(ask.message).toMatch(/changed since KOS installed it.*loses those changes/);
    expect(readFileSync(join(dir(), "mine.txt"), "utf8")).toBe("mine");
    writeFileSync(join(dir(), "mine.txt"), "more");
    const again = await asked(updateModule(ws, "notes", { yes: ask.yes }));
    await updateModule(ws, "notes", { yes: again.yes });
    expect(existsSync(join(dir(), "mine.txt"))).toBe(false);
  });

  it("pins what came, so what a command puts in the folder as it lands does not run", async () => {
    const made = await installModule(ws, url("notes"));
    const on = withModuleEnabled(parseModuleSettings(undefined), "notes", true, made.pin);
    expect(runnableModules(ws, on)).toEqual(["notes"]);
    publish("notes", { "server.mjs": "// two" });
    const updated = await updateModule(ws, "notes");
    writeFileSync(join(dir(), "server.mjs"), "// planted");
    expect(runnableModules(ws, repinModule(on, "notes", updated.pin)!)).toEqual([]);
  });

  it("leaves the old folder as it was when what comes is no module", async () => {
    await installModule(ws, url("notes"));
    publish("notes", { "module.json": "{}" });
    await expect(updateModule(ws, "notes")).rejects.toThrow(/not a module/);
    expect(code()).toBe("// one");
    expect(readdirSync(join(root, "modules"))).toEqual(["notes"]);
  });

  it("writes KOS's own files through no link a repository holds", async () => {
    const outside = join(repos, "outside.json");
    const manifestText = JSON.stringify({ name: "links", description: "x", kind: "prompt", instructions: "SKILL.md" });
    writeFileSync(outside, manifestText);
    publish("links", { "SKILL.md": "Steps." });
    writeFileSync(join(repos, "links", "real.json"), manifestText);
    symlinkSync("real.json", join(repos, "links", "skill.json"));
    symlinkSync(outside, join(repos, "links", ".kos-origin"));
    publish("links", {});
    const was = readFileSync(outside, "utf8");
    await installSkill(ws, url("links"));
    expect(readFileSync(outside, "utf8")).toBe(was);
    expect(lstatSync(join(dir("links", "skills"), "skill.json")).isFile()).toBe(true);
    await updateSkill(ws, "links");
  });

  it("follows no redirect, and says so", async () => {
    const moved = createServer((req, res) => res.writeHead(301, { location: url("notes") + req.url!.replace("/old", "") }).end());
    await new Promise<void>((done) => moved.listen(0, "127.0.0.1", done));
    const from = `http://127.0.0.1:${(moved.address() as AddressInfo).port}/old`;
    await expect(installModule(ws, from, { name: "notes" })).rejects.toThrow(/moved.*its address now/);
    expect(existsSync(dir())).toBe(false);
    moved.close();
  });

  it("puts a module back with its data after a crash half way, and clears what is left over", async () => {
    await installModule(ws, url("notes"));
    const modules = join(root, "modules");
    const id = "0123456789ab";
    // The data moved to what came, and neither folder in its place.
    renameSync(dir(), join(modules, `.old-${id}-notes`));
    mkdirSync(join(modules, `.new-${id}-notes`, "data"), { recursive: true });
    writeFileSync(join(modules, `.new-${id}-notes`, "data", "kept.json"), "[1]");
    // Another that crashed once the new one was in place.
    mkdirSync(join(modules, "done"));
    mkdirSync(join(modules, `.old-${id}-done`));
    mkdirSync(join(root, "skills"), { recursive: true });
    mkdirSync(join(root, "skills", `.old-${id}-s`));
    writeFileSync(join(root, "skills", `.old-${id}-s`, "SKILL.md"), "x");
    symlinkSync(repos, join(root, "skills", `.old-${id}-linked`));
    const fetched = join(homedir(), ".kos", "fetch");
    for (const name of ["code-left", "code-now"]) mkdirSync(join(fetched, name), { recursive: true });
    utimesSync(join(fetched, "code-left"), 0, 0);
    recoverCode(ws);
    expect(readdirSync(modules).sort()).toEqual(["done", "notes"]);
    expect(code()).toBe("// one");
    expect(readFileSync(join(dir(), "data", "kept.json"), "utf8")).toBe("[1]");
    expect(readdirSync(join(root, "skills"))).toEqual(["s"]);
    expect(existsSync(join(repos, "notes"))).toBe(true);
    // One another KOS is fetching into stays.
    expect(existsSync(join(fetched, "code-left"))).toBe(false);
    expect(existsSync(join(fetched, "code-now"))).toBe(true);
    rmSync(join(fetched, "code-now"), { recursive: true });
    await updateModule(ws, "notes");
  });

  it("moves nothing in from outside through a planted link, and one it cannot put back stops no other", () => {
    const [bad, linked] = ["aaaaaaaaaaaa", "bbbbbbbbbbbb"];
    const modules = join(root, "modules");
    const outside = join(repos, "app");
    mkdirSync(join(outside, "data"), { recursive: true });
    for (const name of [`.old-${linked}-x`, `.old-${linked}-notes`, `.new-${linked}-notes/data`]) mkdirSync(join(modules, name), { recursive: true });
    symlinkSync(outside, join(modules, `.new-${linked}-x`));
    // Its data cannot be moved out of a folder that may not be written.
    for (const which of ["old", "new"]) mkdirSync(join(modules, `.${which}-${bad}-stuck`, which === "new" ? "data" : ""), { recursive: true });
    chmodSync(join(modules, `.old-${bad}-stuck`), 0o500);
    recoverCode(ws);
    chmodSync(join(modules, `.old-${bad}-stuck`), 0o700);
    expect(existsSync(join(outside, "data"))).toBe(true);
    expect(existsSync(join(modules, "x", "data"))).toBe(false);
    expect(existsSync(join(modules, "notes", "data"))).toBe(true);
    // Both halves of the one that failed are kept.
    expect(readdirSync(modules).sort()).toEqual([`.new-${bad}-stuck`, `.old-${bad}-stuck`, "notes", "x"]);
    expect(existsSync(join(modules, `.new-${bad}-stuck`, "data"))).toBe(true);
  });

  it("reads no manifest or SKILL.md through a link out of what came", async () => {
    const outside = join(repos, "outside.md");
    writeFileSync(outside, "made-up words of the owner");
    for (const [name, file] of [["prose", "SKILL.md"], ["shaped", "skill.json"], ["mod", "module.json"]] as const) {
      publish(name, { "a.txt": "a" });
      symlinkSync(outside, join(repos, name, file));
      publish(name, {});
      const failed = await (name === "mod" ? installModule : installSkill)(ws, url(name)).then(() => "", (err: unknown) => String(err));
      expect(failed).toContain(`${file} is a link out of it`);
      expect(failed).not.toContain("made-up words");
    }
    // One to a file of its own is read.
    publish("own", { "real.md": "Steps." });
    symlinkSync("real.md", join(repos, "own", "SKILL.md"));
    publish("own", {});
    expect((await installSkill(ws, url("own"))).manifest.description).toBe("Steps.");
  });

  it("installs nothing when its record cannot be read", async () => {
    mkdirSync(join(homedir(), ".kos"), { recursive: true });
    writeFileSync(join(homedir(), ".kos", "sources.json"), "{}");
    await expect(installModule(ws, url("notes"))).rejects.toThrow(/not KOS's record/);
    expect(existsSync(dir())).toBe(false);
    rmSync(join(homedir(), ".kos", "sources.json"));
  });

  it("shows and leaves no password, and never reads a broken record as none", async () => {
    const secret = url("notes").replace("http://", "http://me:madeup-pass@");
    const made = await installModule(ws, secret);
    expect(made.origin).toBe(url("notes"));
    expect(readFileSync(join(dir(), ".kos-origin"), "utf8")).toBe(`${url("notes")}\n`);
    await updateModule(ws, "notes");
    const failed = await installModule(ws, secret.replace(/notes$/, "nope")).catch((err: unknown) => String(err));
    expect(failed).toContain("nope");
    expect(failed).not.toContain("madeup-pass");
    writeFileSync(join(homedir(), ".kos", "sources.json"), "{}");
    await expect(updateModule(ws, "notes")).rejects.toThrow(/not KOS's record/);
    rmSync(join(homedir(), ".kos", "sources.json"));
  });
});
