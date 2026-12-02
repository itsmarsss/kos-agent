import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Inference } from "../agent/loop.js";
import { ToolRegistry } from "../agent/registry.js";
import { NO_STEPS } from "../ops/outcome.js";
import { Workspace } from "../store/workspace.js";
import { cronDeferred, cronOutcome, runCronJob, type JobTurn } from "./executor.js";
import type { CronJob } from "./types.js";

const SDK_ERROR = "API Error: Can't reach the API server, check your internet or DNS (ENOTFOUND)";

const digest: CronJob = {
  id: 2,
  name: "9 AM Daily Kickoff",
  schedule: "0 9 * * *",
  type: "self_prompt",
  query: null,
  condition: null,
  actions: null,
  prompt: "Post today's kickoff with notify.",
  projectSlug: null,
  task: "reasoning",
  agent: null,
  toolAllow: null,
  enabled: true,
  createdAt: 0,
  updatedAt: 0,
};

const turn = (reply: string, total = 0): JobTurn => ({ reply, steps: { ...NO_STEPS, total }, delivered: 0, quiet: 0 });

describe("a scheduled run that never reached the model", () => {
  let root: string;
  let ws: Workspace;
  const tools = new ToolRegistry();

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-unreach-"));
    ws = Workspace.open(root);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  const never: Inference = { generate: async () => { throw new Error("not called"); } };

  it("is left for later on the subscription engine, whose turn replies with the error", async () => {
    const result = await runCronJob(digest, { db: ws.db, tools, inference: never, runInConversation: async () => turn(SDK_ERROR) });
    expect(cronDeferred(result)).toBe(SDK_ERROR);
    expect(cronOutcome(result)).toEqual({ status: "skipped", error: `couldn't reach the model: ${SDK_ERROR}` });
  });

  it("is left for later on the API loop, whose turn throws the provider's connection error", async () => {
    for (const message of ["Connection error.", "fetch failed", "getaddrinfo ENOTFOUND api.openai.com", "529 {\"type\":\"overloaded_error\"}", "429 Rate limit reached"]) {
      const result = await runCronJob(digest, { db: ws.db, tools, inference: never, runInConversation: async () => { throw new Error(message); } });
      expect(cronDeferred(result)).toBe(message);
      expect(cronOutcome(result).status).toBe("skipped");
    }
  });

  it("is left for later on the bare loop too", async () => {
    const down: Inference = { generate: async () => { throw new Error("connect ECONNREFUSED 127.0.0.1:11434"); } };
    const result = await runCronJob(digest, { db: ws.db, tools, inference: down });
    expect(cronDeferred(result)).toMatch(/ECONNREFUSED/);
  });

  it("still fails a run for anything else the turn throws", async () => {
    await expect(runCronJob(digest, { db: ws.db, tools, inference: never, runInConversation: async () => { throw new Error("no such table: tasks"); } })).rejects.toThrow("no such table");
  });

  it("judges as before a run that reached the model: one that took a step, or answered in words", async () => {
    const stepped = await runCronJob(digest, { db: ws.db, tools, inference: never, runInConversation: async () => turn(SDK_ERROR, 2) });
    expect(cronDeferred(stepped)).toBeNull();
    expect(cronOutcome(stepped).status).toBe("error");
    const said = await runCronJob(digest, { db: ws.db, tools, inference: never, runInConversation: async () => turn("Nothing to post today.") });
    expect(cronOutcome(said)).toEqual({ status: "error", error: "It was written to post with notify, and posted nothing." });
  });

  it("is not a login the engine refused, which needs the owner", async () => {
    const result = await runCronJob(digest, { db: ws.db, tools, inference: never, runInConversation: async () => turn("Failed to authenticate. API Error: 401 OAuth access token has been revoked.") });
    expect(cronDeferred(result)).toBeNull();
    expect(cronOutcome(result).status).toBe("error");
  });
});
