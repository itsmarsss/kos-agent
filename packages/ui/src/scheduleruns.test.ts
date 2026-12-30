import { describe, expect, it } from "vitest";

import type { RunRecord } from "./api.js";
import { runWhy, spendWords } from "./scheduleruns.js";

const run = (over: Partial<RunRecord>): RunRecord => ({ id: 1, kind: "cron", status: "ok", error: null, startedAt: 1_000, durationMs: 1200, ...over });

describe("a schedule's last runs", () => {
  it("says why a run did nothing or what went wrong, in words", () => {
    expect(runWhy(run({ status: "skipped" }))).toBe("Its condition said not now.");
    expect(runWhy(run({ status: "error", error: "Its one step failed. files.read: ENOENT: no such file or directory, open '/w/blobs/recap/notes/todo.md'" }))).toBe("There is no file or folder called “todo.md”.");
    expect(runWhy(run({ status: "ok" }))).toBeNull();
  });

  it("says why a missed run was skipped, and nothing more of a check that found none", () => {
    expect(runWhy(run({ status: "skipped", error: "missed by 4h; next run at Wed, Nov 26, 9:00 AM" }))).toBe("Missed by 4h; next run at Wed, Nov 26, 9:00 AM");
    expect(runWhy(run({ status: "skipped", error: "nothing new" }))).toBeNull();
  });
});

describe("what a job's runs cost", () => {
  it("says tokens, money and the per-run figure when the model is priced, and the last run on its own", () => {
    expect(spendWords({ runs: 7, calls: 9, inputTokens: 84_200, outputTokens: 6_100, cost: 0.35, last: { calls: 1, inputTokens: 12_000, outputTokens: 900, cost: 0.04 } })).toBe(
      "7 runs: 84.2k in, 6.1k out, $0.35, about $0.05 a run. Last run: 12.0k in, 900 out, $0.04.",
    );
  });

  it("says a script job made no model turn, which is the saving", () => {
    expect(spendWords({ runs: 3, calls: 0, inputTokens: 0, outputTokens: 0 })).toBe("3 runs, no tokens.");
  });

  it("shows tokens and asks for a rate when the model is unpriced", () => {
    expect(spendWords({ runs: 1, calls: 2, inputTokens: 5000, outputTokens: 400 })).toBe("1 run: 5.0k in, 400 out. No rate set in Usage.");
    expect(spendWords({ runs: 1, calls: 3, inputTokens: 5000, outputTokens: 400, cost: 0.5, unpricedCalls: 1 })).toBe("1 run: 5.0k in, 400 out, $0.50, about $0.50 a run. 1 call has no price and is left out.");
  });

  it("never calls an Ask KOS job's runs free when no model use is on record", () => {
    expect(spendWords({ runs: 1, calls: 0, inputTokens: 0, outputTokens: 0 }, true)).toBe("1 run, no model use on record.");
  });
});
