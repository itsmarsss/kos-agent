import type { ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devtoolsOf, removeTree, startChrome, stopChromeGroup } from "@kos/shared/testing";

/**
 * A headless Chrome for a Chrome test (`*.chrome.test.ts`), stopped with
 * every process it started and its profile deleted once they are gone, well
 * within the time a hook has (`@kos/shared/testing`). Test-only: nothing in
 * the dashboard imports it.
 */

export interface TestChrome {
  wsUrl: string;
  profile: string;
  close(): Promise<void>;
}

/** A test's Chrome stopped, then its folders deleted. One that never started, and folders never made, are passed over, so an afterAll can call this whatever its beforeAll got to. */
export async function stopChrome(proc: ChildProcess | undefined, ...dirs: (string | undefined)[]): Promise<void> {
  if (proc) await stopChromeGroup(proc);
  for (const dir of dirs) if (dir) await removeTree(dir);
}

export async function launchChrome(binary: string, { prefix = "kos-chrome-test-", args = [] }: { prefix?: string; args?: string[] } = {}): Promise<TestChrome> {
  const profile = mkdtempSync(join(tmpdir(), prefix));
  const proc = startChrome(binary, profile, ["--no-default-browser-check", ...args]);
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => (closing ??= stopChrome(proc, profile));
  try {
    return { wsUrl: await devtoolsOf(proc, profile), profile, close };
  } catch (err) {
    await close();
    throw err;
  }
}
