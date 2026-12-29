import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { CronScheduler, FireOutcome } from "../cron/scheduler.js";
import type { CronJob } from "../cron/types.js";
import { Kernel } from "../kernel/kernel.js";
import type { ContentBlock } from "../models/types.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { DREAM_JOB, DREAM_JOB_PROMPT, MEMORY_JOB, MEMORY_JOB_PROMPT, OBSERVE_JOB, OBSERVE_JOB_PROMPT } from "./job.js";
import { writePage } from "./pages.js";

/** What each job's first tool is, for a model that only looks. */
const LOOK: [string, string][] = [["memory.threads", OBSERVE_JOB_PROMPT], ["memory.unread", MEMORY_JOB_PROMPT], ["memory.review", DREAM_JOB_PROMPT]];

describe("a scheduled memory job with nothing to do", () => {
  let root: string;
  let kernel: Kernel;
  /** Model calls made. */
  let asked: number;
  /** What the model is shown last. */
  let shown: string;

  /** Looks once with the job's first tool, then says it left things alone. */
  const looker: Inference = {
    generate: async (_task, req) => {
      asked++;
      const last = req.messages.at(-1)!;
      const result = last.content.find((b) => b.type === "tool_result");
      if (result?.type === "tool_result") shown = String(result.content);
      const tool = LOOK.find(([, brief]) => JSON.stringify(req.messages).includes(JSON.stringify(brief).slice(1, 60)))?.[0] ?? "memory.threads";
      const content: ContentBlock[] = result ? [{ type: "text", text: "Nothing needed it." }] : [{ type: "tool_use", id: `t${asked}`, name: tool, input: {} }];
      return { content, stopReason: result ? "end_turn" : "tool_use", usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" };
    },
  };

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
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry({}), inference: looker, chrome: { exists: () => false } });
    kernel.startCron();
  });
  afterEach(() => {
    kernel.stopCron();
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("is not run, asks no model, and says so in its runs without failing", async () => {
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

  it("notes a long conversation, once for as long as it stays as it is", async () => {
    long(3);
    expect(await ran(OBSERVE_JOB)).toBe(false);
    const id = long(6);
    expect(await ran(OBSERVE_JOB)).toBe(true);
    expect((JSON.parse(shown) as { threads: { id: string }[] }).threads.map((t) => t.id)).toEqual([id]);
    expect(await ran(OBSERVE_JOB)).toBe(false);
    kernel.sessions.set(id, [...kernel.sessions.get(id), { role: "user", content: [{ type: "text", text: "And the lids?" }] }]);
    expect(await ran(OBSERVE_JOB)).toBe(true);
  });

  it("does not note a conversation whose older part is only its note", async () => {
    const id = long(6);
    const tools = kernel.registry;
    const fold = await tools.execute("memory.observe", { id, note: "Six jars were counted." });
    expect(fold.isError).toBeFalsy();
    expect(JSON.parse((await tools.execute("memory.threads", {})).content)).toMatchObject({ threads: [] });
    expect(await ran(OBSERVE_JOB)).toBe(false);
  });

  it("reads what was said since, and not twice what it read and left", async () => {
    await say("My sister lives in Halifax.");
    expect(await ran(MEMORY_JOB)).toBe(true);
    expect(shown).toContain("Halifax");
    expect(await ran(MEMORY_JOB)).toBe(false);
    await say("She is a nurse.");
    expect(await ran(MEMORY_JOB)).toBe(true);
  });

  it("tidies when claims, a page or what is stale changed since it last looked", async () => {
    claim("city", "Montreal");
    expect(await ran(DREAM_JOB)).toBe(true);
    expect(await ran(DREAM_JOB)).toBe(false);
    const { id } = claim("home_city", "Laval");
    expect(await ran(DREAM_JOB)).toBe(true);
    expect(await ran(DREAM_JOB)).toBe(false);
    writePage(kernel.workspace, "profile", "- city: Quebec");
    expect(await ran(DREAM_JOB)).toBe(true);
    expect(await ran(DREAM_JOB)).toBe(false);
    kernel.workspace.db.prepare("UPDATE memory_claims SET created_at = 1, last_used_at = 1 WHERE id = ?").run(id);
    expect(await ran(DREAM_JOB)).toBe(true);
    expect(await ran(DREAM_JOB)).toBe(false);
  });

  it("always runs a job whose brief the owner changed", async () => {
    const j = job(OBSERVE_JOB);
    kernel.crons.update(j.id, { name: j.name, schedule: j.schedule, type: "self_prompt", prompt: `${j.prompt}\nThen tell me the time.`, task: j.task, enabled: false });
    expect(await ran(OBSERVE_JOB)).toBe(true);
  });

  it("looks again after a run that called nothing", async () => {
    long(6);
    const { generate } = looker;
    looker.generate = async () => ({ content: [{ type: "text", text: "Hm." }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" });
    expect(await ran(OBSERVE_JOB)).toBe(true);
    looker.generate = generate;
    expect(await ran(OBSERVE_JOB)).toBe(true);
    expect(await ran(OBSERVE_JOB)).toBe(false);
  });
});

/** A brief that changes leaves its old digest in upkeep.ts, or a workspace made before runs its jobs with nothing to do. */
it("knows the briefs it ships", () => {
  const digest = (brief: string): string => createHash("sha256").update(brief).digest("hex").slice(0, 12);
  expect([MEMORY_JOB_PROMPT, DREAM_JOB_PROMPT, OBSERVE_JOB_PROMPT].map(digest)).toEqual(["56a881435d3e", "144f29ee53f7", "475b7d1f201a"]);
});
