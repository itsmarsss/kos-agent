import { chmodSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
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

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kos-claudecode-"));
  bin = join(dir, "claude");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the program a query runs", () => {
  it("is the Agent SDK's own when KOS_CLAUDE_BIN is unset or empty", () => {
    expect(claudeProgram({})).toEqual({ options: {}, env: {} });
    expect(claudeProgram({ KOS_CLAUDE_BIN: " " })).toEqual({ options: {}, env: {} });
  });

  it("is the shared copy when one is named, told not to update itself", () => {
    install("2.1.352");
    expect(claudeProgram({ KOS_CLAUDE_BIN: bin })).toEqual({
      options: { pathToClaudeCodeExecutable: bin, settingsDelivery: "argv" },
      env: { DISABLE_AUTOUPDATER: "1", DISABLE_UPDATES: "1" },
    });
  });

  it("refuses with the reason when the shared copy is missing, never the SDK's own instead", () => {
    expect(() => claudeProgram({ KOS_CLAUDE_BIN: bin })).toThrow(`Claude Code is unavailable: ${bin} is missing. The host's Claude Code folder is not mounted or holds no copy: run sudo /opt/claude-code/install.sh on the host (in the folder KOS_HOST_CLAUDE names, when it names one).`);
  });

  it("refuses a copy that is a folder or not executable", () => {
    expect(() => claudeProgram({ KOS_CLAUDE_BIN: dir })).toThrow(`${dir} is not a file`);
    install("2.1.352", 0o644);
    expect(() => claudeProgram({ KOS_CLAUDE_BIN: bin })).toThrow(`${bin} is not executable by KOS`);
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
  it("names the SDK's own copy without running anything", async () => {
    const read = vi.fn();
    expect(await probeClaudeCode({}, read, "2.1.348")).toEqual({ source: "bundled", version: "2.1.348" });
    expect(read).not.toHaveBeenCalled();
  });

  it("reads the shared copy's version by running it", async () => {
    install("2.1.352");
    expect(await probeClaudeCode({ KOS_CLAUDE_BIN: bin }, undefined, "2.1.348")).toEqual({ source: "shared", path: bin, version: "2.1.352" });
  });

  it("warns, and still runs, on a copy older than the SDK was tested with", async () => {
    install("2.1.300");
    const status = await probeClaudeCode({ KOS_CLAUDE_BIN: bin }, undefined, "2.1.348");
    expect(status).toMatchObject({ source: "shared", version: "2.1.300" });
    expect(status.unavailable).toBeUndefined();
    expect(status.warning).toBe("Claude Code 2.1.300 is older than 2.1.348, which this KOS was tested with: run sudo /opt/claude-code/install.sh on the host (in the folder KOS_HOST_CLAUDE names, when it names one).");
  });

  it("trusts the program over the version file beside it, and says when they disagree", async () => {
    install("2.1.352");
    writeFileSync(join(dir, "VERSION"), "2.1.352\n");
    expect(await probeClaudeCode({ KOS_CLAUDE_BIN: bin }, undefined, "2.1.348")).toEqual({ source: "shared", path: bin, version: "2.1.352" });
    writeFileSync(join(dir, "VERSION"), "2.1.360\n");
    expect(await probeClaudeCode({ KOS_CLAUDE_BIN: bin }, undefined, "2.1.348")).toEqual({
      source: "shared",
      path: bin,
      version: "2.1.352",
      warning: `${join(dir, "VERSION")} says 2.1.360, the program says 2.1.352: the host's folder is mid-update or was changed by hand.`,
    });
  });

  it("is unavailable without the program, whatever the version file says", async () => {
    writeFileSync(join(dir, "VERSION"), "2.1.352\n");
    const status = await probeClaudeCode({ KOS_CLAUDE_BIN: bin }, undefined, "2.1.348");
    expect(status.version).toBeUndefined();
    expect(status.unavailable).toContain(`${bin} is missing.`);
  });

  it("says why when the shared copy is missing", async () => {
    expect(await probeClaudeCode({ KOS_CLAUDE_BIN: bin }, undefined, "2.1.348")).toEqual({
      source: "shared",
      path: bin,
      unavailable: `${bin} is missing. The host's Claude Code folder is not mounted or holds no copy: run sudo /opt/claude-code/install.sh on the host (in the folder KOS_HOST_CLAUDE names, when it names one).`,
    });
  });

  it("says a copy that does not start, or says no version, is unavailable", async () => {
    install("2.1.352");
    const failed = await probeClaudeCode({ KOS_CLAUDE_BIN: bin }, () => Promise.reject(new Error("spawn ENOENT\nmore")), "2.1.348");
    expect(failed.unavailable).toBe(`${bin} did not run (spawn ENOENT).`);
    expect((await probeClaudeCode({ KOS_CLAUDE_BIN: bin }, () => Promise.resolve("hello"), "2.1.348")).unavailable).toBe(`${bin} did not say its version.`);
  });
});

describe("watching the shared copy", () => {
  it("reads once, then again only when the file is another", async () => {
    const heard: ClaudeCodeStatus[] = [];
    const source = { KOS_CLAUDE_BIN: bin };
    const probe = vi.fn((env: NodeJS.ProcessEnv) => probeClaudeCode(env, undefined, "2.1.348"));
    const status = watchClaudeCode((s) => heard.push(s), source, probe);

    expect(status()).toBeUndefined();
    await vi.waitFor(() => expect(status()?.unavailable).toContain("is missing"));
    status();
    expect(probe).toHaveBeenCalledTimes(1);

    // The host's install script swaps a copy in with a rename.
    install("2.1.352");
    await vi.waitFor(() => expect(status()).toEqual({ source: "shared", path: bin, version: "2.1.352" }));
    install("2.1.360");
    await vi.waitFor(() => expect(status()?.version).toBe("2.1.360"));
    // The version file changing is a reading too: mid-update it disagrees, then it does not.
    writeFileSync(join(dir, "VERSION"), "2.1.352\n");
    await vi.waitFor(() => expect(status()?.warning).toContain("says 2.1.352, the program says 2.1.360"));
    writeFileSync(join(dir, "VERSION"), "2.1.360 \n");
    await vi.waitFor(() => expect(status()).toEqual({ source: "shared", path: bin, version: "2.1.360" }));
    expect(heard.map((s) => s.version ?? "none")).toEqual(["none", "2.1.352", "2.1.360", "2.1.360", "2.1.360"]);
  });
});
