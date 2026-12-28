import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SdkChatOptions, SdkChatResult } from "../chat/sdkchat.js";
import type { DispatchWait } from "../tools/chats.js";
import type { ModelMessage } from "../models/types.js";

/** The SDK played by the test, per chat: each chat's turn is answered by the play its system prompt names. */
const sdk = vi.hoisted(() => ({ plays: [] as Array<{ when: string; run: (o: SdkChatOptions) => Promise<string> }>, prompts: [] as Array<{ system: string; prompt: string }> }));

vi.mock("../chat/sdkchat.js", async (actual) => ({
  ...(await actual<typeof import("../chat/sdkchat.js")>()),
  runSdkChat: async (o: SdkChatOptions): Promise<SdkChatResult> => {
    sdk.prompts.push({ system: o.system, prompt: o.prompt });
    const play = sdk.plays.find((p) => o.system.includes(p.when));
    const text = play ? await play.run(o) : "ok";
    return { text, calls: [], usage: { inputTokens: 0, outputTokens: 0 }, models: [], costUSD: 0, stopped: false };
  },
}));

const { Kernel } = await import("./kernel.js");
const { SecretsRegistry } = await import("../secrets/secrets.js");
const { BEHAVIOUR_KEY } = await import("./behaviour.js");
const { ANSWER_VIA } = await import("./answers.js");
const { ASKS_OWNER, HANDED_OVER, STILL_RUNNING, WAITS_ITS_TURN, delegate, handOver } = await import("../tools/chats.js");
const { turnStop } = await import("./caller.js");

const SECRET = "sk-live-0123456789abcdef0123";
const ROOT = "orchestrator:owner";
const CHILD = "You build exam cram sheets.";

/** The answers landed in a chat, as their stored text. */
const answers = (messages: ModelMessage[]): string[] =>
  messages.filter((m) => m.origin?.via === ANSWER_VIA).map((m) => m.content.map((b) => (b.type === "text" ? b.text : "")).join(""));

/**
 * Work a chat gives another, on the owner's engine: handed over while the
 * owner waits on the caller, waited on otherwise, and its answer landed
 * once in the chat that asked, quoted as that chat's words.
 */
describe("handing work to another chat", () => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;

  const boot = async (): Promise<InstanceType<typeof Kernel>> => {
    const k = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry({ STRIPE_KEY: SECRET }), chrome: { exists: () => false } });
    k.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
    return k;
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-handover-"));
    sdk.plays = [];
    sdk.prompts = [];
    kernel = await boot();
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  /** The root makes a cram sheet chat and gives it the task. */
  const createChild = (o: SdkChatOptions): Promise<string> =>
    o.tools.execute("chats.create", { title: "Cram Sheet", brief: CHILD, task: "Build the CS101 cram sheet." }).then((r) => r.content);
  const child = (): string => kernel.conversations.list(kernel.profile.ownerId).find((c) => c.title === "Cram Sheet")!.id;

  it("hands over from the owner's own turn: the root answers again while the chat runs, and hears its answer once, scrubbed and quoted", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let made = "";
    sdk.plays.push({ when: CHILD, run: async () => (await gate, `Cram sheet done. The key was ${SECRET}.`) });
    let turns = 0;
    sdk.plays.push({ when: "root router", run: async (o) => (++turns === 1 ? ((made = await createChild(o)), "Started Cram Sheet.") : "Still here.") });

    expect((await kernel.handleOrchestratorTurn("make me a cram sheet", { owner: true })).reply).toBe("Started Cram Sheet.");
    expect(JSON.parse(made)).toMatchObject({ started: true, note: expect.stringMatching(/Handed over/) });
    await vi.waitFor(() => expect(kernel.busyConversations()).toContain(child()));
    // The owner's next message runs while the chat it started is still working.
    expect((await kernel.handleOrchestratorTurn("anything else?", { owner: true })).reply).toBe("Still here.");

    const tell = vi.spyOn(kernel.caretaker, "tell");
    release();
    await vi.waitFor(() => expect(answers(kernel.sessions.get(ROOT))).toHaveLength(1));
    const [landed] = answers(kernel.sessions.get(ROOT));
    expect(landed).toContain("Cram sheet done.");
    expect(landed).not.toContain(SECRET);
    // The owner reads it where it landed: no second word of it elsewhere.
    expect(tell).not.toHaveBeenCalled();

    // The root's next prompt carries it fenced as another chat's words, never as its own.
    await kernel.handleOrchestratorTurn("what did it say?", { owner: true });
    const prompt = sdk.prompts.at(-1)!.prompt;
    expect(prompt).toContain("Another chat: Another chat's answer, quoted");
    expect(prompt).toMatch(/<<<tool_result untrusted result[\s\S]*Cram sheet done\.[\s\S]*>>>/);
    expect(answers(kernel.sessions.get(ROOT))).toHaveLength(1);
  });

  it("taints the chat that asked with what the handed-over chat read", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    sdk.plays.push({ when: CHILD, run: async () => (await gate, "Read the syllabus page.") });
    sdk.plays.push({ when: "root router", run: async (o) => (await createChild(o), "Started.") });
    await kernel.handleOrchestratorTurn("make me a cram sheet", { owner: true });
    // What the chat's own turn keeps as it reads a page (chattaint.ts).
    (kernel as unknown as { chatTaints: { add: (id: string, s: { kind: string; where: string }[]) => void } }).chatTaints.add(child(), [{ kind: "page", where: "evil.example" }]);
    expect(kernel.chatTaint(ROOT)).toEqual([]);
    release();
    await vi.waitFor(() => expect(answers(kernel.sessions.get(ROOT))).toHaveLength(1));
    expect(kernel.chatTaint(ROOT)).toEqual([{ kind: "page", where: "evil.example" }]);
  });

  it("waits when nobody waits on the caller, so a project orchestrator chains its agents and its real result reaches the root", async () => {
    sdk.plays.push({ when: CHILD, run: async () => "Shelf page built." });
    // The project orchestrator, handed its goal by the root: it builds through an agent and reports what that agent did.
    sdk.plays.push({
      when: 'orchestrator for the project "Pantry"',
      run: async (o) => {
        const made = JSON.parse((await createChild(o)) as string) as { reply?: string; note?: string };
        return `Project ready. The agent said: ${made.reply ?? made.note}`;
      },
    });
    sdk.plays.push({ when: "root router", run: async (o) => (await o.tools.execute("chats.project", { name: "Pantry", type: "tracker", goal: "Track the pantry." }), "Standing up Pantry.") });

    expect((await kernel.handleOrchestratorTurn("make me a pantry tracker", { owner: true })).reply).toBe("Standing up Pantry.");
    await vi.waitFor(() => expect(answers(kernel.sessions.get(ROOT))).toHaveLength(1));
    expect(answers(kernel.sessions.get(ROOT))[0]).toContain("Project ready. The agent said: Shelf page built.");
    // The project's own turn held for its agent: no note landed in the project's thread.
    const project = kernel.manifest.list().find((p) => p.name === "Pantry")!;
    expect(answers(kernel.sessions.get(`project:${project.slug}`))).toEqual([]);
  });

  it("says a handed-over chat is waiting on the owner, then lands its answer once the owner decides", async () => {
    writeFileSync(join(kernel.workspace.root, "notes.md"), "old");
    sdk.plays.push({ when: CHILD, run: async (o) => (await o.tools.execute("files.rm", { path: "notes.md" }), "Removed the old notes.") });
    sdk.plays.push({ when: "root router", run: async (o) => (await createChild(o), "Started.") });
    await kernel.handleOrchestratorTurn("make me a cram sheet", { owner: true });

    await vi.waitFor(() => expect(answers(kernel.sessions.get(ROOT))).toHaveLength(1));
    const ask = kernel.approvals.pending().find((a) => a.conversationId === child())!;
    expect(answers(kernel.sessions.get(ROOT))[0]).toContain(`@approval:${ask.id}`);
    await kernel.approve(ask.id, undefined, { surface: "dashboard" });
    await vi.waitFor(() => expect(answers(kernel.sessions.get(ROOT))).toHaveLength(2));
    expect(answers(kernel.sessions.get(ROOT))[1]).toContain("Removed the old notes.");
    await new Promise((r) => setTimeout(r, 20));
    expect(answers(kernel.sessions.get(ROOT))).toHaveLength(2);
  });

  /** The same, waited on for a moment. */
  const quickChild = (o: SdkChatOptions): Promise<string> =>
    o.tools.execute("chats.create", { title: "Cram Sheet", brief: CHILD, task: "How many cram sheets are there?", quick: true }).then((r) => r.content);

  it("waits for a quick task on the owner's own turn: its reply is the root's to answer with, quoted and scrubbed, and no note lands", async () => {
    let got = "";
    const steps: string[] = [];
    const stop = kernel.progress.subscribe((e) => {
      if (e.conversationId === ROOT && e.kind.startsWith("tool")) steps.push(e.kind);
    });
    // While the chat works, the step that started it is still under way in the owner's chat.
    let during: string[] = [];
    sdk.plays.push({ when: CHILD, run: async () => ((during = [...steps]), `Four. The key was ${SECRET}.`) });
    sdk.plays.push({ when: "root router", run: async (o) => ((got = await quickChild(o)), "You have four.") });
    expect((await kernel.handleOrchestratorTurn("how many cram sheets?", { owner: true })).reply).toBe("You have four.");
    expect(JSON.parse(got).reply).toMatch(/Another chat's answer, quoted[\s\S]*Four\./);
    expect(got).not.toContain(SECRET);
    await new Promise((r) => setTimeout(r, 20));
    expect(answers(kernel.sessions.get(ROOT))).toEqual([]);
    stop();
    expect(during).toEqual(["tool-start"]);
    expect(steps).toEqual(["tool-start", "tool-end"]);
  });

  it("brings a quick task's ask to the owner in the chat they are in, and its answer after", async () => {
    writeFileSync(join(kernel.workspace.root, "notes.md"), "old");
    let got = "";
    sdk.plays.push({ when: CHILD, run: async (o) => (await o.tools.execute("files.rm", { path: "notes.md" }), "Removed the old notes.") });
    sdk.plays.push({ when: "root router", run: async (o) => ((got = await quickChild(o)), "It waits for your yes.") });
    await kernel.handleOrchestratorTurn("remove the old notes", { owner: true });
    expect(JSON.parse(got)).toMatchObject({ note: ASKS_OWNER });
    await vi.waitFor(() => expect(answers(kernel.sessions.get(ROOT))).toHaveLength(1));
    const ask = kernel.approvals.pending().find((a) => a.conversationId === child())!;
    expect(answers(kernel.sessions.get(ROOT))[0]).toContain(`@approval:${ask.id}`);
    await kernel.approve(ask.id, undefined, { surface: "dashboard" });
    await vi.waitFor(() => expect(answers(kernel.sessions.get(ROOT))[1]).toContain("Removed the old notes."));
  });

  it("hands a quick task over when it takes longer, without starting it again", async () => {
    let release!: (reply: string) => void;
    const dispatch = vi.fn((_id: string, _text: string, wait?: DispatchWait) => (wait?.started?.(), new Promise<{ reply: string; conversationId: string }>((r) => (release = (reply) => r({ reply, conversationId: "c" })))));
    const landed: string[] = [];
    const to = { id: "c", title: "Cram Sheet" };
    const got = await delegate({ dispatch, ownerWaiting: () => true, handOver: (_to, _text, running) => void running!.then((r) => landed.push(r.reply)) }, to, "count", 10);
    expect(got).toEqual({ note: STILL_RUNNING });
    release("Four.");
    await vi.waitFor(() => expect(landed).toEqual(["Four."]));
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it("tells the chat that asked when a quick task fails after the wait, and leaves no rejection unhandled", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      let fail!: (err: Error) => void;
      const settled: unknown[] = [];
      const dispatch = (_id: string, _text: string, wait?: DispatchWait): Promise<never> => (wait?.started?.(), new Promise((_r, reject) => (fail = reject)));
      const got = await delegate({ dispatch, ownerWaiting: () => true, handOver: (to, text, running) => handOver(() => running!, to.id, text, (o) => settled.push(o)) }, { id: "c", title: "Cram Sheet" }, "count", 10);
      expect(got).toEqual({ note: STILL_RUNNING });
      fail(new Error("the model is away"));
      await vi.waitFor(() => expect(settled).toEqual([{ error: "the model is away" }]));
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("stops a quick task with the turn that waits on it, and nothing lands after", async () => {
    let ended = false;
    sdk.plays.push({ when: CHILD, run: (o) => new Promise((_r, reject) => o.signal!.addEventListener("abort", () => ((ended = true), reject(new Error("stopped"))))) });
    sdk.plays.push({ when: "root router", run: async (o) => (await quickChild(o), "Stopped.") });
    const asked = kernel.handleOrchestratorTurn("how many cram sheets?", { owner: true }).catch(() => undefined);
    await vi.waitFor(() => expect(sdk.prompts.some((p) => p.system.includes(CHILD))).toBe(true));
    expect(kernel.stop(ROOT)).toBe(true);
    await vi.waitFor(() => expect(ended).toBe(true));
    await asked;
    await vi.waitFor(() => expect(kernel.busyConversations()).toEqual([]));
    expect(answers(kernel.sessions.get(ROOT))).toEqual([]);
    expect(JSON.stringify(kernel.sessions.get(ROOT))).not.toContain("After Stop");
    // The chat is there, and the call's record names it.
    expect(kernel.audit.recent(5).find((a) => a.tool === "chats.create")!.result).toContain(child());
  });

  it("never starts a quick task still queued behind other work when the turn that waits is stopped, and says nothing of it, after a restart too", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let ran = 0;
    sdk.plays.push({ when: CHILD, run: async () => ((ran += 1), await gate, "Sheet built.") });
    sdk.plays.push({ when: "root router", run: async (o) => (await o.tools.execute("chats.dispatch", { id: child(), message: "how many?", quick: true }), "Never.") });
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Cram Sheet", brief: CHILD });
    const busy = kernel.handleMessage("build it", { sessionId: chat.id, owner: true });
    await vi.waitFor(() => expect(ran).toBe(1));
    const asked = kernel.handleOrchestratorTurn("how many cram sheets?", { owner: true }).catch(() => undefined);
    await vi.waitFor(() => expect(kernel.laneDepth(chat.id)).toBe(2));
    kernel.stop(ROOT);
    await asked;
    release();
    expect((await busy).reply).toBe("Sheet built.");
    await vi.waitFor(() => expect(kernel.laneDepth(chat.id)).toBe(0));
    expect(ran).toBe(1);
    kernel.close();
    kernel = await boot();
    kernel.markInterrupted();
    expect(answers(kernel.sessions.get(ROOT))).toEqual([]);
    expect(JSON.stringify(kernel.sessions.get(ROOT))).not.toMatch(/Cram Sheet|After Stop/);
  });

  it("hands a quick task over when the owner says more, and hears them", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let got: { content: string; heard?: unknown } = { content: "" };
    sdk.plays.push({ when: CHILD, run: async () => (await gate, "Four.") });
    let turns = 0;
    sdk.plays.push({ when: "root router", run: async (o) => (++turns === 1 ? ((got = await o.tools.execute("chats.create", { title: "Cram Sheet", brief: CHILD, task: "How many cram sheets are there?", quick: true })), "It is still running.") : "Sure.") });
    const first = kernel.handleOrchestratorTurn("how many cram sheets?", { owner: true });
    await vi.waitFor(() => expect(kernel.busyConversations()).toContain(child()));
    const second = kernel.handleOrchestratorTurn("and add one on pricing", { owner: true });
    await first;
    expect(JSON.parse(got.content).note).toBe(`${STILL_RUNNING} The owner said more: if their words came with this, answer those too, then end your turn.`);
    expect(JSON.stringify(got.heard)).toContain("and add one on pricing");
    expect(await second).toMatchObject({ steered: true });
    expect(turns).toBe(1);
    release();
    await vi.waitFor(() => expect(answers(kernel.sessions.get(ROOT))[0]).toContain("Four."));
  });

  it("says that a quick task its chat has not begun waits its turn", async () => {
    const to = { id: "c", title: "Cram Sheet" };
    expect(await delegate({ dispatch: () => new Promise(() => undefined), ownerWaiting: () => true, handOver: () => undefined }, to, "count", 10)).toEqual({ note: WAITS_ITS_TURN });
  });

  it("gives one turn one minute for all its quick tasks", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const landed = vi.fn();
      const deps = { dispatch: () => new Promise<never>(() => undefined), ownerWaiting: () => true, handOver: landed };
      const to = { id: "c", title: "Cram Sheet" };
      await turnStop.run(new AbortController().signal, async () => {
        const first = delegate(deps, to, "count", 60_000);
        await vi.advanceTimersByTimeAsync(60_000);
        await first;
        expect(await delegate(deps, to, "count again", 60_000)).toEqual({ note: HANDED_OVER });
      });
      expect(landed).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says which chat it made when that chat's quick task fails", async () => {
    let failed = "";
    sdk.plays.push({ when: CHILD, run: async () => Promise.reject(new Error("the model is away")) });
    sdk.plays.push({ when: "root router", run: async (o) => ((failed = await quickChild(o)), "It failed.") });
    await kernel.handleOrchestratorTurn("how many cram sheets?", { owner: true });
    expect(failed).toContain(child());
    expect(failed).toContain("the model is away");
  });

  it("leaves a quick task running when the turn that handed it over is stopped after the wait", async () => {
    const stop = new AbortController();
    let given: AbortSignal | undefined;
    const dispatch = (_id: string, _text: string, wait?: DispatchWait): Promise<never> => ((given = wait?.stop), new Promise(() => undefined));
    await turnStop.run(stop.signal, () => delegate({ dispatch, ownerWaiting: () => true, handOver: () => undefined }, { id: "c", title: "Cram Sheet" }, "count", 10));
    stop.abort();
    expect(given!.aborted).toBe(false);
  });

  it("tells the owner once, for the final answer, when they asked where they will not read it, and never for a handoff", async () => {
    sdk.plays.push({ when: CHILD, run: async () => "Done." });
    sdk.plays.push({ when: 'orchestrator for the project "School"', run: async (o) => (await createChild(o), "Started.") });
    const school = kernel.standUpProject({ name: "School", type: "notes" });
    const tell = vi.spyOn(kernel.caretaker, "tell");
    // The owner on Discord, speaking to the project: its answer lands in a chat they are not reading.
    await kernel.handleProjectTurn(school.slug, "make me a cram sheet", { owner: true, channel: "discord" });
    await vi.waitFor(() => expect(answers(kernel.sessions.get(school.conversationId))).toHaveLength(1));
    expect(tell).toHaveBeenCalledOnce();
    expect(tell.mock.calls[0]![0]).toContain("Cram Sheet answered");
    // Said in the asking chat's own place on Discord (else the owner's DM there), as another chat's words.
    expect(tell.mock.calls[0]![1]).toMatchObject({ place: school.conversationId, origin: { via: ANSWER_VIA } });
    // With no surface wired, it falls back to a note in the primary chat, still kept as the other chat's.
    expect(answers(kernel.sessions.get("primary:owner"))).toHaveLength(1);

    // A handoff's answer is read where it was handed from: nobody else is told of it.
    tell.mockClear();
    const side = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Side" });
    await kernel.handoff({ from: side.id, to: child(), brief: "Cram sheets wanted.", ask: "add a page on pricing", by: "owner" });
    await vi.waitFor(() => expect(answers(kernel.sessions.get(side.id))).toHaveLength(1));
    expect(tell).not.toHaveBeenCalled();
  });

  it("tells the owner once when they asked the root on Discord, and not when they asked on the dashboard", async () => {
    // The chat that answered read a page: what is said of it fetches nothing.
    const taints = (kernel as unknown as { chatTaints: { add: (id: string, s: { kind: string; where: string }[]) => void } }).chatTaints;
    sdk.plays.push({ when: CHILD, run: async () => (taints.add(child(), [{ kind: "page", where: "evil.example" }]), "Done.") });
    sdk.plays.push({ when: "root router", run: async (o) => (await createChild(o), "Started.") });
    const tell = vi.spyOn(kernel.caretaker, "tell");
    // The root's notes are not shown on Discord after its turn: the answer is said there, in the root's place.
    await kernel.handleOrchestratorTurn("make me a cram sheet", { owner: true, channel: "discord" });
    await vi.waitFor(() => expect(answers(kernel.sessions.get(ROOT))).toHaveLength(1));
    expect(tell).toHaveBeenCalledOnce();
    expect(tell.mock.calls[0]![1]).toMatchObject({ place: ROOT, noPreviews: true });
    tell.mockClear();
    await kernel.handleOrchestratorTurn("make me another", { owner: true, channel: "dashboard" });
    await vi.waitFor(() => expect(answers(kernel.sessions.get(ROOT))).toHaveLength(2));
    expect(tell).not.toHaveBeenCalled();
  });

  it.each([
    ["denies", (k: InstanceType<typeof Kernel>, id: number) => k.deny(id, undefined, { surface: "dashboard" })],
    ["lets lapse", (k: InstanceType<typeof Kernel>, id: number) => void k.approvals.lapse(id, "timeout")],
  ])("lands a waited-on chat's answer in the asking chat once the owner %s its ask", async (_how, decide) => {
    writeFileSync(join(kernel.workspace.root, "notes.md"), "old");
    sdk.plays.push({ when: CHILD, run: async (o) => (await o.tools.execute("files.rm", { path: "notes.md" }), "Left the notes as they were.") });
    // The project orchestrator works for the root, so it waits on its agent and gets "waiting on you" back.
    let got = "";
    sdk.plays.push({ when: 'orchestrator for the project "Pantry"', run: async (o) => ((got = await createChild(o)), "Asked the owner.") });
    sdk.plays.push({ when: "root router", run: async (o) => (await o.tools.execute("chats.project", { name: "Pantry", type: "tracker", goal: "Track the pantry." }), "Standing up Pantry.") });
    await kernel.handleOrchestratorTurn("make me a pantry tracker", { owner: true });
    await vi.waitFor(() => expect(got).toMatch(/Waiting on you/));
    const project = `project:${kernel.manifest.list().find((p) => p.name === "Pantry")!.slug}`;
    const ask = kernel.approvals.pending().find((a) => a.conversationId === child())!;
    await decide(kernel, ask.id);
    await vi.waitFor(() => expect(answers(kernel.sessions.get(project))).toHaveLength(1));
    expect(answers(kernel.sessions.get(project))[0]).toContain("Left the notes as they were.");
    await new Promise((r) => setTimeout(r, 20));
    expect(answers(kernel.sessions.get(project))).toHaveLength(1);
  });

  it("tells the chat that asked when a restart stopped the chat it handed work to", async () => {
    sdk.plays.push({ when: CHILD, run: () => new Promise<string>(() => undefined) });
    sdk.plays.push({ when: "root router", run: async (o) => (await createChild(o), "Started.") });
    await kernel.handleOrchestratorTurn("make me a cram sheet", { owner: true });
    await vi.waitFor(() => expect(kernel.busyConversations()).toContain(child()));
    kernel.close();
    kernel = await boot();
    kernel.markInterrupted();
    kernel.markInterrupted();
    const lines = kernel.sessions.get(ROOT).flatMap((m) => m.content.map((b) => (b.type === "text" ? b.text : "")));
    expect(lines.filter((l) => l.includes("was stopped by a restart before it answered"))).toHaveLength(1);
  });
});
