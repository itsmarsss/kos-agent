import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ClaudeCodeStatus } from "@kos/shared";

import { claudeProgram, olderThan, probeClaudeCode, testedVersion, watchClaudeCode } from "./claudecode.js";

let dir: string;
let bin: string;

/** A stand-in for the shared copy: a script that says a version. */
function install(version: string, mode = 0o755): void {
  const next = join(dir, "claude.new");
  writeFileSync(next, `#!/bin/sh\necho "${version} (Claude Code)"\n`, { mode });
  chmodSync(next, mode);
  renameSync(next, bin);
}

/** What the missing copy is said with: where, then what puts it right, the script only where the host has one. */
const missing = (): string => `The host's shared copy is missing at ${bin}. Put Claude Code there on the host, in the folder mounted at ${dir}; if this host has it, run \`sudo ${dir}/install.sh\`.`;

/** Long enough for a stand-in to be started on a busy machine. */
const SOON = { timeout: 10_000 };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kos-claudecode-"));
  bin = join(dir, "claude");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the program a query runs", () => {
  it("is the Agent SDK's own when KOS_CLAUDE_BIN is unset or empty, outside the container", () => {
    expect(claudeProgram({}, false)).toEqual({ options: {}, env: {} });
    expect(claudeProgram({ KOS_CLAUDE_BIN: " " }, false)).toEqual({ options: {}, env: {} });
  });

  it("is none in the container, whose image holds no copy, when KOS_CLAUDE_BIN is emptied", () => {
    expect(() => claudeProgram({ KOS_CLAUDE_BIN: "" }, true)).toThrow("Claude Code is unavailable. KOS_CLAUDE_BIN is not set, and the image holds no Claude Code of its own");
  });

  it("is the shared copy when one is named, told not to update itself", () => {
    install("2.1.352");
    expect(claudeProgram({ KOS_CLAUDE_BIN: bin }, true)).toEqual({
      options: { pathToClaudeCodeExecutable: bin, settingsDelivery: "argv" },
      env: { DISABLE_AUTOUPDATER: "1", DISABLE_UPDATES: "1" },
    });
  });

  it("refuses with the reason when the shared copy is missing, never the SDK's own instead", () => {
    expect(() => claudeProgram({ KOS_CLAUDE_BIN: bin }, false)).toThrow(`Claude Code is unavailable. ${missing()}`);
  });

  it("refuses a copy that is a folder or not executable", () => {
    expect(() => claudeProgram({ KOS_CLAUDE_BIN: dir }, false)).toThrow(`The host's shared copy at ${dir} is not a file.`);
    install("2.1.352", 0o644);
    expect(() => claudeProgram({ KOS_CLAUDE_BIN: bin }, false)).toThrow(`The host's shared copy at ${bin} is not executable by KOS.`);
  });

  it("refuses a path that is not absolute: a name is never looked up from where the host was started", () => {
    expect(() => claudeProgram({ KOS_CLAUDE_BIN: "claude" }, false)).toThrow("Claude Code is unavailable. KOS_CLAUDE_BIN is not an absolute path.");
    expect(() => claudeProgram({ KOS_CLAUDE_BIN: "./bin/claude" }, false)).toThrow("not an absolute path");
  });
});

describe("the version the Agent SDK was tested with", () => {
  it("is read from the installed SDK", () => {
    expect(testedVersion()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("orders versions by their numbers", () => {
    expect(olderThan("2.1.99", "2.1.348")).toBe(true);
    expect(olderThan("2.0.400", "2.1.0")).toBe(true);
    expect(olderThan("2.1.348", "2.1.348")).toBe(false);
    expect(olderThan("2.1.352", "2.1.348")).toBe(false);
    expect(olderThan("3.0.0", "2.1.348")).toBe(false);
    expect(olderThan("unknown", "2.1.348")).toBe(false);
  });
});

describe("the status", () => {
  const probe = (read?: Parameters<typeof probeClaudeCode>[1], contained = true): Promise<ClaudeCodeStatus> => probeClaudeCode({ KOS_CLAUDE_BIN: bin }, read, "2.1.348", contained);

  it("names the SDK's own copy without running anything", async () => {
    const read = vi.fn();
    expect(await probeClaudeCode({}, read, "2.1.348", false)).toEqual({ source: "bundled", version: "2.1.348" });
    expect(read).not.toHaveBeenCalled();
  });

  it("is unavailable, not the SDK's own, in the container with KOS_CLAUDE_BIN emptied", async () => {
    const status = await probeClaudeCode({ KOS_CLAUDE_BIN: "" }, vi.fn(), "2.1.348", true);
    expect(status).toMatchObject({ source: "shared", unavailable: expect.stringContaining("KOS_CLAUDE_BIN is not set") });
    expect(status.version).toBeUndefined();
  });

  it("reads the shared copy's version by running it", async () => {
    install("2.1.352");
    expect(await probe()).toEqual({ source: "shared", path: bin, version: "2.1.352" });
  });

  it("warns, and still tries, a copy older than the SDK was tested with", async () => {
    install("2.1.300");
    const status = await probe();
    expect(status).toMatchObject({ source: "shared", version: "2.1.300" });
    expect(status.unavailable).toBeUndefined();
    expect(status.warning).toBe(`Claude Code 2.1.300 is older than 2.1.348, which this KOS was tested with: update the host's copy. If this host has it, run \`sudo ${dir}/install.sh\`.`);
  });

  it("trusts the program over the version file beside it, and says when they disagree", async () => {
    install("2.1.352");
    writeFileSync(join(dir, "VERSION"), "2.1.352\n");
    expect(await probe()).toEqual({ source: "shared", path: bin, version: "2.1.352" });
    writeFileSync(join(dir, "VERSION"), "2.1.360\n");
    expect(await probe()).toEqual({
      source: "shared",
      path: bin,
      version: "2.1.352",
      warning: `${join(dir, "VERSION")} says 2.1.360, the program says 2.1.352: the host's folder is mid-update or was changed by hand.`,
    });
  });

  it("reads only a regular version file, and only its first bytes", async () => {
    install("2.1.352");
    mkdirSync(join(dir, "VERSION"));
    expect((await probe()).warning).toBeUndefined();
    rmSync(join(dir, "VERSION"), { recursive: true });
    // A version past the first bytes is not looked for, and no run of digits is taken for one.
    writeFileSync(join(dir, "VERSION"), `${" ".repeat(64)}2.1.360\n`);
    expect((await probe()).warning).toBeUndefined();
    writeFileSync(join(dir, "VERSION"), `${"9".repeat(40)}.1.2\n`);
    expect((await probe()).warning).toContain("says 999999.1.2, the program says 2.1.352");
  });

  it("keeps nothing of what the program says but a version", async () => {
    install("2.1.352");
    const status = await probe(() => Promise.resolve(`<b>${"7".repeat(50)}.0.1</b> 2.1.352 and more`));
    expect(status.version).toBe("777777.0.1");
  });

  it("is unavailable without the program, whatever the version file says", async () => {
    writeFileSync(join(dir, "VERSION"), "2.1.352\n");
    expect(await probe()).toEqual({ source: "shared", path: bin, unavailable: missing() });
  });

  it("says a copy that does not start, or says no version, is unavailable", async () => {
    install("2.1.352");
    expect((await probe(() => Promise.reject(new Error("spawn ENOENT\nmore")))).unavailable).toBe(`The host's shared copy at ${bin} did not run (spawn ENOENT).`);
    expect((await probe(() => Promise.resolve("hello"))).unavailable).toBe(`The host's shared copy at ${bin} did not say its version.`);
  });
});

describe("watching the shared copy", () => {
  const source = (): NodeJS.ProcessEnv => ({ KOS_CLAUDE_BIN: bin });
  const read = (env: NodeJS.ProcessEnv): Promise<ClaudeCodeStatus> => probeClaudeCode(env, undefined, "2.1.348", true);

  it("reads once, then again only when the file is another", async () => {
    const heard: ClaudeCodeStatus[] = [];
    const probe = vi.fn(read);
    const status = watchClaudeCode((s) => heard.push(s), source(), probe, () => 0);

    expect(status()).toBeUndefined();
    await vi.waitFor(() => expect(status()?.unavailable).toContain("is missing"), SOON);
    status();
    expect(probe).toHaveBeenCalledTimes(1);

    // The host's install script swaps a copy in with a rename.
    install("2.1.352");
    await vi.waitFor(() => expect(status()).toEqual({ source: "shared", path: bin, version: "2.1.352" }), SOON);
    install("2.1.360");
    await vi.waitFor(() => expect(status()?.version).toBe("2.1.360"), SOON);
    // The version file changing is a reading too: mid-update it disagrees, then it does not.
    writeFileSync(join(dir, "VERSION"), "2.1.352\n");
    await vi.waitFor(() => expect(status()?.warning).toContain("says 2.1.352, the program says 2.1.360"), SOON);
    writeFileSync(join(dir, "VERSION"), "2.1.360 \n");
    await vi.waitFor(() => expect(status()).toEqual({ source: "shared", path: bin, version: "2.1.360" }), SOON);
    expect(heard.map((s) => `${s.version ?? "none"}${s.warning ? " warned" : ""}`)).toEqual(["none", "2.1.352", "2.1.360", "2.1.360 warned", "2.1.360"]);
  });

  it("tries a copy that did not run again after a minute, the file unchanged, and says it once", async () => {
    install("2.1.352");
    let now = 0;
    let starts = false;
    const heard: ClaudeCodeStatus[] = [];
    const probe = vi.fn((env: NodeJS.ProcessEnv) => probeClaudeCode(env, () => (starts ? Promise.resolve("2.1.352 (Claude Code)") : Promise.reject(new Error("timed out"))), "2.1.348", true));
    const status = watchClaudeCode((s) => heard.push(s), source(), probe, () => now);

    status();
    await vi.waitFor(() => expect(status()?.unavailable).toContain("did not run (timed out)"), SOON);
    // Within the minute it is not run again, however often status is read.
    now = 59_000;
    status();
    status();
    expect(probe).toHaveBeenCalledTimes(1);
    // A second failure is the same reading: not said again.
    now = 60_000;
    status();
    await vi.waitFor(() => expect(probe).toHaveBeenCalledTimes(2), SOON);
    starts = true;
    now = 120_000;
    await vi.waitFor(() => expect(status()).toEqual({ source: "shared", path: bin, version: "2.1.352" }), SOON);
    expect(probe).toHaveBeenCalledTimes(3);
    expect(heard.map((s) => s.version ?? "none")).toEqual(["none", "2.1.352"]);
    // Running, it is left alone until the file changes.
    now = 600_000;
    status();
    expect(probe).toHaveBeenCalledTimes(3);
  });

  it("is not stuck by a probe or a listener that throws", async () => {
    install("2.1.352");
    let now = 0;
    let broken = true;
    const probe = vi.fn((env: NodeJS.ProcessEnv) => (broken ? Promise.reject(new Error("no")) : read(env)));
    const status = watchClaudeCode(
      () => {
        throw new Error("listener");
      },
      source(),
      probe,
      () => now,
    );

    status();
    await vi.waitFor(() => expect(probe).toHaveBeenCalledTimes(1), SOON);
    await new Promise((r) => setTimeout(r, 0));
    expect(status()).toBeUndefined();
    expect(probe).toHaveBeenCalledTimes(1);
    broken = false;
    now = 60_000;
    await vi.waitFor(() => expect(status()?.version).toBe("2.1.352"), SOON);
  });
});
