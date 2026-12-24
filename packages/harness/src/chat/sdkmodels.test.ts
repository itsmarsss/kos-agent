import type { ModelInfo } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";

import { ENGINE_SIGNED_OUT } from "@kos/shared";

import { modelList, SdkModels, signedOut, type ListFn } from "./sdkmodels.js";

const rows: ModelInfo[] = [
  { value: "default", displayName: "Default (recommended)", description: "Large · for most work", supportsEffort: true, supportedEffortLevels: ["low", "high"] },
  { value: "large", displayName: "Large", description: "Large · for most work", supportsEffort: true, supportedEffortLevels: ["low", "high"] },
  { value: "small", displayName: "Small", description: "Small · quick" },
];

/** Who the engine says is signed in, as a subscription login reports it. */
const SIGNED_IN = { email: "owner@example.com", subscriptionType: "max", apiProvider: "firstParty" as const };

/** The engine played by the test: how often it was started, and whether it was ever sent a message. */
function engine(answer: () => Promise<ModelInfo[]>, account: Record<string, unknown> = SIGNED_IN) {
  const seen = { starts: 0, closed: 0, sent: 0, cwd: "" };
  const run: ListFn = ({ prompt, options }) => {
    seen.starts += 1;
    seen.cwd = String(options.cwd);
    void (async () => {
      for await (const _ of prompt) seen.sent += 1;
    })();
    return { initializationResult: async () => ({ models: await answer(), account }), close: () => void (seen.closed += 1) };
  };
  return { run, seen };
}

describe("the chat engine's models", () => {
  it("sets the engine's own default apart from what can be picked, each with its thinking levels", () => {
    expect(modelList(rows)).toEqual({
      standard: { value: "", label: "Default (recommended)", description: "Large · for most work", efforts: ["low", "high"] },
      models: [
        { value: "large", label: "Large", description: "Large · for most work", efforts: ["low", "high"] },
        { value: "small", label: "Small", description: "Small · quick" },
      ],
    });
  });

  it("asks the engine once while the list is fresh, never sending it a message, and closes it each time", async () => {
    let now = 0;
    const { run, seen } = engine(async () => rows);
    const models = new SdkModels(run, { HOME: "/tmp", USER: "owner" }, () => now);
    try {
      expect(models.peek()).toBeUndefined();
      const [a, b] = await Promise.all([models.list(), models.list()]);
      expect(a).toBe(b);
      await models.list();
      expect(seen.starts).toBe(1);
      expect(models.peek()?.models.map((m) => m.value)).toEqual(["large", "small"]);
      now += 31 * 60_000;
      await models.list();
      expect(seen.starts).toBe(2);
      expect(seen.closed).toBe(2);
      expect(seen.sent).toBe(0);
    } finally {
      models.close();
    }
  });

  it("answers a failed read with the last list, and says why when there is none", async () => {
    let now = 0;
    let fail = true;
    const { run } = engine(async () => {
      if (fail) throw new Error("not signed in");
      return rows;
    });
    const models = new SdkModels(run, { HOME: "/tmp", USER: "owner" }, () => now);
    try {
      await expect(models.list()).rejects.toThrow("not signed in");
      // Not asked again at once.
      fail = false;
      await expect(models.list()).rejects.toThrow("not signed in");
      now += 61_000;
      expect((await models.list()).models).toHaveLength(2);
      fail = true;
      now += 31 * 60_000;
      expect((await models.list()).models).toHaveLength(2);
    } finally {
      models.close();
    }
  });

  it("lists from the Claude Code KOS_CLAUDE_BIN names, told not to update itself", async () => {
    const started: Parameters<ListFn>[0]["options"][] = [];
    const run: ListFn = ({ options }) => {
      started.push(options);
      return { initializationResult: async () => ({ models: rows, account: SIGNED_IN }), close: () => undefined };
    };
    // Any absolute executable stands in: nothing is started here.
    const models = new SdkModels(run, { HOME: "/tmp", USER: "owner", KOS_CLAUDE_BIN: process.execPath });
    try {
      await models.list();
      expect(started[0]?.pathToClaudeCodeExecutable).toBe(process.execPath);
      expect(started[0]?.env).toMatchObject({ DISABLE_AUTOUPDATER: "1", DISABLE_UPDATES: "1" });
    } finally {
      models.close();
    }
  });

  it("says the engine is signed out when nobody is, rather than offering the list it gives then", async () => {
    // What the engine answers with an empty HOME: a generic list, and an account with no token.
    const { run } = engine(async () => rows, { tokenSource: "none", apiProvider: "firstParty" });
    const models = new SdkModels(run, { HOME: "/tmp/empty-home" });
    try {
      await expect(models.list()).rejects.toThrow(ENGINE_SIGNED_OUT);
      expect(models.peek()).toBeUndefined();
    } finally {
      models.close();
    }
    expect(signedOut(SIGNED_IN)).toBe(false);
    expect(signedOut({ apiKeySource: "ANTHROPIC_API_KEY", apiProvider: "firstParty" })).toBe(false);
    expect(signedOut({ apiProvider: "bedrock" })).toBe(false);
    expect(signedOut(undefined)).toBe(false);
  });

  it("backs off a read that cannot start, and stops one under way when the host closes", async () => {
    const now = 0;
    const { run, seen } = engine(() => new Promise<never>(() => undefined));
    // No home to sign in from: the read fails at once and is not tried again straight away.
    const homeless = new SdkModels(run, {}, () => now);
    await expect(homeless.list()).rejects.toThrow(/signed-in Claude Code/);
    await expect(homeless.list()).rejects.toThrow(/signed-in Claude Code/);
    expect(seen.starts).toBe(0);
    homeless.close();
    const models = new SdkModels(run, { HOME: "/tmp", USER: "owner" }, () => now);
    const reading = models.list();
    await Promise.resolve();
    models.close();
    await expect(reading).rejects.toThrow("closed");
    expect(seen.closed).toBe(1);
  });
});
