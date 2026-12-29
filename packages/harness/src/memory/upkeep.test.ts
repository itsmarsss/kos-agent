import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { CronScheduler, FireOutcome } from "../cron/scheduler.js";
import type { CronJob } from "../cron/types.js";
import type { SdkChatOptions, SdkChatResult } from "../chat/sdkchat.js";
import { cronSessionId } from "../kernel/session.js";
import type { ContentBlock } from "../models/types.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { DREAM_JOB, DREAM_JOB_PROMPT, MEMORY_JOB, MEMORY_JOB_PROMPT, OBSERVE_JOB, OBSERVE_JOB_PROMPT } from "./job.js";
import { writePage } from "./pages.js";
import { UPKEEP_SYSTEM } from "./upkeep.js";

/** What the SDK engine was handed, a turn an entry. */
const sdk = vi.hoisted(() => ({ turns: [] as SdkChatOptions[], play: undefined as ((o: SdkChatOptions) => Promise<void>) | undefined, stopped: false }));
vi.mock("../chat/sdkchat.js", async (actual) => ({
  ...(await actual<typeof import("../chat/sdkchat.js")>()),
  runSdkChat: async (o: SdkChatOptions): Promise<SdkChatResult> => {
    sdk.turns.push(o);
    await sdk.play?.(o);
    return { text: "Nothing needed it.", calls: [], usage: { inputTokens: 0, outputTokens: 0 }, models: [], costUSD: 0, stopped: sdk.stopped };
  },
}));

const { Kernel } = await import("../kernel/kernel.js");
const { BEHAVIOUR_KEY } = await import("../kernel/behaviour.js");

/** What each job's first tool is, for a model that only looks. */
const LOOK: [string, string][] = [["memory.threads", OBSERVE_JOB_PROMPT], ["memory.unread", MEMORY_JOB_PROMPT], ["memory.review", DREAM_JOB_PROMPT]];

describe("a memory job's run", () => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;
  /** Model calls made. */
  let asked: number;
  /** What the model is shown last. */
  let shown: string;
  /** What each model call was sent. */
  let sent: { system: string; tools: string[]; messages: string }[];
  /** The one call the model makes in place of its look. */
  let instead: { name: string; input: Record<string, unknown> } | undefined;

  /** Looks once with the job's first tool, then says it left things alone. */
  const look: Inference["generate"] = async (_task, req) => {
    asked++;
    sent.push({ system: req.system ?? "", tools: (req.tools ?? []).map((t) => t.name), messages: JSON.stringify(req.messages) });
    const last = req.messages.at(-1)!;
    const result = last.content.find((b) => b.type === "tool_result");
    if (result?.type === "tool_result") shown = String(result.content);
    const tool = LOOK.find(([, brief]) => JSON.stringify(req.messages).includes(JSON.stringify(brief).slice(1, 60)))?.[0] ?? "memory.threads";
    const content: ContentBlock[] = result ? [{ type: "text", text: "Nothing needed it." }] : [{ type: "tool_use", id: `t${asked}`, name: tool, input: {}, ...instead }];
    return { content, stopReason: result ? "end_turn" : "tool_use", usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" };
  };
  const looker: Inference = { generate: look };

  const job = (name: string): CronJob => kernel.crons.list().find((j) => j.name === name)!;
  /** The schedule's own tick, with the model in reach. */
  const tick = async (name: string): Promise<FireOutcome> => {
    const scheduler = (kernel as unknown as { cron: { scheduler: CronScheduler } }).cron.scheduler as unknown as { options: { ready?: unknown }; fireScheduled: (j: CronJob, slot: number) => Promise<FireOutcome> };
    delete scheduler.options.ready;
    const out = await scheduler.fireScheduled(job(name), Date.now());
    await kernel.queue.drain();
    return out;
  };
  const ran = async (name: string): Promise<boolean> => (await tick(name)).fired;
  const say = (text: string) => kernel.events.append({ userId: kernel.profile.ownerId, role: "owner", text });
  const claim = (key: string, value: string) => kernel.facts.upsert(kernel.profile.ownerId, { key, value, kind: "fact", scope: "global" }, "chat");
  const long = (exchanges: number, chars = 9_000): string => {
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Pantry" });
    kernel.sessions.set(chat.id, Array.from({ length: exchanges }, (_, i) => [
      { role: "user" as const, content: [{ type: "text" as const, text: `${i} ${"jar ".repeat(chars / 4)}` }] },
      { role: "assistant" as const, content: [{ type: "text" as const, text: "ok" }] },
    ]).flat());
    return chat.id;
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-upkeep-"));
    asked = 0;
    shown = "";
    sent = [];
    instead = undefined;
    sdk.turns = [];
    sdk.play = undefined;
    sdk.stopped = false;
    looker.generate = look;
    vi.useFakeTimers({ toFake: ["Date"] });
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry({}), inference: looker, chrome: { exists: () => false } });
    kernel.startCron();
  });
  afterEach(() => {
    vi.useRealTimers();
    kernel.stopCron();
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("is not started with nothing to do, asks no model, and says so in its runs without failing", async () => {
    for (const name of [OBSERVE_JOB, MEMORY_JOB, DREAM_JOB]) {
      expect(await tick(name)).toEqual({ fired: false, reason: "idle" });
      expect(kernel.runs.finishedFor("cron", String(job(name).id), 5)).toMatchObject([{ status: "skipped", error: "nothing to do" }]);
      expect(job(name).lastRunAt).toBeGreaterThan(0);
      expect(job(name).enabled).toBe(false);
    }
    expect(asked).toBe(0);
    expect(kernel.health.failing()).toEqual([]);
  });

  it("runs when the owner says run it now, whatever there is to do", async () => {
    for (const name of [OBSERVE_JOB, MEMORY_JOB, DREAM_JOB]) expect((await kernel.fireCron(job(name).id)).ok).toBe(true);
    expect(asked).toBe(6);
  });

  /** The runs of a row of ticks. */
  const row = async (name: string, ticks: number): Promise<boolean[]> => {
    const out: boolean[] = [];
    for (let i = 0; i < ticks; i++) out.push(await ran(name));
    return out;
  };
  const DAY = 86_400_000;
  const said = (name: string): string | null => kernel.runs.finishedFor("cron", String(job(name).id), 1)[0]!.error;
  /** In a job's run the model makes these calls, one a step, and then answers; what each gave it. A turn that looks into a failed run makes none. */
  const plays = (...calls: { name: string; input?: Record<string, unknown> }[]): string[] => {
    const got: string[] = [];
    let i = 0;
    looker.generate = async (_task, req) => {
      if (!req.system?.startsWith(UPKEEP_SYSTEM)) return { content: [{ type: "text", text: "Noted." }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" };
      asked++;
      const result = req.messages.at(-1)!.content.find((b) => b.type === "tool_result");
      if (result?.type === "tool_result") got.push(String(result.content));
      const call = calls[i++];
      const content: ContentBlock[] = call ? [{ type: "tool_use", id: `p${asked}`, name: call.name, input: call.input ?? {} }] : [{ type: "text", text: "Done." }];
      return { content, stopReason: call ? "tool_use" : "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" };
    };
    return got;
  };
  const review = (text: string) => JSON.parse(text) as { pairs: { a: { key: string }; b: { key: string } }[]; stale: { key: string }[]; editedPages: string[]; pagesToWrite?: string[]; more?: number };

  it("hands a long conversation over a few runs, lets it rest, says it waits, and takes it up when it changes or a week on", async () => {
    long(3);
    expect(await ran(OBSERVE_JOB)).toBe(false);
    const id = long(6);
    expect(await row(OBSERVE_JOB, 5)).toEqual([true, true, true, false, false]);
    expect((JSON.parse(shown) as { threads: { id: string }[] }).threads.map((t) => t.id)).toEqual([id]);
    expect(said(OBSERVE_JOB)).toBe("nothing new; 1 left as it was");
    kernel.sessions.set(id, [...kernel.sessions.get(id), { role: "user", content: [{ type: "text", text: "And the lids?" }] }]);
    expect(await row(OBSERVE_JOB, 4)).toEqual([true, true, true, false]);
    vi.setSystemTime(Date.now() + 7 * DAY);
    expect(await row(OBSERVE_JOB, 2)).toEqual([true, false]);
  });

  it("does not note a conversation whose older part is only its note", async () => {
    const id = long(6);
    const tools = kernel.registry;
    await tools.execute("memory.thread", { id });
    expect((await tools.execute("memory.observe", { id, note: "Six jars were counted." })).isError).toBeFalsy();
    expect(JSON.parse((await tools.execute("memory.threads", {})).content)).toMatchObject({ threads: [] });
    expect(await ran(OBSERVE_JOB)).toBe(false);
    expect(said(OBSERVE_JOB)).toBe("nothing to do");
  });

  it("folds only what it was handed: nothing unread, and the first part of a long one alone", async () => {
    const id = long(9, 16_000);
    const before = kernel.sessions.get(id);
    let got = plays({ name: "memory.observe", input: { id, note: "Guessed." } });
    await kernel.fireCron(job(OBSERVE_JOB).id);
    expect(got[0]).toContain("read it with memory.thread first");
    expect(kernel.sessions.get(id)).toEqual(before);
    got = plays({ name: "memory.thread", input: { id } }, { name: "memory.observe", input: { id, note: "One shelf." } });
    await kernel.fireCron(job(OBSERVE_JOB).id);
    const part = JSON.parse(got[0]!) as { part: number; of: number; next: number; turns: { text: string }[] };
    expect(part.part).toBe(1);
    expect(part).toMatchObject({ next: 2, of: expect.any(Number) });
    expect(got[0]!.length).toBeLessThan(32_000);
    expect(JSON.parse(got[1]!)).toMatchObject({ covered: 2, left: 2 });
    // What was not handed over stands in the chat, word for word.
    expect(kernel.sessions.get(id).slice(1).map((m) => m.content)).toEqual(before.slice(2).map((m) => m.content));
    // Read in an earlier run is not read in this one.
    got = plays({ name: "memory.thread", input: { id } });
    await kernel.fireCron(job(OBSERVE_JOB).id);
    got = plays({ name: "memory.observe", input: { id, note: "Guessed." } });
    await kernel.fireCron(job(OBSERVE_JOB).id);
    expect(got[0]).toContain("read it with memory.thread first");
  });

  it("hands a long message over whole, in parts, and folds it only once all of it was", async () => {
    const id = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Paste" }).id;
    const words = Array.from({ length: 9_000 }, (_, i) => `w${i}`).join(" ");
    kernel.sessions.set(id, [words, "a", "b", "c", "d"].flatMap((text) => [{ role: "user" as const, content: [{ type: "text" as const, text }] }, { role: "assistant" as const, content: [{ type: "text" as const, text: "ok" }] }]));
    const tools = kernel.registry;
    let read = "";
    for (let next: number | undefined = 1; next; ) {
      const part: { next?: number; turns: { who: string; text: string }[] } = JSON.parse((await tools.execute("memory.thread", { id, part: next })).content) as { next?: number; turns: { who: string; text: string }[] };
      read += part.turns.filter((t) => t.who === "owner").map((t) => t.text).join("");
      next = part.next;
      expect((await tools.execute("memory.observe", { id, note: "Words." }).then((r) => r.isError))).toBe(next !== undefined);
    }
    expect(read).toBe(words);
  });

  it("reads what was said since for as long as any is unread, however much there is", async () => {
    for (let i = 0; i < 510; i++) await say(`Jar ${i}.`);
    expect(await row(MEMORY_JOB, 4)).toEqual([true, true, true, false]);
    expect(said(MEMORY_JOB)).toBe("nothing new; 1 left as it was");
    await say("My sister lives in Halifax.");
    expect(await ran(MEMORY_JOB)).toBe(true);
    await row(MEMORY_JOB, 3);
    vi.setSystemTime(Date.now() + 7 * DAY);
    expect(await ran(MEMORY_JOB)).toBe(true);
  });

  it("marks the log read no further than it was handed", async () => {
    const first = Number(await say("My sister lives in Halifax."));
    const got = plays({ name: "memory.mark_read", input: { cursor: 999_999 } }, { name: "memory.unread" }, { name: "memory.mark_read", input: { cursor: 999_999 } }, { name: "memory.mark_read", input: { cursor: first } });
    await tick(MEMORY_JOB);
    expect(got[0]).toContain("call memory.unread first");
    expect(got[2]).toContain(`up to ${first}`);
    expect(JSON.parse(got[3]!)).toEqual({ readThrough: first });
    expect(await ran(MEMORY_JOB)).toBe(false);
    expect(said(MEMORY_JOB)).toBe("nothing to do");
    await say("She is a nurse.");
    expect(await ran(MEMORY_JOB)).toBe(true);
  });

  it("hands a long event over whole", async () => {
    const words = "lentils ".repeat(700);
    await say(words);
    await tick(MEMORY_JOB);
    expect((JSON.parse(shown) as { events: { text: string }[] }).events[0]!.text).toBe(words);
  });

  it("asks about a pair a few runs, then of a new one alone, and of all when run now", async () => {
    const pairs = (): string[] => review(shown).pairs.map((p) => [p.a.key, p.b.key].sort().join("+")).sort();
    claim("city", "Montreal");
    claim("home_city", "Laval");
    kernel.registry.execute("memory.page", { name: "profile", markdown: "- city: Montreal" });
    expect(await row(DREAM_JOB, 4)).toEqual([true, true, true, false]);
    expect(pairs()).toEqual(["city+home_city"]);
    claim("birth_city", "Quebec");
    await tick(DREAM_JOB);
    expect(pairs()).toEqual(["birth_city+city", "birth_city+home_city"]);
    expect(review(shown).pagesToWrite).toEqual(["profile"]);
    await kernel.fireCron(job(DREAM_JOB).id);
    expect(pairs()).toHaveLength(3);
    expect(review((await kernel.registry.execute("memory.review", {})).content).pairs).toHaveLength(3);
  });

  it("asks again at once about a claim whose words, name or passed day changed", async () => {
    vi.setSystemTime(new Date("2026-06-01T12:00:00Z"));
    claim("visa", "apply before June 9");
    const { id } = claim("visa_card", "the blue one");
    await kernel.registry.execute("memory.page", { name: "profile", markdown: "- visa: apply before June 9" });
    expect(await row(DREAM_JOB, 4)).toEqual([true, true, true, false]);
    kernel.facts.rename(kernel.profile.ownerId, "visa_card", "visa_debit_card");
    expect(await ran(DREAM_JOB)).toBe(true);
    await kernel.registry.execute("memory.page", { name: "profile", markdown: "- visa: apply before June 9" });
    expect(await row(DREAM_JOB, 3)).toEqual([true, true, false]);
    vi.setSystemTime(new Date("2026-06-10T01:00:00Z"));
    kernel.workspace.db.prepare("UPDATE memory_claims SET last_used_at = ? WHERE id = ?").run(Date.now(), id);
    expect(await row(DREAM_JOB, 2)).toEqual([true, true]);
  });

  it("lists a page the owner edited until it is read back, and one to write until it is written", async () => {
    claim("city", "Montreal");
    expect(await row(DREAM_JOB, 4)).toEqual([true, true, true, false]);
    writePage(kernel.workspace, "profile", "- city: Quebec");
    expect(await row(DREAM_JOB, 4)).toEqual([true, true, true, false]);
    expect(said(DREAM_JOB)).toBe("nothing new; 2 left as they were");
    // Something else wakes it: the edited page is still on the list.
    claim("tea", "oolong");
    await tick(DREAM_JOB);
    expect(review(shown).editedPages).toEqual(["profile"]);
    const got = plays({ name: "memory.review" }, { name: "memory.import_page", input: { name: "profile" } }, { name: "memory.page", input: { name: "profile", markdown: "- city: Quebec\n- tea: oolong" } }, { name: "memory.review" });
    await tick(DREAM_JOB);
    expect(got).toHaveLength(4);
    expect(review(got[3]!)).toMatchObject({ editedPages: [], pagesToWrite: [] });
    expect(kernel.facts.get(kernel.profile.ownerId, "city", "global")?.value).toBe("Quebec");
    expect(await ran(DREAM_JOB)).toBe(false);
    expect(said(DREAM_JOB)).toBe("nothing to do");
  });

  it("hands over what fits whole, says how much is left, and gives the rest when asked again", async () => {
    for (let i = 0; i < 30; i++) claim(`shelf_${i}`, `The jar on shelf ${i} came from the market in Laval, and was filled on a Sunday.`);
    const got = plays(...Array.from({ length: 12 }, (_, i) => ({ name: "memory.review", input: i ? { part: i + 1 } : {} })));
    await tick(DREAM_JOB);
    const looks = got.map(review);
    for (const text of got) expect(text.length).toBeLessThan(32_000);
    const each = looks.flatMap((l) => l.pairs.map((p) => `${p.a.key}+${p.b.key}`));
    expect(each).toHaveLength((30 * 29) / 2);
    expect(new Set(each).size).toBe(each.length);
    expect(looks[0]!.more).toBe((30 * 29) / 2 - looks[0]!.pairs.length);
    expect(looks.at(-1)!.more).toBeUndefined();
  });

  it("keeps what it did not hand over for the next run", async () => {
    for (let i = 0; i < 30; i++) claim(`shelf_${i}`, `The jar on shelf ${i} came from the market in Laval, and was filled on a Sunday.`);
    const keys = (): string[] => review(shown).pairs.map((p) => `${p.a.key}+${p.b.key}`);
    await row(DREAM_JOB, 3);
    const first = keys();
    await tick(DREAM_JOB);
    expect(keys().filter((k) => first.includes(k))).toEqual([]);
    expect(keys().length).toBeGreaterThan(0);
  });

  it.each(["api", "sdk"])("takes nothing as handed over from a run that was stopped or ran out of steps (%s)", async (engine) => {
    kernel.settings.set(BEHAVIOUR_KEY, { engine, maxSteps: 1 });
    long(6);
    sdk.play = async (o) => void (await o.tools.execute("memory.threads", {}));
    sdk.stopped = true;
    expect(await row(OBSERVE_JOB, 5)).toEqual([true, true, true, true, true]);
    sdk.stopped = false;
    kernel.settings.set(BEHAVIOUR_KEY, { engine, maxSteps: 10 });
    expect(await row(OBSERVE_JOB, 4)).toEqual([true, true, true, false]);
  });

  it("carries its brief, its own tools and the time, and nothing else a turn carries", async () => {
    kernel.facts.upsert(kernel.profile.ownerId, { key: "long_conversations", value: "are read in the evening", kind: "preference", scope: "global", pinned: true }, "chat");
    for (const [name, tools] of [
      [OBSERVE_JOB, ["memory.observe", "memory.thread", "memory.threads"]],
      [MEMORY_JOB, ["memory.mark_read", "memory.remember", "memory.unread"]],
      [DREAM_JOB, ["memory.archive", "memory.flag", "memory.import_page", "memory.merge", "memory.page", "memory.pages", "memory.recall", "memory.review"]],
    ] as const) {
      sent = [];
      await kernel.fireCron(job(name).id);
      expect(sent[0]!.system).toBe(UPKEEP_SYSTEM);
      expect([...sent[0]!.tools].sort()).toEqual(tools);
      expect(sent[0]!.messages).toContain("Now: ");
      expect(sent[0]!.messages).not.toContain("read in the evening");
    }
  });

  it("carries the same on the SDK engine, with its brief once", async () => {
    kernel.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
    await kernel.fireCron(job(OBSERVE_JOB).id);
    const [turn] = sdk.turns;
    expect(turn).toMatchObject({ bare: true, system: UPKEEP_SYSTEM });
    expect(turn!.tools.defs().map((t) => t.name).sort()).toEqual(["memory.observe", "memory.thread", "memory.threads"]);
    expect(turn!.prompt.split("You are keeping long conversations")).toHaveLength(2);
    expect(turn!.prompt).not.toContain("<<<history");
  });

  it("is refused a tool that is not its own", async () => {
    claim("city", "Montreal");
    for (const call of [{ name: "memory.forget", input: { key: "city" } }, { name: "files.list", input: {} }]) {
      instead = call;
      await kernel.fireCron(job(OBSERVE_JOB).id);
      expect(shown).toBe(`tool not available in this conversation: ${call.name}`);
      expect(kernel.audit.recent(1)[0]).toMatchObject({ tool: call.name, isError: true });
    }
    expect(kernel.facts.get(kernel.profile.ownerId, "city", "global")?.value).toBe("Montreal");
  });

  it("is narrowed further by the scope the owner set on its chat", async () => {
    const j = job(OBSERVE_JOB);
    await kernel.fireCron(j.id);
    kernel.conversations.configure(`cron:${j.id}`, { toolAllow: ["memory.threads", "files"] });
    sent = [];
    await kernel.fireCron(j.id);
    expect(sent[0]!.tools).toEqual(["memory.threads"]);
  });

  it("shows its steps in its chat and its runs", async () => {
    const j = job(OBSERVE_JOB);
    await kernel.fireCron(j.id);
    expect(kernel.runs.finishedFor("cron", String(j.id), 1)).toMatchObject([{ status: "ok" }]);
    expect(kernel.sessions.get(`cron:${j.id}`).flatMap((m) => m.content).filter((b) => b.type === "tool_use").map((b) => (b as { name: string }).name)).toEqual(["memory.threads"]);
  });

  it("always runs a job whose brief the owner changed", async () => {
    const j = job(OBSERVE_JOB);
    kernel.crons.update(j.id, { name: j.name, schedule: j.schedule, type: "self_prompt", prompt: `${j.prompt}\nThen tell me the time.`, task: j.task, enabled: false });
    expect(await ran(OBSERVE_JOB)).toBe(true);
    // Whole, as before: any tool, and everything a turn carries.
    expect(sent[0]!.tools).toContain("files.read");
    expect(sent[0]!.system).not.toContain(UPKEEP_SYSTEM);
  });

  it.each(["api", "sdk"])("takes nothing as handed over from a run the owner stopped (%s)", async (engine) => {
    kernel.settings.set(BEHAVIOUR_KEY, { engine });
    long(6);
    const stop = (): void => void kernel.stop(cronSessionId(job(OBSERVE_JOB).id));
    looker.generate = async (task, req) => {
      const reply = await look(task, req);
      if (reply.stopReason === "end_turn") stop();
      return reply;
    };
    sdk.play = async (o) => {
      await o.tools.execute("memory.threads", {});
      stop();
    };
    expect(await row(OBSERVE_JOB, 5)).toEqual([true, true, true, true, true]);
  });

  it("is handed it again after runs that called nothing", async () => {
    long(6);
    plays();
    expect(await row(OBSERVE_JOB, 4)).toEqual([true, true, true, true]);
  });
});

/** A brief that changes leaves its old digest in upkeep.ts, or a workspace made before runs its jobs with nothing to do. */
it("knows the briefs it ships", () => {
  const digest = (brief: string): string => createHash("sha256").update(brief).digest("hex").slice(0, 12);
  expect([MEMORY_JOB_PROMPT, DREAM_JOB_PROMPT, OBSERVE_JOB_PROMPT].map(digest)).toEqual(["56a881435d3e", "144f29ee53f7", "475b7d1f201a"]);
});
