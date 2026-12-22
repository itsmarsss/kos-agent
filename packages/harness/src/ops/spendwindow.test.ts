import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Workspace } from "../store/workspace.js";
import { SpendStore } from "./spend.js";
import { ownerZone, spendWindow } from "./spendwindow.js";

describe("a window of spend on the owner's clock", () => {
  let root: string;
  let ws: Workspace;
  let spend: SpendStore;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-spendwindow-"));
    ws = Workspace.open(root);
    spend = new SpendStore(ws.db);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  const use = (at: string, over: { model?: string; inputTokens?: number; costUSD?: number } = {}): void =>
    spend.record({ at: Date.parse(at), conversationId: null, task: "reasoning", provider: "openai", model: over.model ?? "terra", inputTokens: over.inputTokens ?? 1_000_000, outputTokens: 0, ...(over.costUSD !== undefined ? { costUSD: over.costUSD } : {}) });
  const rates = { "openai:terra": { inputPerMillion: 1, outputPerMillion: 0 } };

  it("ends the day at the owner's midnight, not the machine's, in a zone a half hour off UTC", () => {
    // 01:30 on Dec 17 in Kolkata is 20:00 on Dec 16 in UTC; 23:59 on Dec 16 there is 18:29 UTC.
    use("2026-12-16T20:00:00Z");
    use("2026-12-16T18:29:00Z");
    const w = spendWindow(spend, rates, "Asia/Kolkata", 1, Date.parse("2026-12-17T06:00:00Z"));
    expect(w.dates).toEqual(["2026-12-17"]);
    expect(w.since).toBe(Date.parse("2026-12-16T18:30:00Z"));
    expect(w.byModelDay.map((d) => [d.day, d.calls])).toEqual([["2026-12-17", 1]]);
    expect(w.spent).toBe(1);
  });

  it("keeps a day of 25 hours whole across the autumn change", () => {
    // Toronto falls back on Nov 1, 2026: that day runs 04:00 UTC to 05:00 UTC the next.
    use("2026-11-01T04:10:00Z");
    use("2026-11-02T04:50:00Z");
    use("2026-11-02T05:10:00Z");
    const w = spendWindow(spend, rates, "America/Toronto", 2, Date.parse("2026-11-02T12:00:00Z"));
    expect(w.dates).toEqual(["2026-11-01", "2026-11-02"]);
    expect(w.byModelDay.map((d) => [d.day, d.calls])).toEqual([
      ["2026-11-01", 2],
      ["2026-11-02", 1],
    ]);
  });

  it("prices call by call, so a model's days add up to its total and the models to the headline", () => {
    // One call the provider priced, one it did not: the rate prices the second, not nothing.
    use("2026-12-15T12:00:00Z", { costUSD: 5 });
    use("2026-12-16T12:00:00Z");
    const w = spendWindow(spend, rates, "UTC", 7, Date.parse("2026-12-17T12:00:00Z"));
    expect(w.models[0]!.cost).toBe(6);
    expect(w.byModelDay.map((d) => d.cost)).toEqual([5, 1]);
    expect(w.byModelDay.reduce((n, d) => n + d.cost!, 0)).toBe(w.models[0]!.cost);
    expect(w.spent).toBe(6);
  });

  it("counts a model's priced calls in the headline though some of its calls have no price", () => {
    // The main model, priced by the engine, and two calls of it the API loop wrote with no figure; no rate.
    use("2026-12-16T12:00:00Z", { model: "main", costUSD: 3 });
    use("2026-12-16T13:00:00Z", { model: "main" });
    use("2026-12-16T14:00:00Z", { model: "main" });
    const w = spendWindow(spend, {}, "UTC", 7, Date.parse("2026-12-17T12:00:00Z"));
    expect(w.models[0]).toMatchObject({ model: "main", calls: 3, cost: 3, unpricedCalls: 2 });
    expect(w.spent).toBe(3);
  });

  it("leaves a model with no price out of the headline, its cost unknown rather than nothing", () => {
    use("2026-12-16T12:00:00Z", { model: "local" });
    const w = spendWindow(spend, rates, "UTC", 7, Date.parse("2026-12-17T12:00:00Z"));
    expect(w.models[0]).not.toHaveProperty("cost");
    expect(w.byModelDay[0]).not.toHaveProperty("cost");
    expect(w.spent).toBe(0);
  });

  it("calls the window before whole only when usage on record reaches back past its start", () => {
    // The window before is Dec 12 to 14; usage starts on its second day.
    use("2026-12-13T12:00:00Z");
    const now = Date.parse("2026-12-17T12:00:00Z");
    expect(spendWindow(spend, rates, "UTC", 3, now).before).toEqual({ cost: 1, calls: 1, complete: false });
    use("2026-12-01T12:00:00Z");
    expect(spendWindow(spend, rates, "UTC", 3, now).before.complete).toBe(true);
  });

  it("orders the models by when each was first used ever, whatever the window", () => {
    use("2026-10-01T12:00:00Z", { model: "older" });
    use("2026-12-16T12:00:00Z", { model: "newer", inputTokens: 9_000_000 });
    use("2026-12-16T13:00:00Z", { model: "older" });
    const w = spendWindow(spend, rates, "UTC", 7, Date.parse("2026-12-17T12:00:00Z"));
    expect(w.models.map((m) => m.model)).toEqual(["older", "newer"]);
  });

  it("falls back to UTC for a zone the runtime does not know, and says so", () => {
    expect(ownerZone("Not/AZone")).toBe("UTC");
    expect(ownerZone("America/Toronto")).toBe("America/Toronto");
    expect(spendWindow(spend, rates, "Not/AZone", 1).zoneUnknown).toBe(true);
    expect(spendWindow(spend, rates, "America/Toronto", 1).zoneUnknown).toBe(false);
  });
});
