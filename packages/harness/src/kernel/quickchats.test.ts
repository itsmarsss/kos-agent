import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { messageKey } from "@kos/shared";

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
const { handleApiRequest } = await import("./server.js");
const { printOf } = await import("./sent.js");
const { heardMessage } = await import("../models/heard.js");
const { createPressHandler } = await import("./press.js");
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
  /** Two days go by. */
  const backdate = (id: string): void => void kernel.workspace.db.prepare("UPDATE conversations SET updated_at = updated_at - ? WHERE id = ?").run(2 * QUICK_CHAT_MS, id);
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
    backdate(id);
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

  it("is the owner's once they hand it work with /dispatch, press a button it sent, or ask its question again", async () => {
    const id = await quick();
    await kernel.runKernelCommand({ kind: "dispatch", target: "Pantry Count", task: "count the tins" }, kernel.ensureOrchestratorConversation().id, kernel.profile.ownerId, "dashboard", true);
    expect(chat(id).quick).toBe(false);

    const sent = await quick();
    const token = kernel.presses.register({ conversationId: sent, buttonId: "done", label: "Done" });
    const respond = { openForm: async () => undefined, working: async () => undefined, send: async () => undefined, followUp: async () => undefined };
    await createPressHandler({ kernel, channel: "discord" })({ buttonId: "", label: "Done", token, pressedBy: "1" }, respond);
    expect(chat(sent).quick).toBe(false);

    const again = await quick();
    await kernel.rewind(again, 0, { owner: true });
    expect(chat(again).quick).toBe(false);
  });

  it("is still KOS's after a guest's words, its day started over", async () => {
    const id = await quick();
    backdate(id);
    kernel.sweepQuickChats();
    await kernel.handleMessage("how many?", { sessionId: id, guest: { id: "g1", name: "Sam" } });
    expect(chat(id)).toMatchObject({ archived: false, quick: true });
    expect(kernel.sweepQuickChats()).toEqual([]);
    expect(later(id)).toEqual([id]);
  });

  it("is found the owner's by the sweep where its mark was not taken: words of theirs in it, or a name", async () => {
    const mark = (id: string): void => void kernel.workspace.db.prepare("UPDATE conversations SET quick = 1 WHERE id = ?").run(id);
    const written = await quick();
    await kernel.handleMessage("and the big ones?", { sessionId: written, owner: true });
    mark(written);
    expect(later(written)).toEqual([]);
    expect(chat(written).quick).toBe(false);

    const named = await quick();
    kernel.conversations.rename(named, "Jars");
    mark(named);
    expect(later(named)).toEqual([]);
  });

  it("is not taken up by a message KOS has already, only by a new one", async () => {
    const id = await quick();
    const send = async (mid: string) => (await handleApiRequest(kernel, { method: "POST", path: "/api/message", body: { sessionId: id, text: "How many lids?", mid } })).body as { repeat?: { standing: string } };
    kernel.sent.claim(messageKey("dashboard", "aaaaaaaa-0001"), { print: printOf("How many lids?"), chat: id });
    expect(later(id)).toEqual([id]);
    expect((await send("aaaaaaaa-0001")).repeat).toMatchObject({ standing: "waiting" });
    expect(chat(id)).toMatchObject({ quick: true, archived: true });
    expect((await send("bbbbbbbb-0002")).repeat).toBeUndefined();
    expect(chat(id)).toMatchObject({ quick: false, archived: false });
  });

  it("is found the owner's by words a turn heard, in the chat before that turn is over", async () => {
    const id = await quick();
    kernel.sessions.append(id, [heardMessage("m1", { text: "and the lids" })]);
    expect(later(id)).toEqual([]);
    expect(chat(id)).toMatchObject({ quick: false, archived: false });
  });

  it("stays KOS's when KOS archives it itself, to find and bring back", async () => {
    const id = await quick();
    await asks([["chats.archive", { id }]]);
    expect(chat(id)).toMatchObject({ archived: true, quick: true });
    expect((await list()).find((c) => c.id === id)).toMatchObject({ archived: true });
  });

  it("tells an open page that it was archived", async () => {
    const id = await quick();
    const heard: string[] = [];
    const stop = kernel.progress.subscribe((e) => void (e.kind === "archived" && heard.push(e.conversationId)));
    later(id);
    stop();
    expect(heard).toEqual([id]);
  });

  it("is listed after the live chats, the newest twenty of them; an older one is found by its title", async () => {
    const live = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Mine" }).id;
    const away = Array.from({ length: 23 }, (_, i) => {
      const { id } = kernel.conversations.create({ userId: kernel.profile.ownerId, title: i ? `Jar ${i}` : "Walnut Shelf", brief: "b".repeat(500), quick: true });
      kernel.workspace.db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(1000 + i, id);
      return id;
    });
    kernel.sweepQuickChats();
    const listed = JSON.parse((await asks([["chats.list", {}]]))[0]!) as Array<{ id?: string; brief?: string; archived?: true; note?: string }>;
    const at = listed.findIndex((c) => c.archived);
    expect(listed.findIndex((c) => c.id === live)).toBeLessThan(at);
    expect(listed.slice(at).map((c) => c.id ?? c.note)).toEqual([...away.slice(3).reverse(), "3 more archived; chats.search finds these by title and brief only"]);
    expect(listed[at]!.brief).toHaveLength(120);
    const read = vi.spyOn(kernel.sessions, "get");
    expect(JSON.parse((await asks([["chats.search", { query: "walnut" }]]))[0]!)).toMatchObject([{ id: away[0] }]);
    expect(read.mock.calls.map(([id]) => id)).not.toContain(away[0]);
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
    expect(chat(id).quick).toBe(true);
  });

  it.each(["approve", "deny"] as const)("is the owner's once they %s what it asks", async (answer) => {
    writeFileSync(join(kernel.workspace.root, "notes.md"), "old");
    const id = await quick(async (o) => (await o.tools.execute("files.rm", { path: "notes.md" }), "Removed."));
    const ask = kernel.approvals.pending().find((a) => a.conversationId === id)!;
    const decided = answer === "approve" ? await kernel.approve(ask.id, undefined, { surface: "dashboard" }) : await kernel.deny(ask.id, undefined, { surface: "dashboard" });
    expect(decided.ok).toBe(true);
    expect(chat(id).quick).toBe(false);
  });

  it("stays when the browser left a download with it", async () => {
    const id = await quick();
    const stagingPath = join(root, "staged");
    writeFileSync(stagingPath, "jars");
    (kernel as unknown as { placeDownload: (d: object) => void }).placeDownload({ guid: "g", url: "https://example.com/jars.csv", suggestedFilename: "jars.csv", stagingPath, conversationId: id });
    expect(later(id)).toEqual([]);
    expect(chat(id).quick).toBe(false);
  });

  it("is a chat of its own, out of the archive, once KOS gives it work that is not quick", async () => {
    const id = await quick();
    later(id);
    await asks([["chats.dispatch", { id, message: "Write the count down." }]]);
    await vi.waitFor(() => expect(kernel.busyConversations()).toEqual([]));
    expect(chat(id)).toMatchObject({ archived: false, quick: false });
  });

  it("does not hold back the others when one cannot be judged, nor archives one it could not put on the record", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const [bad, unsaid, good] = [await quick(), await quick(), await quick()];
    const heard: string[] = [];
    const stop = kernel.progress.subscribe((e) => void (e.kind === "archived" && heard.push(e.conversationId)));
    const { callsSince, record } = kernel.audit;
    vi.spyOn(kernel.audit, "callsSince").mockImplementation(function (this: typeof kernel.audit, id, since) {
      if (id === bad) throw new Error("the log is locked");
      return callsSince.call(kernel.audit, id, since);
    });
    vi.spyOn(kernel.audit, "record").mockImplementation((entry) => {
      if (entry.conversationId === unsaid) throw new Error("the disk is full");
      return record.call(kernel.audit, entry);
    });
    expect(later(good, 2 * QUICK_CHAT_MS)).toEqual([good]);
    stop();
    expect(heard).toEqual([good]);
    expect([bad, unsaid].map((id) => chat(id).archived)).toEqual([false, false]);
    expect(warned).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
    expect(later(good, 2 * QUICK_CHAT_MS).sort()).toEqual([bad, unsaid].sort());
  });

  it("stays while it works, or has work waiting", async () => {
    const id = await quick();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    sdk.plays.unshift({ when: CHILD, run: async () => (await gate, "Five.") });
    const running = kernel.dispatchTo(id, "again?", kernel.ensureOrchestratorConversation().id);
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
  const call = (tool: string, args: Record<string, unknown> = {}, rest: { result?: string; isError?: boolean; riskTier?: "safe" | "risky" } = {}): boolean =>
    leftSomething({ tool, args: JSON.stringify(args), result: "ok", isError: false, riskTier: "safe", ...rest }, (name) => name === "mcp.library.count_books");

  it("is something for whatever is not known to leave nothing", () => {
    const makers = ["artifacts.write", "files.write", "export.query", "cron.schedule", "calendar.add", "tasks.add", "blobs.create", "sites.create", "daemons.create", "builds.run", "systems.migrate", "discord.make", "skills.commit", "a.tool_added_later"];
    for (const tool of makers) expect(call(tool, { path: "a.md" }), tool).toBe(true);
    expect(call("shell.run", { command: "sort jars.txt > sorted.txt" }, { isError: true })).toBe(true);
    expect(call("python.run", {}, { result: '{"stdout":"4","files":["scratch/python/1/jars.png"]}' })).toBe(true);
    expect(call("browser.act", {}, { riskTier: "risky" })).toBe(true);
  });

  it("is nothing for a server's tool only where its server says it reads and the owner marked it Safe", () => {
    expect(call("mcp.library.count_books")).toBe(false);
    expect(call("mcp.library.count_books", {}, { riskTier: "risky" })).toBe(true);
    // Safe, and the server says nothing of it: it may run unasked and still have added a book.
    expect(call("mcp.library.add_book")).toBe(true);
  });

  it("is something for a message to anyone but the owner", () => {
    expect(call("notify", { text: "4", to: "owner" })).toBe(false);
    expect(call("notify", { text: "4", to: "discord:channel:1" }, { riskTier: "risky" })).toBe(true);
  });

  it("is nothing for a read, a sum, a look at a page, a message, or a write that failed", () => {
    for (const tool of ["files.read", "artifacts.list", "cron.list", "memory.recall", "http.fetch", "search.grep", "browser.visit", "browser.act", "notify", "chats.archive"]) expect(call(tool, { path: "a.md" }), tool).toBe(false);
    expect(call("shell.run", { command: "wc -l jars.txt" })).toBe(false);
    expect(call("sql", { sql: "SELECT count(*) FROM jars" })).toBe(false);
    expect(call("python.run", {}, { result: '{"stdout":"4"}' })).toBe(false);
    expect(call("files.write", { path: "a.md" }, { isError: true })).toBe(false);
  });
});
