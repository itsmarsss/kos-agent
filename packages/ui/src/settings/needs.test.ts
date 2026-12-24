import { describe, expect, it } from "vitest";

import type { ClaudeCodeStatus } from "@kos/shared";

import type { Status } from "../api.js";
import { needsYou } from "./needs.js";
import { UNKNOWN_HOST } from "./scope.js";

/** A host with nothing waiting, but for what it says of Claude Code. */
function needs(claudeCode?: ClaudeCodeStatus): ReturnType<typeof needsYou> {
  const status: Status = { halted: false, queueDepth: 0, crons: 0, pendingApprovals: 0, ...(claudeCode ? { claudeCode } : {}) };
  return needsYou({ accounts: [], vault: null, host: UNKNOWN_HOST, status, payload: { halted: false, envWritable: true, envPath: "/tmp/env" } });
}

describe("what needs the owner about Claude Code", () => {
  it("is nothing while it runs, the SDK's own copy or the host's", () => {
    expect(needs()).toEqual([]);
    expect(needs({ source: "bundled", version: "2.1.348" })).toEqual([]);
    expect(needs({ source: "shared", path: "/opt/claude-code/claude", version: "2.1.352" })).toEqual([]);
  });

  it("says the shared copy is unavailable, with the reason", () => {
    const [item] = needs({ source: "shared", path: "/opt/claude-code/claude", unavailable: "/opt/claude-code/claude is missing." });
    expect(item).toMatchObject({ id: "claude-code", title: "Claude Code is unavailable", detail: "/opt/claude-code/claude is missing." });
  });

  it("says a copy that runs with a warning wants a look", () => {
    const [item] = needs({ source: "shared", path: "/opt/claude-code/claude", version: "2.1.300", warning: "Claude Code 2.1.300 is older than 2.1.348." });
    expect(item).toMatchObject({ id: "claude-code", title: "Check the host's Claude Code", detail: "Claude Code 2.1.300 is older than 2.1.348." });
  });
});
