import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { removeTree, stopChromeGroup } from "./testchrome.js";

/**
 * A test's Chrome stopped, over stand-ins for one: within the time a hook
 * has whatever it does, what is left said and not thrown, and never a
 * process that is not the test's. The rest of what they do is in the browser
 * package's chrome.test.ts.
 */
describe("stopping a test's Chrome", () => {
  let dir = "";
  let started: ChildProcess[] = [];
  let warned: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "kos-test-chrome-"));
    started = [];
    warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    for (const c of started) c.kill("SIGKILL");
    warned.mockRestore();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const run = (code: string): ChildProcess => {
    const child = spawn(process.execPath, ["-e", code], { stdio: "ignore", detached: true });
    started.push(child);
    return child;
  };
  const running = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const pidIn = async (file: string): Promise<number> => {
    await vi.waitFor(() => expect(existsSync(file) && readFileSync(file, "utf8")).toBeTruthy(), { timeout: 10_000 });
    return Number(readFileSync(file, "utf8"));
  };

  it("ends one that ignores being asked, its helper with it, and deletes its profile, well within a hook's 10 s", async () => {
    const file = join(dir, "helper.pid");
    const deaf = `process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);`;
    const chrome = run(`${deaf} require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(`${deaf} require("fs").writeFileSync(${JSON.stringify(file)}, String(process.pid))`)}], { stdio: "ignore" });`);
    const helper = await pidIn(file);
    const from = Date.now();
    await stopChromeGroup(chrome);
    expect([running(chrome.pid!), running(helper)]).toEqual([false, false]);
    await removeTree(dir);
    expect(existsSync(dir)).toBe(false);
    expect(Date.now() - from).toBeLessThan(6_000);
    expect(warned).not.toHaveBeenCalled();
  });

  it("says what it could not delete and leaves it, in time", async () => {
    const shut = join(dir, "shut");
    mkdirSync(shut);
    writeFileSync(join(shut, "held"), "");
    chmodSync(shut, 0o500);
    const from = Date.now();
    try {
      await removeTree(dir);
    } finally {
      chmodSync(shut, 0o700);
    }
    expect(existsSync(join(shut, "held"))).toBe(true);
    expect(warned).toHaveBeenCalledWith(expect.stringMatching(/is left over: E/));
    expect(Date.now() - from).toBeLessThan(4_000);
  });

  it("leaves a process that has the id its own had, which has gone", async () => {
    const file = join(dir, "other.pid");
    const other = await pidIn((run(`require("fs").writeFileSync(${JSON.stringify(file)}, String(process.pid)); setInterval(() => {}, 1000);`), file));
    const kill = vi.fn();
    await stopChromeGroup({ pid: other, exitCode: 0, signalCode: null, kill } as unknown as ChildProcess);
    expect([running(other), kill.mock.calls]).toEqual([true, []]);
  });
});
