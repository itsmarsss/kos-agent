import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import { resultText } from "../models/heard.js";
import type { GenerateRequest, ModelResponse } from "../models/types.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Kernel, orchestratorId, projectBrief } from "./kernel.js";
import { readSkills, skillHash } from "../skills/manifest.js";
import { legacySkillHash } from "../skills/migrate.js";
import { SKILLS_KEY, parseSkillSettings } from "../skills/settings.js";
import type { Conversation } from "./conversations.js";
import { isKernelTable } from "../tools/fence.js";
import { SurfaceDownError, type NotifyPayload } from "../tools/notify.js";
import { BindingGoneError, StoppedUnreadError } from "../channels/types.js";
import type { DiscordServices, ServerPlace } from "../tools/discord.js";
import { toPdf } from "../tools/pdf.js";
import { PICTURES } from "../files/images.fixture.js";
import { pdfOf } from "../files/pdf.fixture.js";
import { bodyHexOf } from "@kos/shared";
import { primarySessionId, upkeepSessionId } from "./session.js";
import { BEHAVIOUR_KEY } from "./behaviour.js";
import { conversationEvents } from "./transcript.js";

/** Inference stub: optionally emits one tool call on the first turn. */
/** The tool results of a request as the model reads them, the owner's words joined in. */
function resultsSent(request: GenerateRequest): string {
  return request.messages
    .flatMap((m) => m.content)
    .flatMap((b) => (b.type === "tool_result" ? [resultText(b)] : []))
    .join("\n");
}

function stubInference(script: ModelResponse[]): Inference {
  const queue = [...script];
  return {
    async generate(_t, _r: GenerateRequest): Promise<ModelResponse> {
      return (
        queue.shift() ?? {
          content: [{ type: "text", text: "done" }],
          stopReason: "end_turn",
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "stub",
        }
      );
    },
  };
}

describe("Kernel", () => {
  let root: string;
  let kernel: Kernel;

  afterEach(() => {
    kernel?.close();
    rmSync(root, { recursive: true, force: true });
  });

  async function boot(
    inference: Inference,
    notify?: (payload: { text: string }) => Promise<void>,
    discord?: DiscordServices,
  ): Promise<Kernel> {
    root = mkdtempSync(join(tmpdir(), "kos-kernel-"));
    return Kernel.boot({
      rootDir: root,
      secrets: new SecretsRegistry(),
      inference,
      ...(notify ? { notify } : {}),
      ...(discord ? { discord } : {}),
      profileOverrides: { name: "Kenny", timezone: "UTC" },
    });
  }

  it("offers a stable tool set across turns regardless of wording", async () => {
    // The flicker: scope was inferred from the latest message alone, so a
    // follow-up matching no keyword changed which tools the model could see.
    const offered: string[][] = [];
    const inference: Inference = {
      async generate(_t, req: GenerateRequest): Promise<ModelResponse> {
        offered.push((req.tools ?? []).map((t) => t.name).sort());
        return {
          content: [{ type: "text", text: "ok" }],
          stopReason: "end_turn",
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "stub",
        };
      },
    };
    kernel = await boot(inference);

    await kernel.handleMessage("build me a budget tracker page");
    await kernel.handleMessage("add groceries for forty dollars");
    await kernel.handleMessage("thanks");

    expect(offered).toHaveLength(3);
    expect(offered[0]!.length).toBeGreaterThan(0);
    expect(offered[1]).toEqual(offered[0]);
    expect(offered[2]).toEqual(offered[0]);
  });

  it("tells a project's chat on the API loop where its files live", async () => {
    const systems: string[] = [];
    kernel = await boot({
      async generate(_t, req: GenerateRequest): Promise<ModelResponse> {
        systems.push(req.system ?? "");
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    const school = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Mokable", projectSlug: "school" }).id;
    await kernel.handleMessage("save the doc", { sessionId: school });
    await kernel.handleMessage("hello");
    expect(systems[0]).toContain("Your files live in projects/school/");
    expect(systems[1]).not.toContain("## Your files");
  });

  it("boots with first-party tool modules loaded", async () => {
    kernel = await boot(stubInference([]));
    expect(kernel.loadReport.failed).toEqual([]);
    for (const t of [
      "files.read",
      "sql",
      "notify",
      "http.fetch",
      "search.grep",
      "cron.schedule",
    ]) {
      expect(kernel.registry.has(t)).toBe(true);
    }
    expect(kernel.profile.name).toBe("Kenny");
  });

  it("runs a plain turn and returns the reply", async () => {
    kernel = await boot(
      stubInference([
        {
          content: [{ type: "text", text: "hello there" }],
          stopReason: "end_turn",
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "stub",
        },
      ]),
    );
    const res = await kernel.handleMessage("hi");
    expect(res.reply).toBe("hello there");
    expect(res.halted).toBe(false);
    expect(res.sessionId).toBeTruthy();
    expect(kernel.runs.recent()[0]?.status).toBe("ok");
  });

  it("loads systems and tasks modules and keeps session history", async () => {
    kernel = await boot(
      stubInference([
        {
          content: [{ type: "text", text: "first" }],
          stopReason: "end_turn",
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "stub",
        },
        {
          content: [{ type: "text", text: "second" }],
          stopReason: "end_turn",
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "stub",
        },
      ]),
    );
    expect(kernel.registry.has("systems.project_create")).toBe(true);
    expect(kernel.registry.has("tasks.add")).toBe(true);
    expect(kernel.crons.list().some((j) => j.name === "kos.backup")).toBe(true);
    await kernel.handleMessage("hi");
    await kernel.handleMessage("again");
    expect(kernel.sessions.get("chat:owner").length).toBeGreaterThanOrEqual(2);
  });

  it("keeps the time the owner's words were said, not the time the turn that answered them ended", async () => {
    kernel = await boot({
      async generate() {
        await new Promise((done) => setTimeout(done, 40));
        return { content: [{ type: "text", text: "There." }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Times" }).id;
    const before = Date.now();
    await kernel.handleMessage("where is it", { sessionId: chat });
    const [asked, answered] = kernel.sessions.get(chat);
    expect(asked?.at).toBeGreaterThanOrEqual(before);
    expect(answered!.at! - asked!.at!).toBeGreaterThanOrEqual(35);
  });

  it("keeps the time a retried message with a file was said, as it keeps the file", async () => {
    kernel = await boot({
      async generate() {
        await new Promise((done) => setTimeout(done, 40));
        return { content: [{ type: "text", text: "Read it." }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Retry" }).id;
    kernel.sessions.set(chat, [
      { role: "user", content: [{ type: "text", text: "summarise this" }, { type: "file", name: "notes.txt", text: "a b c" }] },
      { role: "assistant", content: [{ type: "text", text: "Earlier answer." }] },
    ]);
    await kernel.rewind(chat, 0);
    const [asked, answered] = kernel.sessions.get(chat);
    expect(asked?.content.some((b) => b.type === "file")).toBe(true);
    expect(answered!.at! - asked!.at!).toBeGreaterThanOrEqual(35);
  });

  it("hears what the owner says while a turn runs at its next step, in that turn, and leaves another's words to a turn of their own", async () => {
    const step: ModelResponse = { content: [{ type: "tool_use", id: "t1", name: "files.write", input: { path: "scratch/a.txt", content: "a" } }], stopReason: "tool_use", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
    const said = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    const requests: GenerateRequest[] = [];
    let second: Promise<{ reply: string; steered?: boolean }> | undefined;
    let chat = "";
    kernel = await boot({
      async generate(_t, r) {
        requests.push(r);
        if (requests.length === 1) {
          // The owner speaks while the turn is on its first step.
          second = kernel.handleMessage("are you stuck on Next?", { sessionId: chat, owner: true });
          await new Promise((done) => setTimeout(done, 30));
          return step;
        }
        return said("Not stuck: Next was under the help tray, clicked it now.");
      },
    });
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Quiz" }).id;
    const first = await kernel.handleMessage("keep going", { sessionId: chat });
    expect(first.reply).toBe("Not stuck: Next was under the help tray, clicked it now.");
    // The second message was heard by the running turn, not run after it.
    expect(await second).toMatchObject({ reply: "", steered: true });
    expect(requests).toHaveLength(2);
    // It reached the model with the tool's result, under this turn's mark, which the turn was told.
    const sent = resultsSent(requests[1]!);
    const mark = /while you work · ([0-9a-f]{8})/.exec(sent)?.[1];
    expect(mark).toBeDefined();
    expect(sent).toContain(`[the owner, while you work · ${mark}]\nare you stuck on Next?`);
    expect(JSON.stringify(requests[0])).toContain(`this turn's mark`);
    // On the page it reads as the owner's words, after the step that heard them.
    const events = conversationEvents(kernel.sessions.get(chat));
    const order = events.map((e) => (e.kind === "message" ? `${e.role}:${e.text}` : e.kind));
    expect(order).toEqual(["you:keep going", "tool", "you:are you stuck on Next?", "kos:Not stuck: Next was under the help tray, clicked it now."]);
    expect(events.find((e) => e.kind === "tool")).toMatchObject({ result: expect.not.stringContaining("are you stuck") });
  });

  it("lets the owner steer a running turn from a device, typed or heard, twice in a row, and taints the turn with what came along", async () => {
    const step = (id: string): ModelResponse => ({ content: [{ type: "tool_use", id, name: "files.write", input: { path: `scratch/${id}.txt`, content: "a" } }], stopReason: "tool_use", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    const said = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    const requests: GenerateRequest[] = [];
    const sent: Promise<{ reply: string; steered?: boolean }>[] = [];
    const before: unknown[] = [];
    let chat = "";
    kernel = await boot({
      async generate(_t, r) {
        requests.push(r);
        if (requests.length === 1) {
          before.push(kernel.chatTaint(chat));
          // Typed in the Mac's chat, a window beside it: its title is not the owner's, and used to hold the words until the turn ended.
          sent.push(kernel.handleMessage("use the blue one", { sessionId: chat, owner: true, channel: "mac", context: "Said beside Keynote", contextRides: true, contextTaint: { kind: "doc", where: "Keynote's window" } }));
          await new Promise((done) => setTimeout(done, 30));
          return step("t1");
        }
        if (requests.length === 2) {
          // Heard by the microphone while KOS worked the device, and one more typed straight after.
          sent.push(kernel.handleMessage("and make it bigger", { sessionId: chat, owner: true, channel: "mac", spoken: true, duringSession: true }));
          sent.push(kernel.handleMessage("then save it", { sessionId: chat, owner: true, channel: "mac" }));
          await new Promise((done) => setTimeout(done, 30));
          return step("t2");
        }
        return said("Blue, bigger, saved.");
      },
    });
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Deck" }).id;
    const first = await kernel.handleMessage("restyle the chart", { sessionId: chat });
    expect(first.reply).toBe("Blue, bigger, saved.");
    // Each was taken by the running turn at its next step: none waited for it to end, and no turn ran after it.
    expect(await Promise.all(sent)).toEqual([expect.objectContaining({ steered: true }), expect.objectContaining({ steered: true }), expect.objectContaining({ steered: true })]);
    expect(requests).toHaveLength(3);
    expect(resultsSent(requests[1]!)).toMatch(/while you work · [0-9a-f]{8}\]\nuse the blue one/);
    expect(resultsSent(requests[2]!)).toMatch(/while you work · [0-9a-f]{8}\]\nand make it bigger[\s\S]*then save it/);
    // The turn is told which words a microphone heard, under its own mark, and says nothing of the kind about typed ones.
    expect(resultsSent(requests[1]!)).not.toContain("Heard by the microphone");
    expect(resultsSent(requests[2]!)).toMatch(/and make it bigger\n\n\[how those words came · [0-9a-f]{8}\]\nHeard by the microphone while KOS worked that device, not typed[^\n]*\n\n\[the owner, while you work · [0-9a-f]{8}\]\nthen save it$/);
    // Clean until it took them; from then on it has read what they brought, so nothing it does rides Auto or a saved yes.
    expect(before).toEqual([[]]);
    expect(kernel.chatTaint(chat)).toEqual([{ kind: "doc", where: "Keynote's window" }, { kind: "speech" }]);
    const events = conversationEvents(kernel.sessions.get(chat));
    expect(events.filter((e) => e.kind === "message" && e.role === "you").map((e) => (e as { text: string }).text)).toEqual(["restyle the chart", "use the blue one", "and make it bigger", "then save it"]);
  });

  it("opens no turn as the owner's own words on what a microphone heard over a session", async () => {
    kernel = await boot(stubInference([]));
    const built = vi.spyOn(kernel as unknown as { guardedTools(deps: { ownWords?: boolean; said?: string; origin?: { surface: string; said?: string } }): unknown }, "guardedTools");
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Video" }).id;
    await kernel.handleMessage("go to shop.test", { sessionId: chat, owner: true, channel: "mac", spoken: true });
    // Heard with no session under it: the owner's words, naming the site and able to start a session there.
    expect(built.mock.calls.at(-1)?.[0]).toMatchObject({ ownWords: true, said: "go to shop.test", origin: { surface: "mac", said: "go to shop.test" } });
    await kernel.handleMessage("go to shop.test", { sessionId: chat, owner: true, channel: "mac", spoken: true, duringSession: true });
    // Heard while KOS worked the device: a video saying it is not the owner naming it. Auto, a browsing grant and a start with no ask all need ownWords.
    const heard = built.mock.calls.at(-1)?.[0];
    expect(heard?.ownWords).toBe(false);
    expect(heard?.said).toBeUndefined();
    expect(heard?.origin).toEqual({ surface: "mac" });
  });

  it("runs no turn on words a microphone heard that were still waiting when the owner stopped, and says so", async () => {
    const said = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    const sent: Promise<unknown>[] = [];
    let calls = 0;
    let chat = "";
    const read: string[] = [];
    kernel = await boot({
      async generate(_t, r) {
        calls += 1;
        read.push(JSON.stringify(r.messages));
        if (calls > 1) return said("Saved.");
        sent.push(kernel.handleMessage("buy the first one", { sessionId: chat, owner: true, channel: "mac", spoken: true, duringSession: true }));
        sent.push(kernel.handleMessage("then save it", { sessionId: chat, owner: true, channel: "mac" }).catch((err: unknown) => err));
        await new Promise((done) => setTimeout(done, 30));
        kernel.stop(chat);
        return said("never said");
      },
    });
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Shop" }).id;
    await kernel.handleMessage("compare the two", { sessionId: chat });
    const [, typed] = await Promise.all(sent);
    // Neither runs: the typed words are handed back to the box they came from, and the heard ones are said in the chat.
    expect(calls).toBe(1);
    expect(typed).toBeInstanceOf(StoppedUnreadError);
    expect(kernel.pending.forConversation(chat)).toEqual([]);
    const events = conversationEvents(kernel.sessions.get(chat));
    expect(events.filter((e) => e.kind === "message" && e.role === "you").map((e) => (e as { text: string }).text)).toEqual(["compare the two"]);
    expect(JSON.stringify(kernel.sessions.get(chat))).toContain("Heard before you stopped KOS, and not run:\\n> buy the first one");
    expect(kernel.chatTaint(chat)).toEqual([]);
    // The line is the owner's to read in the chat, and no model's: the words KOS did not run are not handed to the
    // next turn as something KOS itself said, in a chat that is not tainted by them.
    expect(events.some((e) => e.kind === "message" && e.role === "kos" && (e as { text: string }).text.includes("> buy the first one"))).toBe(true);
    await kernel.handleMessage("and the receipt?", { sessionId: chat });
    expect(read).toHaveLength(2);
    expect(read[1]).not.toContain("then save it");
    for (const request of read.slice(1)) expect(request).not.toContain("buy the first one");
    // Kept through the turns that followed, which rewrite the chat's history.
    expect(JSON.stringify(kernel.sessions.get(chat))).toContain("> buy the first one");
  });

  it("hears words said beside a device's chat mid-turn with where they were said, but not as their words", async () => {
    const step: ModelResponse = { content: [{ type: "tool_use", id: "t1", name: "files.write", input: { path: "scratch/a.txt", content: "a" } }], stopReason: "tool_use", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
    const said = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    const requests: GenerateRequest[] = [];
    let second: Promise<{ reply: string; steered?: boolean }> | undefined;
    let other: Promise<{ reply: string; steered?: boolean }> | undefined;
    let chat = "";
    kernel = await boot({
      async generate(_t, r) {
        requests.push(r);
        if (requests.length === 1) {
          second = kernel.handleMessage("use the blue one", { sessionId: chat, owner: true, context: "Said beside their tab at https://shop.test/mugs", contextRides: true });
          // A context that is more than where: still held for a turn of its own.
          other = kernel.handleMessage("and this?", { sessionId: chat, owner: true, context: "Replying to a message by Sam" });
          await new Promise((done) => setTimeout(done, 30));
          return step;
        }
        return said("Blue it is.");
      },
    });
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Mugs" }).id;
    await kernel.handleMessage("pick a mug", { sessionId: chat });
    expect(await second).toMatchObject({ steered: true });
    expect((await other)?.steered).toBeUndefined();
    const sent = resultsSent(requests[1]!);
    expect(sent).toMatch(/while you work · [0-9a-f]{8}\]\nuse the blue one\n\n\[where the owner said that · [0-9a-f]{8}\]\nSaid beside their tab at https:\/\/shop.test\/mugs/);
    const events = conversationEvents(kernel.sessions.get(chat));
    expect(events.filter((e) => e.kind === "message" && e.role === "you").map((e) => (e as { text: string }).text)).toEqual(["pick a mug", "use the blue one", "and this?"]);
  });

  it("hears words said mid-turn as they were edited while waiting, and not at all once dropped", async () => {
    const step: ModelResponse = { content: [{ type: "tool_use", id: "t1", name: "files.write", input: { path: "scratch/a.txt", content: "a" } }], stopReason: "tool_use", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
    const said = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    const requests: GenerateRequest[] = [];
    const seconds: Promise<{ reply: string; steered?: boolean; dropped?: boolean }>[] = [];
    let chat = "";
    kernel = await boot({
      async generate(_t, r) {
        requests.push(r);
        if (requests.length === 1) {
          seconds.push(kernel.handleMessage("use the blue one", { sessionId: chat, channel: "dashboard", owner: true }));
          seconds.push(kernel.handleMessage("never mind this", { sessionId: chat, owner: true }));
          await new Promise((done) => setTimeout(done, 30));
          // Edited and dropped on the dashboard while the step runs.
          const [blue, never] = kernel.pending.forConversation(chat);
          kernel.pending.edit(blue!.id, "use the red one");
          kernel.pending.remove(never!.id);
          return step;
        }
        return said("Red it is.");
      },
    });
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Paint" }).id;
    const heard: unknown[] = [];
    kernel.progress.subscribe((e) => void (e.kind === "heard" && heard.push(e)));
    // Modules hear it too: a no the owner gave earlier in the turn may no longer stand.
    const told: string[] = [];
    kernel.bus.on("turn:heard", (e) => void told.push(e.conversationId));
    expect((await kernel.handleMessage("paint it", { sessionId: chat })).reply).toBe("Red it is.");
    expect(told).toEqual([chat]);
    expect(await seconds[0]).toMatchObject({ steered: true });
    expect(await seconds[1]).toMatchObject({ reply: "", dropped: true });
    expect(requests).toHaveLength(2);
    const sent = JSON.stringify(requests[1]);
    expect(sent).toContain("use the red one");
    expect(sent).not.toContain("use the blue one");
    expect(sent).not.toContain("never mind this");
    expect(kernel.pending.forConversation(chat)).toEqual([]);
    // Told as heard, for a surface showing the chat elsewhere; the dropped words are not.
    expect(heard).toEqual([{ kind: "heard", conversationId: chat, said: "use the red one", pendingId: expect.any(Number), from: "dashboard" }]);
  });

  it("runs words said too late for a step as a turn of their own", async () => {
    const said = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    let calls = 0;
    let second: Promise<{ reply: string; steered?: boolean }> | undefined;
    let chat = "";
    kernel = await boot({
      async generate() {
        calls++;
        if (calls === 1) {
          // Said while the turn writes its answer: no step is left to hear it.
          second = kernel.handleMessage("and the next one?", { sessionId: chat, owner: true });
          await new Promise((done) => setTimeout(done, 30));
          return said("Done with that one.");
        }
        return said("On to the next.");
      },
    });
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Quiz" }).id;
    const starts: { pendingId?: number; said?: string }[] = [];
    kernel.progress.subscribe((e) => void (e.kind === "turn-start" && starts.push(e)));
    expect((await kernel.handleMessage("do this one", { sessionId: chat })).reply).toBe("Done with that one.");
    expect(await second).toMatchObject({ reply: "On to the next." });
    expect(calls).toBe(2);
    // The turn it runs as names the row it waited as, so a page showing that row waiting lets it go.
    expect(starts.map((s) => s.pendingId !== undefined)).toEqual([false, true]);
    expect(starts[1]?.said).toBe("and the next one?");
  });

  it("executes a safe tool call end to end (files.write then notify)", async () => {
    const sent: string[] = [];
    kernel = await boot(
      stubInference([
        {
          content: [
            {
              type: "tool_use",
              id: "t1",
              name: "files.write",
              input: { path: "scratch/note.txt", content: "saved" },
            },
          ],
          stopReason: "tool_use",
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "stub",
        },
        {
          content: [{ type: "text", text: "wrote the file" }],
          stopReason: "end_turn",
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "stub",
        },
      ]),
      async (payload) => {
        sent.push(payload.text);
      },
    );
    const res = await kernel.handleMessage("save a note");
    expect(res.reply).toBe("wrote the file");
    // the safe tool ran and was audited
    expect(kernel.audit.recent().some((a) => a.tool === "files.write")).toBe(true);
  });

  it("leaves a message for the owner on the dashboard while the surface is down", async () => {
    const step = (name: string, input: Record<string, unknown>): ModelResponse => ({
      content: [{ type: "tool_use", id: name, name: "notify", input }],
      stopReason: "tool_use",
      usage: { inputTokens: 0, outputTokens: 0 },
      model: "stub",
    });
    const done: ModelResponse = { content: [{ type: "text", text: "told you" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
    // Discord is wired but mid-login: the host's notify says so, and the
    // message used to come back to the agent as a tool error, which marked
    // the job failing and had the caretaker open a fix chat for nothing.
    kernel = await boot(stubInference([step("n1", { text: "the oven is done" }), done]), async () => {
      throw new SurfaceDownError("discord", []);
    });
    const primary = primarySessionId(kernel.profile.ownerId);
    const before = kernel.sessions.get(primary).length;
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Kitchen" });
    await kernel.handleMessage("tell me when the oven is done", { sessionId: c.id });
    const notified = kernel.audit.recent().filter((a) => a.tool === "notify");
    const owner = notified.find((a) => a.args.includes("the oven is done"));
    expect(owner).toMatchObject({ isError: false });
    expect(owner!.result).toContain("discord is not connected right now");
    expect(JSON.stringify(kernel.sessions.get(primary).slice(before))).toContain("the oven is done");
    // A channel has no dashboard to fall back to. Called straight, since in
    // a turn speaking in public waits on the owner first.
    const room = await kernel.registry.execute("notify", { text: "hello room", to: "channel:123" });
    expect(room.isError).toBe(true);
    expect(room.content).toContain("is not connected right now");
  });

  it("tags a blob's message with the blob's name and colour, and leaves KOS's own untagged", async () => {
    const step = (name: string, text: string): ModelResponse => ({
      content: [{ type: "tool_use", id: name, name: "notify", input: { text } }],
      stopReason: "tool_use",
      usage: { inputTokens: 0, outputTokens: 0 },
      model: "stub",
    });
    const done: ModelResponse = { content: [{ type: "text", text: "sent" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
    const seen: NotifyPayload[] = [];
    kernel = await boot(stubInference([step("n1", "the day is done"), done, step("n2", "hi from kos"), done]), async (payload) => {
      seen.push(payload as NotifyPayload);
    });
    // The surface is told who is speaking, so a blob's message does not read as KOS's.
    kernel.roles.write({ name: "recap", description: "Sums up the day", brief: "You recap.", memory: "own" });
    await kernel.handleMessage("send it", { sessionId: kernel.ensureAgentConversation("recap").id });
    expect(seen[0]).toMatchObject({ text: "the day is done", from: { name: "Recap", colour: bodyHexOf("recap") } });
    // The blob's face rides along as a picture, and is kept in its folder for anything to reuse.
    expect(Buffer.from(seen[0]!.from!.avatar!, "base64").subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(existsSync(join(root, "blobs", "recap", "face.png"))).toBe(true);
    expect(readFileSync(join(root, "blobs", "recap", "face.svg"), "utf8")).toContain("<svg");
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Kitchen" });
    await kernel.handleMessage("say hi", { sessionId: c.id });
    expect(seen[1]).toMatchObject({ text: "hi from kos" });
    expect(seen[1]).not.toHaveProperty("from");
  });

  it("names who is asking for an approval by the chat the owner knows", async () => {
    kernel = await boot(stubInference([]));
    kernel.roles.write({ name: "recap", description: "Sums up the day", brief: "You recap.", memory: "own" });
    const thread = kernel.ensureAgentConversation("recap");
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Kitchen" });
    expect(kernel.askerOf(thread.id)).toEqual({ name: "Recap", conversationId: thread.id });
    expect(kernel.askerOf(chat.id)).toEqual({ name: "Kitchen", conversationId: chat.id });
    expect(kernel.askerOf(`orchestrator:${kernel.profile.ownerId}`)).toEqual({ name: "KOS", conversationId: `orchestrator:${kernel.profile.ownerId}` });
    expect(kernel.askerOf(null)).toBeUndefined();
    expect(kernel.askerOf("nope")).toBeUndefined();
  });

  it("keeps a surface that keeps to its own chats off a project's", async () => {
    kernel = await boot(stubInference([]));
    const res = await kernel.handleChannelTurn({ text: "/project Garden", userId: "owner", channel: "chrome", contained: true });
    expect(res.isCommand).toBe(true);
    expect(res.reply).toMatch(/dashboard/);
    expect(kernel.conversations.get("project:garden")).toBeUndefined();
    expect(kernel.conversations.get(res.conversationId)?.channel).toBe("chrome");
  });

  it("runs a server channel's words where the channel is bound, and lays the channels out from what exists", async () => {
    const answer = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    kernel = await boot(stubInference([answer("In the garden."), answer("In the thread."), answer("Recap here."), answer("KOS here.")]));
    const garden = kernel.standUpProject({ name: "My Garden", type: "tracker" });
    kernel.roles.write({ name: "recap", description: "Sums up the day", brief: "You recap.", memory: "own" });
    // The project's channel runs its orchestrator.
    const inProject = await kernel.handleChannelTurn({ text: "what's growing", userId: "owner", channel: "discord", conversationId: `project:${garden.slug}` });
    expect(inProject).toMatchObject({ conversationId: `project:${garden.slug}`, reply: "In the garden." });
    expect(JSON.stringify(kernel.sessions.get(`project:${garden.slug}`))).toContain("what's growing");
    // A thread under it is a new chat of the project, titled as the thread, kept for the next message.
    const inThread = await kernel.handleChannelTurn({ text: "seeds?", userId: "owner", channel: "discord", conversationId: "discord:thread:t9", newIn: { projectSlug: garden.slug, title: "Seeds", threadId: "t9" } });
    expect(inThread.conversationId).toBe("discord:thread:t9");
    expect(kernel.conversations.get("discord:thread:t9")).toMatchObject({ title: "Seeds", projectSlug: garden.slug, channel: "discord" });
    // A blob's channel runs the blob's own thread, and the answer is tagged as its own.
    const inBlob = await kernel.handleChannelTurn({ text: "what did I do", userId: "owner", channel: "discord", conversationId: "agent:recap" });
    expect(inBlob).toMatchObject({ conversationId: "agent:recap", reply: "Recap here.", from: { name: "Recap" } });
    // KOS's own channel is the root.
    const atRoot = await kernel.handleChannelTurn({ text: "hello", userId: "owner", channel: "discord", conversationId: "orchestrator:owner" });
    expect(atRoot).toMatchObject({ conversationId: "orchestrator:owner", reply: "KOS here." });
    expect(atRoot).not.toHaveProperty("from");
    // A channel bound to something gone is said so, not answered as nobody.
    await expect(kernel.handleChannelTurn({ text: "x", userId: "owner", channel: "discord", conversationId: "agent:nobody" })).rejects.toThrow(/no blob called nobody/);
    await expect(kernel.handleChannelTurn({ text: "x", userId: "owner", channel: "discord", conversationId: "project:gone" })).rejects.toThrow(/no project called gone/);
    // The plan: KOS, approvals, each project (the workspace's own included), each blob, with the binding in the topic.
    const plan = kernel.surfaceChannels();
    expect(plan.slice(0, 2)).toEqual([
      { key: "orchestrator:owner", name: "kos", topic: "kos:orchestrator:owner · KOS", category: "KOS", audience: "owner", fixed: true },
      { key: "needs-you", name: "needs-you", topic: "kos:needs-you · Approvals", category: "KOS", audience: "owner", fixed: true },
    ]);
    // Blobs under Blobs; projects under Projects, each with a thread per chat in it (the thread chat made above).
    expect(plan).toEqual(expect.arrayContaining([{ key: "agent:recap", name: "recap", topic: "kos:agent:recap · Recap", category: "Blobs", audience: "owner" }]));
    const gardenPlan = plan.find((c) => c.key === `project:${garden.slug}`)!;
    expect(gardenPlan).toMatchObject({ name: "my-garden", topic: `kos:project:${garden.slug} · My Garden`, category: "Projects", audience: "owner" });
    expect(gardenPlan.threads).toEqual([{ conversationId: "discord:thread:t9", title: "Seeds" }]);
    // The owner's own thread is bound to the chat made from it, so no second thread is made for it.
    expect(kernel.threadBindings()).toEqual({ t9: "discord:thread:t9" });
    // A thread KOS made is remembered as its chat.
    kernel.bindThread("t42", "agent:recap");
    expect(kernel.threadBindings()).toEqual({ t9: "discord:thread:t9", t42: "agent:recap" });
    expect(plan.every((c) => /^[a-z0-9-]+$/.test(c.name))).toBe(true);
    // Everything is the owner's alone until they say otherwise, one channel at a time; KOS's own and the approvals always.
    expect(plan.every((c) => c.audience === "owner")).toBe(true);
    expect(plan.filter((c) => c.fixed).map((c) => c.key)).toEqual(["orchestrator:owner", "needs-you"]);
    kernel.setChannelAudience(`project:${garden.slug}`, "everyone");
    expect(kernel.channelAudiences()).toEqual({ [`project:${garden.slug}`]: "everyone" });
    expect(kernel.surfaceChannels().find((c) => c.key === `project:${garden.slug}`)?.audience).toBe("everyone");
    kernel.setChannelAudience(`project:${garden.slug}`, "owner");
    expect(kernel.channelAudiences()).toEqual({});
  });

  it("finds a chat bound to a thread KOS made beside the owner's own, and rebinds it to the owner's without deleting either", async () => {
    kernel = await boot(stubInference([]));
    const garden = kernel.standUpProject({ name: "Garden", type: "tracker" });
    // Before the owner's thread was bound: a chat from it, and a second thread the layout made for that chat.
    kernel.conversations.create({ id: "discord:thread:t1", userId: "owner", title: "Seeds", channel: "discord", projectSlug: garden.slug });
    kernel.bindThread("k9", "discord:thread:t1");
    // One that is right already, and an ordinary chat with KOS's thread, are left alone.
    kernel.conversations.create({ id: "discord:thread:t2", userId: "owner", title: "Soil", channel: "discord" });
    kernel.bindThread("t2", "discord:thread:t2");
    kernel.bindThread("k8", "ordinary");
    // A message there now does not add a second binding: that is the helper's to fix.
    kernel.boundConversation("discord:thread:t1", "owner", "discord", { title: "Seeds", threadId: "t1" });
    expect(kernel.ownerThreadDuplicates()).toEqual([{ conversationId: "discord:thread:t1", title: "Seeds", ownerThread: "t1", madeThreads: ["k9"] }]);
    expect(kernel.threadBindings()).toEqual({ k9: "discord:thread:t1", t2: "discord:thread:t2", k8: "ordinary" });
    expect(kernel.rebindOwnerThreads()).toHaveLength(1);
    expect(kernel.threadBindings()).toEqual({ t2: "discord:thread:t2", k8: "ordinary", t1: "discord:thread:t1" });
    expect(kernel.ownerThreadDuplicates()).toEqual([]);
  });

  it("never makes a deleted chat again from a stale binding, and says a room's binding is gone in so many words", async () => {
    kernel = await boot(stubInference([]));
    const seed = { title: "Seeds", threadId: "t1" };
    kernel.boundConversation("discord:thread:t1", "owner", "discord", seed);
    kernel.conversations.remove("discord:thread:t1");
    expect(() => kernel.boundConversation("discord:thread:t1", "owner", "discord", seed)).toThrow(BindingGoneError);
    expect(kernel.conversations.get("discord:thread:t1")).toBeUndefined();
    // A channel bound by topic to a chat id that is gone makes nothing either.
    expect(() => kernel.boundConversation("c-deleted:owner", "owner", "discord")).toThrow(/bound to a chat that is gone/);
    expect(() => kernel.boundConversation("project:gone", "owner", "discord")).toThrow(BindingGoneError);
    // A new thread of the owner's still makes its chat.
    expect(kernel.boundConversation("discord:thread:t2", "owner", "discord", { title: "Soil", threadId: "t2" }).title).toBe("Soil");
  });

  it("tells the bus what each turn said, and where the words came in", async () => {
    const answer = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    kernel = await boot(stubInference([answer("Three things."), answer("From Discord.")]));
    const said: { conversationId: string; text: string; reply: string; origin: string; channel: string | null }[] = [];
    kernel.bus.on("turn:said", (e) => {
      said.push({ conversationId: e.conversationId, text: e.text, reply: e.reply, origin: e.origin, channel: e.channel });
    });
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Kitchen" });
    await kernel.handleMessage("what did I do?", { sessionId: c.id });
    expect(said).toEqual([{ conversationId: c.id, text: "what did I do?", reply: "Three things.", origin: "owner", channel: null }]);
    // A turn from a surface names the surface, so a mirror of the chat there does not repeat it.
    // The live view is told where the words came from as the turn starts, not only when it ends.
    const starts: { said?: string; origin?: unknown }[] = [];
    kernel.progress.subscribe((e) => {
      if (e.kind === "turn-start" && e.conversationId === c.id) starts.push({ said: e.said, origin: e.origin });
    });
    await kernel.handleChannelTurn({ text: "and now?", userId: "owner", channel: "discord", conversationId: c.id, room: { kind: "channel", id: "c9", name: "kitchen" } });
    expect(starts).toEqual([{ said: "and now?", origin: { via: "discord", room: { kind: "channel", id: "c9", name: "kitchen" } } }]);
    expect(said[1]).toMatchObject({ conversationId: c.id, text: "and now?", reply: "From Discord.", channel: "discord" });
    // Where each came from is kept with the words: nothing for the dashboard, the surface and room for Discord.
    const users = kernel.sessions.get(c.id).filter((m) => m.role === "user");
    expect(users[0]).not.toHaveProperty("origin");
    expect(users[1]?.origin).toEqual({ via: "discord", room: { kind: "channel", id: "c9", name: "kitchen" } });
  });

  it("tells a turn where it was said, as the surface knows it, and keeps none of it", async () => {
    const requests: GenerateRequest[] = [];
    kernel = await boot({
      async generate(_t, r) {
        requests.push(r);
        return { content: [{ type: "text", text: "A shop." }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    const beside = 'Said in the side panel of the owner\'s Chrome, beside their tab "Mugs" (https://shop.example/mugs).';
    const res = await kernel.handleChannelTurn({ text: "what is this page", userId: kernel.profile.ownerId, channel: "chrome", context: beside });
    const sent = JSON.stringify(requests.at(-1));
    expect(sent).toContain("beside their tab");
    // The panel's own house style rides in the system prompt.
    expect(sent).toContain("Replying in the Chrome side panel");
    // The words are kept; where the owner was standing when they said them is not.
    const kept = JSON.stringify(kernel.sessions.get(res.conversationId));
    expect(kept).toContain("what is this page");
    expect(kept).not.toContain("beside their tab");
  });

  it("keeps a guest a guest in a project's own channel, and says who dispatched a turn", async () => {
    const requests: GenerateRequest[] = [];
    const reply = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    kernel = await boot({
      async generate(_t, r) {
        requests.push(r);
        return reply("Noted.");
      },
    });
    const club = kernel.standUpProject({ name: "Club", type: "club" });
    const projectChat = `project:${club.slug}`;
    // A guest's words in the project's channel used to lose the guest on the way to the project's chat.
    await kernel.handleChannelTurn({
      text: "add me and @Splat",
      userId: kernel.profile.ownerId,
      channel: "discord",
      conversationId: projectChat,
      guest: { id: "u2", name: "Ana" },
      room: { kind: "channel", id: "c3", name: "club" },
      members: [{ id: "306", name: "Splat" }],
      attachments: [{ name: "secret.txt", mediaType: "text/plain", data: Buffer.from("x").toString("base64") }],
    });
    const guestRequest = requests.at(-1)!;
    expect(JSON.stringify(guestRequest)).toContain("from Ana, a member of the channel, not the owner");
    // A guest's turn reaches the chat's data and the channel, not the owner's files or memory; a guest's file is neither kept nor read.
    const offered = (guestRequest.tools ?? []).map((t) => t.name);
    expect(offered).toContain("sql");
    expect(offered).toContain("chats.handoff");
    expect(offered).not.toContain("files.read");
    expect(offered).not.toContain("memory.recall");
    expect(offered).not.toContain("chats.create");
    expect(JSON.stringify(guestRequest)).toContain("They attached secret.txt: a guest's files are not kept or read");
    expect(existsSync(join(root, "projects", club.slug, "uploads", "secret.txt"))).toBe(false);
    // Who the words name, by id, so a name is never what the chat keeps.
    expect(JSON.stringify(requests.at(-1))).toContain("@Splat is Discord member 306");
    const guestTurn = kernel.sessions.get(projectChat).filter((m) => m.role === "user").at(-1);
    expect(guestTurn?.origin).toEqual({ via: "discord", room: { kind: "channel", id: "c3", name: "club" }, from: { kind: "guest", name: "Ana", id: "u2" } });
    // Dispatched from a chat: the turn knows which.
    const target = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Helper" });
    await kernel.dispatchTo(target.id, "do the thing", projectChat);
    expect(kernel.sessions.get(target.id).filter((m) => m.role === "user").at(-1)?.origin).toEqual({ via: "dispatch", from: { kind: "chat", id: projectChat, name: "Club orchestrator" } });
  });

  it("shows a turn its own project's tables, Maintenance every project's, and a loose chat none; Maintenance carries its own brief", async () => {
    kernel = await boot(stubInference([]));
    const books = kernel.standUpProject({ name: "Books", type: "tracker" });
    const garden = kernel.standUpProject({ name: "Garden", type: "notes" });
    kernel.workspace.db.exec("CREATE TABLE books_items (id INTEGER PRIMARY KEY, title TEXT)");
    kernel.workspace.db.exec("CREATE TABLE garden_beds (id INTEGER PRIMARY KEY)");
    expect(kernel.schemasFor(books.slug).map((s) => [s.slug, s.tables.map((t) => t.name)])).toEqual([["books", ["books_items"]]]);
    expect(kernel.schemasFor(garden.slug).map((s) => s.slug)).toEqual(["garden"]);
    expect(kernel.schemasFor(undefined)).toEqual([]);
    expect(kernel.schemasFor("nowhere")).toEqual([]);
    expect(kernel.schemasFor("maintenance").map((s) => s.slug).sort()).toEqual(["books", "garden"]);
    // The repair shop's orchestrator says what it is for; any other project's says the ordinary thing.
    expect(kernel.ensureProjectConversation("maintenance").brief).toContain("where KOS repairs itself");
    expect(kernel.ensureProjectConversation(books.slug).brief).toContain('orchestrator for the project "Books"');
  });

  it("brings a project chat's brief as an older KOS wrote it up to date, and keeps one the owner set", async () => {
    kernel = await boot(stubInference([]));
    const books = kernel.standUpProject({ name: "Books", type: "tracker" });
    const garden = kernel.standUpProject({ name: "Garden", type: "notes" });
    const old = kernel.ensureProjectConversation(books.slug);
    kernel.conversations.setBrief(old.id, projectBrief("Books", books.slug, false));
    expect(kernel.ensureProjectConversation(books.slug).brief).toBe(projectBrief("Books", books.slug));
    const own = kernel.ensureProjectConversation(garden.slug);
    kernel.conversations.setBrief(own.id, "Keep it short.");
    expect(kernel.ensureProjectConversation(garden.slug).brief).toBe("Keep it short.");
  });

  it("refuses to pass work back to a chat it came through, or on a fourth time", async () => {
    // Each turn hands the work on to the next chat in the script, through the tool, as an agent would.
    // Which chat a turn is comes from its brief: the kernel's own notion of
    // the current chat is a turn-level field, and two lanes run here at once.
    const ids = new Map<string, string>();
    const route = new Map<string, string>();
    const outcomes: string[] = [];
    let turns = 0;
    kernel = await boot({
      async generate(_t, r) {
        turns += 1;
        const here = ids.get(/You are chat (\w)\./.exec(r.system ?? "")?.[1] ?? "") ?? "";
        const next = route.get(here);
        const last = r.messages[r.messages.length - 1];
        const result = last?.content.find((b) => b.type === "tool_result") as { content?: string } | undefined;
        if (result?.content) {
          outcomes.push(`${here}: ${result.content}`);
          return { content: [{ type: "text", text: "noted" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
        }
        if (!next) return { content: [{ type: "text", text: "done here" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
        return {
          content: [{ type: "tool_use", id: `h${turns}`, name: "chats.handoff", input: { to: next, brief: "the brief", ask: "carry on" } }],
          stopReason: "tool_use",
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "stub",
        };
      },
    });
    const chat = (letter: string): Conversation => {
      const made = kernel.conversations.create({ userId: kernel.profile.ownerId, title: letter, brief: `You are chat ${letter}.` });
      ids.set(letter, made.id);
      return made;
    };
    const [a, b, c, d, e] = ["A", "B", "C", "D", "E"].map(chat) as [Conversation, Conversation, Conversation, Conversation, Conversation];
    // A → B → A: the bounce is refused in B, and A's turn is not run again.
    route.set(b.id, a.id);
    await kernel.handoff({ from: a.id, to: b.id, brief: "start", ask: "go", by: "owner" });
    await vi.waitFor(() => expect(outcomes.length).toBe(1));
    expect(outcomes[0]).toContain(`${b.id}: `);
    expect(outcomes[0]).toMatch(/A already had this and passed it on \(A → B\)/);
    expect(outcomes[0]).toContain("reaches A as a note");
    // A → B → C → D → E: three hops run; the fourth is refused in D.
    outcomes.length = 0;
    route.set(b.id, c.id);
    route.set(c.id, d.id);
    route.set(d.id, e.id);
    await kernel.handoff({ from: a.id, to: b.id, brief: "start", ask: "go", by: "owner" });
    await vi.waitFor(() => expect(outcomes.some((o) => o.startsWith(`${d.id}: `))).toBe(true));
    const refused = outcomes.find((o) => o.startsWith(`${d.id}: `))!;
    expect(refused).toMatch(/passed through 3 chats already \(A → B → C → D\)/);
    expect(kernel.sessions.get(e.id)).toEqual([]);
    // The trail is the turn's: once it ends, a fresh message in D starts clean.
    await kernel.queue.drain();
    expect((await kernel.handoff({ from: d.id, to: e.id, brief: "fresh", by: "owner" })).conversationId).toBe(e.id);
  });

  it("speaks from a project's chats as its orchestrator and its agents by name, and announces a deleted chat", async () => {
    kernel = await boot({
      async generate() {
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    const club = kernel.standUpProject({ name: "Club", type: "club" });
    const agent = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Roster", projectSlug: club.slug });
    const root = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Loose" });
    expect(kernel.senderFor(`project:${club.slug}`)).toMatchObject({ name: "Club orchestrator", hook: "KOS" });
    expect(kernel.senderFor(`project:${club.slug}`)?.avatar).toBeTruthy();
    expect(kernel.senderFor(agent.id)).toMatchObject({ name: "Roster", hook: "KOS" });
    expect(kernel.senderFor(root.id)).toBeUndefined();
    // The same names where they ask: the root as KOS, the orchestrator with its project.
    expect(kernel.askerOf(`project:${club.slug}`)?.name).toBe("Club orchestrator");
    expect(kernel.askerOf(agent.id)?.name).toBe("Roster");
    expect(kernel.askerOf(`orchestrator:${kernel.profile.ownerId}`)?.name).toBe("KOS");
    expect(kernel.nameOf("project:maintenance")).toBe("Maintenance");
    expect(kernel.senderFor(undefined)).toBeUndefined();
    // Gone for good: the bus says so, and a thread bound to it is let go.
    const gone: string[] = [];
    kernel.bus.on("chat:deleted", (e) => {
      gone.push(e.conversationId);
    });
    kernel.bindThread("t1", agent.id);
    kernel.bindThread("t2", root.id);
    expect(kernel.threadsBound()).toEqual([
      { id: "t1", name: "Roster", channel: `project:${club.slug}`, conversationId: agent.id, projectSlug: club.slug, gone: false },
      { id: "t2", name: "Loose", channel: orchestratorId(kernel.profile.ownerId), conversationId: root.id, projectSlug: null, gone: false },
    ]);
    expect(kernel.conversations.remove(agent.id)).toBe(true);
    expect(gone).toEqual([agent.id]);
    // Until the thread goes, the binding marks it as a thread whose chat is gone.
    expect(kernel.threadsBound()[0]).toMatchObject({ id: "t1", gone: true, name: "(chat deleted)" });
    kernel.unbindThread("t1");
    expect(kernel.threadBindings()).toEqual({ t2: root.id });
  });

  it("keeps a channel's guests setting, and only writes a change", async () => {
    kernel = await boot({
      async generate() {
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    kernel.setChannelAudience("project:club", "guests");
    expect(kernel.channelAudiences()).toEqual({ "project:club": "guests" });
    kernel.setChannelAudience("project:club", "everyone");
    expect(kernel.channelAudiences()).toEqual({ "project:club": "everyone" });
    kernel.setChannelAudience("project:club", "owner");
    expect(kernel.channelAudiences()).toEqual({});
  });

  it("finds the kept file behind an attachment stored without its path", async () => {
    kernel = await boot({ async generate() { return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" }; } });
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Older" });
    mkdirSync(join(root, "uploads"), { recursive: true });
    writeFileSync(join(root, "uploads", "wout.pdf"), "pdf");
    expect(kernel.keptPathOf(c.id, "wout.pdf")).toBe("uploads/wout.pdf");
    expect(kernel.keptPathOf(c.id, "never.pdf")).toBeUndefined();
  });

  it("tells the turn what a channel named in a message is, and nothing of a # that names none", async () => {
    const requests: GenerateRequest[] = [];
    const reply = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    const known: ServerPlace[] = [{ id: "c1", name: "leetcode", kind: "channel", category: "Clubs", bound: "project:leetcode_daily", audience: "guests", url: "https://discord.com/channels/g1/c1" }];
    root = mkdtempSync(join(tmpdir(), "kos-kernel-"));
    kernel = await Kernel.boot({
      rootDir: root,
      secrets: new SecretsRegistry(),
      inference: {
        async generate(_t, r) {
          requests.push(r);
          return reply("Posted.");
        },
      },
      profileOverrides: { name: "Kenny", timezone: "UTC" },
      discord: { connected: () => true, known: () => known } as unknown as DiscordServices,
    });
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Clubs" });
    await kernel.handleMessage("post today's problem in #leetcode, then fix #3", { sessionId: c.id });
    const prompt = JSON.stringify(requests.at(-1));
    expect(prompt).toContain("Discord channel #leetcode (id c1), under Clubs: open to guests");
    expect(prompt).toContain("the home of the project @project:leetcode_daily");
    expect(prompt).toContain("notify to discord:channel:c1 posts there");
    expect(prompt).not.toContain("channel #3");
    // The same names stand beside ids on an approval card.
    expect(kernel.labelFor("channel", "c1")).toBe("#leetcode");
    expect(kernel.labelFor("approval", "999")).toBeUndefined();
    // An approval named in a message: what it would do, and what became of it.
    const ask = kernel.approvals.enqueue({ tool: "discord.audience", args: { channel: "c1", audience: "guests" }, riskTier: "risky", reason: "everyone on the server would read and write there" });
    expect(kernel.labelFor("approval", String(ask.id))).toBe(`approval #${ask.id}`);
    await kernel.handleMessage(`what happened with @approval:${ask.id}?`, { sessionId: c.id });
    const asked = JSON.stringify(requests.at(-1));
    expect(asked).toContain(`Approval #${ask.id}: Open #leetcode to everyone on the server, reading and writing; still waiting on the owner.`);
    expect(asked).toContain("It asked because: everyone on the server would read and write there");
    expect(kernel.labelFor("target", "discord:channel:c1")).toBe("#leetcode on Discord");
    expect(kernel.labelFor("target", "owner")).toBe("you");
  });

  it("keeps what came with a message as files where the chat lives, tells the turn, and tells the mirror", async () => {
    const requests: GenerateRequest[] = [];
    const reply = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    kernel = await boot({
      async generate(_t, r) {
        requests.push(r);
        return reply("Kept.");
      },
    });
    const files: { conversationId: string; files: { name: string; path: string }[] }[] = [];
    kernel.bus.on("turn:said", (e) => {
      files.push({ conversationId: e.conversationId, files: e.files });
    });
    const png = PICTURES["image/png"];
    // A root chat: the workspace's own uploads folder, as the file came.
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Receipts" });
    // The live view is told the kept files as the turn starts, so a page can show them at once.
    const started: unknown[] = [];
    kernel.progress.subscribe((e) => {
      if (e.kind === "turn-start" && e.conversationId === c.id) started.push(e.files);
    });
    await kernel.handleMessage("can you access this", { sessionId: c.id, attachments: [{ name: "receipt.png", mediaType: "image/png", data: png }] });
    expect(started[0]).toEqual([{ name: "receipt.png", path: "uploads/receipt.png" }]);
    expect(readFileSync(join(root, "uploads", "receipt.png"), "base64")).toBe(png);
    // The stored block knows where the file is, so the page can open it as itself.
    const user = kernel.sessions.get(c.id).find((m) => m.role === "user")!;
    expect((user.content as { type: string; path?: string }[]).find((b) => b.type === "image")?.path).toBe("uploads/receipt.png");
    expect(files.at(-1)).toEqual({ conversationId: c.id, files: [{ name: "receipt.png", path: "uploads/receipt.png" }] });
    // The model is told where, as a reference it can hand on.
    expect(JSON.stringify(requests.at(-1))).toContain("@file:uploads/receipt.png");
    // The same bytes sent again are the file already there; a different file under the same name is kept beside it, not over it.
    await kernel.handleMessage("again", { sessionId: c.id, attachments: [{ name: "receipt.png", mediaType: "image/png", data: png }] });
    expect(files.at(-1)!.files).toEqual([{ name: "receipt.png", path: "uploads/receipt.png" }]);
    await kernel.handleMessage("and this", { sessionId: c.id, attachments: [{ name: "receipt.png", mediaType: "image/png", data: PICTURES["image/jpeg"] }] });
    expect(files.at(-1)!.files).toEqual([{ name: "receipt.png", path: "uploads/receipt copy.png" }]);
    // A project's chat keeps them with the project; a blob's thread, in the blob's folder.
    const project = kernel.standUpProject({ name: "Garden", type: "notes" });
    await kernel.handleMessage("plan", { sessionId: project.conversationId, attachments: [{ name: "beds.pdf", mediaType: "application/pdf", data: toPdf([{ bed: "north" }], "Beds").toString("base64") }] });
    expect(files.at(-1)!.files).toEqual([{ name: "beds.pdf", path: `projects/${project.slug}/uploads/beds.pdf` }]);
    // The PDF itself is what is kept, not the text it was read as.
    expect(readFileSync(join(root, "projects", project.slug, "uploads", "beds.pdf")).subarray(0, 4).toString("ascii")).toBe("%PDF");
    kernel.roles.write({ name: "recap", description: "Sums up", brief: "You recap.", memory: "own" as const });
    const thread = kernel.ensureAgentConversation("recap");
    await kernel.handleMessage("file this", { sessionId: thread.id, attachments: [{ name: "../../notes.txt", mediaType: "text/plain", data: Buffer.from("hi").toString("base64") }] });
    // A name that tries to climb out is just a name.
    expect(files.at(-1)!.files).toEqual([{ name: "../../notes.txt", path: "blobs/recap/uploads/notes.txt" }]);
    expect(readFileSync(join(root, "blobs", "recap", "uploads", "notes.txt"), "utf8")).toBe("hi");
  });

  it("carries a promotion kept under the two-file hash over at boot, and names the ones it cannot", async () => {
    kernel = await boot(stubInference([]));
    const write = (name: string, body: string): void => {
      mkdirSync(join(root, "skills", name), { recursive: true });
      writeFileSync(join(root, "skills", name, "skill.json"), JSON.stringify({ name, description: "d", kind: "script", entry: "run.mjs" }));
      writeFileSync(join(root, "skills", name, "run.mjs"), body);
    };
    // With a helper beside it, so the folder hash is not the two-file one.
    write("board", "import './lib.mjs';");
    writeFileSync(join(root, "skills", "board", "lib.mjs"), "console.log('board')");
    write("drifted", "1");
    const record = (name: string) => readSkills(kernel.workspace).skills.find((s) => s.manifest.name === name)!;
    const legacy = { board: legacySkillHash(kernel.workspace, record("board")), drifted: legacySkillHash(kernel.workspace, record("drifted")) };
    writeFileSync(join(root, "skills", "drifted", "run.mjs"), "2");
    kernel.settings.set(SKILLS_KEY, { disabled: [], promoted: legacy });
    kernel.close();
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: stubInference([]), profileOverrides: { name: "Kenny", timezone: "UTC" } });
    const promoted = parseSkillSettings(kernel.settings.get(SKILLS_KEY)).promoted;
    expect(promoted).toEqual({ board: skillHash(kernel.workspace, record("board")) });
    expect(JSON.stringify(kernel.audit.recent(500)).includes("carried board")).toBe(true);
    expect(JSON.stringify(kernel.suggestions.pending())).toContain("drifted");
    // Told once: a second boot finds nothing to carry and nothing to tell.
    kernel.close();
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: stubInference([]), profileOverrides: { name: "Kenny", timezone: "UTC" } });
    expect(kernel.suggestions.pending().filter((x) => JSON.stringify(x).includes("drifted"))).toHaveLength(1);
  });

  it("names promotions an older workspace kept as names alone, once, and keeps none of them", async () => {
    kernel = await boot(stubInference([]));
    mkdirSync(join(root, "skills", "board"), { recursive: true });
    writeFileSync(join(root, "skills", "board", "skill.json"), JSON.stringify({ name: "board", description: "d", kind: "script", entry: "run.mjs" }));
    writeFileSync(join(root, "skills", "board", "run.mjs"), "1");
    kernel.settings.set(SKILLS_KEY, { disabled: ["pdf"], promoted: ["board"] });
    kernel.close();
    const reboot = () => Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: stubInference([]), profileOverrides: { name: "Kenny", timezone: "UTC" } });
    kernel = await reboot();
    expect(kernel.settings.get(SKILLS_KEY)).toEqual({ disabled: ["pdf"], promoted: {} });
    expect(JSON.stringify(kernel.suggestions.pending())).toContain("board");
    kernel.close();
    kernel = await reboot();
    expect(kernel.suggestions.pending().filter((x) => JSON.stringify(x).includes("board"))).toHaveLength(1);
  });

  it("lapses a deleted chat's asks, so a later yes runs nothing as nobody's", async () => {
    kernel = await boot(stubInference([]));
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Gone soon" });
    const ask = kernel.approvals.enqueue({ tool: "files.rm", args: { path: "notes/x.md" }, riskTier: "risky", reason: "r", conversationId: c.id });
    kernel.conversations.remove(c.id);
    expect(kernel.approvals.get(ask.id)?.status).toBe("expired");
    expect((await kernel.approve(ask.id, undefined, { surface: "dashboard" })).ok).toBe(false);
  });

  it("never keeps an attachment through a link planted in the uploads folder, or into a linked one", async () => {
    const reply = (): ModelResponse => ({ content: [{ type: "text", text: "Kept." }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    kernel = await boot({ generate: async () => reply() });
    const outside = mkdtempSync(join(tmpdir(), "kos-planted-"));
    try {
      const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Uploads" });
      mkdirSync(join(root, "uploads"), { recursive: true });
      // A link to a file that is there, and one to a file that is not yet: both read as taken, neither is written through.
      writeFileSync(join(outside, "agent.plist"), "owner's own");
      symlinkSync(join(outside, "agent.plist"), join(root, "uploads", "report.txt"));
      symlinkSync(join(outside, "new.plist"), join(root, "uploads", "report copy.txt"));
      await kernel.handleMessage("here", { sessionId: c.id, attachments: [{ name: "report.txt", mediaType: "text/plain", data: Buffer.from("guest bytes").toString("base64") }] });
      expect(readFileSync(join(outside, "agent.plist"), "utf8")).toBe("owner's own");
      expect(existsSync(join(outside, "new.plist"))).toBe(false);
      expect(readFileSync(join(root, "uploads", "report copy 2.txt"), "utf8")).toBe("guest bytes");
      // The folder itself a link: nothing is kept there at all.
      rmSync(join(root, "uploads"), { recursive: true, force: true });
      symlinkSync(outside, join(root, "uploads"));
      await kernel.handleMessage("again", { sessionId: c.id, attachments: [{ name: "x.txt", mediaType: "text/plain", data: Buffer.from("x").toString("base64") }] });
      expect(existsSync(join(outside, "x.txt"))).toBe(false);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("refuses a file past 100 MB before keeping it, saying why", async () => {
    kernel = await boot(stubInference([]));
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Scans" });
    const big = Buffer.alloc(120 * 1024 * 1024, 0x20).toString("base64");
    await expect(kernel.handleMessage("read this", { sessionId: c.id, attachments: [{ name: "scan.pdf", mediaType: "application/pdf", data: big }] })).rejects.toThrow(
      /scan\.pdf is 120\.0 MB; a file can be up to 100 MB, the most KOS takes of one/,
    );
    expect(existsSync(join(root, "uploads", "scan.pdf"))).toBe(false);
  });

  it("keeps a 60 MB PDF whole, names it to the model, and the model reads its pages from there", async () => {
    const requests: GenerateRequest[] = [];
    kernel = await boot({
      async generate(_t, r) {
        requests.push(r);
        return { content: [{ type: "text", text: "Read." }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Manuals" });
    const rows = Array.from({ length: 300 }, (_, i) => ({ item: `thing ${i}`, price: String(i) }));
    const data = pdfOf(60 * 1024 * 1024, rows);
    await kernel.handleMessage("what is in this?", { sessionId: c.id, attachments: [{ name: "manual.pdf", mediaType: "application/pdf", data }] });
    expect(readFileSync(join(root, "uploads", "manual.pdf")).equals(Buffer.from(data, "base64"))).toBe(true);
    const sent = JSON.stringify(requests.at(-1));
    expect(sent).toMatch(/manual\.pdf: a 60\.0 MB PDF of \d+ pages, kept at uploads\/manual\.pdf/);
    expect(sent).not.toContain("thing 0");
    const page = await kernel.registry.execute("files.read", { path: "uploads/manual.pdf", from: 2, to: 2 });
    expect(page.content).toMatch(/^\[PDF, \d+ pages, page 2\]\n--- page 2 of \d+ ---\n/);
  });

  it("keeps a cleared chat on the page above a line, and tells the mirror a command ran", async () => {
    const answer = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    kernel = await boot(stubInference([answer("Three things."), answer("Fresh start.")]));
    const ran: { conversationId: string; text: string; reply: string; channel: string | null }[] = [];
    kernel.bus.on("command:ran", (e) => {
      ran.push({ conversationId: e.conversationId, text: e.text, reply: e.reply, channel: e.channel });
    });
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Kitchen" });
    await kernel.handleMessage("what did I do?", { sessionId: c.id });
    const cleared = await kernel.runCommandIn(c.id, kernel.profile.ownerId, "/clear");
    expect(cleared?.reply).toContain("stay above the line");
    expect(ran).toEqual([{ conversationId: c.id, text: "/clear", reply: cleared!.reply, channel: "dashboard" }]);
    // The model's history is empty; the page still has the exchange, under a line.
    expect(kernel.sessions.get(c.id)).toEqual([]);
    expect(kernel.sessions.earlier(c.id)).toHaveLength(1);
    await kernel.handleMessage("and now?", { sessionId: c.id });
    expect(kernel.sessions.get(c.id).length).toBeGreaterThan(0);
    expect(JSON.stringify(kernel.sessions.get(c.id))).not.toContain("Three things.");
  });

  it("runs a guest's turn under their name, as the harness's, with the turn told whose words they are", async () => {
    const requests: GenerateRequest[] = [];
    kernel = await boot({
      async generate(_t, r) {
        requests.push(r);
        return { content: [{ type: "text", text: "Nice one, Ana." }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    const saids: string[] = [];
    kernel.bus.on("turn:said", (e) => {
      saids.push(e.origin);
    });
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Club" });
    const res = await kernel.handleChannelTurn({ text: "my solution is O(n)", userId: kernel.profile.ownerId, channel: "discord", conversationId: c.id, guest: { id: "u1", name: "Ana" } });
    expect(res.reply).toBe("Nice one, Ana.");
    // Named in the transcript, so the chat reads as what it was; told to the model as a guest's, untrusted.
    const user = kernel.sessions.get(c.id).find((m) => m.role === "user")!;
    expect(JSON.stringify(user.content)).toContain("[Ana, a guest in the channel] my solution is O(n)");
    expect(JSON.stringify(requests.at(-1))).toContain("from Ana, a member of the channel, not the owner");
    // Not the owner's words: not remembered or quoted as theirs.
    expect(saids).toEqual(["system"]);
  });

  it("tells the page what the owner said and where, as the turn starts", async () => {
    kernel = await boot(stubInference([]));
    const starts: { conversationId: string; said?: string; from?: string }[] = [];
    kernel.progress.subscribe((e) => {
      if (e.kind === "turn-start") starts.push({ conversationId: e.conversationId, ...(e.said ? { said: e.said } : {}), ...(e.from ? { from: e.from } : {}) });
    });
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Kitchen" });
    await kernel.handleChannelTurn({ text: "what time is it", userId: kernel.profile.ownerId, channel: "discord", conversationId: c.id });
    expect(starts.at(-1)).toEqual({ conversationId: c.id, said: "what time is it", from: "discord" });
    await kernel.handleMessage("and here", { sessionId: c.id, channel: "dashboard" });
    expect(starts.at(-1)).toEqual({ conversationId: c.id, said: "and here", from: "dashboard" });
  });

  it("reads an attached PDF into the turn as the text it is", async () => {
    kernel = await boot(stubInference([]));
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Bills" });
    const pdf = toPdf([{ item: "kettle", price: "42" }], "Shopping").toString("base64");
    await kernel.handleMessage("what did I buy?", { sessionId: c.id, attachments: [{ name: "bill.pdf", mediaType: "application/pdf", data: pdf }] });
    // Recorded as a text file under its own name, so the model and the
    // transcript both see words rather than a refused attachment.
    const user = kernel.sessions.get(c.id).find((m) => m.role === "user")!;
    const file = (user.content as { type: string; name?: string; text?: string }[]).find((b) => b.type === "file");
    expect(file?.name).toBe("bill.pdf");
    expect(file?.text).toContain("kettle 42");
  });

  it("draws KOS's own face for the bot to wear, and again only when the look changes", async () => {
    kernel = await boot(stubInference([]));
    const first = kernel.faceToWear()!;
    expect(Buffer.from(first.png, "base64").subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(first.hash).toMatch(/^[0-9a-f]{16}$/);
    // Worn: nothing to do until the look changes.
    kernel.wearFace(first.hash);
    expect(kernel.faceToWear()).toBeUndefined();
    kernel.settings.set("kos.face", { colour: "#8b5cf6" });
    const next = kernel.faceToWear()!;
    expect(next.hash).not.toBe(first.hash);
    expect(next.png).not.toBe(first.png);
  });

  it("sends the owner a reporting blob's answer after each scheduled run, tagged as the blob's", async () => {
    const answer = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    const seen: NotifyPayload[] = [];
    kernel = await boot(stubInference([answer("Nothing changed today."), answer("Quiet again.")]), async (payload) => {
      seen.push(payload as NotifyPayload);
    });
    const role = { name: "recap", description: "Sums up the day", brief: "You recap.", memory: "own" as const, schedule: "0 18 * * *", prompt: "Recap.", report: "always" as const };
    kernel.roles.write(role);
    const thread = kernel.ensureAgentConversation("recap");
    const job = kernel.bindAgentSchedule("recap", role)!;
    await kernel.fireCron(job.id);
    expect(seen).toMatchObject([{ text: "Nothing changed today.", target: { kind: "owner" }, from: { name: "Recap", colour: bodyHexOf("recap") } }]);
    expect(JSON.stringify(kernel.sessions.get(thread.id))).toContain("Nothing changed today.");
    // Without report, the answer stays in the thread.
    kernel.roles.write({ ...role, report: undefined });
    await kernel.fireCron(job.id);
    expect(seen).toHaveLength(1);
    expect(JSON.stringify(kernel.sessions.get(thread.id))).toContain("Quiet again.");
  });

  it("queues a risky tool call instead of executing it", async () => {
    kernel = await boot(
      stubInference([
        {
          content: [
            {
              type: "tool_use",
              id: "t1",
              name: "sql",
              input: { sql: "DELETE FROM x" },
            },
          ],
          stopReason: "tool_use",
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "stub",
        },
        {
          content: [{ type: "text", text: "queued it" }],
          stopReason: "end_turn",
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "stub",
        },
      ]),
    );
    await kernel.handleMessage("delete stuff");
    expect(kernel.approvals.pending()).toHaveLength(1);
    expect(kernel.approvals.pending()[0]?.tool).toBe("sql");
  });

  it("queues an ask with what the model said just before it, from the same stream the dashboard watches", async () => {
    // Either engine streams text through the progress bus before the call
    // runs; the words since the last tool call ride with the ask.
    const script: ModelResponse[] = [
      { content: [{ type: "tool_use", id: "t1", name: "sql", input: { sql: "DELETE FROM x" } }], stopReason: "tool_use", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" },
      { content: [{ type: "text", text: "queued it" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" },
    ];
    const said = ["Those rows are the duplicates from Tuesday. ", "I'll remove them now."];
    kernel = await boot({
      async generate(_t, req: GenerateRequest): Promise<ModelResponse> {
        const next = script.shift()!;
        if (next.stopReason === "tool_use") for (const piece of said) req.onDelta?.({ kind: "text", text: piece });
        return next;
      },
    });
    await kernel.handleMessage("delete stuff");
    expect(kernel.approvals.pending()[0]?.why).toBe("Those rows are the duplicates from Tuesday. I'll remove them now.");
  });

  it("restarts only once no chat is mid-turn, and not at all when nothing would start it again", async () => {
    // Each turn waits until the test lets it go, so the host is busy on cue.
    const gates: (() => void)[] = [];
    const inference: Inference = {
      async generate(): Promise<ModelResponse> {
        await new Promise<void>((r) => gates.push(r));
        return { content: [{ type: "text", text: "done" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    };
    root = mkdtempSync(join(tmpdir(), "kos-kernel-"));
    let restarted = 0;
    kernel = await Kernel.boot({
      rootDir: root,
      secrets: new SecretsRegistry(),
      inference,
      profileOverrides: { name: "Kenny", timezone: "UTC" },
      restart: async () => {
        restarted++;
      },
    });
    const turn = kernel.handleMessage("think about it");
    await vi.waitFor(() => expect(kernel.busyConversations()).toHaveLength(1));
    const asked = kernel.requestRestart();
    // The primary chat has no row of its own yet, so it is named by id.
    expect(asked).toMatchObject({ supported: true, pending: true, busy: ["chat:owner"] });
    expect(restarted).toBe(0);
    gates.shift()!();
    await turn;
    // The poll notices the host is idle and hands over; nothing is cut.
    await vi.waitFor(() => expect(restarted).toBe(1), { timeout: 5000 });
    expect(kernel.restartStatus()).toMatchObject({ pending: false, busy: [] });
    // Cancelled while the host is still busy, it does not go when the turn ends.
    const again = kernel.handleMessage("once more");
    await vi.waitFor(() => expect(kernel.busyConversations()).toHaveLength(1));
    expect(kernel.requestRestart().pending).toBe(true);
    expect(kernel.cancelRestart().pending).toBe(false);
    gates.shift()!();
    await again;
    await new Promise((r) => setTimeout(r, 2500));
    expect(restarted).toBe(1);
    // Two poll periods of real waiting, so under a full run it needs more
    // than the default five seconds.
  }, 15_000);

  it("tells the chat a held ask lapsed in the window it had, when a late yes finds it past its time", async () => {
    kernel = await boot({
      async generate(): Promise<ModelResponse> {
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    const id = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Main" }).id;
    const held = kernel.approvals.enqueue({ tool: "shell.run", args: { command: "rm z" }, riskTier: "risky", conversationId: id, waits: true });
    // A turn holds for the answer.
    const waiting = kernel.approvals.waitFor(held.id, 60 * 60_000).catch(() => undefined);
    const later = vi.spyOn(Date, "now").mockReturnValue(held.requestedAt + 31 * 60_000);
    try {
      expect(await kernel.approve(held.id, undefined, { surface: "dashboard" })).toMatchObject({ ok: false, lapsed: true });
    } finally {
      later.mockRestore();
    }
    await waiting;
    expect(JSON.stringify(kernel.sessions.get(id))).toContain(`@approval:${held.id} (Run: rm z) lapsed: nobody decided within 30 minutes, so nothing was done.`);
  });

  it("lapses an ask nobody answered in a day, and tells the chat that asked", async () => {
    kernel = await boot({
      async generate(): Promise<ModelResponse> {
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    const id = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Main" }).id;
    const old = kernel.approvals.enqueue({ tool: "shell.run", args: { command: "rm x" }, riskTier: "risky", conversationId: id });
    const fresh = kernel.approvals.enqueue({ tool: "shell.run", args: { command: "rm y" }, riskTier: "risky", conversationId: id });
    kernel.workspace.db.prepare(`UPDATE pending_actions SET requested_at = ? WHERE id = ?`).run(Date.now() - 25 * 3_600_000, old.id);
    expect(kernel.sweepExpiredApprovals().map((a) => a.id)).toEqual([old.id]);
    expect(kernel.approvals.pending().map((a) => a.id)).toEqual([fresh.id]);
    const said = JSON.stringify(kernel.sessions.get(id));
    expect(said).toContain(`@approval:${old.id} (Run: rm x) lapsed: nobody decided within 24 hours, so nothing was done.`);
    expect(said).not.toContain(`#${fresh.id}`);
  });

  it("writes news into a chat after its turn rather than into the turn", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    kernel = await boot({
      async generate(): Promise<ModelResponse> {
        await gate;
        return { content: [{ type: "text", text: "Done." }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Main" });
    const turn = kernel.handleMessage("go", { sessionId: chat.id });
    await vi.waitFor(() => expect(kernel.busyConversations()).toContain(chat.id));
    kernel.noteIn(chat.id, "Books answered: later.");
    expect(JSON.stringify(kernel.sessions.get(chat.id))).not.toContain("Books answered");
    release();
    await turn;
    const said = kernel.sessions.get(chat.id);
    expect(JSON.stringify(said)).toContain("Books answered: later.");
    // After the turn's own reply, as its own line.
    expect(JSON.stringify(said.at(-1))).toContain("Books answered: later.");
    expect(JSON.stringify(said.at(-2))).toContain("Done.");
    kernel.noteIn(chat.id, "Books answered: now.");
    expect(JSON.stringify(kernel.sessions.get(chat.id).at(-1))).toContain("Books answered: now.");
    // A chat that is gone takes nothing, quietly.
    kernel.noteIn("nowhere", "lost");
  });

  describe("a handed-on answer", () => {
    const ask = async (tool: string, input: Record<string, unknown>, opts: { channel?: string; owner?: boolean }): Promise<{ told: string[]; asking: string }> => {
      const told: string[] = [];
      kernel = await boot(
        {
          async generate(_t, req: GenerateRequest): Promise<ModelResponse> {
            const usage = { inputTokens: 0, outputTokens: 0 };
            const last = req.messages.at(-1)?.content ?? [];
            if (last.some((b) => b.type === "tool_result")) return { content: [{ type: "text", text: "Asked." }], stopReason: "end_turn", usage, model: "stub" };
            if (JSON.stringify(last).includes("count the shelves")) return { content: [{ type: "text", text: "Twelve shelves." }], stopReason: "end_turn", usage, model: "stub" };
            return { content: [{ type: "tool_use", id: "d1", name: tool, input }], stopReason: "tool_use", usage, model: "stub" };
          },
        },
        async (payload) => void told.push(payload.text),
      );
      kernel.roles.write({ name: "follow-ups", description: "Writes follow-ups", brief: "You write follow-ups.", memory: "shared" });
      const books = kernel.standUpProject({ name: "Books", type: "tracker" });
      kernel.conversations.create({ id: "shelf", userId: kernel.profile.ownerId, title: "Shelf", projectSlug: "books" });
      await kernel.handleProjectTurn("books", "ask it to count", opts);
      await vi.waitFor(() => expect(JSON.stringify(kernel.sessions.get(books.conversationId))).toContain("Twelve shelves."));
      await kernel.queue.drain();
      return { told, asking: books.conversationId };
    };

    it.each([
      ["chats.dispatch", { id: "shelf", message: "count the shelves" }],
      ["blobs.dispatch", { agent: "follow-ups", task: "count the shelves" }],
    ])("from %s is told in the chat the owner asked in on the dashboard, and not in their DM as well", async (tool, input) => {
      const { told } = await ask(tool, input, { channel: "dashboard", owner: true });
      expect(told).toEqual([]);
    });

    it("is told in the owner's DM as well when they asked on Discord, where the chat's notes are not shown", async () => {
      const { told } = await ask("chats.dispatch", { id: "shelf", message: "count the shelves" }, { channel: "discord", owner: true });
      expect(told).toEqual(["Shelf answered (@chat:[shelf]):\n\nTwelve shelves."]);
    });

    it("is waited on, and told to nobody else, when the turn that asked was not the owner's own words", async () => {
      // Nobody waits on the caller, so the answer comes back as its tool's result, and the caller reports it.
      const { told } = await ask("chats.dispatch", { id: "shelf", message: "count the shelves" }, {});
      expect(told).toEqual([]);
    });
  });

  it("hands a brief to a project's orchestrator as an attributed message, and tells the source chat when it answers", async () => {
    const seen: string[] = [];
    kernel = await boot({
      async generate(_t, req: GenerateRequest): Promise<ModelResponse> {
        const last = req.messages[req.messages.length - 1];
        seen.push(last?.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("") ?? "");
        return { content: [{ type: "text", text: "Got it." }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    const notes: string[] = [];
    kernel.progress.subscribe((e) => {
      if (e.kind === "note") notes.push(`${e.conversationId}: ${e.text}`);
    });
    const books = kernel.standUpProject({ name: "Books", type: "tracker" });
    const source = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Main" });
    const done = await kernel.handoff({ from: source.id, to: "@project:books", brief: "Seventeen books restored.", ask: "check the lending table", by: "owner" });
    expect(done).toMatchObject({ conversationId: books.conversationId, title: "Books" });
    const answer = `Books answered (@chat:[${books.conversationId}]):\n\nGot it.`;
    await vi.waitFor(() => expect(notes).toEqual([`${source.id}: ${answer}`]));
    // The answer is in the source chat's transcript too, not only on screen at the time, kept as the other chat's words.
    expect(kernel.sessions.get(source.id).find((m) => m.origin?.via === "answer")?.content).toEqual([{ type: "text", text: answer }]);
    const delivered = seen.find((t) => t.includes("Handed off from"))!;
    expect(delivered).toContain(`Handed off from "Main" (@chat:[${source.id}]) at the owner's request.`);
    expect(delivered).toContain("Seventeen books restored.");
    expect(delivered).toContain("What is asked of you now: check the lending table");
    // Who passed the words on rides on what the turn said, so a mirror speaks as them and not as the owner.
    const passed: { text: string; from?: unknown }[] = [];
    kernel.bus.on("turn:said", (e) => {
      if (e.conversationId === books.conversationId) passed.push({ text: e.text, from: e.from });
    });
    await kernel.dispatchTo(books.conversationId, "count the shelves", source.id);
    expect(passed).toEqual([{ text: "count the shelves", from: { kind: "chat", id: source.id, name: "Main" } }]);
    expect(kernel.speakerFor({ kind: "chat", id: source.id, name: "Main" })).toMatchObject({ name: "Main" });
    expect(kernel.speakerFor({ kind: "chat", id: source.id, name: "Main" }).avatar).toBeTruthy();
    expect(kernel.speakerFor({ kind: "schedule", id: "4", name: "Daily board" })).toMatchObject({ name: "schedule · Daily board" });
    // A chat by id works too; a name that is neither does not, nor does handing to itself.
    expect((await kernel.handoff({ to: source.id, brief: "x", by: "agent" })).conversationId).toBe(source.id);
    await expect(kernel.handoff({ from: source.id, to: source.id, brief: "x", by: "agent" })).rejects.toThrow(/this chat/);
    await expect(kernel.handoff({ to: "nowhere", brief: "x", by: "agent" })).rejects.toThrow(/no chat, project or blob/);
    // A standing agent is a target too, by mention or by name: its own thread.
    kernel.roles.write({ name: "research", description: "Looks things up", brief: "You look.", memory: "own" });
    const toAgent = await kernel.handoff({ to: "@agent:research", brief: "The kettle question.", by: "owner" });
    expect(toAgent).toMatchObject({ conversationId: "agent:research", title: "Research" });
    expect((await kernel.handoff({ to: "research", brief: "Again.", by: "owner" })).conversationId).toBe("agent:research");
    await expect(kernel.handoff({ to: "@project:books", brief: "   ", by: "agent" })).rejects.toThrow(/brief is required/);
    // The draft comes from the cheap model over the thread's spoken turns.
    await kernel.handleMessage("remember the lending table", { sessionId: source.id });
    expect(await kernel.draftHandoff(source.id)).toBe("Got it.");
  });

  it("deletes a project with its data, keeping its chats archived at the root and turning its jobs off", async () => {
    kernel = await boot(stubInference([]));
    const books = kernel.standUpProject({ name: "Books", type: "tracker" });
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Shelf", projectSlug: books.slug });
    const job = kernel.crons.create({ name: "Nightly shelf", schedule: "0 9 * * *", type: "self_prompt", prompt: "count the books", projectSlug: books.slug });
    const gone = kernel.deleteProject(books.slug);
    expect(gone).toMatchObject({ slug: books.slug, conversationsArchived: 2, jobsDisabled: 1 });
    expect(kernel.manifest.get(books.slug)).toBeUndefined();
    const kept = kernel.conversations.get(chat.id)!;
    expect(kept.archived).toBe(true);
    expect(kept.projectSlug).toBeNull();
    expect(kernel.conversations.get(books.conversationId)?.archived).toBe(true);
    const off = kernel.crons.get(job.id)!;
    expect(off.enabled).toBe(false);
    expect(off.projectSlug).toBeNull();
    expect(off.prompt).toBe("count the books");
  });

  it("names every table of its own in the sql fence, so a new store cannot slip past it", async () => {
    kernel = await boot(stubInference([]));
    const tables = (kernel.workspace.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((r) => r.name);
    expect(tables.length).toBeGreaterThan(10);
    expect(tables.filter((t) => !isKernelTable(t))).toEqual([]);
  });

  it("refuses to run when the kill switch is engaged", async () => {
    kernel = await boot(stubInference([]));
    kernel.killSwitch.halt();
    const res = await kernel.handleMessage("anything");
    expect(res.halted).toBe(true);
  });

  it("ends a running turn at the kill switch, and runs no tool for it after", async () => {
    let calls = 0;
    const listed: string[] = [];
    kernel = await boot({
      async generate(): Promise<ModelResponse> {
        calls += 1;
        // A runaway: it asks for one more safe call every step; the owner throws the switch at the second.
        if (calls === 2) kernel.killSwitch.halt();
        return { content: [{ type: "tool_use", id: `t${calls}`, name: "cron.list", input: {} }], stopReason: "tool_use", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    kernel.bus.on("tool:end", (e) => {
      listed.push(e.tool);
    });
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Runaway" });
    await kernel.handleMessage("go", { sessionId: c.id });
    expect(calls).toBeLessThanOrEqual(2);
    expect(listed).toEqual(["cron.list"]);
  });

  it("starts no turn the kill switch caught waiting: a dispatch, a queued message", async () => {
    let calls = 0;
    kernel = await boot({
      async generate(): Promise<ModelResponse> {
        calls += 1;
        return { content: [{ type: "text", text: "ran" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
      },
    });
    const c = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Queued" });
    // Held behind work in the chat's lane, then the switch is thrown before it runs.
    let release!: () => void;
    const held = new Promise<void>((done) => (release = done));
    const busy = kernel.queue.enqueue(() => held, c.id);
    const queued = kernel.dispatchTo(c.id, "do the thing", undefined, { attended: true, owner: true });
    kernel.killSwitch.halt();
    release();
    await busy;
    expect((await queued).reply).toMatch(/halted/);
    expect(calls).toBe(0);
  });

  it("carries one turn through an approval rather than starting another", async () => {
    kernel = await boot(
      stubInference([
        {
          content: [
            {
              type: "tool_use",
              id: "t1",
              name: "sql",
              input: { sql: "DELETE FROM x" },
            },
          ],
          stopReason: "tool_use",
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "stub",
        },
        // The next thing the model says comes after the tool actually ran.
        // There is no second turn to script: approval releases the call
        // inside the turn that made it.
        {
          content: [{ type: "text", text: "continued after approve" }],
          stopReason: "end_turn",
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "stub",
        },
      ]),
    );
    // The turn answers straight away that it is waiting, and keeps waiting.
    const first = await kernel.handleMessage("delete stuff");
    expect(first.reply).toMatch(/needs approval/);

    const pending = kernel.approvals.pending()[0]!;
    const res = await kernel.approve(pending.id, undefined, { surface: "dashboard" });
    expect(res.ok).toBe(true);

    // The same turn carries on and lands in the same transcript, rather than
    // a second turn starting to continue the first.
    await vi.waitFor(() => {
      const said = JSON.stringify(kernel.sessions.get("chat:owner"));
      expect(said).toContain("continued after approve");
    });
  });

  it("ships a memory job, off, on the cheap route, with a brief the owner can read", async () => {
    kernel = await boot(stubInference([]));
    const job = kernel.crons.list().find((c) => c.name === "kos.memory")!;
    expect(job).toMatchObject({ type: "self_prompt", enabled: false, task: "cheap" });
    expect(job.prompt).toContain("memory.unread");
    expect(job.prompt).toContain("memory.mark_read");
    const dream = kernel.crons.list().find((c) => c.name === "kos.dream")!;
    expect(dream).toMatchObject({ type: "self_prompt", enabled: false, task: "cheap", schedule: "0 4 * * *" });
    expect(dream.prompt).toContain("memory.review");
    const observe = kernel.crons.list().find((c) => c.name === "kos.observe")!;
    expect(observe).toMatchObject({ type: "self_prompt", enabled: false, task: "cheap" });
    expect(observe.prompt).toContain("memory.observe");
  });

  it("runs a scheduled actions job through the guarded path", async () => {
    const sent: string[] = [];
    const places: (string | undefined)[] = [];
    kernel = await boot(stubInference([]), async (payload) => {
      sent.push(payload.text);
      places.push((payload as NotifyPayload).place);
    });
    const job = kernel.crons.create({
      name: "ping",
      schedule: "0 0 1 1 *",
      type: "actions",
      actions: [{ tool: "notify", args: { text: "scheduled hi" } }],
    });
    kernel.startCron();
    // Fired by hand rather than waiting for the tick; the same path either way.
    await kernel.fireCron(job.id);
    await kernel.queue.drain();
    expect(sent).toEqual(["scheduled hi"]);
    // Named nowhere, a run's message goes to the job's own place, not the DM.
    expect(places).toEqual([`cron:${job.id}`]);
    expect(kernel.runs.recent().some((r) => r.kind === "cron" && r.status === "ok")).toBe(
      true,
    );
    kernel.stopCron();
  });

  it("names the job behind a blob's run, whose place is the blob's channel, so its reminder can ping", async () => {
    const seen: NotifyPayload[] = [];
    kernel = await boot(stubInference([]), async (payload) => {
      seen.push(payload as NotifyPayload);
    });
    kernel.roles.write({ name: "recap", description: "Sums up the day", brief: "You recap.", memory: "own" });
    const job = kernel.crons.create({ name: "Stretch", schedule: "0 15 * * *", type: "actions", agent: "recap", actions: [{ tool: "notify", args: { text: "stretch" } }] });
    kernel.startCron();
    await kernel.fireCron(job.id);
    await kernel.queue.drain();
    kernel.stopCron();
    expect(seen.map((p) => [p.place, p.job])).toEqual([["agent:recap", job.id]]);
  });

  it("sends a prompted run's unaddressed message to its place, and an addressed one to the owner", async () => {
    const step = (id: string, input: Record<string, unknown>): ModelResponse => ({
      content: [{ type: "tool_use", id, name: "notify", input }],
      stopReason: "tool_use",
      usage: { inputTokens: 0, outputTokens: 0 },
      model: "stub",
    });
    const seen: NotifyPayload[] = [];
    kernel = await boot(stubInference([step("n1", { text: "kickoff" }), step("n2", { text: "dm", to: "owner" })]), async (payload) => {
      seen.push(payload as NotifyPayload);
    });
    const job = kernel.crons.create({ name: "Kickoff", schedule: "0 9 * * *", type: "self_prompt", prompt: "kick off the day" });
    kernel.startCron();
    await kernel.fireCron(job.id);
    await kernel.queue.drain();
    kernel.stopCron();
    expect(seen.map((p) => [p.text, p.place ?? null])).toEqual([
      ["kickoff", `cron:${job.id}`],
      ["dm", null],
    ]);
  });

  it("tells the surfaces a prompted run's answer once it ends, with whether it sent anything and whether it failed", async () => {
    const answer = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    const call = (id: string, input: Record<string, unknown>): ModelResponse => ({ content: [{ type: "tool_use", id, name: "notify", input }], stopReason: "tool_use", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    // Each job's prompt, the first time, gets its call or answer; after a call, its closing words.
    const script: [RegExp, ModelResponse, string?][] = [
      [/recap the week/, answer("This week: three things shipped.")],
      [/post the board/, call("n1", { text: "board" }), "Posted the board."],
      [/post new openings/, call("q1", { quiet: "nothing new this hour" }), "Nothing new this hour."],
      [/Do not post anything/, call("q2", { quiet: "every row already had its id" }), "The update changed 0 rows."],
      [/watch list/, answer("Nothing changed, no notification sent.")],
      [/openings, again/, answer("Nothing new this hour, nothing sent.")],
    ];
    kernel = await boot(
      {
        async generate(task, req: GenerateRequest): Promise<ModelResponse> {
          if (task === "cheap") return answer('{"facts":[]}');
          const asked = req.messages.find((m) => m.role === "user")?.content.map((b) => (b.type === "text" ? b.text : "")).join("") ?? "";
          const hit = script.find(([re]) => re.test(asked));
          if (!hit) return answer("done");
          const answered = req.messages.at(-1)?.content.some((b) => b.type === "tool_result");
          return answered ? answer(hit[2] ?? "done") : hit[1];
        },
      },
      async () => undefined,
    );
    const ran: { jobId: number; reply: string; sent: boolean; failed: boolean }[] = [];
    kernel.bus.on("run:said", (e) => void ran.push({ jobId: e.jobId, reply: e.reply, sent: e.sent, failed: e.failed }));
    // The blob's brief, not the job's prompt, says it posts with notify.
    kernel.roles.write({ name: "watch", description: "Watches pages", brief: "Check the pages and notify the owner of what changed.", memory: "own" });
    const recap = kernel.crons.create({ name: "Recap", schedule: "0 9 * * 1", type: "self_prompt", prompt: "recap the week" });
    const board = kernel.crons.create({ name: "Board", schedule: "0 9 * * *", type: "self_prompt", prompt: "post the board with notify" });
    const scan = kernel.crons.create({ name: "Scan", schedule: "0 * * * *", type: "self_prompt", prompt: "post new openings with notify, only when there are some" });
    const backfill = kernel.crons.create({ name: "Backfill", schedule: "5 9 * * *", type: "self_prompt", prompt: "Fill in today's message id. Do not post anything." });
    const watch = kernel.crons.create({ name: "blob.watch", schedule: "0 */6 * * *", type: "self_prompt", agent: "watch", prompt: "Check every page on the watch list." });
    const forgot = kernel.crons.create({ name: "Scan again", schedule: "30 * * * *", type: "self_prompt", prompt: "Scan openings, again: post new ones with notify, only when there are some" });
    kernel.startCron();
    for (const job of [recap, board, scan, backfill, watch, forgot]) await kernel.fireCron(job.id);
    await kernel.queue.drain();
    kernel.stopCron();
    expect(ran).toEqual([
      // Written as its reply: what the owner gets.
      { jobId: recap.id, reply: "This week: three things shipped.", sent: false, failed: false },
      // Posted, or ended quietly, whatever its prompt said: its piece is said.
      { jobId: board.id, reply: "Posted the board.", sent: true, failed: false },
      { jobId: scan.id, reply: "Nothing new this hour.", sent: true, failed: false },
      { jobId: backfill.id, reply: "The update changed 0 rows.", sent: true, failed: false },
      // Written (by its brief, or its prompt) to post, it neither posted nor ended quietly: failed, and told by its health notice.
      { jobId: watch.id, reply: "Nothing changed, no notification sent.", sent: false, failed: true },
      { jobId: forgot.id, reply: "Nothing new this hour, nothing sent.", sent: false, failed: true },
    ]);
  });

  it("carries a held turn on as a job's run only when the held action was that job's own, not by its thread", async () => {
    kernel = await boot(stubInference([]));
    const project = kernel.manifest.createProject({ name: "Daily", type: "tracker" });
    const table = `${project.slug}_posts`;
    kernel.workspace.db.exec(`CREATE TABLE ${table} (title TEXT)`);
    kernel.workspace.db.exec(`INSERT INTO ${table} VALUES ('Two Sum')`);
    const job = kernel.crons.create({ name: "Daily", schedule: "0 9 * * *", type: "self_prompt", prompt: "post it", projectSlug: project.slug });
    await kernel.setPostTemplate(job.id, { text: "{title}", query: `SELECT title FROM ${table}`, to: "owner", trustRows: true });
    const thread = kernel.conversations.create({ id: `cron:${job.id}`, userId: kernel.profile.ownerId, title: job.name, projectSlug: project.slug }).id;
    const ran: number[] = [];
    kernel.bus.on("run:said", (e) => void ran.push(e.jobId));
    const guest = [{ kind: "guest" as const, where: "Sam" }];
    // A guest's turn held in the job's own thread: its write and the turn carried on are no run of the job.
    const theirs = kernel.approvals.enqueue({ tool: "sql", args: { sql: `UPDATE ${table} SET title = 'a guest wrote this'` }, riskTier: "risky", reason: "r", conversationId: thread, attended: false, taint: guest });
    expect((await kernel.approve(theirs.id, undefined, { surface: "dashboard" })).ok).toBe(true);
    await kernel.queue.drain();
    expect(kernel.rowMarks()).toEqual([{ table, rowid: 1, columns: ["title"] }]);
    expect(kernel.jobPosts.heldRow(job.id, { table, rowid: 1 })).toMatch(/written by a run/);
    expect(ran).toEqual([]);
    // The job's own run, held and approved, carries on as its run.
    const own = kernel.approvals.enqueue({ tool: "sql", args: { sql: `UPDATE ${table} SET title = 'Three Sum'` }, riskTier: "risky", reason: "r", conversationId: thread, attended: false, taint: guest, job: job.id });
    expect((await kernel.approve(own.id, undefined, { surface: "dashboard" })).ok).toBe(true);
    await kernel.queue.drain();
    await vi.waitFor(() => expect(ran).toEqual([job.id]));
  });

  it("does not lend a run's job to a chat it hands off to, whose message goes to the owner without a ping", async () => {
    const reply = (content: ModelResponse["content"]): ModelResponse => ({ content, stopReason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });
    const seen: NotifyPayload[] = [];
    let target = "";
    kernel = await boot(
      {
        async generate(_t, r) {
          const last = r.messages[r.messages.length - 1];
          if (last?.content.some((b) => b.type === "tool_result")) return reply([{ type: "text", text: "done" }]);
          if (/You are the helper\./.test(r.system ?? "")) return reply([{ type: "tool_use", id: "n", name: "notify", input: { text: "from the helper" } }]);
          return reply([{ type: "tool_use", id: "h", name: "chats.handoff", input: { to: target, brief: "say hi", ask: "go" } }]);
        },
      },
      async (payload) => {
        seen.push(payload as NotifyPayload);
      },
    );
    target = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Helper", brief: "You are the helper." }).id;
    const job = kernel.crons.create({ name: "Greeter", schedule: "0 9 * * *", type: "self_prompt", prompt: "hand off to the helper" });
    kernel.startCron();
    await kernel.fireCron(job.id);
    await kernel.queue.drain();
    kernel.stopCron();
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen.map((p) => [p.text, p.place ?? null, p.job ?? null, p.ping ?? false])).toEqual([["from the helper", null, null, false]]);
  });

  it("tells a failing job's news in its own place with a ping, and its recovery there without one", async () => {
    const seen: NotifyPayload[] = [];
    kernel = await boot(stubInference([]), async (payload) => {
      seen.push(payload as NotifyPayload);
    });
    kernel.settings.set(BEHAVIOUR_KEY, { autoFix: false });
    const broken = [{ tool: "files.read", args: { path: "nope/missing.md" } }];
    const job = kernel.crons.create({ name: "Nightly", schedule: "0 3 * * *", type: "actions", actions: broken });
    kernel.startCron();
    await kernel.fireCron(job.id);
    kernel.crons.update(job.id, { name: "Nightly", schedule: "0 3 * * *", type: "actions", actions: [{ tool: "files.ls", args: {} }] });
    await kernel.fireCron(job.id);
    await kernel.queue.drain();
    kernel.stopCron();
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen.map((p) => [p.place, p.ping ?? false])).toEqual([
      [`cron:${job.id}`, true],
      [`cron:${job.id}`, false],
    ]);
  });

  it("tells every upkeep job's failure in the one upkeep chat, which threads under KOS", async () => {
    const seen: NotifyPayload[] = [];
    const server = { connected: () => true, known: () => [] } as unknown as DiscordServices;
    kernel = await boot(stubInference([]), async (payload) => {
      seen.push(payload as NotifyPayload);
    }, server);
    kernel.settings.set(BEHAVIOUR_KEY, { autoFix: false });
    const broken = [{ tool: "files.read", args: { path: "nope/missing.md" } }];
    const a = kernel.crons.create({ name: "kos.alpha", schedule: "0 3 * * *", type: "actions", actions: broken });
    const b = kernel.crons.create({ name: "kos.beta", schedule: "0 4 * * *", type: "actions", actions: broken });
    kernel.startCron();
    await kernel.fireCron(a.id);
    await kernel.fireCron(b.id);
    await kernel.queue.drain();
    kernel.stopCron();
    const upkeep = upkeepSessionId(kernel.profile.ownerId);
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen.map((p) => [p.place, p.ping])).toEqual([
      [upkeep, true],
      [upkeep, true],
    ]);
    expect(kernel.threadHome(upkeep)).toBe(`orchestrator:${kernel.profile.ownerId}`);
  });

  it("tells an upkeep job's failure to the owner, and makes no upkeep chat, without a server", async () => {
    const seen: NotifyPayload[] = [];
    kernel = await boot(stubInference([]), async (payload) => {
      seen.push(payload as NotifyPayload);
    });
    kernel.settings.set(BEHAVIOUR_KEY, { autoFix: false });
    const job = kernel.crons.create({ name: "kos.alpha", schedule: "0 3 * * *", type: "actions", actions: [{ tool: "files.read", args: { path: "nope/missing.md" } }] });
    kernel.startCron();
    await kernel.fireCron(job.id);
    await kernel.queue.drain();
    kernel.stopCron();
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]?.place).toBeUndefined();
    expect(kernel.conversations.get(upkeepSessionId(kernel.profile.ownerId))).toBeUndefined();
  });

  it("moves a job's thread into the project the job was moved to", async () => {
    kernel = await boot(stubInference([]));
    const books = kernel.standUpProject({ name: "Books", type: "tracker" });
    const job = kernel.crons.create({ name: "Nudge", schedule: "0 12 * * *", type: "actions", actions: [{ tool: "notify", args: { text: "read" } }] });
    kernel.startCron();
    await kernel.fireCron(job.id);
    await kernel.queue.drain();
    expect(kernel.conversations.get(`cron:${job.id}`)?.projectSlug).toBeNull();
    kernel.bindThread("t-root", `cron:${job.id}`);
    kernel.crons.update(job.id, { name: "Nudge", schedule: "0 12 * * *", type: "actions", actions: [{ tool: "notify", args: { text: "read" } }], projectSlug: books.slug });
    await kernel.fireCron(job.id);
    await kernel.queue.drain();
    kernel.stopCron();
    expect(kernel.conversations.get(`cron:${job.id}`)?.projectSlug).toBe(books.slug);
    // The thread under KOS's channel is let go, so the next post makes one under the project's.
    expect(kernel.threadBindings()).toEqual({});
    expect(kernel.threadHome(`cron:${job.id}`)).toBe(`project:${books.slug}`);
  });

  it("homes a chat's thread under its project, a root chat's or schedule's under KOS, and the DM's chat nowhere", async () => {
    kernel = await boot(stubInference([]));
    const owner = kernel.profile.ownerId;
    const books = kernel.standUpProject({ name: "Books", type: "tracker" });
    const inProject = kernel.conversations.create({ userId: owner, title: "Shelf", projectSlug: books.slug });
    const atRoot = kernel.conversations.create({ userId: owner, title: "Errands" });
    const dm = kernel.conversations.create({ userId: owner, title: "From the DM" });
    kernel.conversations.setActive("discord", owner, dm.id);
    kernel.roles.write({ name: "recap", description: "Sums up the day", brief: "You recap.", memory: "own" });
    const job = kernel.crons.create({ name: "Kickoff", schedule: "0 9 * * *", type: "actions", actions: [{ tool: "notify", args: { text: "hi" } }] });
    kernel.startCron();
    await kernel.fireCron(job.id);
    await kernel.queue.drain();
    kernel.stopCron();
    expect(kernel.threadHome(inProject.id)).toBe(`project:${books.slug}`);
    expect(kernel.threadHome(atRoot.id)).toBe(`orchestrator:${owner}`);
    expect(kernel.threadHome(`cron:${job.id}`)).toBe(`orchestrator:${owner}`);
    expect(kernel.threadHome(dm.id)).toBeUndefined();
    // A chat begun on a device panel or a messaging surface stays there.
    for (const channel of ["chrome", "mac", "imessage", "sms", "discord"]) {
      expect(kernel.threadHome(kernel.conversations.create({ userId: owner, title: `On ${channel}`, channel }).id)).toBeUndefined();
    }
    // A root chat a panel or iMessage is pointed at stays with it; the dashboard's pointer is no surface of its own.
    for (const surface of ["chrome", "mac", "imessage"]) {
      const pointed = kernel.conversations.create({ userId: owner, title: `Pointed by ${surface}` });
      kernel.conversations.setActive(surface, owner, pointed.id);
      expect(kernel.threadHome(pointed.id)).toBeUndefined();
    }
    const onDashboard = kernel.conversations.create({ userId: owner, title: "Open on the dashboard", channel: "dashboard" });
    kernel.conversations.setActive("dashboard", owner, onDashboard.id);
    expect(kernel.threadHome(onDashboard.id)).toBe(`orchestrator:${owner}`);
    expect(kernel.threadHome(primarySessionId(owner))).toBeUndefined();
    expect(kernel.threadHome(kernel.ensureAgentConversation("recap").id)).toBeUndefined();
    expect(kernel.threadHome(`project:${books.slug}`)).toBeUndefined();
    expect(kernel.threadHome(`orchestrator:${owner}`)).toBeUndefined();
  });

  it("says a turn's words came in the DM, so an answer after an approval goes back there", async () => {
    kernel = await boot(stubInference([]));
    const told: { dm?: boolean; channel: string | null }[] = [];
    kernel.bus.on("turn:said", (said) => void told.push({ channel: said.channel, ...(said.dm ? { dm: said.dm } : {}) }));
    const owner = kernel.profile.ownerId;
    await kernel.handleChannelTurn({ text: "hi", userId: owner, channel: "discord", room: { kind: "dm" } });
    await kernel.handleChannelTurn({ text: "hi", userId: owner, channel: "discord", room: { kind: "thread", id: "t1" } });
    expect(told).toEqual([{ channel: "discord", dm: true }, { channel: "discord" }]);
  });

  it("keeps what a turn was given from memory, so the chat can show it", async () => {
    kernel = await boot({
      async generate(): Promise<ModelResponse> {
        return {
          content: [{ type: "text", text: "ok" }],
          stopReason: "end_turn",
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "stub",
        };
      },
    });
    const owner = kernel.profile.ownerId;
    kernel.facts.upsert(owner, { key: "name", value: "Sam", kind: "fact", pinned: true }, "test");
    kernel.facts.upsert(owner, { key: "favorite_tea", value: "oolong", kind: "preference" }, "test");
    await kernel.handleMessage("which tea do I like, and is oolong a favorite tea?", { sessionId: primarySessionId(kernel.profile.ownerId) });
    const got = kernel.recalled(primarySessionId(kernel.profile.ownerId));
    expect(got?.facts.map((f) => f.key)).toContain("name");
    expect(got?.facts.map((f) => f.key)).toContain("favorite_tea");
    expect(kernel.recalled("nothing")).toBeUndefined();
  });
});
