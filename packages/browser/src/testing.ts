import type { ChildProcess } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, relative, sep } from "node:path";

import { ended, exitOf, signalGroup, STOP_GRACE_MS } from "./chrome.js";

/**
 * For tests that start a Chrome of their own (`@kos/browser/testing`):
 * stopping it with every process it started, and deleting its profile.
 * Not part of the package's own entry, and nothing KOS runs imports it.
 */

/** How long a group that was killed has to empty. */
const GROUP_GONE_MS = 5_000;
/** How many times a folder's removal is made, and the wait between two. */
const REMOVE_TRIES = 10;
const REMOVE_WAIT_MS = 200;
/** Failures of a removal that another try may get past: something was still writing, or held, as it was swept. */
const REMOVE_AGAIN = new Set(["ENOTEMPTY", "EEXIST", "EBUSY", "EPERM", "EMFILE", "ENFILE"]);

/** Whether any process is left in the group a detached child led. One that may not be signalled is still one. */
function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * A Chrome started detached, stopped with every process it started: the
 * browser alone is asked first and its whole group killed after `graceMs`,
 * as `ChromeHost.stop` does, and then the group is waited on until no
 * process is left in it (a helper outlives the browser by a moment, and
 * writes the profile until it goes). Only then is the profile safe to
 * delete. A child that never started, or was not detached, is waited on alone.
 */
export async function stopChromeGroup(child: ChildProcess, graceMs = STOP_GRACE_MS): Promise<void> {
  const exited = exitOf(child);
  if (!ended(child)) {
    try {
      child.kill("SIGTERM");
    } catch {
      /* already gone */
    }
  }
  const kill = setTimeout(() => signalGroup(child, "SIGKILL"), graceMs);
  await exited;
  clearTimeout(kill);
  const pid = child.pid;
  if (pid === undefined) return;
  signalGroup(child, "SIGKILL");
  for (const end = Date.now() + GROUP_GONE_MS; groupAlive(pid) && Date.now() < end; ) await new Promise((r) => setTimeout(r, 25));
}

/** A folder mkdtemp made for a test: kos-, a name, six random characters (as scripts/lib/chromereaper.mjs knows them). */
const TEST_FOLDER = /^kos-[a-z0-9-]+-[A-Za-z0-9]{6}$/;

/** Whether `dir` (as the disk has it) is a test's own folder in the temp folder, or inside one. */
function inTestFolder(dir: string): boolean {
  const within = relative(realpathSync(tmpdir()), dir);
  return within !== "" && !within.startsWith("..") && !isAbsolute(within) && TEST_FOLDER.test(within.split(sep)[0]!);
}

/**
 * A folder removed whole, the whole removal made again when it fails
 * because something was written as it was swept. Node's own `maxRetries`
 * sweeps a folder's children once and then only tries its `rmdir` again,
 * so one file written after the sweep fails every retry (ENOTEMPTY). A
 * failure that lasts is thrown: the folder is still there. Only a test's
 * own folder in the temp folder, or one inside it, is ever removed: any
 * other path is refused.
 */
export async function removeTree(dir: string): Promise<void> {
  if (!existsSync(dir)) return;
  if (!inTestFolder(realpathSync(dir))) throw new Error(`${dir} is not a test's folder in the temp folder (kos-<name>-<six characters>), so it is not removed`);
  for (let left = REMOVE_TRIES; ; left--) {
    try {
      await rm(dir, { recursive: true, force: true });
      return;
    } catch (err) {
      if (left <= 1 || !REMOVE_AGAIN.has((err as NodeJS.ErrnoException).code ?? "")) throw err;
      await new Promise((r) => setTimeout(r, REMOVE_WAIT_MS));
    }
  }
}
