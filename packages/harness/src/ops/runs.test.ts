import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOTHING_NEW } from "@kos/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Workspace } from "../store/workspace.js";
import { RunsLog } from "./runs.js";

describe("RunsLog", () => {
  let root: string;
  let ws: Workspace;
  let clock: number;
  let runs: RunsLog;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-runs-"));
    ws = Workspace.open(root);
    clock = 1000;
    runs = new RunsLog(ws.db, () => clock);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("records timing and status across start/finish", () => {
    const id = runs.start("cron", "job:1");
    clock = 1500;
    runs.finish(id, "ok");
    const [rec] = runs.recent();
    expect(rec?.status).toBe("ok");
    expect(rec?.startedAt).toBe(1000);
    expect(rec?.finishedAt).toBe(1500);
    expect(rec?.durationMs).toBe(500);
  });

  it("reads a window whole, oldest first, from when each run started", () => {
    runs.start("chat", "a");
    clock = 2000;
    const inside = runs.start("cron", "1");
    clock = 3000;
    runs.finish(inside, "error", "boom");
    runs.start("chat", "b");
    expect(runs.since(2000).map((r) => [r.kind, r.ref, r.status])).toEqual([
      ["cron", "1", "error"],
      ["chat", "b", "running"],
    ]);
  });

  it("counts a calendar's runs by ref, outcome and quarter hour without reading them, and lists them by outcome or by window", () => {
    const run = (ref: string, at: number, status: "ok" | "error"): number => {
      clock = at;
      const id = runs.start("cron", ref);
      runs.finish(id, status, status === "error" ? "boom" : null);
      return id;
    };
    const Q = 15 * 60_000;
    run("5", 10 * Q + 1, "ok");
    run("5", 10 * Q + 2, "ok");
    const bad = run("5", 11 * Q, "error");
    run("6", 10 * Q, "ok");
    run("1", 10 * Q, "ok");
    expect(runs.tally("cron", 0, 20 * Q, ["1"]).sort((a, b) => a.at - b.at || String(a.ref).localeCompare(String(b.ref)))).toEqual([
      { ref: "5", status: "ok", at: 10 * Q, n: 2, nothingNew: 0 },
      { ref: "6", status: "ok", at: 10 * Q, n: 1, nothingNew: 0 },
      { ref: "5", status: "error", at: 11 * Q, n: 1, nothingNew: 0 },
    ]);
    // A check's "nothing new" is counted within the skipped.
    for (const error of [NOTHING_NEW, NOTHING_NEW, "the model was busy"]) {
      clock = 12 * Q;
      runs.finish(runs.start("cron", "7"), "skipped", error);
    }
    expect(runs.tally("cron", 12 * Q, 13 * Q)).toEqual([{ ref: "7", status: "skipped", at: 12 * Q, n: 3, nothingNew: 2 }]);
    expect(runs.withStatus("cron", 0, 20 * Q, ["error"], 10).map((r) => r.id)).toEqual([bad]);
    expect(runs.inWindows("cron", [{ ref: "6", from: 0, to: 20 * Q }, { ref: "5", from: 11 * Q, to: 12 * Q }], 10).map((r) => r.ref)).toEqual(["5", "6"]);
    expect(runs.inWindows("cron", [], 10)).toEqual([]);
  });

  it("knows one thing's finished runs, newest first, and how many there were", () => {
    const first = runs.start("cron", "7");
    runs.finish(first, "ok");
    const other = runs.start("cron", "8");
    runs.finish(other, "ok");
    const second = runs.start("cron", "7");
    runs.finish(second, "error", "boom");
    runs.start("cron", "7");
    expect(runs.finishedFor("cron", "7").map((r) => [r.id, r.status])).toEqual([[second, "error"], [first, "ok"]]);
    expect(runs.finishedFor("cron", "7", 1).map((r) => r.id)).toEqual([second]);
    expect(runs.countFinished("cron", "7")).toBe(2);
    expect(runs.countFinished("cron", "9")).toBe(0);
  });

  it("captures errors and surfaces them via failures()", () => {
    const ok = runs.start("cron", "good");
    runs.finish(ok, "ok");
    const bad = runs.start("cron", "bad");
    runs.finish(bad, "error", "exploded");
    const fails = runs.failures();
    expect(fails).toHaveLength(1);
    expect(fails[0]?.error).toBe("exploded");
  });

  it("leaves an unfinished run marked running", () => {
    runs.start("job", "x");
    const [rec] = runs.recent();
    expect(rec?.status).toBe("running");
    expect(rec?.finishedAt).toBeNull();
  });

  it("closes every open run as interrupted, and counts it among the failures", () => {
    const open = runs.start("chat", "cron:28");
    const done = runs.start("cron", "28");
    runs.finish(done, "ok");
    clock = 4000;
    const cut = runs.interruptRunning("KOS restarted while it was running.");
    expect(cut.map((r) => r.id)).toEqual([open]);
    expect(runs.get(open)).toMatchObject({ status: "interrupted", error: "KOS restarted while it was running.", finishedAt: 4000, durationMs: 3000 });
    expect(runs.get(done)?.status).toBe("ok");
    expect(runs.failures().map((r) => r.id)).toEqual([open]);
    expect(runs.interruptRunning("again")).toEqual([]);
  });
});
