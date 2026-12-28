import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { SdkChatOptions, SdkChatResult } from "../chat/sdkchat.js";
import type { ModelResponse } from "../models/types.js";

const sdk = vi.hoisted(() => ({ run: undefined as ((o: SdkChatOptions) => Promise<SdkChatResult>) | undefined }));

vi.mock("../chat/sdkchat.js", async (actual) => ({
  ...(await actual<typeof import("../chat/sdkchat.js")>()),
  runSdkChat: (o: SdkChatOptions) => sdk.run!(o),
}));

const { Kernel } = await import("../kernel/kernel.js");
const { SecretsRegistry } = await import("../secrets/secrets.js");
const { BEHAVIOUR_KEY } = await import("../kernel/behaviour.js");
const { createDashboardServer, handleApiRequest } = await import("../kernel/server.js");

/** The calls one turn makes, on whichever engine. */
const CALLS: { name: string; input: Record<string, unknown> }[] = [
  { name: "files.write", input: { path: "notes/plan.md", content: "the turn's plan" } },
  { name: "files.edit", input: { path: "notes/keep.md", find: "owner", replace: "KOS" } },
  { name: "memory.remember", input: { key: "coffee_order", value: "oat latte", kind: "preference" } },
  { name: "cron.schedule", input: { name: "nag", schedule: "0 9 * * *", type: "self_prompt", prompt: "nag the owner" } },
  { name: "notify", input: { text: "done", to: "owner" } },
];

const used = (n: number): ModelResponse => ({
  content: [{ type: "tool_use", id: `u${n}`, name: CALLS[n]!.name, input: CALLS[n]!.input }],
  stopReason: "tool_use",
  usage: { inputTokens: 0, outputTokens: 0 },
  model: "stub",
});

function scripted(): Inference {
  const queue: ModelResponse[] = CALLS.map((_, n) => used(n));
  return {
    async generate(): Promise<ModelResponse> {
      return queue.shift() ?? { content: [{ type: "text", text: "All done." }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
    },
  };
}

describe.each(["api", "sdk"] as const)("undoing a turn on the %s engine", (engine) => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;
  let server: Server | undefined;

  afterEach(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise((r) => server!.close(r));
      server = undefined;
    }
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  const boot = async (): Promise<string> => {
    root = mkdtempSync(join(tmpdir(), "kos-undo-e2e-"));
    kernel = await Kernel.boot({ rootDir: join(root, "ws"), secrets: new SecretsRegistry(), inference: scripted(), notify: async () => undefined, chrome: { exists: () => false }, undoFree: () => 100 * 1024 ** 3 });
    kernel.settings.set(BEHAVIOUR_KEY, { engine });
    sdk.run = async (o) => {
      for (const c of CALLS) await o.tools.execute(c.name, c.input);
      return { text: "All done.", calls: [], usage: { inputTokens: 0, outputTokens: 0 }, models: [], costUSD: 0, stopped: false };
    };
    const ws = kernel.workspace.root;
    mkdirSync(join(ws, "notes"), { recursive: true });
    writeFileSync(join(ws, "notes/keep.md"), "written by the owner");
    return kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Plans" }).id;
  };

  it("puts back every change the turn made and lists what it sent", async () => {
    const chat = await boot();
    const ws = kernel.workspace.root;
    await kernel.handleChannelTurn({ text: "plan my week", userId: kernel.profile.ownerId, channel: "dashboard", conversationId: chat });

    expect(readFileSync(join(ws, "notes/keep.md"), "utf8")).toBe("written by the KOS");
    expect(kernel.crons.list().map((j) => j.name)).toContain("nag");

    const [turn] = kernel.undo.turns(chat);
    expect(turn).toMatchObject({ outside: 1, undone: false });
    const sheet = kernel.undo.sheet(turn!.turn)!;
    expect(sheet.items.filter((i) => i.state === "outside").map((i) => i.tool)).toEqual(["notify"]);
    expect(sheet.items.filter((i) => i.state !== "outside").every((i) => i.state === "ready")).toBe(true);
    expect(new Set(sheet.items.map((i) => i.kind))).toEqual(new Set(["file", "memory", "schedule", "outside"]));
    expect(sheet.items.find((i) => i.kind === "schedule")?.label).toBe("Schedule “nag”");

    const out = kernel.undo.apply({ turn: turn!.turn }, kernel.profile.ownerId);
    expect(out.left).toEqual([]);
    expect(existsSync(join(ws, "notes/plan.md"))).toBe(false);
    expect(readFileSync(join(ws, "notes/keep.md"), "utf8")).toBe("written by the owner");
    expect(kernel.crons.list().map((j) => j.name)).not.toContain("nag");
    expect(kernel.workspace.db.prepare(`SELECT count(*) AS n FROM memory_claims WHERE key = 'coffee_order'`).get()).toEqual({ n: 0 });
    // The owner's undo is on the record.
    expect(kernel.audit.recent(5).some((r) => r.tool === "undo.turn")).toBe(true);
  });

  it("is the owner's from the dashboard alone: the sheet and the undo need this boot's write key", async () => {
    const chat = await boot();
    await kernel.handleChannelTurn({ text: "plan my week", userId: kernel.profile.ownerId, channel: "dashboard", conversationId: chat });
    const ui = join(root, "ui");
    mkdirSync(ui, { recursive: true });
    writeFileSync(join(ui, "index.html"), "<html><head></head><body></body></html>");
    server = createDashboardServer(kernel, { staticDir: ui });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const key = /<meta name="kos-write" content="([^"]+)">/.exec(await (await fetch(`${base}/`)).text())![1]!;
    const post = (path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> =>
      fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

    const turns = (await (await fetch(`${base}/api/undo/turns?conversationId=${chat}`)).json()) as { turns: { turn: string }[] };
    const turn = turns.turns[0]!.turn;
    expect((await post("/api/undo/sheet", { turn })).status).toBe(403);
    expect((await post("/api/undo/apply", { turn })).status).toBe(403);
    expect(existsSync(join(kernel.workspace.root, "notes/plan.md"))).toBe(true);

    const sheet = await post("/api/undo/sheet", { turn }, { "x-kos-write": key });
    expect(sheet.status).toBe(200);
    const applied = (await (await post("/api/undo/apply", { turn }, { "x-kos-write": key })).json()) as { undone: number[] };
    expect(applied.undone.length).toBeGreaterThan(0);
    expect(existsSync(join(kernel.workspace.root, "notes/plan.md"))).toBe(false);

    // And the chat can go back to before the turn without asking anything again.
    const cut = await post("/api/conversations/rewind", { sessionId: chat, index: 0, cut: true }, { "x-kos-write": key });
    expect(cut.status).toBe(200);
    expect(kernel.sessions.get(chat)).toEqual([]);
  });

  it("puts nothing back while the chat it is to take back cannot go", async () => {
    const chat = await boot();
    await kernel.handleChannelTurn({ text: "plan my week", userId: kernel.profile.ownerId, channel: "dashboard", conversationId: chat });
    const turn = kernel.undo.turns(chat)[0]!.turn;
    const waiting = kernel.pending.add(chat, "and then", []);
    const apply = (seen: object = {}): ReturnType<typeof handleApiRequest> => handleApiRequest(kernel, { method: "POST", path: "/api/undo/apply", body: { turn, cut: { index: 0, ...seen } } });
    expect(await apply()).toMatchObject({ status: 409, body: { error: "A message is waiting in this chat: let it run or drop it, then try again." } });
    expect(existsSync(join(kernel.workspace.root, "notes/plan.md"))).toBe(true);
    kernel.pending.remove(waiting);
    expect(await apply({ at: 1 })).toMatchObject({ status: 409, body: { error: expect.stringContaining("that message has moved") } });
    expect(existsSync(join(kernel.workspace.root, "notes/plan.md"))).toBe(true);
    expect(await apply({ at: kernel.sessions.get(chat)[0]!.at })).toMatchObject({ status: 200 });
    expect(existsSync(join(kernel.workspace.root, "notes/plan.md"))).toBe(false);
  });

  it("is no tool a chat can call", async () => {
    await boot();
    expect(kernel.registry.defs().some((t) => t.name.startsWith("undo"))).toBe(false);
  });
});
