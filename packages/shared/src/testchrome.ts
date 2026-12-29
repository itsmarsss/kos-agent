import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

/**
 * How every Chrome test starts its Chrome and finds it (`@kos/shared/testing`).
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
