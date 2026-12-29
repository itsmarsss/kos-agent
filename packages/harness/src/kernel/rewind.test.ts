import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SdkChatOptions, SdkChatResult, SdkToolCall } from "../chat/sdkchat.js";
import type { GenerateRequest, ModelMessage, ModelResponse } from "../models/types.js";
import type { ApiResponse } from "./server.js";

/** Both engines played by the test: the SDK, and the loop's model. */
const sdk = vi.hoisted(() => ({ run: undefined as ((o: SdkChatOptions) => Promise<SdkChatResult>) | undefined }));
vi.mock("../chat/sdkchat.js", async (actual) => ({
  ...(await actual<typeof import("../chat/sdkchat.js")>()),
  runSdkChat: (o: SdkChatOptions) => sdk.run!(o),
}));

const { Kernel, orchestratorId } = await import("./kernel.js");
const { SecretsRegistry } = await import("../secrets/secrets.js");
const { BEHAVIOUR_KEY } = await import("./behaviour.js");
const { handleApiRequest } = await import("./server.js");

const usage = { inputTokens: 0, outputTokens: 0 };
const WORKING = "This chat is working: stop it or wait, then try again.";
const picture = { type: "image" as const, name: "cat.png", mediaType: "image/png", data: "aGk=" };
const says = (m: ModelMessage): string => m.content.map((b) => (b.type === "text" ? b.text : b.type)).join("+");

/** A chat cut, copied, cleared or folded into a summary while it is at work, and a message sent again with what it came with. */
describe.each(["api", "sdk"] as const)("a chat's history changed, on the %s engine", (engine) => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;
  let chat: string;
  /** What the engine was sent, a turn each: its words and its pictures. */
  let sent: { words: string; pictures: string[]; tools: string[] }[];
  /** Holds the turn whose words these are until let go; it takes a step first where the engine writes them as they land. */
  let hold: Map<string, Promise<void>>;
  /** What happens in the chat while a summary of it is being written. */
  let meanwhile: () => Promise<unknown> | void;

  /** One turn of either engine: said, held if the test says so, answered. */
  const turn = async (words: string, pictures: string[], tools: { name: string }[]): Promise<string> => {
    const n = sent.push({ words, pictures, tools: tools.map((t) => t.name).sort() });
    for (const [text, until] of hold) if (words.includes(text)) await until;
    return `answer ${n}`;
  };

  beforeEach(async () => {
    sent = [];
    hold = new Map();
    meanwhile = () => undefined;
    root = mkdtempSync(join(tmpdir(), "kos-rewind-"));
    const api = {
      async generate(_task: unknown, req: GenerateRequest): Promise<ModelResponse> {
        const last = req.messages.at(-1)!;
        if (req.system?.startsWith("Summarise this conversation")) {
          summarised = says(last);
          await meanwhile();
          return { content: [{ type: "text", text: "They grow herbs." }], stopReason: "end_turn", usage, model: "stub" };
        }
        if (last.content.some((b) => b.type === "text" && b.text === "run the risky one")) return { content: [{ type: "tool_use", id: "t1", name: "danger.run", input: {} }], stopReason: "tool_use", usage, model: "stub" };
        if (says(last).endsWith("wipe the lot")) {
          asking = (req.tools ?? []).map((t) => t.name).sort();
          return { content: [{ type: "tool_use", id: "t1", name: "memory.wipe", input: {} }], stopReason: "tool_use", usage, model: "stub" };
        }
        const text = await turn(says(last), last.content.flatMap((b) => (b.type === "image" ? [b.data] : [])), req.tools ?? []);
        return { content: [{ type: "text", text }], stopReason: "end_turn", usage, model: "stub" };
      },
    };
    sdk.run = async (o) => {
      const made: SdkToolCall[] = [{ id: `s${sent.length}`, name: "files.read", input: { path: "a.md" }, result: "read", isError: false }];
      for (const call of made) o.onCall?.(call);
      const text = await turn(o.prompt, (o.attachments ?? []).map((a) => a.data), o.tools.defs());
      return { text, calls: made, usage, models: [], costUSD: 0, stopped: false };
    };
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: api, chrome: { exists: () => false } });
    kernel.settings.set(BEHAVIOUR_KEY, { engine });
    kernel.registry.register({ name: "danger.run", description: "d", inputSchema: { type: "object" } }, () => "cleared", { floor: "risky" });
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Garden" }).id;
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  let summarised = "";
  /** The tools of the last turn that asked. */
  let asking: string[] = [];
  const command = (text: string): Promise<string> => kernel.runCommandIn(chat, kernel.profile.ownerId, text).then((r) => r!.reply);
  const SUMMARY = "[Earlier in this conversation]\n\nThey grow herbs.";
  const aside = (): string[] => kernel.sessions.earlier(chat).flatMap((e) => e.messages.map(says).filter((s) => !s.startsWith("tool_")));

  const say = (text: string, extra: object = {}): ReturnType<typeof kernel.handleMessage> => kernel.handleMessage(text, { sessionId: chat, userId: kernel.profile.ownerId, owner: true, ...extra });
  const spoken = (id = chat): string[] => kernel.sessions.get(id).map(says).filter((s) => !s.startsWith("tool_"));
  /** A turn begun and held at work; what lets it go. */
  const atWork = async (text: string): Promise<{ done: ReturnType<typeof say>; go: () => void }> => {
    let go = (): void => undefined;
    hold.set(text, new Promise((r) => (go = r)));
    const done = say(text);
    await vi.waitFor(() => expect(sent.at(-1)?.words).toContain(text));
    return { done, go };
  };

  it("is refused while the chat works, by every door, and the turn keeps what it stands on", async () => {
    await say("plant basil");
    const { done, go } = await atWork("and mint");
    const before = kernel.sessions.get(chat);
    for (const opts of [{}, { text: "plant dill" }, { cut: true }]) await expect(kernel.rewind(chat, 0, { owner: true, ...opts })).rejects.toThrow(WORKING);
    const typed = await kernel.handleChannelTurn({ text: "/retry", userId: kernel.profile.ownerId, channel: "discord", conversationId: chat });
    expect(typed.reply).toBe(WORKING);
    expect(kernel.sessions.get(chat)).toEqual(before);
    go();
    await done;
    expect(spoken()).toEqual(["plant basil", "answer 1", "and mint", "answer 2"]);
    await kernel.rewind(chat, 1, { owner: true, text: "and dill" });
    expect(spoken()).toEqual(["plant basil", "answer 1", "and dill", "answer 3"]);
  });

  it("lets one of two pressed at once through", async () => {
    await say("plant basil");
    const both = await Promise.allSettled([kernel.rewind(chat, 0, { owner: true }), kernel.rewind(chat, 0, { owner: true, text: "plant dill" })]);
    expect(both.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    expect(spoken()).toEqual(["plant basil", "answer 2"]);
  });

  it("copies a chat at work as it stands, and neither writes in the other", async () => {
    await say("plant basil");
    const { done, go } = await atWork("and mint");
    const copy = (await kernel.rewind(chat, 1, { owner: true, forkTitle: "Copy" })).conversationId;
    const edited = (await kernel.rewind(chat, 1, { owner: true, forkTitle: "Edited", text: "and dill" })).conversationId;
    const copied = kernel.sessions.get(copy);
    expect(spoken(copy)).toEqual(["plant basil", "answer 1", "and mint"]);
    go();
    await done;
    expect(spoken()).toEqual(["plant basil", "answer 1", "and mint", "answer 2"]);
    expect(kernel.sessions.get(copy)).toEqual(copied);
    expect(spoken(edited)).toEqual(["plant basil", "answer 1", "and dill", "answer 3"]);
  });

  it("is refused while a message waits, which then runs on the history it was said after", async () => {
    await say("plant basil");
    const { done, go } = await atWork("and mint");
    // Another chat's words wait for a turn of their own.
    const queued = kernel.handleMessage("water it", { sessionId: chat, userId: kernel.profile.ownerId, from: { kind: "chat", name: "Main" } });
    await vi.waitFor(() => expect(kernel.pending.forConversation(chat)).toHaveLength(1));
    await expect(kernel.rewind(chat, 0, { owner: true })).rejects.toThrow(WORKING);
    go();
    await Promise.all([done, queued]);
    expect(spoken()).toEqual(["plant basil", "answer 1", "and mint", "answer 2", "water it", "answer 3"]);
  });

  it("cuts nothing while KOS is halted, which would run nothing after it", async () => {
    await say("plant basil");
    const before = kernel.sessions.get(chat);
    kernel.killSwitch.halt();
    await expect(kernel.rewind(chat, 0, { owner: true })).rejects.toThrow("KOS is halted: resume it, then try again.");
    expect(kernel.sessions.get(chat)).toEqual(before);
  });

  it("shows the model the picture and the file it came with, and marks the turn with them", async () => {
    const file = { type: "file" as const, name: "notes.txt", text: "sow in May" };
    kernel.sessions.set(chat, [
      { role: "user", content: [{ type: "text", text: "what is this" }, picture, file] },
      { role: "assistant", content: [{ type: "text", text: "A dog." }] },
    ]);
    for (const opts of [{}, { text: "and what is this" }]) {
      await kernel.rewind(chat, 0, { owner: true, ...opts });
      expect(sent.at(-1)!.pictures).toEqual([picture.data]);
      if (engine === "sdk") expect(sent.at(-1)!.words).toContain("sow in May");
      expect(kernel.sessions.get(chat)[0]!.content).toEqual([{ type: "text", text: opts.text ?? "what is this" }, picture, file]);
    }
    expect(kernel["chatTaints"].of(chat)).toEqual(expect.arrayContaining([{ kind: "file", where: "cat.png" }, { kind: "file", where: "notes.txt" }]));
  });

  it("takes the passage quoted with it along, and the taint that had", async () => {
    const quote = { text: "Basil likes sun.", from: "https://herbs.example/basil" };
    await say("is this so", { quote });
    for (const opts of [{}, { text: "is that true" }]) {
      kernel.trustChat(chat, "test");
      await kernel.rewind(chat, 0, { owner: true, ...opts });
      expect(sent.at(-1)!.words).toContain("Basil likes sun.");
      expect(kernel.sessions.get(chat)[0]!.content).toContainEqual(expect.objectContaining({ quote }));
      expect(kernel.chatTaint(chat)).toEqual([{ kind: "page", where: "herbs.example" }]);
    }
  });

  it("is still heard over a device at work when asked again, not the owner's typing", async () => {
    await say("buy it", { spoken: true, duringSession: true });
    kernel.trustChat(chat, "test");
    await kernel.rewind(chat, 0, { owner: true });
    expect(kernel.chatTaint(chat)).toEqual([{ kind: "speech" }]);
  });

  it("folds what stood when /compact was asked, and keeps what was said meanwhile after it", async () => {
    for (const text of ["plant basil", "and mint"]) await say(text);
    meanwhile = () => say("and dill");
    expect(await command("/compact")).toContain("Compacted");
    expect(summarised).not.toContain("and dill");
    expect(spoken()).toEqual([SUMMARY, "and dill", "answer 3"]);
    expect(aside()).toEqual(["plant basil", "answer 1", "and mint", "answer 2"]);
  });

  it("folds up to a turn at work, which then ends in its place, said once", async () => {
    for (const text of ["plant basil", "and mint"]) await say(text);
    const { done, go } = await atWork("and dill");
    meanwhile = async () => {
      go();
      await done;
    };
    await command("/compact");
    expect(summarised).not.toContain("and dill");
    expect(spoken()).toEqual([SUMMARY, "and dill", "answer 3"]);
    expect(kernel.sessions.get(chat).filter((m) => says(m).startsWith("tool_"))).toHaveLength(engine === "sdk" ? 2 : 0);

    // Folded while the turn is still at work, it ends the same.
    meanwhile = () => undefined;
    await say("and thyme");
    const next = await atWork("and sage");
    await command("/compact");
    next.go();
    await next.done;
    expect(spoken()).toEqual([SUMMARY, "and sage", "answer 5"]);
  });

  it("drops the summary and says so when what it was made of was cut or cleared meanwhile", async () => {
    for (const change of [() => kernel.rewind(chat, 1, { owner: true, cut: true }), () => command("/clear")]) {
      await command("/clear");
      for (const text of ["plant basil", "and mint"]) await say(text);
      meanwhile = change;
      expect(await command("/compact")).toBe("This chat changed while I summarised it, so I dropped the summary and left the chat as it is.");
      expect(spoken().filter((s) => s.startsWith("[Earlier"))).toEqual([]);
    }
  });

  it("refuses /clear while the chat works, and clears it after", async () => {
    await say("plant basil");
    const { done, go } = await atWork("and mint");
    expect(await command("/clear")).toBe(WORKING);
    expect(() => kernel.clearSession(chat)).toThrow(WORKING);
    go();
    await done;
    expect(spoken()).toHaveLength(4);
    expect(await command("/clear")).toContain("Set aside");
    expect(spoken()).toEqual([]);
  });

  it("drops the summary when a message was changed meanwhile, its turn at work or answered", async () => {
    for (const text of ["plant basil", "and mint"]) await say(text);
    let go = (): void => undefined;
    hold.set("and dill", new Promise((r) => (go = r)));
    let edit: Promise<unknown> | undefined;
    meanwhile = async () => {
      edit = kernel.rewind(chat, 1, { owner: true, text: "and dill" });
      await vi.waitFor(() => expect(sent.at(-1)!.words).toContain("and dill"));
    };
    expect(await command("/compact")).toContain("dropped the summary");
    go();
    await edit;
    expect(spoken()).toEqual(["plant basil", "answer 1", "and dill", "answer 3"]);
    meanwhile = () => kernel.rewind(chat, 1, { owner: true, text: "and sage" });
    expect(await command("/compact")).toContain("dropped the summary");
    expect(spoken()).toEqual(["plant basil", "answer 1", "and sage", "answer 4"]);
    // The other way round, the edit stands on the summary.
    meanwhile = () => undefined;
    await command("/compact");
    await say("and thyme");
    const at = kernel.sessions.get(chat).flatMap((m) => (m.role === "user" && !says(m).startsWith("tool_") ? [says(m)] : [])).indexOf("and thyme");
    await kernel.rewind(chat, at, { owner: true, text: "and chives" });
    expect(spoken()).toEqual([SUMMARY, "and chives", "answer 6"]);
  });

  it("goes back to a message only while it is the one that was seen there", async () => {
    await say("plant basil", { mid: "d:1" });
    await say("and mint");
    await say("and dill");
    const [, , mint] = kernel.sessions.get(chat).filter((m) => !says(m).startsWith("tool_"));
    const MOVED = "that message has moved";
    const rewind = (body: object): Promise<ApiResponse> => handleApiRequest(kernel, { method: "POST", path: "/api/conversations/rewind", body: { sessionId: chat, ...body } });
    // The page read the chat before its first exchange was folded away.
    expect(kernel.sessions.fold(chat, kernel.sessions.get(chat).slice(0, kernel.sessions.get(chat).findIndex((m) => says(m) === "and mint")), [{ role: "assistant", content: [{ type: "text", text: SUMMARY }] }])).toBe(true);
    const stood = kernel.sessions.get(chat);
    for (const line of [{ index: 0, mid: "d:1" }, { index: 1, at: mint!.at }, { index: 2, at: stood.at(-1)!.at }]) {
      for (const how of [{}, { text: "and sage" }, { cut: true }, { forkTitle: "Copy" }]) expect(await rewind({ ...line, ...how })).toMatchObject({ status: 400, body: { error: expect.stringContaining(MOVED) } });
    }
    expect(kernel.sessions.get(chat)).toEqual(stood);
    expect(await rewind({ index: 0, at: mint!.at, text: "and sage" })).toMatchObject({ status: 200 });
    expect(spoken()).toEqual([SUMMARY, "and sage", "answer 4"]);
    // An older page names it by its number alone.
    expect(await rewind({ index: 0, text: "and chives" })).toMatchObject({ status: 200 });
    expect(spoken()).toEqual([SUMMARY, "and chives", "answer 5"]);
  });

  it("says a command as words, in place and in a copy, and makes no copy while KOS is halted", async () => {
    await say("plant basil");
    const chats = (): number => kernel.conversations.list(kernel.profile.ownerId).length;
    const made = chats();
    const rewind = (body: object): Promise<ApiResponse> => handleApiRequest(kernel, { method: "POST", path: "/api/conversations/rewind", body: { sessionId: chat, index: 0, ...body } });
    for (const text of ["/clear", "/new"]) {
      expect(await rewind({ text })).toMatchObject({ status: 200, body: { conversationId: chat } });
      expect([spoken()[0], sent.at(-1)!.words.includes(text), chats()]).toEqual([text, true, made]);
    }
    const copy = (await rewind({ text: "/stop", forkTitle: "" })).body as { conversationId: string };
    expect([spoken(copy.conversationId)[0], spoken()[0], chats()]).toEqual(["/stop", "/new", made + 1]);
    kernel.killSwitch.halt();
    expect(await rewind({ text: "plant dill", forkTitle: "" })).toMatchObject({ status: 400, body: { error: "KOS is halted: resume it, then try again." } });
    expect(chats()).toBe(made + 1);
  });

  it("carries on after a decision nobody waited for with the tools of the turn that asked", async () => {
    const ownerId = kernel.profile.ownerId;
    const decide = async (asks: object[], how: "approve" | "deny"): Promise<string[]> => {
      const n = sent.length;
      const ids = asks.map((a) => kernel.approvals.enqueue({ tool: "danger.run", args: {}, riskTier: "risky", ...a }).id);
      for (const id of ids) await kernel[how](id, undefined, { surface: "dashboard" });
      expect(sent).toHaveLength(n + 1);
      return sent.at(-1)!.tools;
    };
    const { slug } = kernel.standUpProject({ name: "Bakery", type: "project" });
    const project = `project:${slug}`;
    const mine = { owner: true, attended: true };
    for (const [id, first] of [[orchestratorId(ownerId), () => kernel.handleOrchestratorTurn("plan it", { owner: true })], [project, () => kernel.handleProjectTurn(slug, "plan it", { owner: true })]] as const) {
      await first();
      const had = sent.at(-1)!.tools;
      expect(had).toContain("chats.create");
      for (const how of ["approve", "deny"] as const) expect(await decide([{ conversationId: id, ...mine }], how)).toEqual(had);
      // Work a schedule's turn passed on: there as here.
      await kernel.dispatchTo(id, "look round", chat, { attended: false, owner: false });
      expect(await decide([{ conversationId: id, owner: false, attended: false }], "approve")).toEqual(sent.at(-2)!.tools);
    }

    // A guest's: their room's tools, though the owner's own ask is decided last.
    await kernel.handleProjectTurn(slug, "plan it", { guest: { id: "g1", name: "Sam" } });
    const theirs = sent.at(-1)!.tools;
    expect(theirs).not.toContain("files.write");
    const guest = { conversationId: project, owner: false, attended: false, guest: { project: slug, chat: project } };
    for (const how of ["approve", "deny"] as const) expect(await decide([guest], how)).toEqual(theirs);
    expect(await decide([guest, { conversationId: project, ...mine }], "approve")).toEqual(theirs);

    // A schedule's: what its run had.
    const job = kernel.crons.create({ name: "nightly", schedule: "0 3 * * *", type: "self_prompt", prompt: "tidy", enabled: true, toolAllow: ["files.read", "danger.run"] });
    await (kernel as unknown as { runJobTurn: (p: string, j: typeof job) => Promise<unknown> }).runJobTurn("tidy", job);
    const run = sent.at(-1)!.tools;
    expect(run).toContain("danger.run");
    expect(run).not.toContain("chats.create");
    expect(await decide([{ conversationId: `cron:${job.id}`, owner: false, attended: false, job: job.id }], "approve")).toEqual(run);
  });

  if (engine === "api")
    it("gives a turn carried on what the one that asked had, and never more", async () => {
      const ownerId = kernel.profile.ownerId;
      kernel.registry.register({ name: "memory.wipe", description: "d", inputSchema: { type: "object" } }, () => "cleared", { floor: "risky", detached: "runs" });
      const { slug } = kernel.standUpProject({ name: "Bakery", type: "project" });
      const own = (await kernel.handleChannelTurn({ text: "hello", userId: ownerId, channel: "phone" })).conversationId;
      const yes = async (...ids: number[]): Promise<string[]> => {
        const n = sent.length;
        for (const id of ids) await kernel.approve(id, undefined, { surface: "dashboard" });
        expect(sent).toHaveLength(n + 1);
        return sent.at(-1)!.tools;
      };
      /** An ask of a turn begun so, asked again once that turn is gone; and the tools it had. */
      const held = async (begin: () => Promise<unknown>): Promise<{ id: number; had: string[] }> => {
        const over = begin();
        const ask = await vi.waitFor(() => {
          expect(kernel.approvals.pending()).toHaveLength(1);
          return kernel.approvals.pending()[0]!;
        });
        const had = asking;
        await kernel.deny(ask.id, undefined, { surface: "dashboard" });
        await over;
        await vi.waitFor(() => expect(kernel.busyConversations()).toEqual([]));
        return { id: ask.id, had };
      };
      const again = ({ id }: { id: number }): number => kernel.approvals.again(id)!.id;
      const passedOn = (id: string) => () => kernel.dispatchTo(id, "wipe the lot", chat, { attended: false, owner: false });
      const said = () => kernel.handleChannelTurn({ text: "wipe the lot", userId: ownerId, channel: "phone" });

      const theirs = await held(passedOn(own));
      expect(theirs.had).not.toContain("chats.create");
      expect(await yes(again(theirs))).toEqual(theirs.had);
      const mine = await held(said);
      expect(mine.had).toContain("chats.create");
      expect(await yes(again(mine))).toEqual(mine.had);
      // Decided together, what both had.
      expect(await yes(again(theirs), again(mine))).toEqual(theirs.had);
      expect(await yes(again(mine), again(theirs))).toEqual(theirs.had);
      // One from before this was kept.
      const old = kernel.approvals.enqueue({ tool: "memory.wipe", args: {}, riskTier: "risky", conversationId: own, owner: true, attended: true });
      expect(await yes(old.id)).toEqual(theirs.had);

      for (const [id, first] of [[orchestratorId(ownerId), () => kernel.handleOrchestratorTurn("wipe the lot", { owner: true })], [`project:${slug}`, () => kernel.handleProjectTurn(slug, "wipe the lot", { owner: true })]] as const)
        for (const begin of [first, passedOn(id)]) {
          const ask = await held(begin);
          expect(ask.had).toContain("chats.create");
          expect(await yes(again(ask))).toEqual(ask.had);
        }

      // No more than a turn there is given now.
      const wide = kernel.approvals.enqueue({ tool: "memory.wipe", args: {}, riskTier: "risky", conversationId: chat, reach: { grant: ["chats.create"] } });
      expect(await yes(wide.id)).not.toContain("chats.create");

      // A schedule's, its job gone since.
      const job = kernel.crons.create({ name: "nightly", schedule: "0 3 * * *", type: "self_prompt", prompt: "wipe the lot", enabled: true, toolAllow: ["memory"] });
      const run = await held(() => (kernel as unknown as { runJobTurn: (p: string, j: typeof job) => Promise<unknown> }).runJobTurn("wipe the lot", job));
      kernel.crons.delete(job.id);
      expect(await yes(again(run))).toEqual(run.had);
    });

  it("names a file it came with as kept only while it is", async () => {
    mkdirSync(join(kernel.workspace.root, "uploads"), { recursive: true });
    writeFileSync(join(kernel.workspace.root, "uploads/cat.png"), "x");
    kernel.sessions.set(chat, [{ role: "user", content: [{ type: "text", text: "what is this" }, { ...picture, path: "uploads/cat.png" }] }]);
    await kernel.rewind(chat, 0, { owner: true });
    expect(sent.at(-1)!.words).toContain("uploads/cat.png");
    rmSync(join(kernel.workspace.root, "uploads/cat.png"));
    await kernel.rewind(chat, 0, { owner: true });
    expect(sent.at(-1)!.words).not.toContain("uploads/cat.png");
  });

  it("has the tools a first message has in KOS's own thread and a project's, and a schedule's words no more than they had", async () => {
    const { slug } = kernel.standUpProject({ name: "Bakery", type: "project" });
    for (const [first, id] of [[() => kernel.handleOrchestratorTurn("plan it", { owner: true }), orchestratorId(kernel.profile.ownerId)], [() => kernel.handleProjectTurn(slug, "plan it", { owner: true }), `project:${slug}`]] as const) {
      await first();
      const had = sent.at(-1)!.tools;
      expect(had).toContain("chats.create");
      await kernel.rewind(id, 0, { owner: true });
      expect(sent.at(-1)!.tools).toEqual(had);
      await kernel.rewind(id, 0, { owner: true, text: "plan it well" });
      expect(sent.at(-1)!.tools).toEqual(had);
      kernel.sessions.set(id, [{ role: "user", content: [{ type: "text", text: "look round" }], origin: { via: "schedule", from: { kind: "schedule", name: "Rounds", id: "1" } } }]);
      await kernel.rewind(id, 0, { owner: true });
      expect(sent.at(-1)!.tools).not.toContain("chats.create");
    }
  });

  it("asks a picture sent alone again", async () => {
    kernel.sessions.set(chat, [
      { role: "user", content: [{ type: "text", text: "" }, picture] },
      { role: "assistant", content: [{ type: "text", text: "A dog." }] },
    ]);
    await kernel.rewind(chat, 0, { owner: true });
    expect(sent.at(-1)!.pictures).toEqual([picture.data]);
  });

  if (engine === "api")
    it("is refused while an ask waits on the owner, which then runs in the chat it was asked in", async () => {
      await say("plant basil");
      const asked = await say("run the risky one");
      expect(asked.suspended).toBe(true);
      const [ask] = kernel.approvals.pending();
      const before = kernel.sessions.get(chat);
      for (const opts of [{}, { cut: true }]) await expect(kernel.rewind(chat, 0, { owner: true, ...opts })).rejects.toThrow("This chat waits on your decision: decide it, then try again.");
      expect(kernel.sessions.get(chat)).toEqual(before);
      await kernel.approve(ask!.id, undefined, { surface: "dashboard" });
      await asked.ended;
      expect(spoken().slice(0, 3)).toEqual(["plant basil", "answer 1", "run the risky one"]);
      await kernel.rewind(chat, 0, { owner: true });
      expect(spoken()[0]).toBe("plant basil");
    });

  if (engine === "api")
    it("is taken again once a message said meanwhile was dropped and the turn ended without hearing it", async () => {
      const asked = await say("run the risky one");
      let go = (): void => undefined;
      hold.set("tool_result", new Promise((r) => (go = r)));
      void kernel.approve(kernel.approvals.pending()[0]!.id, undefined, { surface: "dashboard" });
      await vi.waitFor(() => expect(sent.at(-1)?.words).toContain("tool_result"));
      const typed = say("wait, not that one");
      const [row] = await vi.waitFor(() => {
        const rows = kernel.pending.forConversation(chat);
        expect(rows).toHaveLength(1);
        return rows;
      });
      kernel.pending.remove(row!.id);
      go();
      await asked.ended;
      expect((await typed).dropped).toBe(true);
      await kernel.rewind(chat, 0, { owner: true, text: "plant basil" });
      expect(spoken()).toEqual(["plant basil", "answer 2"]);
    });

  it("counts /retry's message as the page does, past an approval's resume", async () => {
    const { RESUME_HEAD } = await import("./decisions.js");
    kernel.sessions.set(chat, [
      { role: "user", content: [{ type: "text", text: "plant basil" }] },
      { role: "user", content: [{ type: "text", text: `${RESUME_HEAD} the pending action:\n#7 danger.run approved, ran` }] },
      { role: "assistant", content: [{ type: "text", text: "done" }] },
    ]);
    await kernel.handleChannelTurn({ text: "/retry", userId: kernel.profile.ownerId, channel: "discord", conversationId: chat });
    await vi.waitFor(() => expect(spoken()).toEqual(["plant basil", "answer 1"]));
  });

  describe("before the new words are written", () => {
    /** The next turn held where it gathers what it remembers, before it writes anything, till let go or made to fail. */
    const gathering = (): { begun: Promise<void>; go: () => void; fail: () => void } => {
      const memory = (kernel as unknown as { memoryRetriever: { recall: (...a: unknown[]) => Promise<unknown> } }).memoryRetriever;
      let begin = (): void => undefined;
      let go = (): void => undefined;
      let fail = (): void => undefined;
      const begun = new Promise<void>((r) => (begin = r));
      const until = new Promise<void>((r, no) => ((go = r), (fail = () => no(new Error("the index is gone")))));
      vi.spyOn(memory, "recall").mockImplementationOnce(async () => (begin(), await until, { facts: [], events: [] }));
      return { begun, go: () => go(), fail: () => fail() };
    };
    const chats = (): number => kernel.conversations.list(kernel.profile.ownerId).length;
    /** One said again from a surface, by an id of its own. */
    const again = (mid: string, rewind: object, text = ""): Promise<unknown> => {
      kernel.sent.claim(mid, { print: mid, chat });
      return kernel.sent.through(mid, () => kernel.rewindFrom({ conversationId: chat, channel: "mac", mid, text, takesBack: true, rewind: { line: { index: 1 }, ...rewind } }));
    };

    beforeEach(async () => {
      chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Garden", channel: "mac" }).id;
      for (const text of ["plant basil", "and mint"]) await say(text);
    });

    it("shows the chat as it was to whoever opens it, and then the words in their place", async () => {
      const read = async (): Promise<string[]> => ((await handleApiRequest(kernel, { method: "GET", path: `/api/conversations/${chat}` })).body as { messages: { text: string }[] }).messages.map((m) => m.text);
      const before = await read();
      expect(before).toHaveLength(4);
      const { begun, go } = gathering();
      const edit = kernel.rewind(chat, 1, { owner: true, text: "and dill" });
      await begun;
      expect(await read()).toEqual(before);
      await expect(kernel.rewind(chat, 0, { owner: true })).rejects.toThrow(WORKING);
      go();
      await edit;
      expect(spoken()).toEqual(["plant basil", "answer 1", "and dill", "answer 3"]);
    });

    it("leaves the chat as it was when it is stopped or fails, and says it did not run", async () => {
      const before = kernel.sessions.get(chat);
      for (const [n, [rewind, text]] of ([[{}, "and dill"], [{ retry: true }, ""], [{ copy: true }, "and dill"], [{ copy: true, retry: true }, ""]] as const).entries()) {
        for (const how of ["stop", "fail"] as const) {
          const made = chats();
          const { begun, fail } = gathering();
          const run = again(`${how}-${n}`, rewind, text);
          const over = expect(run).rejects.toThrow(how === "stop" ? "Stopped before it began: the chat is as it was." : "the index is gone");
          await begun;
          if (how === "fail") fail();
          else for (const id of kernel.busyConversations()) kernel.stop(id);
          await over;
          expect(kernel.sessions.get(chat)).toEqual(before);
          expect(kernel.sent.get(`${how}-${n}`)).toMatchObject({ standing: "notrun", chat });
          expect(chats()).toBe(made);
        }
      }
      expect(sent).toHaveLength(2);
      await again("then", {}, "and dill");
      expect(spoken()).toEqual(["plant basil", "answer 1", "and dill", "answer 3"]);
    });

    it("lists a copy once its words stand in it, and removes a failed one only as it was made", async () => {
      const made = chats();
      const bare = () => kernel.conversations.bareOnes().map((c) => c.id);
      const first = gathering();
      const copy = kernel.rewind(chat, 1, { owner: true, text: "and dill", forkTitle: "" });
      await first.begun;
      expect([bare().length, chats()]).toEqual([1, made]);
      first.go();
      await copy;
      expect([bare().length, chats()]).toEqual([0, made + 1]);

      const next = gathering();
      const failed = expect(kernel.rewind(chat, 1, { owner: true, text: "and sage", forkTitle: "" })).rejects.toThrow("the index is gone");
      await next.begun;
      const [id] = bare();
      kernel.sessions.set(id!, [...kernel.sessions.get(id!), { role: "user", content: [{ type: "text", text: "and thyme" }] }]);
      next.fail();
      await failed;
      expect([spoken(id).at(-1), bare().length, chats()]).toEqual(["and thyme", 0, made + 2]);
    });

    it("removes at the next start a copy the words never reached", async () => {
      const made = chats();
      const { begun } = gathering();
      void kernel.rewind(chat, 1, { owner: true, text: "and dill", forkTitle: "" }).catch(() => undefined);
      await begun;
      const { id } = kernel.conversations.bareOnes()[0]!;
      const written = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Written in" }).id;
      kernel.conversations.bare(written, "as it was made");
      kernel.close();
      kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), chrome: { exists: () => false } });
      expect(chats()).toBe(made);
      kernel.markInterrupted();
      expect([kernel.conversations.get(id), kernel.sessions.get(id), kernel.conversations.bareOnes()]).toEqual([undefined, [], []]);
      expect([chats(), kernel.conversations.get(written)?.title]).toEqual([made + 1, "Written in"]);
    });

    it("moves a copy not listed yet out of a project that is deleted", async () => {
      const { slug } = kernel.standUpProject({ name: "Bakery", type: "project" });
      kernel.conversations.moveToProject(chat, slug);
      const { begun, go } = gathering();
      const copy = kernel.rewind(chat, 1, { owner: true, text: "and dill", forkTitle: "" });
      await begun;
      const { id } = kernel.conversations.bareOnes()[0]!;
      expect(kernel.conversations.get(id)!.projectSlug).toBe(slug);
      kernel.deleteProject(slug);
      expect(kernel.conversations.get(id)!.projectSlug).toBeNull();
      go();
      await copy;
      expect(spoken(id)).toContain("and dill");
    });

    it("claims nothing of the chat when it cannot begin", async () => {
      vi.spyOn(kernel, "handleMessage").mockImplementationOnce(() => {
        throw new Error("no");
      });
      await expect(kernel.rewind(chat, 1, { owner: true, text: "and dill" })).rejects.toThrow("no");
      expect(await command("/compact")).not.toContain("dropped the summary");
    });

    it("keeps a summary asked for before it or during it from bringing back what it replaced", async () => {
      const { begun, go } = gathering();
      let edit: Promise<unknown> | undefined;
      meanwhile = async () => {
        edit = kernel.rewind(chat, 1, { owner: true, text: "and dill" });
        await begun;
      };
      expect(await command("/compact")).toContain("dropped the summary");
      meanwhile = () => undefined;
      go();
      await edit;
      expect(spoken()).toEqual(["plant basil", "answer 1", "and dill", "answer 3"]);

      await say("and thyme");
      const next = gathering();
      edit = kernel.rewind(chat, 2, { owner: true, text: "and sage" });
      await next.begun;
      meanwhile = async () => {
        next.go();
        await edit;
      };
      await command("/compact");
      expect(summarised).not.toContain("and thyme");
      expect(spoken().filter((s) => s === "and sage" || s === "and thyme")).toEqual(["and sage"]);
    });
  });

  it("answers the page with a copy once the words stand there, its turn still at work", async () => {
    await say("plant basil");
    let go = (): void => undefined;
    hold.set("plant dill", new Promise((r) => (go = r)));
    const { status, body } = await handleApiRequest(kernel, { method: "POST", path: "/api/conversations/rewind", body: { sessionId: chat, index: 0, text: "plant dill", forkTitle: "" } });
    const { conversationId } = body as { conversationId: string };
    expect([status, spoken(conversationId), kernel.isWorking(conversationId)]).toEqual([200, ["plant dill"], true]);
    go();
    await vi.waitFor(() => expect(spoken(conversationId)).toEqual(["plant dill", "answer 2"]));
  });

  it("asks a message again in a copy of a surface's chat, and there says again only the owner's own words", async () => {
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Garden", channel: "mac" }).id;
    await say("plant basil");
    const from = (index: number, rewind: object) => kernel.rewindFrom({ conversationId: chat, channel: "mac", text: "", rewind: { line: { index }, retry: true, ...rewind } });
    const { conversationId } = await from(0, { copy: true });
    expect([spoken(), spoken(conversationId)]).toEqual([["plant basil", "answer 1"], ["plant basil", "answer 2"]]);
    await say("look round", { from: { kind: "chat", id: "other", name: "Other" } });
    for (const copy of [{}, { copy: true }]) expect(() => from(1, copy)).toThrow("Only your own words");
  });

  it("has a surface's own thread's tools when said again there, and none of them for work another chat passed on", async () => {
    const own = await kernel.handleChannelTurn({ text: "plan it", userId: kernel.profile.ownerId, channel: "mac" });
    const had = sent.at(-1)!.tools;
    expect(had).toContain("chats.create");
    await kernel.rewindFrom({ conversationId: own.conversationId, channel: "mac", text: "plan it well", rewind: { line: { index: 0 } } });
    expect(sent.at(-1)!.tools).toEqual(had);
    await kernel.dispatchTo(own.conversationId, "look round");
    expect(sent.at(-1)!.tools).not.toContain("chats.create");
    await say("look again", { sessionId: own.conversationId, from: { kind: "chat", id: "other", name: "Other" } });
    await kernel.rewind(own.conversationId, 2, { owner: true });
    expect(sent.at(-1)!.words).toContain("look again");
    expect(sent.at(-1)!.tools).not.toContain("chats.create");
  });

  it("is marked by what is beside it now and by the log it quotes, both", async () => {
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Garden", channel: "mac" }).id;
    kernel.sessions.set(chat, [{ role: "user", content: [{ type: "text", text: "fix it" }, { type: "text", text: "> it broke", quote: { text: "it broke", from: "the log", log: true } }] }]);
    await kernel.rewindFrom({ conversationId: chat, channel: "mac", text: "fix this", contextTaint: { kind: "page", where: "shop.test" }, rewind: { line: { index: 0 } } });
    expect(kernel.chatTaint(chat).map((t) => t.kind).sort()).toEqual(["log", "page"]);
  });
});
