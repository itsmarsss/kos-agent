import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";

/**
 * How every Chrome test starts its Chrome, finds it, and stops it and deletes
 * its profile (`@kos/shared/testing`).
 * Chrome takes a DevTools port itself and writes it in its own profile: one
 * a test picked could be another test's, and it would then drive that test's
 * Chrome. Test-only: nothing KOS runs imports it, nor the package's own entry.
 */

/** Where Chrome writes its port, and under it the path of its DevTools socket. */
const PORT_FILE = "DevToolsActivePort";

/** A headless Chrome on a profile of the test's own, in a process group of its own, so its helpers can be stopped with it. */
export function startChrome(binary: string, profile: string, args: readonly string[] = [], env: NodeJS.ProcessEnv = process.env): ChildProcess {
  rmSync(join(profile, PORT_FILE), { force: true });
  return spawn(binary, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--use-mock-keychain", ...args, "about:blank"], { stdio: "ignore", detached: true, env });
}

/** The address of its DevTools socket, once it answers there. */
export async function devtoolsOf(chrome: ChildProcess, profile: string, ms = 30_000): Promise<string> {
  const file = join(profile, PORT_FILE);
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    const said = existsSync(file) ? /^(\d+)\n(\/devtools\/browser\/[\w-]+)/.exec(readFileSync(file, "utf8")) : null;
    if (said) return `ws://127.0.0.1:${said[1]}${said[2]}`;
    if (chrome.exitCode !== null || chrome.signalCode !== null) throw new Error(`the test's Chrome exited with ${chrome.exitCode ?? chrome.signalCode} before it answered`);
  }
  throw new Error("the test's Chrome did not say its DevTools port in time");
}

/*
 * What a stop may take, all of it: 5.5 s, clear of the 10 s vitest gives a hook, which closes servers too. What is
 * left after that is said, never thrown: it fails no test that passed, and scripts/lib/chromereaper.mjs, beside every
 * Chrome test's worker, kills and deletes it as the worker goes.
 */
/** How long Chrome has to quit once asked. */
const QUIT_MS = 1_500;
/** How long its group, killed, has to be gone. */
const GONE_MS = 2_000;
/** How long a folder's removal has, tried again while something still writes in it. */
const REMOVE_MS = 2_000;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** Whether there is such a process, or with `-pid` such a group. One that may not be signalled is there. */
const there = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * A test's Chrome, started detached, stopped with every process it started:
 * the browser alone is asked, as it closes its own helpers, and what is left
 * of its group is killed once it has quit or `quitMs` have gone by. Once
 * this resolves none is left to write its profile, or it was said. Only the
 * group this child led is ever signalled: where the child has gone and its id
 * is another process's by now, there is nothing of the test's to stop.
 */
export async function stopChromeGroup(child: ChildProcess, quitMs = QUIT_MS): Promise<void> {
  const { pid } = child;
  if (pid === undefined) return;
  const ended = (): boolean => child.exitCode !== null || child.signalCode !== null;
  const within = async (ms: number, over: () => boolean): Promise<void> => {
    for (const end = Date.now() + ms; !over() && Date.now() < end; ) await sleep(25);
  };
  const left = (): boolean => !ended() || (!there(pid) && there(-pid));
  if (!ended()) child.kill("SIGTERM");
  await within(quitMs, ended);
  if (left()) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // Gone since, or never the head of a group: then it is the child alone.
      child.kill("SIGKILL");
    }
  }
  await within(GONE_MS, () => !left());
  if (left()) console.warn(`a test's Chrome (${pid}) is not gone ${GONE_MS} ms after it was killed: the reaper is left to stop it`);
}

/** A folder mkdtemp made for a test: kos-, a name, six random characters (as scripts/lib/chromereaper.mjs knows them). */
const TEST_FOLDER = /^kos-[a-z0-9-]+-[A-Za-z0-9]{6}$/;

/**
 * A folder removed whole, the whole removal made again while it fails, as
 * where something was written as it was swept: Node's own `maxRetries`
 * sweeps once and then only tries the `rmdir` again, so one late file fails
 * every retry. One that will not go is said and left. Only a test's own
 * folder in the temp folder, or one inside it, is ever removed: any other
 * path is refused.
 */
export async function removeTree(dir: string): Promise<void> {
  if (!existsSync(dir)) return;
  const within = relative(realpathSync(tmpdir()), realpathSync(dir));
  if (within === "" || within.startsWith("..") || isAbsolute(within) || !TEST_FOLDER.test(within.split(sep)[0]!)) throw new Error(`${dir} is not a test's folder in the temp folder (kos-<name>-<six characters>), so it is not removed`);
  const end = Date.now() + REMOVE_MS;
  let why = "it took too long";
  for (;;) {
    const swept = rm(dir, { recursive: true, force: true }).then(
      () => true,
      (err: Error) => ((why = err.message), false),
    );
    if (await Promise.race([swept, sleep(end - Date.now()).then(() => false)])) return;
    if (Date.now() + 100 >= end) break;
    await sleep(100);
  }
  console.warn(`${dir} is left over: ${why}`);
}
