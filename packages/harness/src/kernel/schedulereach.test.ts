import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SdkChatOptions } from "../chat/sdkchat.js";
import type { AccountView } from "../connections/types.js";
import type { GenerateRequest, ModelResponse } from "../models/types.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import type { McpStatus } from "../tools/mcp.js";

const sdk = vi.hoisted(() => ({ run: undefined as ((options: SdkChatOptions) => Promise<void>) | undefined }));
vi.mock("../chat/sdkchat.js", async (original) => ({
  ...(await original<typeof import("../chat/sdkchat.js")>()),
  runSdkChat: async (options: SdkChatOptions) => {
    await sdk.run!(options);
    return { text: "Done.", calls: [], usage: { inputTokens: 0, outputTokens: 0 }, models: [], costUSD: 0, stopped: false };
  },
}));

const { Kernel } = await import("./kernel.js");
const { SDK_PROVIDER } = await import("../chat/sdkname.js");
const { shapeOf } = await import("../cron/store.js");
const { BEHAVIOUR_KEY } = await import("./behaviour.js");
const { ROOT_TABLES_NOTE } = await import("./reach.js");
const { primarySessionId } = await import("./session.js");

const usage = { inputTokens: 0, outputTokens: 0 };
const TABLES = ["sql", "systems.migrate", "export.query"];
const NOTE = "## Not this run's to read";

/** What a schedule's run is offered and told as it starts, and a call of one to a server still starting. */
describe.each(["api", "sdk"] as const)("a schedule's run, on the %s engine", (engine) => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;
  let asked: { tools: string[]; prompt: string }[];
  /** The calls the model makes first, and what came back. */
  let calls: { name: string; input: Record<string, unknown> }[];
  let results: string[];

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-schedulereach-"));
    asked = [];
    calls = [];
    results = [];
    sdk.run = async ({ tools, prompt }) => {
      asked.push({ tools: tools.defs().map((d) => d.name), prompt });
      for (const c of calls) results.push((await tools.execute(c.name, c.input)).content);
    };
    const inference = {
      async generate(_task: unknown, req: GenerateRequest): Promise<ModelResponse> {
        const last = req.messages.at(-1)!.content;
        for (const b of last) if (b.type === "tool_result") results.push(b.content);
        if (!last.some((b) => b.type === "tool_result")) {
          asked.push({ tools: (req.tools ?? []).map((t) => t.name), prompt: last.map((b) => (b.type === "text" ? b.text : "")).join("\n") });
          if (calls.length) return { content: calls.map((c, i) => ({ type: "tool_use" as const, id: `t${i}`, ...c })), stopReason: "tool_use", usage, model: "stub" };
        }
        return { content: [{ type: "text", text: "Done." }], stopReason: "end_turn", usage, model: "stub" };
      },
    };
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference, chrome: { exists: () => false }, connections: { dir: join(root, "connections"), install: async () => undefined } });
    kernel.settings.set(BEHAVIOUR_KEY, { engine });
    kernel.standUpProject({ name: "Bakery", type: "project" });
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  const job = (over: object = {}) => kernel.crons.create({ name: "digest", schedule: "0 3 * * *", type: "self_prompt", prompt: "how is the bakery", enabled: true, ...over });
  it("is owed for a usage limit until a call on the account goes through, no other provider's", () => {
    const made = job();
    const { id } = made;
    kernel.crons.setOwed(id, { slot: Date.now(), limit: { notBefore: 0, shape: shapeOf(made) } });
    kernel.startCron();
    const call = (provider: string): void => kernel.spend.record({ conversationId: null, task: "reasoning", provider, model: "m", inputTokens: 1, outputTokens: 1 });
    call("elsewhere");
    expect(kernel.crons.owed(id)!.limit.until).toBeUndefined();
    call(SDK_PROVIDER);
    expect(kernel.crons.owed(id)!.limit.until).toBeTypeOf("number");
  });

  it("is owed no longer once a run makes its first call, which a restart then does not make again", async () => {
    const made = job();
    kernel.crons.setOwed(made.id, { slot: Date.now(), limit: { until: Date.now() + 3_600_000, notBefore: 0, shape: shapeOf(made) } });
    kernel.startCron();
    await kernel.fireCron(made.id);
    expect(kernel.crons.owed(made.id)).toBeDefined();
    calls = [{ name: "files.list", input: {} }];
    await kernel.fireCron(made.id);
    expect(kernel.crons.owed(made.id)).toBeUndefined();
  });

  const run = async (over: object = {}) => {
    const made = job(over);
    await kernel.fireCron(made.id);
    return { id: made.id, ...asked.at(-1)! };
  };

  it("offers one of no project no tables, and says at its start whose they are", async () => {
    const { tools, prompt } = await run();
    expect(tools).toContain("chats.handoff");
    for (const tool of TABLES) expect(tools).not.toContain(tool);
    expect(prompt).toContain(NOTE);
    expect(prompt).toContain("bakery_... @project:bakery");
  });

  it("offers a project's its own tables, and says nothing of them", async () => {
    const { tools, prompt } = await run({ projectSlug: "bakery" });
    for (const tool of TABLES) expect(tools).toContain(tool);
    expect(prompt).not.toContain(NOTE);
  });

  it("names the active projects of its note, and counts the others", async () => {
    kernel.standUpProject({ name: "Attic", type: "project" });
    kernel.manifest.setStatus("attic", "archived");
    const { prompt } = await run();
    expect(prompt).toContain("- and 1 more project, each the same way");
    expect(prompt).not.toContain("@project:attic");
  });

  it("says nothing of tables to one whose scope has none", async () => {
    const { tools, prompt } = await run({ toolAllow: ["memory"] });
    expect(tools).not.toContain("sql");
    expect(prompt).not.toContain(NOTE);
  });

  it("offers the Main chat no tables, and says who has them", async () => {
    await kernel.handleMessage("hello", { sessionId: primarySessionId(kernel.profile.ownerId), userId: kernel.profile.ownerId, owner: true });
    const { tools, prompt } = asked.at(-1)!;
    expect(tools).toContain("chats.handoff");
    for (const tool of TABLES) expect(tools).not.toContain(tool);
    expect(prompt).toContain(ROOT_TABLES_NOTE);
    expect(prompt).not.toContain(NOTE);
  });

  it("offers KOS's log in Maintenance alone, to a run and to a chat", async () => {
    expect((await run()).tools).not.toContain("kos.log");
    expect((await run({ projectSlug: "bakery" })).tools).not.toContain("kos.log");
    expect((await run({ projectSlug: "maintenance" })).tools).toContain("kos.log");
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Mine" }).id;
    await kernel.handleMessage("hello", { sessionId: chat, userId: kernel.profile.ownerId, owner: true });
    expect(asked.at(-1)!.tools).not.toContain("kos.log");
    // It may make a project, and build it in that turn.
    expect(asked.at(-1)!.tools).toContain("sql");
  });

  it("waits for an account's server that is starting, and reads once", async () => {
    const account: AccountView = {
      id: "acc_00000000bb", provider: "microsoft", kind: "work", address: "me@school.edu", label: "School", color: "green", capabilities: { mail: true, calendar: true, files: true },
      primary: true, status: "connected", scopes: [], server: { connected: false }, jail: "kos", createdAt: "2026-12-08T00:00:00.000Z", connectedAt: "2026-12-08T00:00:00.000Z",
    };
    vi.spyOn(kernel.connections, "list").mockImplementation(() => [account]);
    vi.spyOn(kernel.connections, "resolve").mockReturnValue(account as never);
    vi.spyOn(kernel.connections, "providerOf").mockReturnValue({ signedOut: () => false, present: (t: string) => t, reads: { mailSearch: (call: (tool: string, args: object) => Promise<string>) => call("list", {}) } } as never);
    const mcp = (kernel as unknown as { mcp: { status: () => McpStatus; up: (name: string) => Promise<void>; call: () => Promise<string> } }).mcp;
    let come = (): void => undefined;
    const up = vi.spyOn(mcp, "up").mockReturnValue(new Promise<void>((r) => (come = r)));
    const read = vi.spyOn(mcp, "call").mockResolvedValue("two letters");
    calls = [{ name: "connections.mail_search", input: { query: "a" } }];
    const made = job();
    const over = kernel.fireCron(made.id);
    await vi.waitFor(() => expect(up).toHaveBeenCalled());
    expect(read).not.toHaveBeenCalled();
    come();
    await over;
    expect(results).toEqual([expect.stringContaining("two letters")]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(kernel.runs.recent().find((r) => r.kind === "cron")?.status).toBe("ok");
  });
});
