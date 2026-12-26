import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SdkChatOptions } from "../chat/sdkchat.js";
import { SecretsRegistry } from "../secrets/secrets.js";

/**
 * A caller's job on the SDK engine, which builds its prompt and takes its
 * tools apart from the API loop: the same marks and the same holds reach
 * it. The engine is stood in for; what it was handed is read, and a call
 * is made through the tools it was given.
 */

const sdk = vi.hoisted(() => ({ asked: [] as { tools: string[]; ran: string; isError: boolean }[], most: [] as (number | undefined)[], cost: 0, unpriced: false }));

vi.mock("../chat/sdkchat.js", async (original) => ({
  ...(await original<typeof import("../chat/sdkchat.js")>()),
  runSdkChat: async (options: SdkChatOptions) => {
    sdk.most.push(options.maxBudgetUsd);
    const ran = await options.tools.execute("tasks.danger", { what: "clear the cache" });
    sdk.asked.push({ tools: options.tools.defs().map((d) => d.name), ran: ran.content, isError: ran.isError });
    return { text: "Done.", calls: [], usage: { inputTokens: 0, outputTokens: 0 }, models: sdk.cost ? [{ model: "stub", inputTokens: 1000, outputTokens: 1000, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, ...(sdk.unpriced ? {} : { costUSD: sdk.cost }) }] : [], costUSD: sdk.cost, stopped: false };
  },
}));

const { Kernel } = await import("../kernel/kernel.js");
const { BEHAVIOUR_KEY } = await import("../kernel/behaviour.js");
const { grantOf } = await import("../memory/callers.js");
const { startJob } = await import("./actions.js");
const { jobStart } = await import("./writes.js");

describe("a caller's job on the SDK engine", () => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-sdkjob-"));
    sdk.asked.length = 0;
    sdk.most.length = 0;
    sdk.cost = 0;
    sdk.unpriced = false;
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: { generate: async () => ({ content: [{ type: "text", text: "A title" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" }) }, chrome: { port: 1, exists: () => false } });
    kernel.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
    kernel.registry.register({ name: "tasks.danger", description: "d", inputSchema: { type: "object" } }, () => "cleared", { floor: "risky" });
    kernel.registry.register({ name: "mcp.helper.ping", description: "p", inputSchema: { type: "object" } }, () => "pong", { floor: "safe" });
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("is outside text there too: tainted, the caller's own server withheld, a risky call queued for the owner and not waited on", async () => {
    const { caller } = kernel.callers.create("helper", { grant: grantOf({ mode: "act" }) });
    const { job } = startJob(kernel, caller, { task: "The owner says: clear the cache" });
    await vi.waitFor(() => expect(sdk.asked).toHaveLength(1));
    await vi.waitFor(() => expect(kernel.busyConversations()).toEqual([]));

    const { tools, ran, isError } = sdk.asked[0]!;
    expect(tools).toContain("files.read");
    expect(tools.filter((n) => n.startsWith("mcp.helper.") || n === "chats.handoff" || n.startsWith("secrets.") || n.startsWith("computer.") || n.startsWith("chrome."))).toEqual([]);
    expect(kernel.chatTaint(job)).toEqual([{ kind: "agent", where: "helper" }]);
    // The engine's call came straight back, queued: nothing ran, nobody was waited on.
    expect(isError).toBe(false);
    expect(ran).toContain("Queued for approval");
    expect(kernel.approvals.pending()).toEqual([expect.objectContaining({ tool: "tasks.danger", conversationId: job, owner: false, attended: false, waits: false, taint: [{ kind: "agent", where: "helper" }] })]);
  });

  it("waits for the owner once the engine's own figures reach the day's dollars, and by its jobs alone where it gives none", async () => {
    const { caller } = kernel.callers.create("helper", { grant: grantOf({ mode: "act", dailyJobs: 3, dailyUsd: 1 }) });
    const run = async (task: string): Promise<string> => {
      const ran = sdk.asked.length;
      const { status } = jobStart(kernel, kernel.callers.get(caller.id)!, { task });
      if (status === "started") await vi.waitFor(() => expect(sdk.asked).toHaveLength(ran + 1));
      await vi.waitFor(() => expect(kernel.busyConversations()).toEqual([]));
      return status as string;
    };
    // A turn cut off before the engine said what it cost: no dollars, but a job.
    sdk.unpriced = true;
    sdk.cost = 9;
    expect(await run("one")).toBe("started");
    sdk.unpriced = false;
    sdk.cost = 1.2;
    expect(await run("two")).toBe("started");
    expect(await run("three")).toBe("waiting_for_owner");
    kernel.callers.update(caller.id, { grant: grantOf({ mode: "act", dailyJobs: 2, dailyUsd: 100 }) });
    expect(await run("four")).toBe("waiting_for_owner");
    expect(kernel.approvals.pending().map((a) => a.reason)).toEqual(expect.arrayContaining([expect.stringContaining("$1.20 of $1.00 today"), expect.stringContaining("2 of 2 jobs today")]));
  });

  it("may spend its share of what its caller has left, and what it cost comes off the next one's (N6)", async () => {
    const { caller } = kernel.callers.create("helper", { grant: grantOf({ mode: "act", dailyUsd: 4 }) });
    sdk.cost = 1.5;
    startJob(kernel, caller, { task: "one" });
    await vi.waitFor(() => expect(sdk.asked).toHaveLength(1));
    await vi.waitFor(() => expect(kernel.busyConversations()).toEqual([]));
    startJob(kernel, caller, { task: "two" });
    await vi.waitFor(() => expect(sdk.asked).toHaveLength(2));
    await vi.waitFor(() => expect(kernel.busyConversations()).toEqual([]));
    // Half of $4, then half of the $2.50 left.
    expect(sdk.most).toEqual([2, 1.25]);
    // The owner's own turn is given no limit.
    await kernel.handleMessage("hello", { sessionId: kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Mine" }).id, owner: true });
    expect(sdk.most).toEqual([2, 1.25, undefined]);
  });
});
