import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import type { Readable, Writable } from "node:stream";

import type { CdpSocket } from "./cdp.js";
import { ChromePipe } from "./pipe.js";
import { endLeftover } from "./profiles.js";

/**
 * The one Chrome.
 *
 * KOS runs a single browser and every agent works in a tab of it: a tab is
 * cheap and a browser is not, and one browser means one set of logins, one
 * window to watch, one thing to keep alive. KOS owns it so that it is
 * there before an agent wants it, is started again after it crashes, and
 * dies with the host rather than lingering.
 *
 * KOS talks to it over a pipe it was started with, never a port: what
 * answers a port is whoever took it, and what is on this pipe is the
 * process KOS started. No other program can listen there, nor drive the
 * browser. Chrome quits when the pipe closes, so one never outlives KOS.
 *
 * Headless by default (the dashboard is the window), with every tab in a
 * window of its own: Chrome paints only a window's front tab, so two tabs in
 * one window would mean one agent's page going dark while the other works.
 */

/** How to start it. Read at each launch, so a changed setting applies on the next one. */
export interface ChromeLaunch {
  /** A binary to use instead of the first one found. */
  binary?: string;
  /** Show the window on the machine as well. */
  headed?: boolean;
  /** Each tab's window. The page is this size less the window's own frame. */
  windowSize?: { width: number; height: number };
  /**
   * Unpacked extension folders. Loaded over the protocol once Chrome is up,
   * since Google Chrome 137 and later ignores --load-extension; the launch
   * only allows that.
   */
  extensions?: string[];
  /**
   * A Chrome that draws what KOS did not write (artifacts.check, an
   * export), cut off from the network at its own resolver and proxy: no
   * name resolves, and every connection, a preconnect or a navigation's
   * included, goes to a proxy that is not there, but those to the loopback
   * ports named here, KOS's own. Never KOS's browser for the web, which
   * needs the network.
   */
  sealed?: { loopback: number[] };
}

/** Where a sealed Chrome's every connection goes: the discard port on loopback, where nothing answers. */
export const BLACK_HOLE = "127.0.0.1:9";

/** The flags that cut a sealed Chrome off: a resolver that finds no name, and a proxy that is not there for all but KOS's own ports. */
export function sealedArgs(sealed: { loopback: number[] }): string[] {
  return [
    // No name resolves, so no lookup leaves the machine with what a page put in a host name.
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    // Every connection goes to the proxy, loopback too (<-loopback), but KOS's own ports.
    `--proxy-server=${BLACK_HOLE}`,
    `--proxy-bypass-list=${["<-loopback>", ...sealed.loopback.map((port) => `127.0.0.1:${port}`)].join(";")}`,
  ];
}

export interface ChromeOptions {
  /** Where cookies, logins and installed extensions live between runs. */
  profileDir: string;
  launch?: () => ChromeLaunch;
  /** Test seams. */
  spawn?: typeof nodeSpawn;
  exists?: (path: string) => boolean;
  env?: Record<string, string | undefined>;
}

export type ChromeState = "stopped" | "starting" | "running";

/** Where a Chrome usually is, first match wins. */
const KNOWN_BINARIES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/snap/bin/chromium",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];

/**
 * A Chrome to run: the one named, else the first known one that exists.
 * KOS_CHROME=none finds none, as a machine without Chrome would (CI, or a
 * run of the tests that checks KOS behaves without one).
 */
export function findChrome(preferred: string | undefined, exists: (p: string) => boolean = existsSync): string | undefined {
  if (process.env.KOS_CHROME === "none") return undefined;
  if (preferred && exists(preferred)) return preferred;
  return KNOWN_BINARIES.find((p) => exists(p));
}

/** The command line, for the record and the tests. */
export function chromeArgs(options: Pick<ChromeOptions, "profileDir"> & ChromeLaunch): string[] {
  const size = options.windowSize ?? { width: 1600, height: 1000 };
  const extensions = (options.extensions ?? []).filter(Boolean);
  return [
    ...(options.headed ? [] : ["--headless=new"]),
    "--remote-debugging-pipe",
    `--user-data-dir=${options.profileDir}`,
    `--window-size=${size.width},${size.height}`,
    "--no-first-run",
    "--no-default-browser-check",
    // Under a stand-in HOME (tests, scratch hosts) macOS finds no keychain for
    // Chrome's cookie key and asks the owner where to keep it; a mock one asks nothing.
    ...(homedir() === userInfo().homedir ? [] : ["--use-mock-keychain"]),
    // A tab in its own window is never backgrounded, but belt and braces:
    // nothing a page runs should slow because KOS is not looking at it.
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    // A page left is gone, never kept to be come back to with its scripts still waiting (BrowserLive.purgeWorkers).
    "--disable-features=TranslateUI,BackForwardCache",
    // Lets KOS load the extensions over CDP (Extensions.loadUnpacked).
    ...(extensions.length ? ["--enable-unsafe-extension-debugging"] : []),
    ...(options.sealed ? sealedArgs(options.sealed) : []),
    "about:blank",
  ];
}

/** What is said when this machine has no Chrome to start: KOS's own browser is off here. */
export const NO_CHROME = "no Chrome found; name its path under Settings > Browser";
/** What is said when the Chrome KOS started never answered: a machine too busy, for now. */
export const NOT_STARTED = "Chrome did not answer in time";
/** How long a launch may take to answer: a cold start on a busy machine can pass 15 s. */
const LAUNCH_MS = 30_000;
/** How long a Chrome told to close may take to go. */
const GONE_MS = 5_000;
/** How long a Chrome sent SIGTERM has before it is killed. */
const STOP_GRACE_MS = 3_000;

/** Whether a child has exited: its code is set, or the signal that ended it. */
const ended = (child: ChildProcess): boolean => child.exitCode !== null || child.signalCode !== null;

/** Until a child has exited, or failed to start. */
const exitOf = (child: ChildProcess): Promise<void> =>
  ended(child)
    ? Promise.resolve()
    : new Promise((resolve) => {
        child.once("exit", () => resolve());
        // One that could not be started never exits.
        child.once("error", () => resolve());
      });

/**
 * A signal to a child's whole process group: it was spawned detached, so the
 * group is its own and its pid names it. A child without a pid (one that
 * never started) is signalled alone.
 */
function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  try {
    if (child.pid) process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch {
    /* already gone */
  }
}

export class ChromeHost {
  private child: ChildProcess | null = null;
  private starting: Promise<CdpSocket> | null = null;
  private pipe: ChromePipe | null = null;
  /** How often it was told to stop: a start that finds it changed was called off. */
  private stopsAsked = 0;
  private readonly exitListeners = new Set<() => void>();

  constructor(private readonly options: ChromeOptions) {}

  get state(): ChromeState {
    if (this.pipe?.open) return "running";
    if (this.starting) return "starting";
    return "stopped";
  }

  /** The launch as it would be now: what the settings say, and the binary they resolve to. */
  get launch(): ChromeLaunch & { found?: string } {
    const launch = this.options.launch?.() ?? {};
    const found = findChrome(launch.binary, this.options.exists);
    return { ...launch, ...(found ? { found } : {}) };
  }

  /** Told when the browser process ends. */
  onExit(listener: () => void): () => void {
    this.exitListeners.add(listener);
    return () => this.exitListeners.delete(listener);
  }

  /**
   * The line to the browser, starting Chrome when KOS has none running. No
   * Chrome is ever adopted: one an earlier KOS left on this profile is
   * closed first, and one somebody else runs there is said to be in the way.
   */
  async ensure(): Promise<CdpSocket> {
    if (this.pipe?.open) return this.pipe;
    if (this.starting) return this.starting;
    this.starting = this.start().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  /** Forget the line: the next ensure() starts afresh. */
  lost(): void {
    this.pipe = null;
  }

  /**
   * Stop the Chrome KOS started, and every process it started. The browser
   * alone is asked first: it closes its helpers itself, and a SIGTERM to its
   * network service would cut off the cookies it is still writing. If it has
   * not gone within the grace period, its whole process group (renderers, GPU
   * process and all) is killed. Resolves once the browser has exited, so its
   * profile can be deleted without Chrome still writing to it. A start that
   * has not come to its Chrome yet is called off.
   */
  stop(graceMs = STOP_GRACE_MS): Promise<void> {
    this.stopsAsked++;
    return this.quit(graceMs);
  }

  private quit(graceMs = STOP_GRACE_MS): Promise<void> {
    const child = this.child;
    this.child = null;
    this.pipe = null;
    if (!child) return Promise.resolve();
    const exited = exitOf(child);
    try {
      child.kill("SIGTERM");
    } catch {
      /* already gone */
    }
    const kill = setTimeout(() => signalGroup(child, "SIGKILL"), graceMs);
    return exited.then(() => {
      clearTimeout(kill);
      // A helper that outlived the browser goes with it.
      signalGroup(child, "SIGKILL");
    });
  }

  /**
   * Until the Chrome KOS started has exited, so what it writes as it closes
   * (its cookies among it) is on disk before KOS goes.
   */
  async waitExit(ms = GONE_MS): Promise<void> {
    const child = this.child;
    if (!child || ended(child)) return;
    await within(exitOf(child), ms);
  }

  private async start(): Promise<CdpSocket> {
    const asked = this.stopsAsked;
    const launch = this.options.launch?.() ?? {};
    const binary = findChrome(launch.binary, this.options.exists);
    if (!binary) throw new Error(NO_CHROME);
    // One this end lost touch with still holds the profile. Its line gone it closes by itself, and a signal could cut off a cookie it is writing.
    await this.waitExit();
    await this.quit();
    mkdirSync(this.options.profileDir, { recursive: true });
    await endLeftover(this.options.profileDir);
    if (this.stopsAsked !== asked) throw new Error("Chrome was stopped as it started");
    const spawn = this.options.spawn ?? nodeSpawn;
    const child = spawn(binary, chromeArgs({ profileDir: this.options.profileDir, ...launch }), {
      // Chrome reads its commands on 3 and answers on 4.
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
      env: this.options.env ?? process.env,
      // Its own process group, so stop() reaches the helpers Chrome starts as well as Chrome.
      detached: true,
    });
    this.child = child;
    let failed: Error | undefined;
    child.once("error", (err) => {
      failed = err;
    });
    child.once("exit", () => {
      if (this.child !== child) return;
      this.child = null;
      this.pipe = null;
      for (const listener of this.exitListeners) listener();
    });
    const pipe = new ChromePipe(child.stdio[3] as Writable, child.stdio[4] as Readable);
    const answered = await within(Promise.race([pipe.answers(), exitOf(child).then(() => false)]), LAUNCH_MS);
    if (answered) {
      this.pipe = pipe;
      return pipe;
    }
    if (failed) {
      this.child = null;
      throw new Error(`Chrome could not be started: ${failed.message}`);
    }
    if (answered === false) await within(exitOf(child), GONE_MS);
    if (ended(child)) throw new Error(`Chrome exited with ${child.exitCode ?? child.signalCode} before it answered`);
    await this.quit();
    throw new Error(NOT_STARTED);
  }
}

/** What a promise gives, or undefined when it has given nothing in time. */
export async function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
