import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { NotifyPayload } from "../tools/notify.js";

const sdk = vi.hoisted(() => ({ messages: [] as object[] }));

vi.mock("@anthropic-ai/claude-agent-sdk", async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  tool: (name: string) => ({ name }),
  createSdkMcpServer: () => ({}),
  query: ({ prompt }: { prompt: AsyncIterable<unknown> }) =>
    Object.assign(
      (async function* () {
        for await (const _ of prompt) void _;
        yield* sdk.messages;
      })(),
      { interrupt: async () => undefined },
    ),
}));

const { Kernel } = await import("./kernel.js");
const { SecretsRegistry } = await import("../secrets/secrets.js");
const { BEHAVIOUR_KEY } = await import("./behaviour.js");
const { USAGE_LIMIT_REASON } = await import("../ops/usagelimit.js");

const quiet: Inference = { generate: async () => ({ content: [{ type: "text", text: '{"facts":[]}' }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" }) };
const result = { type: "result", subtype: "success", is_error: false, result: "Done.", usage: { input_tokens: 0, output_tokens: 0 }, modelUsage: {}, total_cost_usd: 0 };

describe("a usage limit a turn meets", () => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;
  let told: NotifyPayload[];

  const boot = async (): Promise<void> => {
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: quiet, chrome: { exists: () => false }, profileOverrides: { timezone: "UTC" }, dashboardUrl: "https://kos.example", notify: async (p) => void told.push(p) });
    kernel.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
  };
  const turn = async (...messages: object[]): Promise<void> => {
    sdk.messages = messages;
    await kernel.handleMessage("go", { owner: true }).catch(() => undefined);
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-usagelimit-"));
    told = [];
    await boot();
  });
  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("is told to the owner once, kept over a restart, and holds what is scheduled until a call goes through", async () => {
    const reached = { type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt: Math.floor(Date.now() / 1000) + 3_600 } };
    await turn(reached, result);
    await turn(reached, result);
    expect(told).toEqual([
      {
        text: "Usage limit reached",
        literal: true,
        target: { kind: "owner" },
        card: { color: 0xda373c, fields: [{ name: "Limit", value: "5-hour", inline: true }, { name: "Resets", value: expect.any(String), inline: true }, { name: "Schedules", value: "Waiting", inline: true }] },
        buttons: [{ label: "Open Usage", url: "https://kos.example/#/usage" }],
      },
    ]);
    kernel.close();
    await boot();
    expect(kernel.limits.holds()).toBe(USAGE_LIMIT_REASON);
    await turn({ type: "rate_limit_event", rate_limit_info: { status: "allowed", rateLimitType: "five_hour" } }, result);
    expect(kernel.limits.holds()).toBeNull();
    expect(told.slice(1)).toMatchObject([{ text: "Usage limit over", silent: true }]);
  });
});
