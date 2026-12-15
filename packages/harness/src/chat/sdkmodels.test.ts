import type { ModelInfo } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";

import { modelList, SdkModels, type ListFn } from "./sdkmodels.js";

const rows: ModelInfo[] = [
  { value: "default", displayName: "Default (recommended)", description: "Large · for most work", supportsEffort: true, supportedEffortLevels: ["low", "high"] },
  { value: "large", displayName: "Large", description: "Large · for most work", supportsEffort: true, supportedEffortLevels: ["low", "high"] },
  { value: "small", displayName: "Small", description: "Small · quick" },
];

/** The engine played by the test: how often it was started, and whether it was ever sent a message. */
function engine(answer: () => Promise<ModelInfo[]>) {
  const seen = { starts: 0, closed: 0, sent: 0, cwd: "" };
  const run: ListFn = ({ prompt, options }) => {
    seen.starts += 1;
    seen.cwd = String(options.cwd);
    void (async () => {
      for await (const _ of prompt) seen.sent += 1;
    })();
    return { supportedModels: answer, close: () => void (seen.closed += 1) };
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
});
