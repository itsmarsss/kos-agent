import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";

/**
 * A headless Chrome for a Chrome test (`*.chrome.test.ts`), which never
 * leaves its profile behind. Chrome runs in a process group of its own;
 * `stopChrome` asks the browser to quit, kills the group if it has not
 * within a grace period, waits until no process is left in the group and
 * only then deletes the profile, which a helper writes to until it has gone
 * (deleting it sooner failed CI with ENOTEMPTY). A removal that still fails
 * fails the test: nothing is left behind unsaid. Test-only: nothing in the
 * dashboard imports it. The same two steps as `@kos/browser/testing`'s
 * `stopChromeGroup` and `removeTree`, which this package does not depend on.
 */

const GRACE_MS = 3000;
/** How long a group that was killed has to empty. */
const GONE_MS = 5000;
/** How many times a folder's removal is made, and the wait between two. */
const REMOVE_TRIES = 10;
const REMOVE_WAIT_MS = 200;
/** Failures of a removal that another try may get past: something was still writing, or held, as it was swept. */
const REMOVE_AGAIN = new Set(["ENOTEMPTY", "EEXIST", "EBUSY", "EPERM", "EMFILE", "ENFILE"]);

/** A folder mkdtemp made for a test: kos-, a name, six random characters. */
const TEST_FOLDER = /^kos-[a-z0-9-]+-[A-Za-z0-9]{6}$/;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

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

const signalGroup = (pid: number, signal: NodeJS.Signals | 0): boolean => {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (err) {
    // One that may not be signalled is still there; anything else is no group.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * A folder removed whole, the whole removal made again when something was
 * written as it was swept: Node's own `maxRetries` sweeps once and then
 * only tries the `rmdir` again, so one late file fails every retry.
 */
async function removeTree(dir: string): Promise<void> {
  if (!existsSync(dir)) return;
  // Only a test's own folder in the temp folder (kos-<name>-<six characters>), or one inside it, is ever removed.
  const within = relative(realpathSync(tmpdir()), realpathSync(dir));
  if (within === "" || within.startsWith("..") || isAbsolute(within) || !TEST_FOLDER.test(within.split(sep)[0]!)) throw new Error(`${dir} is not a test's folder in the temp folder, so it is not removed`);
  for (let left = REMOVE_TRIES; ; left--) {
    try {
      await rm(dir, { recursive: true, force: true });
      return;
    } catch (err) {
      if (left <= 1 || !REMOVE_AGAIN.has((err as NodeJS.ErrnoException).code ?? "")) throw err;
      await sleep(REMOVE_WAIT_MS);
    }
  }
}

/**
 * A test's Chrome stopped with every process it started, then its folders
 * (the profile) deleted. `proc` was spawned `detached`, so its group is its
 * own; one that never started, and folders never made, are passed over, so
 * an afterAll can call this whatever its beforeAll got to.
 */
export async function stopChrome(proc: ChildProcess | undefined, ...dirs: (string | undefined)[]): Promise<void> {
  if (proc?.pid !== undefined) {
    const pid = proc.pid;
    if (proc.exitCode === null && proc.signalCode === null) {
      const exited = new Promise<void>((done) => {
        proc.once("exit", () => done());
        proc.once("error", () => done());
      });
      // The browser alone first: it closes its own helpers.
      proc.kill("SIGTERM");
      const kill = setTimeout(() => signalGroup(pid, "SIGKILL"), GRACE_MS);
      await exited;
      clearTimeout(kill);
    }
    // A helper that outlived the browser goes with it, and is waited for: it writes the profile until it has gone.
    signalGroup(pid, "SIGKILL");
    for (const end = Date.now() + GONE_MS; signalGroup(pid, 0) && Date.now() < end; ) await sleep(25);
  }
  for (const dir of dirs) if (dir) await removeTree(dir);
}

export async function launchChrome(binary: string, { prefix = "kos-chrome-test-", args = [] }: { prefix?: string; args?: string[] } = {}): Promise<TestChrome> {
  const port = await freePort();
  const profile = mkdtempSync(join(tmpdir(), prefix));
  const proc = spawn(binary, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--use-mock-keychain", ...args, "about:blank"], { stdio: "ignore", detached: true });
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => (closing ??= stopChrome(proc, profile));
  let version: { webSocketDebuggerUrl: string } | undefined;
  for (let i = 0; i < 300 && !version && proc.exitCode === null; i++) {
    version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json() as Promise<{ webSocketDebuggerUrl: string }>).catch(() => undefined);
    if (!version) await sleep(100);
  }
  if (!version) {
    await close();
    throw new Error("headless Chrome did not start");
  }
  return { wsUrl: version.webSocketDebuggerUrl, profile, close };
}
