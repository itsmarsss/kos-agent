import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A headless Chrome for a Chrome test (`*.chrome.test.ts`), which never
 * leaves its profile behind. Chrome runs in a process group of its own;
 * close() asks the browser to quit, kills the group if it has not within a
 * grace period, waits for it to exit and only then deletes the profile,
 * which Chrome writes to until it has gone (deleting it sooner failed CI
 * with ENOTEMPTY). Test-only: nothing in the dashboard imports it.
 */

const GRACE_MS = 3000;
const RM = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } as const;

export interface TestChrome {
  wsUrl: string;
  profile: string;
  close(): Promise<void>;
}

const freePort = (): Promise<number> =>
  new Promise((ok, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const at = s.address();
      s.close(() => ok(typeof at === "object" && at ? at.port : 0));
    });
  });

const signalGroup = (pid: number | undefined, signal: NodeJS.Signals): void => {
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // Gone already.
  }
};

export async function launchChrome(binary: string, { prefix = "kos-chrome-test-", args = [] }: { prefix?: string; args?: string[] } = {}): Promise<TestChrome> {
  const port = await freePort();
  const profile = mkdtempSync(join(tmpdir(), prefix));
  const proc = spawn(binary, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--use-mock-keychain", ...args, "about:blank"], { stdio: "ignore", detached: true });
  const exited = new Promise<void>((done) => {
    proc.once("exit", () => done());
    proc.once("error", () => done());
  });
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> =>
    (closing ??= (async () => {
      if (proc.exitCode === null && proc.signalCode === null) {
        // The browser alone first: it closes its own helpers.
        proc.kill("SIGTERM");
        const kill = setTimeout(() => signalGroup(proc.pid, "SIGKILL"), GRACE_MS);
        await exited;
        clearTimeout(kill);
      }
      // A helper that outlived the browser goes with it.
      signalGroup(proc.pid, "SIGKILL");
      await rm(profile, RM);
    })());
  let version: { webSocketDebuggerUrl: string } | undefined;
  for (let i = 0; i < 300 && !version && proc.exitCode === null; i++) {
    version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json() as Promise<{ webSocketDebuggerUrl: string }>).catch(() => undefined);
    if (!version) await new Promise((r) => setTimeout(r, 100));
  }
  if (!version) {
    await close().catch(() => rmSync(profile, RM));
    throw new Error("headless Chrome did not start");
  }
  return { wsUrl: version.webSocketDebuggerUrl, profile, close };
}
