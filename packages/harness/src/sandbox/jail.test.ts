import { execFile, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { envFilePath } from "../secrets/envpath.js";
import { runCaptured } from "./capture.js";
import { HANDOFF_PROGRAMS, jailedCommand, jailedProgram, kosPorts, kosSecretFiles, ownJail, sandboxProfile, shutHomes } from "./jail.js";
import { walledEnv } from "./walledenv.js";

/** The longest a jailed child in these tests may run before it is killed: none may hang the suite. */
const CHILD_MS = 15_000;

describe("the shell jail", { timeout: 30_000 }, () => {
  it("denies the owner's home for reading and carves the workspace back out", () => {
    const p = sandboxProfile({ workspaceRoot: "/Users/me/kos-workspace", homes: ["/Users/me"] });
    const deny = p.indexOf('(deny file-read* (subpath "/Users/me"))');
    const allow = p.indexOf('(allow file-read* (subpath "/Users/me/kos-workspace")');
    expect(deny).toBeGreaterThan(-1);
    // Later wins in a sandbox profile, so the workspace allow must follow the home deny.
    expect(allow).toBeGreaterThan(deny);
    expect(p).toContain("(deny file-write*)");
    expect(p).toContain('(allow file-write* (subpath "/Users/me/kos-workspace")');
  });

  it("opens a folder that holds what is read-only before that is shut, and one inside it after", () => {
    const p = sandboxProfile({ workspaceRoot: "/Users/me/docs/ws", homes: ["/Users/me"], readOnly: ["/Users/me/docs/ws/.kos"], writableWithin: ["/Users/me/docs", "/Users/me/docs/ws/.kos/tmp"] });
    const at = (rule: string): number => p.indexOf(rule);
    const shut = at('(deny file-write* (subpath "/Users/me/docs/ws/.kos")');
    expect(at('(allow file-write* (subpath "/Users/me/docs")')).toBeGreaterThan(-1);
    expect(shut).toBeGreaterThan(at('(allow file-write* (subpath "/Users/me/docs")'));
    expect(at('(allow file-write* (subpath "/Users/me/docs/ws/.kos/tmp")')).toBeGreaterThan(shut);
    // Nor is a folder on the way to it moved from its place.
    expect(at('(deny file-write* (literal "/Users/me/docs/ws")')).toBeGreaterThan(shut);
    expect(p).toContain('(literal "/Users/me/docs")');
  });

  afterEach(() => vi.unstubAllEnvs());

  it("shuts the account's own home whatever HOME says", () => {
    vi.stubEnv("HOME", "/tmp/a-made-up-home");
    const p = sandboxProfile({ workspaceRoot: "/tmp/ws" });
    expect(p).toContain('(deny file-read* (subpath "/tmp/a-made-up-home"))');
    expect(p).toContain(`(deny file-read* (subpath "${userInfo().homedir}"))`);
    expect(shutHomes(() => "/Users/me")).toEqual(["/tmp/a-made-up-home", "/Users/me"]);
    // An account with no home, or the root for one, adds nothing: the whole disk is not a home.
    expect(shutHomes(() => "/")).toEqual(["/tmp/a-made-up-home"]);
    expect(shutHomes(() => { throw new Error("no such user"); })).toEqual(["/tmp/a-made-up-home"]);
  });

  it("shuts everyone else's home, what they share and mounted disks, and carves a workspace there back out", () => {
    const p = sandboxProfile({ workspaceRoot: "/Volumes/Work/kos" });
    const allow = p.indexOf('(allow file-read* (subpath "/Volumes/Work/kos")');
    for (const folder of ["/Users", "/Volumes"]) {
      const deny = p.indexOf(`(deny file-read* (subpath "${folder}"))`);
      expect(deny).toBeGreaterThan(-1);
      expect(allow).toBeGreaterThan(deny);
    }
  });

  it("counts the env file KOS_ENV_FILE names, and ~/.kos in every home, among KOS's secrets", () => {
    const files = kosSecretFiles({ KOS_ENV_FILE: "/srv/kos/env" }, ["/srv/a", "/srv/b"]);
    expect(files).toEqual(expect.arrayContaining(["/srv/kos/env", "/srv/a/.kos", "/srv/b/.kos"]));
    expect(kosSecretFiles({ KOS_ENV_FILE: " " }, [])).not.toContain(process.cwd());
    // Not named, it is where the CLI finds it: in HOME, or an older install's in the checkout.
    expect(kosSecretFiles({ HOME: "/srv/no-such-home" }, [])).toContain(envFilePath({ HOME: "/srv/no-such-home" }));
    // HOME may be the root, which is no home to shut whole, but its .kos is KOS's.
    vi.stubEnv("HOME", "/");
    expect(kosSecretFiles({ HOME: "/" })).toContain("/.kos");
  });

  /** Where a canary goes that only the defaults shut: beside the homes on a Mac, in the account's own on Linux. */
  const beside = process.platform === "darwin" ? "/Users/Shared" : userInfo().homedir;
  it.runIf(ownJail() && existsSync(beside))("lets no jailed program read a home, the env file or a home's ~/.kos, whatever HOME says", async () => {
    const ws = realpathSync(mkdtempSync(join(tmpdir(), "kos-jail-home-")));
    const outside = mkdtempSync(join(beside, "kos-jail-canary-"));
    const home = join(ws, "home");
    try {
      vi.stubEnv("HOME", home);
      vi.stubEnv("KOS_ENV_FILE", join(ws, "env"));
      mkdirSync(join(home, ".kos"), { recursive: true });
      const shut = [join(outside, "canary"), join(ws, "env"), join(home, ".kos", "canary")];
      for (const file of [...shut, join(ws, "open")]) writeFileSync(file, "CANARY");
      const read = async (file: string): Promise<string> => (await runCaptured(jailedCommand(`cat '${file}'; echo done`, { workspaceRoot: ws, network: false }), { cwd: ws, env: { PATH: "/usr/bin:/bin", HOME: ws }, timeoutMs: CHILD_MS, maxOutput: 10_000 })).stdout.trim();
      expect(await read(join(ws, "open"))).toBe("CANARYdone");
      for (const file of shut) expect([file, await read(file)]).toEqual([file, "done"]);
    } finally {
      rmSync(ws, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("denies writing what is read-only, both spellings, after the workspace is allowed", () => {
    const p = sandboxProfile({ workspaceRoot: "/tmp/ws", homes: [], readOnly: ["/tmp/ws/mcp.json"] });
    const allow = p.indexOf('(allow file-write* (subpath "/tmp/ws")');
    const deny = p.indexOf('(deny file-write* (subpath "/tmp/ws/mcp.json") (subpath "/private/tmp/ws/mcp.json"))');
    expect(allow).toBeGreaterThan(-1);
    expect(deny).toBeGreaterThan(allow);
  });

  it("carves writable folders back out of a read-only one, then denies the unwritable patterns over both", () => {
    const p = sandboxProfile({ workspaceRoot: "/tmp/ws", homes: [], readOnly: ["/tmp/ws/.kos"], writableWithin: ["/tmp/ws/.kos/tmp"], unwritable: ["/\\.git/hooks(/|$)"] });
    const deny = p.indexOf('(deny file-write* (subpath "/tmp/ws/.kos")');
    const carved = p.indexOf('(allow file-write* (subpath "/tmp/ws/.kos/tmp")');
    const pattern = p.indexOf('(deny file-write* (regex #"/\\.git/hooks(/|$)"))');
    expect(deny).toBeGreaterThan(-1);
    expect(carved).toBeGreaterThan(deny);
    expect(pattern).toBeGreaterThan(carved);
  });

  it("spells a /tmp or /var workspace both ways, since macOS links them into /private", () => {
    const p = sandboxProfile({ workspaceRoot: "/tmp/ws", homes: [] });
    expect(p).toContain('(subpath "/tmp/ws") (subpath "/private/tmp/ws")');
  });

  it("escapes a quote in a path rather than letting it end the rule", () => {
    const p = sandboxProfile({ workspaceRoot: '/Users/me/a"b', homes: [] });
    expect(p).toContain('(subpath "/Users/me/a\\"b")');
  });

  it("narrows writes to the folders named, hides KOS's own files, and can cut the network", () => {
    const p = sandboxProfile({
      workspaceRoot: "/w",
      homes: [],
      writes: ["/w/scratch/run"],
      hidden: ["/w/.kos", "/w/kos.sqlite"],
      reads: ["/Users/me/Library/Python/3.9"],
      network: false,
    });
    expect(p).toContain("(deny network*)");
    expect(p).toContain('(allow file-write* (subpath "/w/scratch/run") (subpath "/private/w/scratch/run") (literal "/dev/null")');
    expect(p).not.toMatch(/allow file-write\* \(subpath "\/w"\)/);
    expect(p).toContain('(subpath "/Users/me/Library/Python/3.9")');
    const hidden = p.indexOf('(deny file-read* (subpath "/w/.kos")');
    expect(hidden).toBeGreaterThan(p.indexOf('(allow file-read* (subpath "/w")'));
    // Its own folder is readable again after the hiding.
    expect(p.lastIndexOf('(allow file-read* (subpath "/w/scratch/run")')).toBeGreaterThan(hidden);
  });

  it("keeps the network and the whole workspace writable unless told otherwise, all but KOS's own ports", () => {
    const p = sandboxProfile({ workspaceRoot: "/w", homes: [], kosPorts: [4317, 4318], secretFiles: [] });
    expect(p).not.toContain("network*");
    expect(p).toContain('(deny network-outbound (remote ip "*:4317"))');
    expect(p).toContain('(deny network-outbound (remote ip "*:4318"))');
    expect(p).toContain('(deny network-bind (local ip "*:4317"))');
    expect(p).toContain('(allow file-write* (subpath "/w")');
    expect(kosPorts({ KOS_PORT: "4420" })).toEqual([4420, 4421, 4422, 9225, 4327, 9229]);
    expect(kosPorts({ KOS_DEVICE_LAN_PORT: "4500", KOS_GOOGLE_PORT: "4400" })).toEqual([4317, 4318, 4500, 9225, 4400, 9229]);
  });

  it("denies writing the names kept at the workspace's top, there or not, but .git and .kos", () => {
    const p = sandboxProfile({ workspaceRoot: "/w.s", homes: [], secretFiles: [], keptTop: true });
    const rule = p.split("\n").find((line) => line.includes("require-all"));
    expect(rule).toContain('(regex #"^/w\\.s/(\\.[^/]+|[nN][oO][dD][eE]_[mM][oO][dD][uU][lL][eE][sS])(/|$)")');
    expect(rule).toContain('(require-not (require-any (subpath "/w.s/.git")');
    expect(sandboxProfile({ workspaceRoot: "/w.s", homes: [], secretFiles: [] })).not.toContain("require-all");
  });

  it("denies reading this boot's write key and KOS's keys, after every allow", () => {
    const p = sandboxProfile({ workspaceRoot: "/w", homes: [], secretFiles: ["/w/write.key", "/Users/me/.kos"] });
    const deny = p.indexOf('(deny file-read* (subpath "/w/write.key")');
    expect(deny).toBeGreaterThan(p.lastIndexOf("(allow file-read* "));
    expect(kosSecretFiles({ KOS_WRITE_KEY_FILE: "/tmp/k" })[0]).toBe("/tmp/k");
    // The vault wherever KOS_VAULT_DIR puts it, and its sequence record beside it.
    expect(kosSecretFiles({ KOS_VAULT_DIR: "/srv/vault" })).toEqual(expect.arrayContaining(["/srv/vault", "/srv/vault.seq"]));
    // The Google sign-in wherever KOS_GOOGLE_DIR puts it.
    expect(kosSecretFiles({ KOS_GOOGLE_DIR: "/srv/google" })).toContain("/srv/google");
    // Push keys moved out of ~/.kos are still never read.
    expect(kosSecretFiles({ KOS_WEBPUSH_KEY_FILE: "/srv/keys/vapid.key", KOS_APNS_KEY_FILE: "/srv/keys/apns.p8" })).toEqual(expect.arrayContaining(["/srv/keys/vapid.key", "/srv/keys/apns.p8"]));
    expect(sandboxProfile({ workspaceRoot: "/w", homes: [], secretFiles: kosSecretFiles({ KOS_VAULT_DIR: "/srv/vault" }) })).toMatch(/\(deny file-read\*[^\n]*\(subpath "\/srv\/vault"\)/);
  });

  it.runIf(process.platform === "darwin")("stops a jailed program reaching KOS's port on this machine, and lets it reach another", async () => {
    const kos = createServer((_q, r) => r.end("kos"));
    const other = createServer((_q, r) => r.end("other"));
    await Promise.all([kos, other].map((s) => new Promise<void>((done) => s.listen(0, "127.0.0.1", done))));
    const portOf = (s: ReturnType<typeof createServer>): number => (s.address() as { port: number }).port;
    // Run apart from this process, whose servers must go on answering meanwhile.
    const run = async (port: number): Promise<string> => {
      const jailed = jailedCommand(`curl -s -m 3 http://127.0.0.1:${port}/ || echo refused`, { workspaceRoot: tmpdir(), homes: [], kosPorts: [portOf(kos)], secretFiles: [] });
      return (await promisify(execFile)(jailed.file, jailed.args, { env: walledEnv({ PATH: "/usr/bin:/bin" }), encoding: "utf8", timeout: CHILD_MS, killSignal: "SIGKILL" })).stdout.trim();
    };
    try {
      expect(await run(portOf(kos))).toBe("refused");
      expect(await run(portOf(other))).toBe("other");
    } finally {
      await Promise.all([kos, other].map((s) => new Promise((done) => s.close(done))));
    }
  });

  it.runIf(process.platform === "darwin")("stops a jailed program reading the write key, and reaching KOS's port by a mapped address", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-jail-key-"));
    const key = join(dir, "write.key");
    writeFileSync(key, "sekrit\n");
    const kos = createServer((_q, r) => r.end("kos"));
    await new Promise<void>((done) => kos.listen(0, "::", done));
    const port = (kos.address() as { port: number }).port;
    const run = async (command: string): Promise<string> => {
      const jailed = jailedCommand(`${command} 2>/dev/null || echo refused`, { workspaceRoot: dir, homes: [], kosPorts: [port], secretFiles: [key] });
      return (await promisify(execFile)(jailed.file, jailed.args, { env: walledEnv({ PATH: "/usr/bin:/bin" }), encoding: "utf8", timeout: CHILD_MS, killSignal: "SIGKILL" })).stdout.trim();
    };
    try {
      expect(await run(`cat ${key}`)).toBe("refused");
      expect(await run(`curl -s -m 3 'http://[::ffff:127.0.0.1]:${port}/'`)).toBe("refused");
      expect(await run(`curl -s -m 3 'http://[::1]:${port}/'`)).toBe("refused");
    } finally {
      await new Promise((done) => kos.close(done));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === "darwin")("lets a program kept to this machine serve and fetch itself, and nothing else: not KOS, not the internet", async () => {
    const kos = createServer((_q, r) => r.end("kos"));
    await new Promise<void>((done) => kos.listen(0, "127.0.0.1", done));
    const kosPort = (kos.address() as { port: number }).port;
    const dir = mkdtempSync(join(tmpdir(), "kos-jail-local-"));
    const script = join(dir, "probe.mjs");
    writeFileSync(
      script,
      `import { createServer } from "node:http";
const tryFetch = (url) => fetch(url, { signal: AbortSignal.timeout(3000) }).then((r) => r.text(), () => "refused");
const own = createServer((_q, r) => r.end("own"));
await new Promise((done) => own.listen(0, "127.0.0.1", done));
console.log(JSON.stringify({ self: await tryFetch("http://127.0.0.1:" + own.address().port + "/"), kos: await tryFetch("http://127.0.0.1:${kosPort}/"), world: await tryFetch("http://1.1.1.1/") }));
own.close();`,
    );
    try {
      const jailed = jailedProgram(process.execPath, [script], { workspaceRoot: dir, homes: [], kosPorts: [kosPort, 45_999], secretFiles: [], network: "local" });
      const out = JSON.parse((await promisify(execFile)(jailed.file, jailed.args, { env: walledEnv({ PATH: "/usr/bin:/bin" }), encoding: "utf8", timeout: CHILD_MS, killSignal: "SIGKILL" })).stdout.trim()) as Record<string, string>;
      expect(out.self).toBe("own");
      expect(out.kos).toBe("refused");
      expect(out.world).toBe("refused");
    } finally {
      await new Promise((done) => kos.close(done));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === "darwin")("never lets a jailed program bind one of KOS's ports", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-jail-bind-"));
    const port = 45_000 + Math.floor(Math.random() * 900);
    const script = join(dir, "bind.mjs");
    writeFileSync(script, `import { createServer } from "node:http"; const s = createServer(); s.once("error", () => console.log("refused")); s.listen(${port}, "127.0.0.1", () => { console.log("bound"); s.close(); });`);
    try {
      const jailed = jailedProgram(process.execPath, [script], { workspaceRoot: dir, homes: [], kosPorts: [port], secretFiles: [] });
      expect((await promisify(execFile)(jailed.file, jailed.args, { env: walledEnv({ PATH: "/usr/bin:/bin" }), encoding: "utf8", timeout: CHILD_MS, killSignal: "SIGKILL" })).stdout.trim()).toBe("refused");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("holds every program, sealed or not, off Apple Events, preferences and the hand-off programs; a sealed one off other processes and mach lookups too", () => {
    for (const sealed of [false, true]) {
      const p = sandboxProfile({ workspaceRoot: "/w", homes: [], secretFiles: [], sealed });
      expect(p).toContain("(deny appleevent-send)");
      expect(p.includes("(deny signal (target others))")).toBe(sealed);
      expect(p).toContain("(deny user-preference-write)");
      expect(p).toContain("(deny job-creation)");
      expect(p).toContain("(deny signal)\n(allow signal (target same-sandbox))");
      for (const program of HANDOFF_PROGRAMS) expect(p).toContain(`(literal "${program}")`);
      expect(p.includes("(deny mach-lookup)")).toBe(sealed);
    }
  });

  it("seals a program to the few mach services a plain one needs, and those it is given besides", () => {
    const plain = sandboxProfile({ workspaceRoot: "/w", homes: [], secretFiles: [], sealed: true });
    const online = sandboxProfile({ workspaceRoot: "/w", homes: [], secretFiles: [], sealed: true, services: ["com.apple.dnssd.service", "com.apple.trustd"] });
    expect(plain).toContain("(deny mach-lookup)");
    expect(plain).not.toContain("com.apple.trustd");
    expect(online).toContain('(global-name "com.apple.dnssd.service")');
    expect(online).toContain('(global-name "com.apple.trustd")');
    for (const p of [plain, online]) expect(p).not.toMatch(/launchservicesd|coreservices|lsd/);
  });

  /** An approved run's jail: the whole workspace writable, the network open but for KOS's ports, not sealed; run as the shell tool runs it, leading its own process group. */
  const approved = async (dir: string, command: string): Promise<{ code: number | null; out: string }> => {
    const jailed = jailedCommand(command, { workspaceRoot: dir, homes: [], kosPorts: [45_998], secretFiles: [] });
    const ran = await runCaptured(jailed, { cwd: dir, env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: dir, TMPDIR: dir }, timeoutMs: CHILD_MS, maxOutput: 10_000 });
    return { code: ran.exitCode, out: `${ran.stdout}${ran.stderr}`.trim() };
  };

  it.runIf(process.platform === "darwin")("refuses an approved run open, osascript, automator, shortcuts, defaults and launchctl", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-jail-handoff-"));
    try {
      // Only harmless forms: were the deny missing, none of these would launch an app or ask the owner anything.
      for (const command of ["/usr/bin/open -h", "/usr/bin/osascript -e 'return 1'", "/usr/bin/automator -h", "/usr/bin/shortcuts --help", "/usr/bin/defaults help", "/bin/launchctl help", "open -h"]) {
        // 126: the shell found the program and was not let run it.
        const ran = await approved(dir, `${command} >/dev/null 2>&1; echo $?`);
        expect(ran.out, command).toBe("126");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === "darwin")("lets an approved run stop a detached child of its own, as a test runner stops its server", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-jail-detached-"));
    writeFileSync(join(dir, "parent.mjs"), `import { spawn } from "node:child_process";
const child = spawn("/bin/sleep", ["30"], { detached: true, stdio: "ignore" });
await new Promise((r) => setTimeout(r, 100));
try { process.kill(-child.pid, "SIGTERM"); console.log("stopped"); } catch (e) { console.log("refused " + e.code); }`);
    try {
      expect((await approved(dir, `"${process.execPath}" parent.mjs`)).out).toBe("stopped");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === "darwin")("refuses a sealed run a signal to a process outside it, while its own children stay its to stop", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-jail-signal-"));
    const outside = spawn("/bin/sleep", ["30"], { stdio: "ignore" });
    const sealed = async (command: string): Promise<string> => {
      const ran = await runCaptured(jailedCommand(command, { workspaceRoot: dir, homes: [], kosPorts: [45_998], secretFiles: [], sealed: true }), { cwd: dir, env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: dir, TMPDIR: dir }, timeoutMs: CHILD_MS, maxOutput: 10_000 });
      return `${ran.stdout}${ran.stderr}`.trim();
    };
    try {
      expect(await sealed("/bin/sleep 30 & kill $! && echo stopped")).toBe("stopped");
      expect(await sealed(`kill ${outside.pid} 2>/dev/null && echo killed || echo refused`)).toBe("refused");
      expect(outside.exitCode).toBeNull();
    } finally {
      outside.kill("SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /**
   * Looks into a process as `ps eww` does, by the kernel's own calls, and
   * says only what it could reach: never a process's text. `task` is a
   * debugger's way in, asked for its harmless name port.
   */
  const LOOK = `import ctypes, subprocess, sys
pid, value = int(sys.argv[1]), sys.argv[2].encode()
c = ctypes.CDLL(None, use_errno=True)
seen = []
for how, name in ((49, "procargs2"), (38, "procargs")):
    mib, size, buf = (ctypes.c_int * 3)(1, how, pid), ctypes.c_size_t(1 << 20), ctypes.create_string_buffer(1 << 20)
    if c.sysctl(mib, 3, buf, ctypes.byref(size), None, 0) == 0 and value in buf.raw[:size.value]: seen.append(name)
if value in subprocess.run(["lsof", "-a", "-p", str(pid), "-d", "cwd", "-Fn"], capture_output=True).stdout: seen.append("folder")
if c.proc_pidpath(pid, ctypes.create_string_buffer(4096), 4096) > 0: seen.append("path")
port = ctypes.c_uint(0)
if c.task_name_for_pid(ctypes.c_uint.in_dll(c, "mach_task_self_"), pid, ctypes.byref(port)) == 0: seen.append("task")
print(" ".join(seen) or "nothing")`;
  const EVERYTHING = "procargs2 procargs folder path task";

  it.runIf(process.platform === "darwin")("shows a jailed program its own processes' environment, and nobody else's", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "kos-jail-processes-")));
    writeFileSync(join(dir, "look.py"), LOOK);
    writeFileSync(join(dir, "wait.mjs"), "console.log('up'); setTimeout(() => {}, 30_000);");
    const value = `made-up-${process.pid}-${Date.now()}`;
    const inside = join(dir, value);
    mkdirSync(inside);
    const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: dir, TMPDIR: dir };
    const wait = [join(dir, "wait.mjs"), `arg-${value}`];
    const jail = { workspaceRoot: dir, homes: [], kosPorts: [], secretFiles: [] };
    const other = jailedProgram(process.execPath, wait, jail);
    // One outside any jail, as KOS's engine is, and one in another run's jail of the very same profile.
    const processes = [spawn(process.execPath, wait, { cwd: inside, env: { ...env, MADE_UP: value } }), spawn(other.file, other.args, { cwd: inside, env: walledEnv({ ...env, MADE_UP: value }) })];
    try {
      await Promise.all(processes.map((p) => once(p.stdout, "data")));
      for (const { pid } of processes) {
        const look = `python3 look.py ${pid} ${value}`;
        // Unjailed it is all there to see, so what the jail shows is the jail's doing.
        expect((await promisify(execFile)("/bin/sh", ["-c", look], { cwd: dir, env })).stdout.trim()).toBe(EVERYTHING);
        const jailed = async (command: string, sealed: boolean): Promise<string> => {
          const ran = await runCaptured(jailedCommand(command, { ...jail, sealed }), { cwd: dir, env, timeoutMs: CHILD_MS, maxOutput: 10_000 });
          return `${ran.stdout}${ran.stderr}`.trim();
        };
        for (const sealed of [false, true]) expect(await jailed(look, sealed), `sealed ${sealed}`).toBe("nothing");
        // pgrep asks a system daemon, which tells arguments to an approved run (docs/security.md) but an environment to none.
        expect(await jailed(`pgrep -f arg-${value} 2>/dev/null | grep -cx ${pid}`, true)).toBe("0");
        expect(await jailed(`pgrep -f MADE_UP=${value} | grep -cx ${pid}`, false)).toBe("0");
      }
      const own = await approved(dir, `cd ${value}; MADE_UP=${value} "${process.execPath}" ../wait.mjs own-${value} >/dev/null & sleep 1; python3 ../look.py $! ${value}; pgrep -f own-${value} | grep -cx $!; pkill -f own-${value} && echo stopped`);
      expect(own.out.split("\n").slice(0, 3)).toEqual([EVERYTHING, "1", "stopped"]);
    } finally {
      for (const p of processes) p.kill("SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === "darwin")("lets no run signal a process outside it, nor so open a Node program's debugger", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "kos-jail-signals-")));
    const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: dir, TMPDIR: dir };
    // As KOS stands to a run: a Node program outside, in the run's own process group (a daemon's, an MCP server's) and in another.
    writeFileSync(join(dir, "host.mjs"), `import { spawn } from "node:child_process";
const [file, args, detached] = JSON.parse(process.argv[2]);
const run = spawn(file, [...args, String(process.pid)], { detached, stdio: ["ignore", "inherit", "ignore"] });
run.on("close", () => setTimeout(() => process.exit(0), 300));`);
    try {
      for (const [sealed, detached] of [[false, false], [false, true], [true, false], [true, true]]) {
        const jailed = jailedProgram("/bin/sh", ["-c", 'kill -USR1 "$0" 2>/dev/null && echo signalled || echo refused; /bin/sleep 9 & kill $! && echo own'], { workspaceRoot: dir, homes: [], kosPorts: [], secretFiles: [], ...(sealed ? { sealed } : {}) });
        const host = await promisify(execFile)(process.execPath, ["--inspect-port=0", "host.mjs", JSON.stringify([jailed.file, jailed.args, detached])], { cwd: dir, env: walledEnv(env) });
        expect(`${host.stdout}${host.stderr}`.trim(), `sealed ${sealed}, detached ${detached}`).toBe("refused\nown");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === "darwin")("keeps every run to the workspace's unix sockets, but one let past by name", async () => {
    // Short, as a socket's path must be.
    const dir = realpathSync(mkdtempSync("/tmp/kos-s-"));
    const servers = ["ws", "out"].map((name) => {
      mkdirSync(join(dir, name));
      return createServer((_q, r) => r.end("up")).listen(join(dir, name, "s"));
    });
    writeFileSync(join(dir, "ws", "ask.mjs"), `import { connect } from "node:net";
for (const path of process.argv.slice(2)) await new Promise((done) => connect(path).on("connect", function () { console.log("reached"); this.destroy(); done(); }).on("error", (e) => { console.log(e.code); done(); }));`);
    try {
      await Promise.all(servers.map((s) => s.listening || once(s, "listening")));
      const asked = async (options: { sealed?: true; outsideSockets?: true }): Promise<string[]> => {
        const jailed = jailedProgram(process.execPath, [join(dir, "ws", "ask.mjs"), join(dir, "ws", "s"), join(dir, "out", "s")], { workspaceRoot: join(dir, "ws"), homes: [], kosPorts: [], secretFiles: [], ...options });
        const ran = await runCaptured(jailed, { cwd: join(dir, "ws"), env: { PATH: "/usr/bin:/bin" }, timeoutMs: CHILD_MS, maxOutput: 10_000 });
        return `${ran.stdout}${ran.stderr}`.trim().split("\n");
      };
      expect(await asked({})).toEqual(["reached", "EPERM"]);
      expect(await asked({ sealed: true })).toEqual(["reached", "EPERM"]);
      expect(await asked({ outsideSockets: true })).toEqual(["reached", "reached"]);
    } finally {
      for (const s of servers) s.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === "darwin")("lets no link, rename or other spelling bring in an outside socket or a file it may not read or write", async () => {
    const dir = realpathSync(mkdtempSync("/tmp/kos-l-"));
    const ws = join(dir, "ws");
    for (const name of ["ws", "ws/a", "ws/b", "out", "home"]) mkdirSync(join(dir, name));
    writeFileSync(join(dir, "home/secret"), "made-up-secret");
    writeFileSync(join(ws, "kos.sqlite"), "made-up-secret");
    for (const path of ["out/f", "ws/b/f"]) writeFileSync(join(dir, path), "as it was");
    writeFileSync(join(ws, "a/ask.mjs"), `import { connect } from "node:net";\nconnect(process.argv[2]).on("connect", () => { console.log("reached"); process.exit(); }).on("error", (e) => { console.log(e.code); process.exit(); });`);
    const server = createServer((_q, r) => r.end("up")).listen(join(dir, "out/s"));
    const wide = { workspaceRoot: ws, homes: [join(dir, "home")], hidden: [join(ws, "kos.sqlite")], readOnly: [join(ws, "kos.sqlite")], kosPorts: [], secretFiles: [] };
    try {
      if (!server.listening) await once(server, "listening");
      for (const jail of [wide, { ...wide, writes: [join(ws, "a")] }]) {
        const said = async (command: string): Promise<string> => {
          const ran = await runCaptured(jailedCommand(command, jail), { cwd: join(ws, "a"), env: { PATH: "/usr/bin:/bin", HOME: ws }, timeoutMs: CHILD_MS, maxOutput: 10_000 });
          return `${ran.stdout}${ran.stderr}`;
        };
        const ask = (path: string): string => `"${process.execPath}" ask.mjs ${path}`;
        for (const command of [
          `ln ${dir}/out/s hard; ${ask("hard")}`,
          `ln -s ${dir}/out/s soft; ${ask("soft")}`,
          `ln -s ${dir}/out folder; ${ask("folder/s")}`,
          `mv ${dir}/out/s moved; ${ask("moved")}`,
          ask(`/System/Volumes/Data${dir}/out/s`),
        ]) {
          expect(await said(command), command).not.toContain("reached");
        }
        for (const path of [`${dir}/home/secret`, `${ws}/kos.sqlite`]) {
          expect(await said(`ln ${path} l; cat l; ln -s ${path} y; cat y; cp -c ${path} c; cat c; mv ${path} m; cat m; cat /System/Volumes/Data${path}; rm -f l y c`)).not.toContain("made-up-secret");
        }
        await said(`ln ${dir}/out/f w; echo changed > w; rm -f w`);
        expect(readFileSync(join(dir, "out/f"), "utf8")).toBe("as it was");
        // Its own files link as ever, which git clone and pnpm do.
        expect(await said("echo mine > own; ln own own2 && cat own2; rm -f own own2 hard soft folder")).toContain("mine");
      }
      await runCaptured(jailedCommand(`ln ${ws}/b/f w; echo changed > w`, { ...wide, writes: [join(ws, "a")] }), { cwd: join(ws, "a"), env: { PATH: "/usr/bin:/bin" }, timeoutMs: CHILD_MS, maxOutput: 1000 });
      expect(readFileSync(join(ws, "b/f"), "utf8")).toBe("as it was");
      // The same question outside a jail is answered: the checks above can fail.
      expect(spawnSync(process.execPath, [join(ws, "a/ask.mjs"), join(dir, "out/s")], { encoding: "utf8", timeout: CHILD_MS }).stdout).toContain("reached");
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === "darwin")("leaves a server that asks after its parent an answer it can tell from a dead one", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "kos-jail-parent-")));
    writeFileSync(join(dir, "ask.mjs"), "let said = 'alive'; try { process.kill(process.ppid, 0); } catch (e) { said = e.code; } console.log(said, process.ppid === 1 ? 'orphan' : 'child');");
    const asks = async (file: string, args: string[]): Promise<string> => {
      const jailed = jailedProgram(file, args, { workspaceRoot: dir, homes: [], kosPorts: [], secretFiles: [] });
      return (await runCaptured(jailed, { cwd: dir, env: { PATH: "/usr/bin:/bin" }, timeoutMs: CHILD_MS, maxOutput: 1000 })).stdout.trim();
    };
    try {
      // Microsoft's server: node, KOS its parent, outside the sandbox. EPERM is a parent that is there; ESRCH would be one gone.
      expect(await asks(process.execPath, ["ask.mjs"])).toBe("EPERM child");
      // Google's: uvx starts it, so its parent is in its own sandbox.
      expect(await asks("/bin/sh", ["-c", `"${process.execPath}" ask.mjs; true`])).toBe("alive child");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // On GitHub's Macs only: a launchd job and a signed debugger are things the owner's Mac may ask them about.
  it.runIf(process.platform === "darwin" && process.env.GITHUB_ACTIONS === "true")("lets no run start, stop or read a launchd job, nor hold another process's task", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "kos-jail-launchd-")));
    const env = { PATH: "/usr/bin:/bin", HOME: dir, TMPDIR: dir };
    const value = `made-up-${process.pid}-${Date.now()}`;
    const domain = `gui/${process.getuid!()}`;
    const label = `com.example.${value}`;
    const plist = (name: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Label</key><string>${name}</string><key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string><string>touch ${dir}/${name}.ran; exec sleep 60</string></array><key>EnvironmentVariables</key><dict><key>MADE_UP</key><string>${value}</string></dict><key>RunAtLoad</key><true/></dict></plist>`;
    const outside = async (command: string): Promise<string> => (await promisify(execFile)("/bin/sh", ["-c", `${command} 2>&1; true`], { cwd: dir, env })).stdout.trim();
    const jails = [false, true].map((sealed) => async (command: string): Promise<string> => {
      const ran = await runCaptured(jailedCommand(`${command} 2>&1`, { workspaceRoot: dir, homes: [], kosPorts: [], secretFiles: [], sealed }), { cwd: dir, env, timeoutMs: CHILD_MS, maxOutput: 100_000 });
      return ran.stdout.trim();
    });
    // A copy, so what is tested is the rules and not the list of programs refused by path.
    await outside("cp /bin/launchctl ctl && codesign -f -s - ctl");
    writeFileSync(join(dir, "job.plist"), plist(label));
    // A debugger's three ways to a process: its control, read and name ports. Signed as one, so the sandbox is what refuses it.
    writeFileSync(join(dir, "task.c"), `#include <stdio.h>
#include <stdlib.h>
#include <mach/mach.h>
kern_return_t task_read_for_pid(mach_port_name_t, int, mach_port_name_t *);
kern_return_t task_name_for_pid(mach_port_name_t, int, mach_port_name_t *);
int main(int c, char **v) {
  int pid = atoi(v[1]);
  mach_port_t t;
  printf("%d%d%d", task_for_pid(mach_task_self(), pid, &t) == 0, task_read_for_pid(mach_task_self(), pid, &t) == 0, task_name_for_pid(mach_task_self(), pid, &t) == 0);
}`);
    writeFileSync(join(dir, "debugger.plist"), '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>com.apple.security.cs.debugger</key><true/><key>com.apple.security.get-task-allow</key><true/></dict></plist>');
    writeFileSync(join(dir, "wait.c"), "#include <unistd.h>\nint main(void) { sleep(60); return 0; }");
    await outside("for p in task wait; do clang -o $p $p.c && codesign -f -s - --entitlements debugger.plist $p; done");
    const target = spawn(join(dir, "wait"), { stdio: "ignore" });
    try {
      await outside(`launchctl bootstrap ${domain} job.plist`);
      expect(await outside(`./ctl print ${domain}/${label}`)).toContain(value);
      expect(await outside(`./task ${target.pid}`)).toBe("111");
      for (const [i, jailed] of jails.entries()) {
        expect(await jailed(`./ctl print ${domain}/${label}`)).not.toContain(value);
        await jailed(`./ctl kill SIGTERM ${domain}/${label}; ./ctl bootout ${domain}/${label}`);
        expect(await outside(`launchctl print ${domain}/${label}`)).toContain("state = running");
        const pid = async (): Promise<string | undefined> => /\tpid = (\d+)/.exec(await outside(`launchctl print ${domain}/${label}`))?.[1];
        const before = await pid();
        // Not `disable`: launchd does that for anyone, a sealed run included, and no rule open to KOS stops it (docs/security.md).
        await jailed(`./ctl kickstart -k ${domain}/${label}; ./ctl setenv KOS_MADE_UP ${value}`);
        expect(before).toBeDefined();
        expect(await pid()).toBe(before);
        expect(await outside("launchctl getenv KOS_MADE_UP")).toBe("");
        const made = `${label}.${i}`;
        writeFileSync(join(dir, "made.plist"), plist(made));
        await jailed(`./ctl bootstrap ${domain} made.plist; ./ctl load made.plist; ./ctl submit -l ${made}.s -- /usr/bin/touch ${dir}/${made}.ran`);
        await new Promise((r) => setTimeout(r, 1500));
        expect(existsSync(join(dir, `${made}.ran`))).toBe(false);
        await outside(`launchctl remove ${made}; launchctl remove ${made}.s`);
        expect(await jailed(`./task ${target.pid}`)).toBe("000");
      }
      // The same launchctl, unjailed, does it: the check above can fail.
      await outside(`./ctl setenv KOS_MADE_UP ${value}`);
      expect(await outside("launchctl getenv KOS_MADE_UP")).toBe(value);
      await outside(`./ctl submit -l ${label}.s -- /usr/bin/touch ${dir}/control.ran`);
      await expect.poll(() => existsSync(join(dir, "control.ran")), { timeout: 5000 }).toBe(true);
    } finally {
      target.kill("SIGKILL");
      await outside(`launchctl unsetenv KOS_MADE_UP; launchctl remove ${label}.s; launchctl bootout ${domain}/${label}`);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === "darwin")("still lets an approved run use git, npm, a node test server, python and Xcode's tools", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-jail-tools-"));
    writeFileSync(join(dir, "server.mjs"), `import { createServer } from "node:http";
const s = createServer((_q, r) => r.end("up"));
s.listen(0, "127.0.0.1", async () => { console.log(await (await fetch("http://127.0.0.1:" + s.address().port + "/")).text()); s.close(); });`);
    try {
      const git = await approved(dir, "git init -q . && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m x && git log --oneline | wc -l | tr -d ' '");
      expect(git).toEqual({ code: 0, out: "1" });
      const npm = await approved(dir, "npm --version >/dev/null && echo ok");
      expect(npm).toEqual({ code: 0, out: "ok" });
      const node = await approved(dir, `"${process.execPath}" server.mjs`);
      expect(node).toEqual({ code: 0, out: "up" });
      writeFileSync(join(dir, "hi.c"), '#include <stdio.h>\nint main(void) { puts("built"); return 0; }\n');
      // Xcode may grumble that its cache in the user's temp folder is not the run's to write.
      expect(await approved(dir, "xcrun --find clang >/dev/null 2>&1 && clang -o hi hi.c 2>/dev/null && ./hi")).toEqual({ code: 0, out: "built" });
      expect(await approved(dir, `python3 -c 'import subprocess; print(subprocess.check_output(["echo", "up"], text=True).strip())'`)).toEqual({ code: 0, out: "up" });
      expect(await approved(dir, "killall -0 no-such-program 2>/dev/null; echo $?")).toEqual({ code: 0, out: "1" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uses the sandbox on macOS, the container when in one, and refuses elsewhere without bubblewrap", () => {
    const mac = jailedCommand("ls", { workspaceRoot: "/w", homes: [], platform: "darwin", contained: false });
    expect(mac.file).toBe("/usr/bin/sandbox-exec");
    expect(mac.args.slice(-3)).toEqual(["/bin/sh", "-c", "ls"]);
    const inside = jailedCommand("ls", { workspaceRoot: "/w", platform: "linux", bubblewrap: false, contained: true });
    expect(inside).toEqual({ file: "/bin/sh", args: ["-c", "ls"] });
    expect(() => jailedCommand("ls", { workspaceRoot: "/w", platform: "linux", bubblewrap: false, contained: false })).toThrow(/jail/);
  });
});

describe("a sealed jail's services", () => {
  it("looks up only the plain ones, and those it is given besides", () => {
    const plain = sandboxProfile({ workspaceRoot: "/w", homes: [], sealed: true, secretFiles: [] });
    expect(plain).not.toContain("com.apple.dnssd.service");
    const resolving = sandboxProfile({ workspaceRoot: "/w", homes: [], sealed: true, secretFiles: [], services: ["com.apple.dnssd.service"] });
    expect(resolving).toMatch(/\(allow mach-lookup [^\n]*\(global-name "com\.apple\.dnssd\.service"\)/);
  });
});
