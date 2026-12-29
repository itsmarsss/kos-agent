import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TestSpecification, Vitest } from "vitest/node";
import ByTime from "./sequencer.js";

const recorded = JSON.parse(readFileSync(new URL("./times.json", import.meta.url), "utf8")) as Record<string, number>;

/** Each shard's files, as every runner works them out on its own. */
const split = (paths: string[], count: number): Promise<string[][]> =>
  Promise.all(
    Array.from({ length: count }, async (_, i) => {
      const vitest = { config: { root: "/repo", shard: { index: i + 1, count } } } as unknown as Vitest;
      const files = await new ByTime(vitest).shard(paths.map((path) => ({ moduleId: `/repo/${path}` }) as TestSpecification));
      return files.map((file) => file.moduleId.slice("/repo/".length));
    }),
  );

describe("the split of the test files over the shards", () => {
  it("gives every file to exactly one shard, one it has no time for too", async () => {
    const added = Array.from({ length: 40 }, (_, i) => `packages/new/src/added${i}${i % 4 ? "" : ".chrome"}.test.ts`);
    const paths = [...Object.keys(recorded), ...added];
    const shards = await split(paths, 4);
    expect(shards.flat().sort()).toEqual([...paths].sort());
    expect(shards.every((files) => files.length > 0)).toBe(true);
  });

  it("takes new Chrome files for slow ones, so they are not piled on one shard", async () => {
    const shards = await split(Array.from({ length: 8 }, (_, i) => `packages/new/src/added${i}.chrome.test.ts`), 4);
    expect(shards.map((files) => files.length)).toEqual([2, 2, 2, 2]);
  });

  it("takes a Chrome file it has no time for to need as long as the middle one it has", async () => {
    const chrome = Object.keys(recorded).filter((path) => path.includes(".chrome.")).sort((a, b) => recorded[a]! - recorded[b]!);
    const vitest = { config: { root: "/repo", shard: { index: 1, count: 2 } } } as unknown as Vitest;
    const added = "packages/new/src/added.chrome.test.ts";
    const longestFirst = await new ByTime(vitest).sort([added, ...chrome].map((path) => ({ moduleId: `/repo/${path}` }) as TestSpecification));
    const place = (path: string) => longestFirst.findIndex((file) => file.moduleId.endsWith(path));
    expect(Math.abs(place(added) - place(chrome[Math.floor(chrome.length / 2)]!))).toBe(1);
  });

  it("does not miss a recorded file that is gone", async () => {
    const paths = Object.keys(recorded).slice(1);
    expect((await split(paths, 3)).flat().sort()).toEqual([...paths].sort());
  });
});

describe("the check that every test file ran", () => {
  let repo: string;
  beforeEach(() => {
    repo = realpathSync(mkdtempSync(join(tmpdir(), "kos-shards-")));
    execFileSync("git", ["init", "-q"], { cwd: repo });
    for (const name of ["a.test.ts", "b.chrome.test.tsx", "c.test.mjs", "helper.ts"]) writeFileSync(join(repo, name), "");
    execFileSync("git", ["add", "."], { cwd: repo });
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  const check = (shards: Record<string, string[]>, failed: string[] = [], jobs = ["unit", "chrome"]): { status: number | null; said: string } => {
    for (const [name, files] of Object.entries(shards)) {
      mkdirSync(join(repo, "reports", name), { recursive: true });
      const testResults = files.map((file) => ({ name: `/home/runner/work/kos/kos/${file}`, startTime: 0, endTime: 1000, status: failed.includes(file) ? "failed" : "passed", assertionResults: [] }));
      writeFileSync(join(repo, "reports", name, "report.json"), JSON.stringify({ testResults }));
    }
    const env = { ...process.env, GITHUB_STEP_SUMMARY: "", JOBS: JSON.stringify(jobs) };
    const ran = spawnSync(process.execPath, [fileURLToPath(new URL("./coverage.mjs", import.meta.url)), "reports"], { cwd: repo, encoding: "utf8", env });
    return { status: ran.status, said: ran.stderr };
  };

  it("passes when each ran in one shard", () => {
    expect(check({ one: ["a.test.ts", "c.test.mjs"], two: ["b.chrome.test.tsx"] })).toEqual({ status: 0, said: "" });
  });

  it.each([
    ["a file in no shard", { one: ["a.test.ts"], two: ["b.chrome.test.tsx"] }, "c.test.mjs ran in no shard"],
    ["a shard that ran nothing", { one: ["a.test.ts", "b.chrome.test.tsx", "c.test.mjs"], two: [] }, "two ran no test file"],
    ["a file in two shards", { one: ["a.test.ts", "c.test.mjs"], two: ["b.chrome.test.tsx", "a.test.ts"] }, "a.test.ts ran in one and two"],
    ["a file git does not track", { one: ["a.test.ts", "c.test.mjs"], two: ["b.chrome.test.tsx", "d.test.ts"] }, "d.test.ts ran in two but is not a test file it was planned for"],
  ])("fails on %s", (_, shards, said) => {
    expect(check(shards)).toEqual({ status: 1, said: `${said}\n` });
  });

  it("fails on a file that failed", () => {
    expect(check({ one: ["a.test.ts", "c.test.mjs"], two: ["b.chrome.test.tsx"] }, ["a.test.ts"])).toEqual({ status: 1, said: "a.test.ts failed in one\n" });
  });

  it("looks only for the files of the jobs that were planned", () => {
    expect(check({ one: ["a.test.ts", "c.test.mjs"] }, [], ["unit"])).toEqual({ status: 0, said: "" });
    expect(check({ one: ["a.test.ts"] }, [], ["unit"])).toEqual({ status: 1, said: "c.test.mjs ran in no shard\n" });
  });

  it("fails on a Chrome file that ran when none was planned", () => {
    expect(check({ one: ["a.test.ts", "c.test.mjs", "b.chrome.test.tsx"] }, [], ["unit"])).toEqual({ status: 1, said: "b.chrome.test.tsx ran in one but is not a test file it was planned for\n" });
  });
});
