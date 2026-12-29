import { spawn as nodeSpawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { Socket } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChromeHost, chromeArgs, findChrome, type ChromeOptions } from "./chrome.js";
import { BrowserLive, DEFAULT_CONFIG } from "./live.js";
import { removeTree, stopChromeGroup } from "./testing.js";

/** Room for a process to start or go on a machine busy running the whole suite. */
const WAIT = { timeout: 10_000 };

/**
 * One Chrome, found where Chromes are, started with a tab per window in
 * mind, spoken to over the pipe it was started with and nothing else, and
 * forgotten when it dies.
 */

/** What a Chrome says to KOS's first question, on its pipe. */
const HELLO = JSON.stringify({ id: 0, result: {} }) + "\0";

class FakeChild extends EventEmitter {
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  killed = false;
  readonly stdio = [null, null, null, new PassThrough(), new PassThrough()] as const;
  /** Answers on its pipe, as Chrome does once it is up, unless it is told to stay quiet. */
  constructor(answers = true) {
    super();
    if (answers) this.stdio[3].once("data", () => this.stdio[4].write(HELLO));
  }
  kill(): boolean {
    this.killed = true;
    this.exitCode = 0;
    this.emit("exit", 0);
    return true;
  }
}

describe("finding and starting Chrome", () => {
  it("prefers the named binary, else the first known one that exists", () => {
    const exists = (p: string): boolean => p === "/Applications/Chromium.app/Contents/MacOS/Chromium" || p === "/opt/mine/chrome";
    expect(findChrome("/opt/mine/chrome", exists)).toBe("/opt/mine/chrome");
    expect(findChrome("/opt/nope", exists)).toBe("/Applications/Chromium.app/Contents/MacOS/Chromium");
    expect(findChrome(undefined, () => false)).toBeUndefined();
  });

  it("runs headless on the named profile unless told to show the window", () => {
    const args = chromeArgs({ profileDir: "/w/.kos/browser-profile" });
    expect(args[0]).toBe("--headless=new");
    // A pipe, which only the process KOS started holds: no port for another program to take, or to drive the browser by.
    expect(args).toContain("--remote-debugging-pipe");
    expect(args.some((a) => a.startsWith("--remote-debugging-port"))).toBe(false);
    expect(args).toContain("--user-data-dir=/w/.kos/browser-profile");
    expect(args).toContain("--window-size=1600,1000");
    expect(args).not.toContain("--enable-unsafe-extension-debugging");
    expect(chromeArgs({ profileDir: "/w", headed: true })[0]).not.toBe("--headless=new");
  });

  it("finds none when told there is none, as a machine without Chrome would", () => {
    const before = process.env.KOS_CHROME;
    process.env.KOS_CHROME = "none";
    try {
      expect(findChrome("/x/chrome", () => true)).toBeUndefined();
    } finally {
      if (before === undefined) delete process.env.KOS_CHROME;
      else process.env.KOS_CHROME = before;
    }
    expect(findChrome("/x/chrome", () => true)).toBe("/x/chrome");
  });

  it("cuts a sealed Chrome off at its resolver and proxy, but its own loopback ports, and leaves the web browser's network alone", () => {
    const sealed = chromeArgs({ profileDir: "/w", sealed: { loopback: [4100, 4101] } });
    expect(sealed).toContain("--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
    expect(sealed).toContain("--proxy-server=127.0.0.1:9");
    expect(sealed).toContain("--proxy-bypass-list=<-loopback>;127.0.0.1:4100;127.0.0.1:4101");
    const web = chromeArgs({ profileDir: "/w" });
    expect(web.some((a) => /host-resolver|proxy|webrtc/.test(a))).toBe(false);
  });

  it("allows extensions to be loaded over the protocol when it has some, and reads the launch afresh each start", async () => {
    const withExtensions = chromeArgs({ profileDir: "/w", extensions: ["/x/one", "", "/x/two"] });
    expect(withExtensions).toContain("--enable-unsafe-extension-debugging");
    // Branded Chrome ignores the flag, so it is not relied on.
    expect(withExtensions.some((a) => a.startsWith("--load-extension"))).toBe(false);
    let headed = false;
    const spawn = vi.fn(() => new FakeChild());
    const host = new ChromeHost({
      profileDir: "/tmp/kos-chrome-test",
      launch: () => ({ binary: "/opt/mine/chrome", headed, extensions: ["/x/one"] }),
      exists: (p) => p === "/opt/mine/chrome",
      spawn: spawn as never,
    });
    expect(host.launch).toEqual({ binary: "/opt/mine/chrome", headed: false, extensions: ["/x/one"], found: "/opt/mine/chrome" });
    await host.ensure();
    const first = (spawn.mock.calls[0] as unknown[])[1] as string[];
    expect(first[0]).toBe("--headless=new");
    expect(first).toContain("--enable-unsafe-extension-debugging");
    headed = true;
    await host.stop();
    await host.ensure();
    const second = (spawn.mock.calls[1] as unknown[])[1] as string[];
    expect(second[0]).not.toBe("--headless=new");
  });

  it("waits for the Chrome it started to exit, so what it writes as it closes is written", async () => {
    let child: FakeChild | undefined;
    const host = new ChromeHost({
      profileDir: "/tmp/kos-chrome-test",
      exists: () => true,
      spawn: (() => {
        child = new FakeChild();
        return child;
      }) as never,
    });
    await host.ensure();
    let done = false;
    const waiting = host.waitExit(5_000).then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    child!.exitCode = 0;
    child!.emit("exit", 0);
    await waiting;
    expect(done).toBe(true);
  });

  const launched = (spawn: unknown, over: Partial<ChromeOptions> = {}): ChromeHost =>
    new ChromeHost({ profileDir: "/tmp/kos-chrome-test", launch: () => ({ binary: "/opt/mine/chrome" }), exists: (p) => p === "/opt/mine/chrome", spawn: spawn as never, ...over });

  it("starts one, hands on its pipe, and notices it dying", async () => {
    const child = new FakeChild();
    const spawn = vi.fn((_binary: string, _args: string[], _options: { stdio: unknown }) => child);
    const host = launched(spawn);
    const gone = vi.fn();
    host.onExit(gone);
    expect(host.state).toBe("stopped");
    const line = await host.ensure();
    expect(await host.ensure()).toBe(line);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn.mock.calls[0]![0]).toBe("/opt/mine/chrome");
    expect(spawn.mock.calls[0]![2].stdio).toEqual(["ignore", "ignore", "ignore", "pipe", "pipe"]);
    expect(host.state).toBe("running");
    child.exitCode = 1;
    child.emit("exit", 1);
    expect(gone).toHaveBeenCalledTimes(1);
    expect(host.state).toBe("stopped");
  });

  it("says how a Chrome went before it answered, or that it could not be started, and tries afresh the next time", async () => {
    const quits = new FakeChild(false);
    const missing = new FakeChild(false);
    const children = [quits, missing, new FakeChild()];
    const host = launched(() => children.shift());
    let started = host.ensure();
    setTimeout(() => {
      quits.stdio[4].end();
      quits.exitCode = 21;
      quits.emit("exit", 21);
    }, 5);
    await expect(started).rejects.toThrow("Chrome exited with 21 before it answered");
    started = host.ensure();
    setTimeout(() => missing.emit("error", new Error("EACCES")), 5);
    await expect(started).rejects.toThrow("Chrome could not be started: EACCES");
    await host.ensure();
    expect(host.state).toBe("running");
  });

  /** A host that lost its line to a Chrome still running, asked for another. */
  const lostTouch = async () => {
    const [first, second] = [new FakeChild(), new FakeChild()];
    const children = [first, second];
    const host = launched(() => children.shift());
    await host.ensure();
    first.stdio[4].destroy();
    await vi.waitFor(() => expect(host.state).toBe("stopped"), WAIT);
    return { first, second, children, host };
  };

  it("lets one it lost its line to finish closing by itself before it starts another", async () => {
    const { first, children, host } = await lostTouch();
    const starting = host.ensure();
    await new Promise((r) => setImmediate(r));
    expect(first.killed).toBe(false);
    expect(children).toHaveLength(1);
    first.exitCode = 0;
    first.emit("exit", 0);
    await starting;
    expect(first.killed).toBe(false);
    expect(host.state).toBe("running");
  });

  it("stops one it lost its line to that does not go by itself, then starts another", async () => {
    const { first, second, host } = await lostTouch();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const starting = host.ensure();
      await vi.advanceTimersByTimeAsync(5_500);
      expect(first.killed).toBe(true);
      await starting;
      expect(second.killed).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts none once told to stop, however far the start had come", async () => {
    const spawn = vi.fn(() => new FakeChild());
    const host = launched(spawn);
    const refused = expect(host.ensure()).rejects.toThrow("stopped as it started");
    await host.stop();
    await refused;
    expect(spawn).not.toHaveBeenCalled();
    // Only that start: the next is a start like any other.
    await host.ensure();
    expect(spawn).toHaveBeenCalledTimes(1);
  });
});

describe("the only browser KOS speaks to", () => {
  const dialled = vi.fn(() => {
    throw new Error("dialled");
  });
  beforeEach(() => {
    dialled.mockClear();
    vi.stubGlobal("fetch", dialled);
    vi.stubGlobal("WebSocket", dialled);
    vi.spyOn(Socket.prototype, "connect").mockImplementation(dialled);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is none without a Chrome: refused, with why, and nothing dialled", async () => {
    const spawn = vi.fn();
    const live = new BrowserLive({ config: () => DEFAULT_CONFIG, chrome: new ChromeHost({ profileDir: "/tmp/kos-chrome-test", exists: () => false, spawn: spawn as never }), report: () => undefined });
    const refused = /no Chrome found; name its path/;
    for (const way of [() => live.ensure(), () => live.tabFor("c1"), () => live.openTab("https://bank.example"), () => live.restart()]) await expect(way()).rejects.toThrow(refused);
    live.subscribe(() => undefined);
    await vi.waitFor(() => expect(live.status()).toMatchObject({ chrome: "stopped", attached: false, problem: expect.stringMatching(refused) }), WAIT);
    expect(dialled).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it("is the one it started: nothing is dialled", async () => {
    const child = new FakeChild();
    const host = new ChromeHost({ profileDir: "/tmp/kos-chrome-test", exists: () => true, spawn: (() => child) as never });
    await host.ensure();
    expect(dialled).not.toHaveBeenCalled();
  });
});

describe("stopping Chrome", () => {
  const running = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  it("kills the whole process group, a helper that ignores SIGTERM included, and resolves once it has exited", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chrome-stop-"));
    try {
      const helperPid = join(dir, "helper.pid");
      // Stands in for Chrome: a browser and a helper of its own, both deaf to SIGTERM.
      const script = `trap '' TERM; printf '%s\\0' '{"id":0,"result":{}}' >&4; sleep 60 & echo $! > '${helperPid}'; wait`;
      const host = new ChromeHost({
        profileDir: join(dir, "profile"),
        exists: () => true,
        spawn: ((_binary: string, _args: string[], options: object) => {
          return nodeSpawn("/bin/sh", ["-c", script], options);
        }) as never,
      });
      await host.ensure();
      await vi.waitFor(() => expect(readFileSync(helperPid, "utf8").trim()).not.toBe(""), WAIT);
      const helper = Number(readFileSync(helperPid, "utf8"));
      const started = Date.now();
      await host.stop(200);
      expect(Date.now() - started).toBeGreaterThanOrEqual(200);
      await vi.waitFor(() => expect(running(helper)).toBe(false), WAIT);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("asks the browser alone first, so its helpers keep running while it closes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chrome-stop-"));
    try {
      const heard = join(dir, "heard");
      const helperPid = join(dir, "helper.pid");
      const deaf = (who: string): string => `process.on("SIGTERM", () => require("fs").appendFileSync(${JSON.stringify(heard)}, "${who}\\n")); setInterval(() => {}, 1000);`;
      // A browser and a helper in its group, each noting a SIGTERM and staying. The helper says it is listening.
      const helperCode = `${deaf("helper")} require("fs").writeFileSync(${JSON.stringify(helperPid)}, String(process.pid));`;
      const browser = `${deaf("browser")} require("fs").writeSync(4, ${JSON.stringify(HELLO)}); require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(helperCode)}], { stdio: "ignore" });`;
      const host = new ChromeHost({
        profileDir: join(dir, "profile"),
        exists: () => true,
        spawn: ((_binary: string, _args: string[], options: object) => {
          return nodeSpawn(process.execPath, ["-e", browser], options);
        }) as never,
      });
      await host.ensure();
      await vi.waitFor(() => expect(readFileSync(helperPid, "utf8")).not.toBe(""), WAIT);
      const helper = Number(readFileSync(helperPid, "utf8"));
      await host.stop(500);
      expect(readFileSync(heard, "utf8")).toBe("browser\n");
      await vi.waitFor(() => expect(running(helper)).toBe(false), WAIT);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("stops a detached Chrome's group and waits until no helper is left, so its profile can be deleted at once", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-chrome-stop-"));
    try {
      const profile = join(dir, "profile");
      mkdirSync(profile);
      const helperPid = join(dir, "helper.pid");
      // A helper that goes on writing the profile and hears no SIGTERM; a browser that goes as soon as it is asked.
      const helperCode = `process.on("SIGTERM", () => {}); let n = 0; setInterval(() => require("fs").writeFileSync(${JSON.stringify(profile)} + "/late" + n++, ""), 2); require("fs").writeFileSync(${JSON.stringify(helperPid)}, String(process.pid));`;
      const browser = `require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(helperCode)}], { stdio: "ignore" }); setInterval(() => {}, 1000);`;
      const child = nodeSpawn(process.execPath, ["-e", browser], { stdio: "ignore", detached: true });
      await vi.waitFor(() => expect(readFileSync(helperPid, "utf8")).not.toBe(""), WAIT);
      const helper = Number(readFileSync(helperPid, "utf8"));
      await stopChromeGroup(child, 200);
      // Not a moment later: by the time it resolves.
      expect(running(helper)).toBe(false);
      await removeTree(profile);
      expect(existsSync(profile)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("removes only a test's own folder in the temp folder: any other path is refused, and left as it is", async () => {
    const stray = mkdtempSync(join(tmpdir(), "chrome-stop-"));
    const kept = join(stray, "kept");
    writeFileSync(kept, "");
    try {
      // No kos- name; the temp folder itself; a way out of a test's folder; somewhere else altogether.
      for (const path of [stray, tmpdir(), join(tmpdir(), "kos-chrome-stop-abc123", "..", stray.split("/").at(-1)!), process.cwd()]) await expect(removeTree(path)).rejects.toThrow(/is not a test's folder/);
      expect(existsSync(kept)).toBe(true);
      // One that is not there is nothing to remove.
      await expect(removeTree(join(tmpdir(), "kos-chrome-stop-abc123"))).resolves.toBeUndefined();
    } finally {
      rmSync(stray, { recursive: true, force: true });
    }
  });

  it("removes a folder something is still writing as it is swept, where one sweep and a retried rmdir does not", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-chrome-stop-"));
    const profile = join(dir, "Default");
    mkdirSync(profile);
    for (let i = 0; i < 2000; i++) writeFileSync(join(profile, `f${i}`), "");
    // Writes for a little while after the sweep has begun, then goes, as a helper on its way out does.
    const writer = nodeSpawn(process.execPath, ["-e", `const end = Date.now() + 500; let n = 0; setInterval(() => { try { require("fs").writeFileSync(${JSON.stringify(profile)} + "/late" + n++, ""); } catch {} if (Date.now() > end) process.exit(0); }, 2);`], { stdio: "ignore" });
    try {
      await new Promise((r) => setTimeout(r, 150));
      await removeTree(dir);
      expect(existsSync(dir)).toBe(false);
    } finally {
      writer.kill("SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolves at once when there is nothing of its own to stop", async () => {
    const host = new ChromeHost({ profileDir: "/tmp/x" });
    await expect(host.stop()).resolves.toBeUndefined();
  });
});
