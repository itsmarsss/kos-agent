import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SdkChatOptions, SdkChatResult } from "../chat/sdkchat.js";

/** The SDK played by the test: each chat's turn is answered by the play its system prompt names. */
const sdk = vi.hoisted(() => ({ plays: [] as Array<{ when: string; run: (o: SdkChatOptions) => Promise<string> }> }));

vi.mock("../chat/sdkchat.js", async (actual) => ({
  ...(await actual<typeof import("../chat/sdkchat.js")>()),
  runSdkChat: async (o: SdkChatOptions): Promise<SdkChatResult> => {
    const text = (await sdk.plays.find((p) => o.system.includes(p.when))?.run(o)) ?? "ok";
    return { text, calls: [], usage: { inputTokens: 0, outputTokens: 0 }, models: [], costUSD: 0, stopped: false };
  },
}));

const { Kernel } = await import("./kernel.js");
const { SecretsRegistry } = await import("../secrets/secrets.js");
const { BEHAVIOUR_KEY } = await import("./behaviour.js");
const { QUICK_CHAT_MS, leftSomething } = await import("./quickchats.js");

const CHILD = "You count what is in the pantry.";

describe("a chat KOS makes for a quick question", () => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;

  const boot = async (): Promise<InstanceType<typeof Kernel>> => {
    const k = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry({}), chrome: { exists: () => false } });
    k.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
    return k;
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-quick-"));
    sdk.plays = [];
    kernel = await boot();
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  /** One turn of the root's, or of a project's own chat, that makes these calls; their results. */
  const asks = async (calls: Array<[string, Record<string, unknown>]>, project?: string): Promise<string[]> => {
    const got: string[] = [];
    sdk.plays.unshift({
      when: project ? `orchestrator for the project` : "root router",
      run: async (o) => {
        for (const [tool, input] of calls) got.push((await o.tools.execute(tool, input)).content);
        return "Done.";
      },
    });
    await (project ? kernel.handleProjectTurn(project, "ask", { owner: true }) : kernel.handleOrchestratorTurn("ask", { owner: true }));
    sdk.plays.shift();
    return got;
  };
  /** A quick chat, its turn over: what `run` did in it, and its id. */
  const quick = async (run: (o: SdkChatOptions) => Promise<string> = async () => "Four.", input: Record<string, unknown> = { quick: true }, project?: string): Promise<string> => {
    sdk.plays.push({ when: CHILD, run });
    const [made] = await asks([["chats.create", { title: "Pantry Count", brief: CHILD, task: "How many jars are there?", ...input }]], project);
    const { id } = JSON.parse(made!) as { id: string };
    await vi.waitFor(() => expect(kernel.busyConversations()).toEqual([]));
    return id;
  };
  const chat = (id: string) => kernel.conversations.get(id)!;
  const later = (id: string, ms = QUICK_CHAT_MS): string[] => kernel.sweepQuickChats(chat(id).updatedAt + ms);
  const list = async (project?: string): Promise<Array<{ id: string; archived?: true }>> => JSON.parse((await asks([["chats.list", {}]], project))[0]!) as Array<{ id: string; archived?: true }>;

  it("is archived a day after its last answer, not before, with everything in it, and on the record", async () => {
    const id = await quick();
    const { updatedAt } = chat(id);
    const said = kernel.sessions.get(id);
    expect(later(id, QUICK_CHAT_MS - 1)).toEqual([]);
    expect(later(id)).toEqual([id]);
    expect(chat(id)).toMatchObject({ archived: true, updatedAt });
    expect(kernel.sessions.get(id)).toEqual(said);
    expect(kernel.audit.recent(1)[0]).toMatchObject({ tool: "chats.archive", approvedBy: "kos", conversationId: id });
    expect(later(id)).toEqual([]);
  });

  it("is still archived after a restart", async () => {
    const id = await quick();
    kernel.close();
    kernel = await boot();
    expect(later(id)).toEqual([id]);
  });

  it("is found and brought back by the next question on the same thing, whose answer starts the day over", async () => {
    const id = await quick();
    // Two days go by.
    kernel.workspace.db.prepare("UPDATE conversations SET updated_at = updated_at - ? WHERE id = ?").run(2 * QUICK_CHAT_MS, id);
    expect(kernel.sweepQuickChats()).toEqual([id]);
    expect((await list()).find((c) => c.id === id)).toMatchObject({ archived: true });
    expect(JSON.parse((await asks([["chats.search", { query: "pantry" }]]))[0]!)).toMatchObject([{ id }]);

    const [again] = await asks([["chats.dispatch", { id, message: "And now?", quick: true }]]);
    expect(JSON.parse(again!).reply).toContain("Four.");
    expect(chat(id).archived).toBe(false);
    expect((await list()).find((c) => c.id === id)!.archived).toBeUndefined();
    expect(kernel.sweepQuickChats()).toEqual([]);
    expect(later(id)).toEqual([id]);
  });

  it("works the same for a project's orchestrator, in its own project alone", async () => {
    const { slug } = kernel.manifest.createProject({ name: "Pantry", type: "tracker" });
    const id = await quick(undefined, undefined, slug);
    expect(chat(id).projectSlug).toBe(slug);
    expect(later(id)).toEqual([id]);
    expect((await list(slug)).find((c) => c.id === id)).toMatchObject({ archived: true });
    const { slug: other } = kernel.manifest.createProject({ name: "Garden", type: "tracker" });
    expect((await list(other)).find((c) => c.id === id)).toBeUndefined();
  });

  it("is only one made with quick: true: not other work, the owner's own chat, or a chat from before", async () => {
    const work = await quick(undefined, {});
    const own = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Mine" }).id;
    expect(kernel.sweepQuickChats(Date.now() + 9 * QUICK_CHAT_MS)).toEqual([]);
    expect([work, own].map((id) => chat(id).archived)).toEqual([false, false]);
  });

  it("is the owner's once they write in it, archived or not", async () => {
    const id = await quick();
    await kernel.handleMessage("and the big ones?", { sessionId: id, owner: true });
    expect(later(id)).toEqual([]);

    const away = await quick();
    later(away);
    await kernel.handleMessage("and the big ones?", { sessionId: away, owner: true });
    expect(chat(away).archived).toBe(false);
    expect(later(away)).toEqual([]);
  });

  it.each<[string, (id: string) => void]>([
    ["renamed", (id) => kernel.conversations.rename(id, "Jars")],
    ["given instructions or a tool scope", (id) => kernel.conversations.configure(id, { brief: "Count jars and tins." })],
    ["given a model", (id) => kernel.setChatModel(id, undefined)],
    ["opened on a surface to talk in", (id) => kernel.conversations.setActive("discord", kernel.profile.ownerId, id)],
    ["taken out of the archive", (id) => (later(id), kernel.conversations.setArchived(id, false))],
  ])("is the owner's once %s", async (_how, take) => {
    const id = await quick();
    take(id);
    expect(later(id)).toEqual([]);
    expect(chat(id).archived).toBe(false);
  });

  it("stays in the archive, out of KOS's list, where the owner archived it themselves", async () => {
    const id = await quick();
    kernel.conversations.setArchived(id, true);
    expect((await list()).find((c) => c.id === id)).toBeUndefined();
  });

  it("stays while an ask in it is open", async () => {
    writeFileSync(join(kernel.workspace.root, "notes.md"), "old");
    const id = await quick(async (o) => (await o.tools.execute("files.rm", { path: "notes.md" }), "Removed."));
    expect(kernel.approvals.pending().some((a) => a.conversationId === id)).toBe(true);
    expect(later(id)).toEqual([]);
  });

  it("stays while it works, or has work waiting", async () => {
    const id = await quick();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    sdk.plays.unshift({ when: CHILD, run: async () => (await gate, "Five.") });
    const running = kernel.dispatchTo(id, "again?");
    await vi.waitFor(() => expect(kernel.busyConversations()).toContain(id));
    expect(later(id)).toEqual([]);
    release();
    await running;
    const waiting = kernel.pending.add(id, "one more");
    expect(later(id)).toEqual([]);
    kernel.pending.remove(waiting);
    expect(later(id)).toEqual([id]);
  });

  it("stays when it made a file, and is not asked about again", async () => {
    const id = await quick(async (o) => (await o.tools.execute("files.write", { path: "jars.md", content: "4" }), "Written."));
    expect(later(id)).toEqual([]);
    expect(chat(id).quick).toBe(false);
  });

  it("is kept for the owner when a brief is handed to it", async () => {
    const id = await quick();
    later(id);
    await kernel.handoff({ to: id, brief: "The jars are on the top shelf.", by: "owner" });
    await vi.waitFor(() => expect(kernel.busyConversations()).toEqual([]));
    expect(chat(id)).toMatchObject({ archived: false, quick: false });
  });
});

describe("what a call leaves behind", () => {
  const call = (tool: string, args: Record<string, unknown> = {}, rest: { result?: string; isError?: boolean } = {}): boolean =>
    leftSomething({ tool, args: JSON.stringify(args), result: "ok", isError: false, ...rest });

  it("is something for an artifact, a file, a schedule, a blob, a site, a daemon and a build", () => {
    for (const tool of ["artifacts.write", "files.write", "cron.schedule", "blobs.create", "sites.create", "daemons.create", "builds.run"]) expect(call(tool, { path: "a.md" }), tool).toBe(true);
    expect(call("shell.run", { command: "sort jars.txt > sorted.txt" }, { isError: true })).toBe(true);
    expect(call("python.run", {}, { result: '{"stdout":"4","files":["scratch/python/1/jars.png"]}' })).toBe(true);
  });

  it("is nothing for a read, a sum, a server's tool, or a call that failed", () => {
    for (const tool of ["files.read", "artifacts.list", "cron.list", "library.count_books", "memory.recall", "http.fetch"]) expect(call(tool, { path: "a.md" }), tool).toBe(false);
    expect(call("shell.run", { command: "wc -l jars.txt" })).toBe(false);
    expect(call("python.run", {}, { result: '{"stdout":"4"}' })).toBe(false);
    expect(call("files.write", { path: "a.md" }, { isError: true })).toBe(false);
  });
});
