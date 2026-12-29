import { execFileSync, spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChromeHost, chromeArgs, findChrome } from "./chrome.js";
import { BrowserLive, DEFAULT_CONFIG } from "./live.js";
import { removeTree, stopChromeGroup } from "./testing.js";

/**
 * A real Chrome over the pipe KOS started it with: it opens no port, goes
 * when KOS does however KOS goes, and a KOS started again starts one of its
 * own on the same sign-ins, in place of one an older KOS left there.
 */

const WAIT = { timeout: 15_000, interval: 50 };
/** The site signs a visitor in this long after it is asked: a visit is over when Chrome has the answer, not when the site has the question. */
const SIGN_IN_MS = 300;
const CHROME = findChrome(undefined);

const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe.skipIf(!CHROME)("KOS's own Chrome, spoken to over a pipe", { timeout: 60_000 }, () => {
  let site: Server;
  let base: string;
  /** What each visit to the site was signed in with. */
  let cookies: (string | undefined)[];
  let profile: string;
  /** Every address asked of the site. */
  let asked: (string | undefined)[];
  /** How many times a page of the site asked for its picture, signed in. */
  let drawn: number;
  const lives: { live: BrowserLive; host: ChromeHost }[] = [];

  beforeAll(async () => {
    site = createServer((req, res) => {
      asked.push(req.url);
      if (req.url === "/") cookies.push(req.headers.cookie);
      if (req.url === "/drawn" && req.headers.cookie) drawn++;
      const known = req.headers.cookie !== undefined;
      setTimeout(() => {
        res.writeHead(200, { "content-type": "text/html", ...(known ? {} : { "set-cookie": "session=made-up; Max-Age=86400" }) });
        res.end('<title>Site</title><img src="/drawn" alt="">');
      }, known ? 0 : SIGN_IN_MS);
    });
    await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  });
  afterAll(() => {
    site?.closeAllConnections();
    site?.close();
  });
  beforeEach(() => {
    cookies = [];
    asked = [];
    drawn = 0;
    profile = mkdtempSync(join(tmpdir(), "kos-pipe-"));
  });
  afterEach(async () => {
    for (const { live, host } of lives.splice(0)) {
      live.close();
      await host.stop();
    }
    await removeTree(profile);
  });

  const kos = (extensions: string[] = []): BrowserLive => {
    const host = new ChromeHost({ profileDir: profile });
    const live = new BrowserLive({ config: () => ({ ...DEFAULT_CONFIG, extensions }), chrome: host, report: (line) => reports.push(line) });
    lives.push({ live, host });
    return live;
  };
  /** What the browser had to say of itself. */
  const reports: string[] = [];
  /** Over once the page asks for its picture signed in, so the cookie is Chrome's: a browser closed before that never had it. */
  const visit = async (live: BrowserLive): Promise<void> => {
    const seen = drawn;
    await live.openTab(base);
    await vi.waitFor(() => expect(drawn).toBeGreaterThan(seen), WAIT);
  };
  const holder = (): number => Number(readlinkSync(join(profile, "SingletonLock")).split("-").pop());

  it("opens no port for anyone to drive it by", async () => {
    await visit(kos());
    expect(existsSync(join(profile, "DevToolsActivePort"))).toBe(false);
    const args = execFileSync("ps", ["-ww", "-o", "args=", "-p", String(holder())], { encoding: "utf8" });
    expect(args).toContain("--remote-debugging-pipe");
    expect(args).not.toContain("--remote-debugging-port");
  });

  it("loads the owner's unpacked extensions", async () => {
    const extension = join(profile, "made-up-extension");
    mkdirSync(extension);
    writeFileSync(join(extension, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Made up", version: "1", content_scripts: [{ matches: ["http://127.0.0.1/*"], js: ["said.js"] }] }));
    writeFileSync(join(extension, "said.js"), 'fetch("/said-by-the-extension");');
    await visit(kos([extension]));
    await vi.waitFor(() => expect(asked).toContain("/said-by-the-extension"), WAIT);
    expect(reports.filter((line) => line.includes("not loaded"))).toEqual([]);
  });

  it("closes with KOS and is started again by the next one, still signed in", async () => {
    const first = kos();
    await visit(first);
    const pid = holder();
    await first.shutdown();
    await vi.waitFor(() => expect(running(pid)).toBe(false), WAIT);
    const second = kos();
    await visit(second);
    expect(cookies).toEqual([undefined, "session=made-up"]);
    const before = holder();
    await second.restart();
    await visit(second);
    expect(holder()).not.toBe(before);
    expect(cookies.at(-1)).toBe("session=made-up");
  });

  it("lets a Chrome whose line was lost finish closing by itself, still signed in", async () => {
    const first = kos();
    await visit(first);
    first["cdp"].close();
    await first.shutdown();
    // The hold on the profile is let go at the end of a close nothing cut short.
    expect(lstatSync(join(profile, "SingletonLock"), { throwIfNoEntry: false })).toBeUndefined();
    await visit(kos());
    expect(cookies).toEqual([undefined, "session=made-up"]);
  });

  it("goes when KOS is gone without a word, leaving nothing signed in behind", async () => {
    const live = kos();
    await visit(live);
    const pid = holder();
    // All a killed KOS does: its ends of the pipe close.
    live.close();
    await vi.waitFor(() => expect(running(pid)).toBe(false), WAIT);
  });

  it("takes the place of one an older KOS left on the profile, whose port it never asks", async () => {
    // Started as an older KOS did, on a port, by a process that is gone.
    const args = chromeArgs({ profileDir: profile }).map((a) => (a === "--remote-debugging-pipe" ? "--remote-debugging-port=0" : a));
    spawn("/bin/sh", ["-c", '"$0" "$@" >/dev/null 2>&1 &', CHROME!, ...args], { stdio: "ignore", detached: true });
    await vi.waitFor(() => expect(existsSync(join(profile, "DevToolsActivePort"))).toBe(true), WAIT);
    const old = holder();
    await visit(kos());
    expect(running(old)).toBe(false);
    expect(holder()).not.toBe(old);
  });

  it("leaves a Chrome somebody runs on the profile alone, and says it is in the way", async () => {
    const child = spawn(CHROME!, chromeArgs({ profileDir: profile }).map((a) => (a === "--remote-debugging-pipe" ? "--remote-debugging-port=0" : a)), { stdio: "ignore", detached: true });
    try {
      await vi.waitFor(() => expect(existsSync(join(profile, "DevToolsActivePort"))).toBe(true), WAIT);
      await expect(kos().ensure()).rejects.toThrow(`another Chrome (pid ${child.pid}) is using KOS's browser profile`);
      expect(running(child.pid!)).toBe(true);
    } finally {
      await stopChromeGroup(child);
    }
  });
});
