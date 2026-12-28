import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { ToolExecution } from "../agent/registry.js";
import type { ModelMessage } from "../models/types.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Kernel } from "./kernel.js";
import { conversationEvents, LOST_RUN } from "./transcript.js";

const usage = { inputTokens: 0, outputTokens: 0 };
const quiet: Inference = { generate: async () => ({ content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage, model: "stub" }) };

interface Inside {
  guardedTools(opts: { conversationId: string; waitForApproval: false; attended: false }): { execute(tool: string, input: Record<string, unknown>): Promise<ToolExecution> };
}

/** The steps of a run nobody attended, whose asks are decided after it: told by each ask's own record, never by whether the chat was carried on. */
describe("the steps a run left as asks", () => {
  let root: string;
  let kernel: Kernel;
  let chat: string;
  let finish: (() => void) | undefined;

  const boot = async (): Promise<void> => {
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: quiet, chrome: { exists: () => false } });
    const risky = { floor: "risky" as const };
    kernel.registry.register({ name: "send", description: "s", inputSchema: { type: "object" } }, () => "sent", risky);
    kernel.registry.register({ name: "slow", description: "s", inputSchema: { type: "object" } }, () => new Promise<string>((r) => (finish = () => r("sent slowly"))), risky);
  };
  beforeEach(async () => {
    finish = undefined;
    root = mkdtempSync(join(tmpdir(), "kos-askedsteps-"));
    await boot();
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Post" }).id;
  });
  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  /** A run that asks for each, as it is kept. */
  const run = async (...tools: string[]): Promise<number[]> => {
    const guarded = (kernel as unknown as Inside).guardedTools({ conversationId: chat, waitForApproval: false, attended: false });
    const messages: ModelMessage[] = [{ role: "user", content: [{ type: "text", text: "post" }] }];
    const ids: number[] = [];
    for (const [i, name] of tools.entries()) {
      const { content, isError, fate, pendingId } = await guarded.execute(name, { n: i });
      expect(fate).toBe("asked");
      ids.push(pendingId!);
      messages.push({ role: "assistant", content: [{ type: "tool_use", id: `t${i}`, name, input: { n: i } }] }, { role: "user", content: [{ type: "tool_result", toolUseId: `t${i}`, content, isError, fate: fate!, pendingId: pendingId! }] });
    }
    kernel.sessions.record(chat, messages);
    return ids;
  };
  const told = (): unknown[] => kernel.withAsks(chat, conversationEvents(kernel.sessions.get(chat))).flatMap((e) => (e.kind === "tool" ? [[e.outcome, e.isError ?? false, e.outcome ? e.result : undefined]] : []));
  const yes = (id: number) => kernel.approve(id, undefined, { surface: "dashboard" });

  it("says one that ran did, while the other still waits, and after a restart", async () => {
    const [first, second] = await run("send", "send");
    expect(told()).toEqual([[undefined, false, undefined], [undefined, false, undefined]]);
    const before = kernel.conversations.get(chat)!.updatedAt;
    await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(before));
    const moved: string[] = [];
    kernel.bus.on("chat:steps", ({ conversationId }) => void moved.push(conversationId));
    expect(await yes(first!)).toMatchObject({ ok: true, waiting: [second] });
    expect(told()).toEqual([["approved", false, "sent"], [undefined, false, undefined]]);
    // The chat moved, so whatever shows it reads it again.
    expect(moved).toEqual([chat]);
    expect(kernel.conversations.get(chat)!.updatedAt).toBeGreaterThan(before);
    kernel.close();
    await boot();
    expect(told()[0]).toEqual(["approved", false, "sent"]);
    // Another chat's ask, or another tool's, by the same number is not this one's.
    expect(kernel.withAsks("elsewhere", conversationEvents(kernel.sessions.get(chat))).some((e) => e.kind === "tool" && e.outcome)).toBe(false);
  });

  it("says no more than that it was asked while the approved call runs", async () => {
    const [first] = await run("slow", "send");
    const done = yes(first!);
    await vi.waitFor(() => expect(finish).toBeDefined());
    expect(told()[0]).toEqual([undefined, false, undefined]);
    finish!();
    await done;
    expect(told()[0]).toEqual(["approved", false, "sent slowly"]);
  });

  it("says one refused on its way to run did not, and one denied was", async () => {
    const [first, second] = await run("send", "send", "send");
    vi.spyOn(kernel.registry, "refusal").mockReturnValueOnce("not here" as never);
    await yes(first!);
    await kernel.deny(second!, undefined, { surface: "dashboard" });
    expect(told().map((t) => (t as unknown[])[0])).toEqual(["not run", "denied", undefined]);
  });

  it("says one KOS went down in may have run", async () => {
    const [first] = await run("slow", "send");
    void yes(first!);
    await vi.waitFor(() => expect(finish).toBeDefined());
    await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(kernel.approvals.get(first!)!.decidedAt!));
    kernel.close();
    finish = undefined;
    await boot();
    expect(told()).toEqual([["approved", true, LOST_RUN], [undefined, false, undefined]]);
  });

  it("keeps its end in a copy of the chat", async () => {
    const [first] = await run("send", "send");
    await kernel.deny(first!, undefined, { surface: "dashboard" });
    kernel.sessions.append(chat, [{ role: "assistant", content: [{ type: "text", text: "Asked." }] }]);
    const { conversationId: sessionId } = await kernel.rewind(chat, 0, { forkTitle: "Copy" });
    expect(sessionId).not.toBe(chat);
    expect(kernel.withAsks(sessionId, conversationEvents(kernel.sessions.get(sessionId))).flatMap((e) => (e.kind === "tool" ? [e.outcome] : []))).toEqual(["denied", undefined]);
  });
});
