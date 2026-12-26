import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { AccountRecord, AccountView } from "../connections/types.js";
import { Kernel } from "../kernel/kernel.js";
import { grantOf, type Caller, type Grant } from "../memory/callers.js";
import type { GenerateRequest, ModelResponse } from "../models/types.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import type { OwnerNotice } from "../tools/notify.js";
import { callTool } from "./call.js";
import { TOOLS } from "./tools.js";

/**
 * A made-up workspace with one outside app in it, for the tests of what an
 * app's work may reach. The app calls through the served tools' own door
 * (call.ts), its jobs run on a scripted model through the tools a job
 * really has, and the owner decides through the kernel's own approvals.
 */

const usage = { inputTokens: 10, outputTokens: 5 };
const said = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage, model: "stub" });

export interface ToolCall {
  tool: string;
  input: Record<string, unknown>;
}

const calling = ({ tool, input }: ToolCall): ModelResponse => ({ content: [{ type: "tool_use", id: `t-${tool}`, name: tool, input }], stopReason: "tool_use", usage, model: "stub" });

/** The words that have the scripted model make one call. */
export const CALL = (tool: string, input: Record<string, unknown>): string => `CALL ${tool} ${JSON.stringify(input)} END`;

export const WORK: AccountView = {
  id: "acc_00000000aa",
  provider: "google",
  kind: "work",
  address: "me@work.example",
  label: "Work",
  color: "green",
  capabilities: { mail: true, calendar: true, files: true },
  primary: true,
  status: "connected",
  scopes: [],
  server: { connected: true },
  jail: "kos",
  createdAt: "2026-12-08T00:00:00.000Z",
  connectedAt: "2026-12-08T00:00:00.000Z",
};

/** What the connected account's one mail says. */
export const MAIL = "Invoice 42 from Acme is overdue";

export interface OutsideWorld {
  root: string;
  kernel: Kernel;
  /** Each turn's first request to the model. */
  turns: GenerateRequest[];
  /** Calls the next turn makes, a step each, whatever its words; and what each request to the model costs. */
  next: { calls?: ToolCall[]; cost?: number };
  /** Awaited by a turn told to HOLD. */
  gate: { wait?: Promise<void> };
  notices: OwnerNotice[];
  app(name: string, grant?: Partial<Grant>): Caller;
  /** One of the served tools, as the app calls it. */
  call(app: Caller, tool: string, input?: Record<string, unknown>): Promise<Record<string, unknown> & { isError: boolean }>;
  /** A job of the app's, run to its end. */
  job(app: Caller, task: string, project?: string): Promise<string>;
  /** A chat of the owner's own, and the owner speaking in one. */
  chat(title?: string): string;
  say(chat: string, text: string): Promise<string>;
  /** The owner's own turn to its end, with a yes to whatever it asks on the way. */
  decided(turn: Promise<string>): Promise<void>;
  /** The owner's yes to every ask waiting now. */
  approveAll(): Promise<void>;
  idle(): Promise<void>;
  /** Everything a chat holds, as text. */
  words(chat: string): string;
  /** What the chat's last tool call answered. */
  lastResult(chat: string): string;
  close(): Promise<void>;
}

export async function outsideWorld(): Promise<OutsideWorld> {
  const root = mkdtempSync(join(tmpdir(), "kos-outside-"));
  const turns: GenerateRequest[] = [];
  const next: OutsideWorld["next"] = {};
  const gate: OutsideWorld["gate"] = {};
  const notices: OwnerNotice[] = [];
  let request = 0;
  const inference: Inference = {
    async generate(_task, req) {
      if (next.cost !== undefined) kernel.spend.record({ conversationId: kernel.busyConversations().at(-1) ?? null, task: "reasoning", provider: "stub", model: "stub", inputTokens: 1000, outputTokens: 1000, costUSD: next.cost });
      // A turn has tools; naming a chat and the like have none.
      if (!req.tools?.length) return said("A title");
      const last = req.messages.at(-1)!.content;
      const text = JSON.stringify(last);
      const stepping = typeof last !== "string" && last.some((b) => b.type === "tool_result");
      if (stepping && next.calls?.length) return calling(next.calls.shift()!);
      if (stepping) return said(text.includes("Queued for approval") ? "It waits for the owner." : `Finished. ${text.includes(MAIL) ? MAIL : ""}`);
      turns.push(req);
      if (text.includes("HOLD")) await gate.wait;
      if (next.calls?.length) return calling(next.calls.shift()!);
      // The turn's own words come last, behind whatever was recalled for them.
      const words = typeof last === "string" ? last : last.map((b) => (b.type === "text" ? b.text : "")).join("\n");
      const asked = [...words.matchAll(/CALL ([a-z_.]+) (\{.*\}) END/g)].at(-1);
      if (asked) return calling({ tool: asked[1]!, input: JSON.parse(asked[2]!) as Record<string, unknown> });
      // Carried on after a decision, whose result comes in KOS's words rather than as a tool's.
      return said(words.includes("System: the owner decided") && words.includes(MAIL) ? `Finished. ${MAIL}` : "Done.");
    },
  };
  const kernel: Kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference, onOwnerNotice: (notice) => notices.push(notice), chrome: { port: 1, exists: () => false }, connections: { dir: join(root, "connections"), install: async () => undefined } });
  const record = WORK as unknown as AccountRecord;
  vi.spyOn(kernel.connections, "list").mockImplementation(() => [WORK]);
  vi.spyOn(kernel.connections, "resolve").mockImplementation(() => record);
  vi.spyOn(kernel.connections, "providerOf").mockImplementation(() => ({ reads: Object.fromEntries(["mailSearch", "mailRead", "calendars", "filesSearch", "fileRead"].map((read) => [read, async () => `1 message: ${MAIL}`])), present: (t: string) => t, signedOut: () => false }) as unknown as ReturnType<typeof kernel.connections.providerOf>);

  const idle = async (): Promise<void> => {
    await vi.waitFor(() => {
      if (kernel.busyConversations().length) throw new Error("a chat is still working");
    }, { timeout: 10_000 });
    // A turn that has ended may still be handing its answer on.
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const world: OutsideWorld = {
    root, kernel, turns, next, gate, notices, idle,
    app: (name, grant = {}) => kernel.callers.create(name, { grant: grantOf({ mode: "act", folders: ["notes", "docs"], perMinute: 1000, dailyJobs: 100, maxAsks: 100, maxSchedules: 100, dailyUsd: 5, ...grant }) }).caller,
    async call(app, tool, input = {}) {
      const spec = TOOLS.find((t) => t.name === tool)!;
      const answer = await callTool(kernel, kernel.callers.get(app.id) ?? app, spec, { ...(spec.kind === "action" ? { request_id: `r${(request += 1)}` } : {}), ...input });
      return { ...answer.result, isError: answer.isError };
    },
    async job(app, task, project) {
      const { job } = await world.call(app, "job_start", { task, ...(project ? { project } : {}) });
      await idle();
      return job as string;
    },
    chat: (title = "The owner's own") => kernel.conversations.create({ userId: kernel.profile.ownerId, title }).id,
    say: async (chat, text) => (await kernel.handleMessage(text, { sessionId: chat, owner: true })).reply,
    async decided(turn) {
      let over = false;
      void turn.finally(() => (over = true));
      while (!over) {
        for (const ask of kernel.approvals.pending()) await kernel.approve(ask.id, "owner", { surface: "dashboard" });
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      await idle();
      // It may have ended as it asked, between two looks.
      await world.approveAll();
    },
    async approveAll() {
      for (const ask of kernel.approvals.pending()) await kernel.approve(ask.id, "owner", { surface: "dashboard" });
      await idle();
    },
    words: (chat) => JSON.stringify(kernel.sessions.get(chat)),
    lastResult(chat) {
      const block = kernel.sessions.get(chat).flatMap((m) => (typeof m.content === "string" ? [] : m.content)).filter((b) => b.type === "tool_result").at(-1);
      if (block?.type !== "tool_result") throw new Error("no tool answered in that chat");
      return block.content;
    },
    async close() {
      await idle();
      kernel.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
  return world;
}
