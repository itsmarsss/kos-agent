import { describe, expect, it } from "vitest";

import { turnUsed, usageRows } from "./turnused.js";

const model = (name: string, inputTokens: number) => ({ model: name, inputTokens, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 });

describe("a turn's rows", () => {
  const sizes = (names: string[], of: string): (number | undefined)[] => usageRows(turnUsed(names.map((n, i) => model(n, i + 1)), 0, { model: of, tokens: 9 })).map((r) => r.contextTokens);

  it("put the newest message's size on its own model's, named with a date or without, and on none they cannot tell", () => {
    expect(sizes(["claude-opus-4-8", "claude-haiku-4-5"], "claude-haiku-4-5")).toEqual([undefined, 9]);
    expect(sizes(["claude-opus-4-8", "claude-haiku-4-5"], "claude-haiku-4-5-20251001")).toEqual([undefined, 9]);
    expect(sizes(["claude-opus-4-8", "claude-haiku-4-5"], "us.anthropic.claude-haiku-4-5-20251001-v1:0")).toEqual([undefined, 9]);
    expect(sizes(["claude-opus-4-8", "claude-haiku-4-5"], "claude-haiku-4-5@20251001")).toEqual([undefined, 9]);
    expect(sizes(["claude-opus-4-8"], "another-name")).toEqual([9]);
    expect(sizes(["claude-opus-4-8", "claude-haiku-4-5"], "another-name")).toEqual([undefined, undefined]);
  });

  it("lay the sub-agents' part on the last, never more than a row has", () => {
    expect(usageRows(turnUsed([model("a", 100), model("b", 30)], 50, undefined)).map((r) => r.agentTokens)).toEqual([20, 30]);
  });
});
