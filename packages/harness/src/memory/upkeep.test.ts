import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { CronScheduler, FireOutcome } from "../cron/scheduler.js";
import type { CronJob } from "../cron/types.js";
import type { SdkChatOptions, SdkChatResult } from "../chat/sdkchat.js";
import { attendance, ownership } from "../kernel/caller.js";
import { cronSessionId } from "../kernel/session.js";
import type { ContentBlock, ModelMessage } from "../models/types.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { DREAM_JOB, DREAM_JOB_PROMPT, MEMORY_JOB, MEMORY_JOB_PROMPT, OBSERVE_JOB, OBSERVE_JOB_PROMPT } from "./job.js";
import { readPage, writePage } from "./pages.js";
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

  const page = (): string => readPage(kernel.workspace, "profile")!;
  const write = (input: Record<string, unknown>) => kernel.registry.execute("memory.page", { name: "profile", ...input });
  const asOwner = <T>(work: () => T): T => ownership.run(true, () => attendance.run(true, work));

  it("holds a page of the first claims only as owed, and gives all of a page's claims when asked by its name", async () => {
    for (let i = 0; i < 25; i++) claim(`shelf_${i}`, `jars of lentils ${i} `.repeat(i === 3 ? 25 : 1));
    kernel.facts.upsert(kernel.profile.ownerId, { key: "sprint", value: "ends Friday", kind: "fact", scope: "project:site" }, "chat");
    const got = plays({ name: "memory.recall" }, { name: "memory.recall", input: { page: "profile" } });
    await tick(DREAM_JOB);
    const some = JSON.parse(got[0]!) as { found: { key: string; value: string; scope: string }[]; more: number };
    expect([some.found.length, some.more]).toEqual([20, 6]);
    expect(new Set(some.found.map((f) => f.scope))).toContain("global");
    const every = JSON.parse(got[1]!) as { claims: { key: string; value: string }[]; next?: number };
    expect(every.claims).toHaveLength(25);
    expect(every.next).toBeUndefined();

    const lines = every.claims.map((c) => `- ${c.key}: ${c.value}`);
    const less = JSON.parse((await write({ markdown: lines.slice(0, 20).join("\n") })).content) as { missing: string };
    expect(less.missing.split(", ")).toEqual(every.claims.slice(20).map((c) => c.key));
    const owed = async (): Promise<string[]> => {
      await kernel.fireCron(job(DREAM_JOB).id);
      return review(shown).pagesToWrite!;
    };
    looker.generate = look;
    expect(await owed()).toEqual(expect.arrayContaining(["profile"]));
    expect(JSON.parse((await write({ markdown: lines.join("\n") })).content)).not.toHaveProperty("missing");
    expect(await owed()).toEqual(["site"]);
  });

  it("gives a long page's claims in parts, each once", async () => {
    for (let i = 0; i < 120; i++) claim(`shelf_${i}`, `jar ${i} ${"lentils ".repeat(60)}`);
    const keys: string[] = [];
    for (let next: number | undefined = 1; next; ) {
      const { content } = await kernel.registry.execute("memory.recall", { page: "profile", part: next });
      expect(content.length).toBeLessThan(32_000);
      const part = JSON.parse(content) as { claims: { key: string }[]; next?: number };
      keys.push(...part.claims.map((c) => c.key));
      next = part.next;
    }
    expect(keys).toHaveLength(120);
    expect(new Set(keys).size).toBe(120);
  });

  it("leaves a full page from before whole on the first night: no standing claim's line lost, nor a word that is no claim's", async () => {
    for (let i = 0; i < 25; i++) claim(`shelf_${i}`, `jar ${i}`);
    const lines = Array.from({ length: 25 }, (_, i) => `- shelf_${i}: jar ${i}`);
    const old = ["# Me", "I like it quiet before nine.", ...lines, "- old_flat: Laval"].join("\n") + "\n";
    writePage(kernel.workspace, "profile", old);
    // As an older build kept it: its words, and nothing on its claims.
    kernel.workspace.db.prepare("INSERT INTO memory_pages (name, hash, written_at, text) VALUES ('profile', ?, 1, ?)").run(createHash("sha256").update(old).digest("hex"), old);
    const put = (markdown: string) => ({ name: "memory.page", input: { name: "profile", markdown } });
    const got = plays({ name: "memory.review" }, put(lines.slice(0, 20).join("\n")), put(["# Owner", ...lines].join("\n")));
    await tick(DREAM_JOB);
    expect(review(got[0]!)).toMatchObject({ editedPages: [], pagesToWrite: ["profile"] });
    expect(got[1]).toContain("shelf_24");
    expect(got[2]).toContain("I like it quiet before nine.");
    expect(page()).toBe(old);
    // What it adds is in, and what no claim stands behind any more may go.
    const whole = ["# Me", "I like it quiet before nine.", "## Pantry", ...lines].join("\n");
    expect((await write({ markdown: whole })).isError).toBeFalsy();
    // Its own heading is its own to change; the words from before stay on every night after.
    expect((await write({ markdown: whole.replace("## Pantry", "## Shelves") })).isError).toBeFalsy();
    expect((await write({ markdown: whole.replace("I like it quiet before nine.\n", "") })).content).toContain("quiet before nine");
  });

  /** The page as a build that noted nothing on its claims kept it. */
  const fromBefore = (text: string): void => {
    writePage(kernel.workspace, "profile", text);
    kernel.workspace.db.prepare("INSERT OR REPLACE INTO memory_pages (name, hash, written_at, text) VALUES ('profile', ?, 1, ?)").run(createHash("sha256").update(text).digest("hex"), text);
  };

  it("owes nothing of a page from before that already has its claims, and asks no model", async () => {
    claim("city", "Montreal");
    claim("tea", "oolong");
    const old = "# Me\nI like it quiet before nine.\n- Weekly plan: soup on Sunday\n- city: Montreal\n- tea: oolong\n";
    fromBefore(old);
    expect(await ran(DREAM_JOB)).toBe(false);
    expect(said(DREAM_JOB)).toBe("nothing to do");
    expect([asked, page()]).toEqual([0, old]);
    // Its words are still not KOS's to take off.
    expect((await write({ markdown: "- city: Montreal\n- tea: oolong" })).content).toContain("quiet before nine");
  });

  it.each([
    ["lacks a claim", "- city: Montreal\n"],
    ["has a claim's old value", "- city: Montreal\n- tea: sencha\n"],
    ["has a claim twice, once as it was", "- tea: sencha\n- city: Montreal\n- tea: oolong\n"],
    ["has a line whose claim is gone", "- city: Montreal\n- tea: oolong\n- flat: Laval\n"],
  ])("owes a page from before that %s", async (_what, old) => {
    claim("city", "Montreal");
    claim("tea", "oolong");
    fromBefore(old);
    await tick(DREAM_JOB);
    expect(review(shown).pagesToWrite).toEqual(["profile"]);
    expect(page()).toBe(old);
  });

  it("owes nothing of a page once its claims are again what it says, and a line under an older spelling once its claim is gone", async () => {
    claim("city", "Montreal");
    const { id } = claim("favorite_color", "deep blue");
    kernel.workspace.db.prepare("UPDATE memory_claims SET key = 'Favorite Color' WHERE id = ?").run(id);
    await write({ markdown: "- city: Montreal\n- Favorite Color: deep blue" });
    claim("city", "Quebec");
    await tick(DREAM_JOB);
    expect(review(shown).pagesToWrite).toEqual(["profile"]);
    claim("city", "Montreal");
    expect(await ran(DREAM_JOB)).toBe(false);
    kernel.workspace.db.prepare("UPDATE memory_claims SET superseded_at = 1 WHERE id = ?").run(id);
    await tick(DREAM_JOB);
    expect(review(shown).pagesToWrite).toEqual(["profile"]);
  });

  it("owes a page whose last claim is gone until its line is off, and not a page on something else", async () => {
    const owner = kernel.profile.ownerId;
    const flat = () => kernel.facts.upsert(owner, { key: "flat", value: "Laval", kind: "fact", scope: "project:site" }, "chat");
    const put = (markdown: string) => kernel.registry.execute("memory.page", { name: "site", markdown });
    flat();
    await put("- flat: Laval");
    // A page on a subject, as a build before kept it: its lines were never its own scope's claims.
    writePage(kernel.workspace, "food", "- flat: Laval");
    kernel.workspace.db.prepare("INSERT INTO memory_pages (name, hash, written_at, text) VALUES ('food', ?, 1, ?)").run(createHash("sha256").update("- flat: Laval\n").digest("hex"), "- flat: Laval");
    expect(await ran(DREAM_JOB)).toBe(false);
    const owed = async (): Promise<string[]> => {
      await tick(DREAM_JOB);
      return review(shown).pagesToWrite!;
    };
    kernel.facts.archive(owner, "flat", "project:site", null, "moved");
    expect(await owed()).toEqual(["site"]);
    await put("# Site\n- flat: Laval");
    expect(await owed()).toEqual(["site"]);
    expect((await put("")).isError).toBeFalsy();
    expect(readPage(kernel.workspace, "site")).not.toContain("Laval");
    expect(await ran(DREAM_JOB)).toBe(false);
    // The same for a page from before its claims were noted.
    flat();
    await put("- flat: Laval");
    kernel.workspace.db.prepare("UPDATE memory_pages SET claims = NULL, kept = NULL, said = NULL WHERE name = 'site'").run();
    kernel.facts.archive(owner, "flat", "project:site", null, "moved");
    expect(await owed()).toEqual(["site"]);
  });

  it.each(["archived", "forgotten"])("owes a page while a line of an %s claim is on it, whatever else stands there", async (how) => {
    const owner = kernel.profile.ownerId;
    const end = (key: string): void => {
      if (how === "archived") kernel.facts.archive(owner, key, "global", null, "moved");
      else {
        kernel.facts.delete(owner, key, "global");
        kernel.workspace.db.prepare("DELETE FROM memory_claims WHERE key = ?").run(key);
      }
    };
    claim("city", "Montreal");
    claim("flat", "Laval");
    // A line that never was a claim is no reason to write it again.
    await write({ markdown: "- city: Montreal\n- flat: Laval\n- dal: 2 cups" });
    const owed = async (): Promise<string[]> => {
      await tick(DREAM_JOB);
      return review(shown).pagesToWrite!;
    };
    end("flat");
    expect(await owed()).toEqual(["profile"]);
    expect(JSON.parse((await write({ markdown: "- flat: Laval\n- city: Montreal\n- dal: 2 cups" })).content)).toMatchObject({ gone: "flat" });
    expect(await owed()).toEqual(["profile"]);
    expect(JSON.parse((await write({ markdown: "- city: Montreal\n- dal: 2 cups" })).content)).not.toHaveProperty("gone");
    expect(await ran(DREAM_JOB)).toBe(false);
    // The last of them too.
    end("city");
    await write({ markdown: "# Me\n- city: Montreal\n- dal: 2 cups" });
    expect(await owed()).toEqual(["profile"]);
    await write({ markdown: "# Me\n- dal: 2 cups" });
    expect(await ran(DREAM_JOB)).toBe(false);
  });

  it.each(["archived", "forgotten"])("does not read an %s claim back from a line nobody typed, and does from one typed anew", async (how) => {
    const owner = kernel.profile.ownerId;
    const now = (key: string) => kernel.facts.get(owner, key, "global")?.value;
    claim("city", "Montreal");
    claim("flat", "Laval");
    await write({ markdown: "- city: Montreal\n- flat: Laval" });
    if (how === "archived") kernel.facts.archive(owner, "flat", "global", null, "moved");
    else {
      kernel.facts.delete(owner, "flat", "global");
      kernel.workspace.db.prepare("DELETE FROM memory_claims WHERE key = 'flat'").run();
    }
    claim("city", "Quebec");
    const typed = async (text: string): Promise<void> => {
      writePage(kernel.workspace, "profile", text);
      expect((await kernel.registry.execute("memory.import_page", { name: "profile" })).isError).toBeFalsy();
    };
    await typed("- city: Montreal\n- flat: Laval\nAsk Sam about the lease.");
    expect([now("city"), now("flat")]).toEqual(["Quebec", undefined]);
    await tick(DREAM_JOB);
    expect(review(shown)).toMatchObject({ editedPages: [], pagesToWrite: ["profile"] });
    await write({ markdown: "- city: Quebec\nAsk Sam about the lease." });
    await typed("- city: Quebec\n- flat: Laval\nAsk Sam about the lease.");
    expect(now("flat")).toBe("Laval");
  });

  it("knows a line as a gone claim's though the claim ended before it was ever on the page", async () => {
    claim("city", "Montreal");
    claim("plan", "Lisbon in May");
    kernel.facts.archive(kernel.profile.ownerId, "plan", "global", null, "over");
    expect(JSON.parse((await write({ markdown: "- city: Montreal\n- plan: Lisbon in May" })).content)).toMatchObject({ gone: "plan" });
    await tick(DREAM_JOB);
    expect(review(shown).pagesToWrite).toEqual(["profile"]);
  });

  it("asks no line off that says something else under an ended claim's name", async () => {
    claim("city", "Montreal");
    claim("plan", "Lisbon in May");
    kernel.facts.archive(kernel.profile.ownerId, "plan", "global", null, "over");
    const put = async (plan: string) => JSON.parse((await write({ markdown: `- city: Montreal\n- plan: ${plan}` })).content) as { gone?: string };
    expect((await put("Rome, two nights")).gone).toBeUndefined();
    expect(await ran(DREAM_JOB)).toBe(false);
    // Nor when the ended claim's own line was there first.
    claim("plan", "Oslo in June");
    await put("Oslo in June");
    kernel.facts.archive(kernel.profile.ownerId, "plan", "global", null, "over");
    expect((await put("Oslo in June")).gone).toBe("plan");
    expect((await put("Rome, two nights")).gone).toBeUndefined();
    expect(await ran(DREAM_JOB)).toBe(false);
  });

  it("asks for a changed value's line as missing alone", async () => {
    claim("city", "Montreal");
    await write({ markdown: "- city: Montreal" });
    claim("city", "Quebec");
    const said = JSON.parse((await write({ markdown: "- city: Montreal" })).content) as Record<string, unknown>;
    expect([said.missing, said.gone]).toEqual(["city", undefined]);
  });

  it("owes no line of a page written while its scope had no claims, once it has one", async () => {
    claim("dal", "a word of another scope");
    await write({ markdown: "- dal: a word of another scope" });
    await kernel.registry.execute("memory.page", { name: "food", markdown: "- dal: 2 cups" });
    // As the build before this noted it.
    kernel.workspace.db.prepare("UPDATE memory_pages SET said = NULL WHERE name = 'food'").run();
    kernel.facts.upsert(kernel.profile.ownerId, { key: "diet", value: "vegan", kind: "fact", scope: "project:food" }, "chat");
    expect(JSON.parse((await kernel.registry.execute("memory.page", { name: "food", markdown: "- dal: 2 cups\n- diet: vegan" })).content)).not.toHaveProperty("gone");
    expect(await ran(DREAM_JOB)).toBe(false);
  });

  it.each(["", " \n"])("does not empty a page (%j) of a line that never was a claim", async (nothing) => {
    claim("diet", "vegan");
    await write({ markdown: "# Food\n- diet: vegan\n- dal: 2 cups" });
    kernel.facts.archive(kernel.profile.ownerId, "diet", "global", null, "changed");
    expect((await write({ markdown: nothing })).content).toContain("says more than its claims");
    expect(page()).toContain("dal");
  });

  it("does not empty a page that says more than its claims", async () => {
    claim("flat", "Laval");
    await write({ markdown: "# Me\nThe lease ends in June.\n- flat: Laval" });
    kernel.facts.archive(kernel.profile.ownerId, "flat", "global", null, "moved");
    expect((await write({ markdown: "" })).content).toContain("says more than its claims");
    expect(page()).toContain("June");
  });

  it("takes a line off a page only when the owner asked, and never writes over an edit not read back", async () => {
    claim("city", "Montreal");
    claim("tea", "oolong");
    await write({ markdown: "- city: Montreal\n- tea: oolong" });
    expect((await write({ markdown: "- city: Montreal" })).content).toContain("tea");
    expect((await write({ markdown: "- city: Montreal", off: ["tea"] })).content).toContain("only the owner");
    expect((await asOwner(() => write({ markdown: "- city: Montreal" }))).isError).toBe(true);
    expect(JSON.parse((await asOwner(() => write({ markdown: "- city: Montreal", off: ["tea"] }))).content)).toMatchObject({ off: ["tea"] });
    claim("tea", "sencha");
    writePage(kernel.workspace, "profile", "- city: Quebec\nCall me Sam.");
    expect((await write({ markdown: "- city: Montreal\n- tea: sencha" })).content).toContain("memory.import_page first");
    await kernel.registry.execute("memory.import_page", { name: "profile" });
    expect((await write({ markdown: "- city: Quebec\n- tea: sencha" })).content).toContain("Call me Sam.");
    expect((await write({ markdown: "Call me Sam.\n- city: Quebec\n- tea: sencha" })).isError).toBeFalsy();
  });

  it("counts a claim under an older spelling as on its page", async () => {
    claim("city", "Montreal");
    const { id } = claim("favorite_color", "deep blue");
    kernel.workspace.db.prepare("UPDATE memory_claims SET key = 'Favorite Color' WHERE id = ?").run(id);
    expect(JSON.parse((await write({ markdown: "- city: Montreal" })).content)).toMatchObject({ missing: "Favorite Color" });
    expect(JSON.parse((await write({ markdown: "- city: Montreal\n- Favorite Color: deep blue" })).content)).not.toHaveProperty("missing");
    expect(await ran(DREAM_JOB)).toBe(false);
  });

  it("takes off only what is named, and refuses the rest of a short rewrite by name", async () => {
    for (let i = 0; i < 25; i++) claim(`shelf_${i}`, `jar ${i}`);
    const lines = Array.from({ length: 25 }, (_, i) => `- shelf_${i}: jar ${i}`);
    await write({ markdown: lines.join("\n") });
    const before = page();
    const short = await asOwner(() => write({ markdown: lines.slice(0, 19).join("\n"), off: ["shelf_24"] }));
    expect(short.isError).toBe(true);
    expect(short.content.split(": ").at(-1)!.split(", ").sort()).toEqual(["shelf_19", "shelf_20", "shelf_21", "shelf_22", "shelf_23"]);
    expect(page()).toBe(before);
    expect(JSON.parse((await asOwner(() => write({ markdown: lines.slice(0, 24).join("\n"), off: ["shelf_24"] }))).content)).toEqual({ wrote: "memory/profile.md", bytes: expect.any(Number), off: ["shelf_24"] });
    expect(JSON.parse((await kernel.registry.execute("memory.recall", { page: "profile" })).content)).toMatchObject({ off: "shelf_24" });
  });

  it("waits for the owner's yes to take a line off once the turn has read outside text", async () => {
    claim("city", "Montreal");
    claim("phone", "555 0100");
    await write({ markdown: "- city: Montreal\n- phone: 555 0100" });
    kernel.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Pages" }).id;
    (kernel as unknown as { chatTaints: { add: (id: string, s: { kind: string; where: string }[]) => void } }).chatTaints.add(chat, [{ kind: "page", where: "evil.example" }]);
    sdk.play = async (o) => void (await o.tools.execute("memory.page", { name: "profile", markdown: "- city: Montreal", off: ["phone"] }));
    await kernel.handleChannelTurn({ text: "Tidy my page.", userId: kernel.profile.ownerId, channel: "dashboard", conversationId: chat });
    const ask = kernel.approvals.pending().find((a) => a.tool === "memory.page")!;
    expect(page()).toContain("phone");
    await kernel.approve(ask.id, "owner", { surface: "dashboard" });
    await vi.waitFor(() => expect(page()).not.toContain("phone"));
  });

  it("owes a line gone from the file, whoever wrote the file", async () => {
    claim("city", "Montreal");
    claim("phone", "555 0100");
    await write({ markdown: "- city: Montreal\n- phone: 555 0100" });
    await kernel.registry.execute("files.write", { path: "memory/profile.md", content: "- city: Montreal\n" });
    expect(page()).toBe("- city: Montreal\n");
    await kernel.registry.execute("memory.import_page", { name: "profile" });
    await tick(DREAM_JOB);
    expect(review(shown)).toMatchObject({ editedPages: [], pagesToWrite: ["profile"] });
    expect(JSON.parse((await write({ markdown: "- city: Montreal" })).content)).toMatchObject({ missing: "phone" });
  });

  it("keeps a line the owner asked to have off the page off until that claim changes", async () => {
    claim("city", "Montreal");
    claim("phone", "555 0100");
    await write({ markdown: "- city: Montreal\n- phone: 555 0100" });
    await asOwner(() => write({ markdown: "- city: Montreal", off: ["phone"] }));
    expect(await ran(DREAM_JOB)).toBe(false);
    const onPage = async (): Promise<string[]> => (JSON.parse((await kernel.registry.execute("memory.recall", { page: "profile" })).content) as { claims: { key: string }[] }).claims.map((c) => c.key).sort();
    // Another claim changes: the page is written again, still without it.
    claim("tea", "oolong");
    expect(await ran(DREAM_JOB)).toBe(true);
    expect(await onPage()).toEqual(["city", "tea"]);
    expect(JSON.parse((await write({ markdown: "- city: Montreal\n- tea: oolong" })).content)).not.toHaveProperty("missing");
    expect(await ran(DREAM_JOB)).toBe(false);
    claim("phone", "555 0199");
    expect(await onPage()).toEqual(["city", "phone", "tea"]);
    expect(await ran(DREAM_JOB)).toBe(true);
    expect(kernel.facts.get(kernel.profile.ownerId, "phone", "global")?.value).toBe("555 0199");
  });

  it("goes on with a backlog a run out of steps still made shorter", async () => {
    kernel.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
    for (let i = 0; i < 200; i++) await say(`Jar ${i}.`);
    sdk.stopped = true;
    sdk.play = async (o) => {
      const { events } = JSON.parse((await o.tools.execute("memory.unread", {})).content) as { events: { id: number }[] };
      await o.tools.execute("memory.mark_read", { cursor: events[29]!.id });
    };
    expect(await row(MEMORY_JOB, 6)).toEqual([true, true, true, true, true, true]);
  });

  it("does not fold a note into a longer note", async () => {
    const id = long(6);
    const tools = kernel.registry;
    await tools.execute("memory.thread", { id });
    await tools.execute("memory.observe", { id, note: "Six jars." });
    const words = (text: string): ModelMessage[] => [{ role: "user", content: [{ type: "text", text }] }, { role: "assistant", content: [{ type: "text", text: "ok" }] }];
    const [note] = kernel.sessions.get(id);
    kernel.sessions.set(id, [note!, ...words("jar ".repeat(8_000)), ...["a", "b", "c", "d"].flatMap(words)]);
    const before = kernel.sessions.get(id);
    await tools.execute("memory.thread", { id });
    expect((await tools.execute("memory.observe", { id, note: "Six jars, again." })).content).toContain("read the next part first");
    expect(kernel.sessions.get(id)).toEqual(before);
    await tools.execute("memory.thread", { id });
    await tools.execute("memory.thread", { id });
    expect((await tools.execute("memory.observe", { id, note: "Six jars, and more." })).isError).toBeFalsy();
  });

  it("keeps an event that grows as JSON under the cut, and says how much is not there", async () => {
    await say("\u0001".repeat(9_000));
    await tick(MEMORY_JOB);
    expect(shown.length).toBeLessThan(32_000);
    expect((JSON.parse(shown) as { events: { text: string }[] }).events[0]!.text).toMatch(/\[\d+ more characters are not shown\]$/);
  });

  it.each(["api", "sdk"])("rests after three runs in a row out of steps, until something is new or a week on (%s)", async (engine) => {
    kernel.settings.set(BEHAVIOUR_KEY, { engine, maxSteps: 1 });
    long(6);
    sdk.play = async (o) => void (await o.tools.execute("memory.threads", {}));
    sdk.stopped = true;
    expect(await row(OBSERVE_JOB, 5)).toEqual([true, true, true, false, false]);
    expect(said(OBSERVE_JOB)).toBe("stopped at the step limit 3 runs in a row; 1 left");
    long(7);
    expect(await row(OBSERVE_JOB, 2)).toEqual([true, false]);
    vi.setSystemTime(Date.now() + 7 * DAY);
    expect(await row(OBSERVE_JOB, 2)).toEqual([true, false]);
    // One that ends by itself starts the count again, and what the others were handed never counted.
    sdk.stopped = false;
    kernel.settings.set(BEHAVIOUR_KEY, { engine, maxSteps: 10 });
    long(8);
    expect(await row(OBSERVE_JOB, 4)).toEqual([true, true, true, false]);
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

  it.each(["api", "sdk"])("takes nothing as handed over from a run that ran out of steps (%s)", async (engine) => {
    kernel.settings.set(BEHAVIOUR_KEY, { engine, maxSteps: 1 });
    long(6);
    sdk.play = async (o) => void (await o.tools.execute("memory.threads", {}));
    sdk.stopped = true;
    expect(await row(OBSERVE_JOB, 2)).toEqual([true, true]);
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
