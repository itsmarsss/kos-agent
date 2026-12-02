import { describe, expect, it } from "vitest";

import { BACKFILL_USAGE, renderDryRun, runMemoryBackfill, type BackfillHost, type DryRun } from "./backfill.js";

const dry: DryRun = {
  route: { provider: "openai", model: "mini" },
  estimate: { turns: 3, estimated: 1, events: 6, outside: 1, calls: 2, inputTokens: 4000, outputTokens: 500, costUSD: 0.012 },
  chats: [{ id: "c1:owner", title: "Plans", turns: 3, estimated: 1, outside: 1, skipped: { guest: 2 } }],
};

function host(reply: unknown, sent: { path: string; body: unknown }[]): BackfillHost {
  return {
    post: async <T,>(path: string, body?: unknown): Promise<T> => {
      sent.push({ path, body });
      return reply as T;
    },
  };
}

describe("kos memory backfill", () => {
  it("asks for both days", async () => {
    const said: string[] = [];
    expect(await runMemoryBackfill(host(dry, []), { from: "2026-11-02" }, (l) => said.push(l))).toBe(1);
    expect(said).toEqual([BACKFILL_USAGE]);
  });

  it("dry runs through the host and prints a line per chat and the totals", async () => {
    const sent: { path: string; body: unknown }[] = [];
    const said: string[] = [];
    const code = await runMemoryBackfill(host(dry, sent), { from: "2026-11-02", to: "2026-11-22", "dry-run": true, chat: "c1:owner" }, (l) => said.push(l));
    expect(code).toBe(0);
    expect(sent).toEqual([{ path: "/api/memory/backfill", body: { from: "2026-11-02", to: "2026-11-22", chat: "c1:owner", dryRun: true } }]);
    expect(said).toEqual(renderDryRun(dry));
    expect(said[0]).toBe('c1:owner "Plans": 3 to log (1 timed by placement), 1 answers as outside text\'s; skipped 2 guest');
    expect(said.at(-2)).toContain("2 extractor calls on openai:mini");
    expect(said.at(-2)).toContain("about $0.01");
  });

  it("says when a run stopped short and that a rerun goes on", async () => {
    const said: string[] = [];
    const report = { logged: { turns: 3, events: 6 }, read: { batches: 1, events: 2, added: 1, superseded: 0, rejected: 0, error: "the provider is down" }, unread: 4 };
    expect(await runMemoryBackfill(host(report, []), { from: "2026-11-02", to: "2026-11-22", batches: "5" }, (l) => said.push(l))).toBe(1);
    expect(said).toEqual([
      "logged 3 turns as 6 events",
      "read 2 events in 1 batches: 1 claims added, 0 replaced, 0 refused",
      "stopped: the provider is down",
      "4 events still to read: run it again to go on",
    ]);
  });
});
