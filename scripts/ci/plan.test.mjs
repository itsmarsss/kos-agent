import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { JOBS, SHARDS } from "./jobs.mjs";
import { plan, treeStep } from "./plan.mjs";
import { problems } from "./verdict.mjs";

const REPO = "o/kos";
const PATH = ".github/workflows/ci.yml";
const own = { path: PATH, head_repository: { full_name: REPO }, status: "completed", conclusion: "success" };
const green = (sha, over = {}) => ({ ...own, event: "push", head_branch: "main", head_sha: sha, ...over });
const job = (name, conclusion = "success", steps = []) => ({ name, conclusion, steps });
const shards = (name) => Array.from({ length: SHARDS[name] }, (_, i) => job(`${name} (${i + 1})`));
const checked = (tree = "t", step = "success", conclusion = "success") => job("check", conclusion, [{ name: treeStep(tree), conclusion: step }]);

/** What a change of the UI alone runs. */
const UI = ["static", "unit", "chrome", "docker"];
const uiRan = [job("plan"), job("static"), ...shards("unit"), ...shards("chrome"), job("docker"), job("device-ios", "skipped")];
const without = (name) => uiRan.filter((ran) => ran.name !== name);

/** A push to main merging head `pr` on `m1`, whose tree `t` passed on the pull request in run 9. */
function world({ changed = ["packages/ui/src/App.tsx"], main = [green("m1")], run = {}, tree = "t", jobs = [...uiRan, checked()], total = jobs.length, parents = ["m1", "pr"], broken, full = [], mainJobs = [], branched = () => ["m1", "m0"] } = {}) {
  const since = [];
  const git = { tree, parents, history: ["m1", "m0"], branched, changedSince: (sha) => (since.push(sha), changed) };
  const api = async (path) => {
    if (broken && path.includes(broken)) throw new Error("503");
    const event = /ci\.yml\/runs\?branch=main&event=(\w+)&status=completed&per_page=1$/.exec(path)?.[1];
    if (event) return { workflow_runs: full.filter((r) => r.event === event) };
    if (path.includes("/runs/5/jobs?filter=latest&")) return { total_count: mainJobs.length, jobs: mainJobs };
    if (path.includes("/workflows/ci.yml/runs?branch=main&status=success&")) return { workflow_runs: main };
    if (path.includes("/runs?head_sha=pr&")) return { workflow_runs: [{ ...own, id: 9, event: "pull_request", head_sha: "pr", html_url: "run 9", ...run }] };
    if (path.includes("/runs/9/jobs?filter=latest&")) return { total_count: total, jobs };
    throw new Error(`asked for ${path}`);
  };
  const ask = (event, ref) => plan({ event, ref, repo: REPO }, git, api);
  return { since, ask, push: () => ask("push", "refs/heads/main"), pull: () => ask("pull_request", "refs/pull/1/merge"), hand: (ref = "refs/heads/x") => ask("workflow_dispatch", ref) };
}

describe("the plan of a pull request", () => {
  it("is the jobs its changes can matter to", async () => {
    expect((await world().pull()).jobs).toEqual(UI);
    expect((await world({ changed: ["docs/words.md"] }).pull()).jobs).toEqual([]);
  });

  it("counts the changes from the last commit of main that passed, not from an unproven one", async () => {
    const w = world({ main: [green("elsewhere"), green("m0")] });
    await w.pull();
    expect(w.since).toEqual(["m0"]);
  });

  it.each([
    ["the workflow changed", { changed: ["docs/words.md", PATH] }],
    ["the plan changed", { changed: ["scripts/ci/jobs.mjs"] }],
    ["no commit of main passed", { main: [] }],
    ["the only commit that passed is not behind this one", { main: [green("elsewhere")] }],
    ["main's run failed", { main: [green("m1", { conclusion: "failure" })] }],
    ["only a fork's branch called main passed", { main: [green("m1", { head_repository: { full_name: "x/kos" } })] }],
    ["only a pull request from a branch called main passed", { main: [green("m1", { event: "pull_request" })] }],
    ["only another workflow passed", { main: [green("m1", { path: ".github/workflows/other.yml" })] }],
    ["GitHub does not answer", { broken: "/runs" }],
    ["GitHub answers something else", { main: "odd" }],
  ])("is every job when %s", async (_, over) => {
    expect((await world(over).pull()).jobs).toEqual(JOBS);
  });

  it("is every job at night, by hand on main or a tag, and on a push elsewhere", async () => {
    for (const [event, ref] of [["schedule", "refs/heads/main"], ["workflow_dispatch", "refs/heads/main"], ["workflow_dispatch", "refs/tags/x"], ["push", "refs/heads/x"]]) expect((await world().ask(event, ref)).jobs).toEqual(JOBS);
  });
});

describe("the plan of a branch run by hand", () => {
  it("is the jobs its changes can matter to, as a pull request's", async () => {
    expect((await world().hand()).jobs).toEqual(UI);
    expect((await world({ changed: ["docs/words.md"] }).hand()).jobs).toEqual([]);
  });

  it("counts the changes from where it left main, not from its own commits", async () => {
    const w = world({ main: [green("m1"), green("left")], branched: () => ["merged", "left"] });
    await w.hand();
    expect(w.since).toEqual(["left"]);
  });

  it.each([
    ["the pipeline changed", { changed: ["docs/words.md", PATH] }],
    ["no commit where it left main passed", { branched: () => ["elsewhere"] }],
    ["only a branch's own run by hand passed there", { main: [green("m1", { event: "workflow_dispatch", head_branch: "x" })] }],
    ["it never left main", { branched: () => { throw new Error("no merge base"); } }],
    ["the newest full run of main failed", { full: [green("m1", { event: "schedule", conclusion: "failure", created_at: "2026-12-20T06:17:00Z" })] }],
    ["GitHub does not answer", { broken: "/runs" }],
  ])("is every job when %s", async (_, over) => {
    expect((await world(over).hand()).jobs).toEqual(JOBS);
  });
});

describe("a full run of main that did not succeed", () => {
  const ended = (conclusion, over = {}) => green("m1", { event: "schedule", conclusion, created_at: "2026-12-20T06:17:00Z", ...over });
  const push = (over = {}) => green("m1", { id: 5, created_at: "2026-12-20T10:00:00Z", ...over });
  const every = JOBS.flatMap((name) => (SHARDS[name] ? shards(name) : [job(name)]));

  it.each(["failure", "cancelled", "timed_out"])("makes every job run on main and on pull requests: %s, though its commit's own push passed", async (conclusion) => {
    const w = world({ full: [ended(conclusion)], changed: ["docs/words.md"] });
    expect((await w.pull()).jobs).toEqual(JOBS);
    expect((await w.push()).jobs).toEqual(JOBS);
    expect((await world({ full: [ended(conclusion)] }).push()).jobs).toEqual(JOBS);
  });

  it("no longer does once a later full run passed", async () => {
    const full = [ended("failure"), ended("success", { event: "workflow_dispatch", created_at: "2026-12-20T09:00:00Z" })];
    expect((await world({ full }).pull()).jobs).toEqual(UI);
    expect((await world({ full: [ended("success"), { ...full[1], conclusion: "failure" }] }).pull()).jobs).toEqual(JOBS);
  });

  it("no longer does once a later push ran and passed every job", async () => {
    expect((await world({ full: [ended("failure")], main: [push()], mainJobs: every }).pull()).jobs).toEqual(UI);
  });

  it.each([
    ["left a job out", { mainJobs: every.map((ran) => (ran.name === "device-ios" ? job("device-ios", "skipped") : ran)) }],
    ["was before it", { mainJobs: every, main: [push({ created_at: "2026-12-20T05:00:00Z" })] }],
    ["is not behind this commit", { mainJobs: every, main: [green("m1"), push({ head_sha: "elsewhere" })] }],
  ])("still does when the push that passed %s", async (_, over) => {
    expect((await world({ full: [ended("failure")], main: [push()], ...over }).pull()).jobs).toEqual(JOBS);
  });

  it("is not a fork's", async () => {
    expect((await world({ full: [ended("failure", { head_repository: { full_name: "x/kos" } })] }).pull()).jobs).toEqual(UI);
  });
});

describe("a push to main of a tree its pull request passed", () => {
  it("runs nothing again, and names the run", async () => {
    const { jobs, why } = await world().push();
    expect(jobs).toEqual([]);
    expect(why).toContain("run 9");
  });

  it.each([
    ["a fork's run", { run: { head_repository: { full_name: "x/kos" } } }],
    ["a deleted fork's run", { run: { head_repository: null } }],
    ["another workflow's run", { run: { path: ".github/workflows/fake.yml" } }],
    ["a run that failed", { run: { conclusion: "failure" } }],
    ["a run still going", { run: { status: "in_progress", conclusion: null } }],
    ["a run of another event", { run: { event: "workflow_dispatch" } }],
    ["a run of another commit", { run: { head_sha: "other" } }],
    ["a run of another tree", { tree: "t2" }],
    ["a run that says no tree", { jobs: [...uiRan, job("check")] }],
    ["a tree another job says", { jobs: [...uiRan, job("check"), job("fake", "success", checked().steps)] }],
    ["a tree step that did not pass", { jobs: [...uiRan, checked("t", "skipped")] }],
    ["a check that failed", { jobs: [...uiRan, checked("t", "success", "failure")] }],
    ["two jobs named check", { jobs: [...uiRan, checked(), checked()] }],
    ["a run without a job main needs", { jobs: [...without("static"), checked()] }],
    ["a run that skipped a job main needs", { jobs: [...without("static"), job("static", "skipped"), checked()] }],
    ["a run without one of the shards", { jobs: [...without("chrome (2)"), checked()] }],
    ["a run with a shard that did not pass", { jobs: [...without("unit (2)"), job("unit (2)", "cancelled"), checked()] }],
    ["a list of jobs cut short", { total: 101 }],
    ["a commit that is no merge", { parents: ["m1"] }],
  ])("runs its jobs on %s", async (_, over) => {
    expect((await world(over).push()).jobs).toEqual(UI);
  });

  it("takes no word for a changed pipeline, and runs every job when GitHub does not answer", async () => {
    expect((await world({ changed: [PATH] }).push()).jobs).toEqual(JOBS);
    for (const broken of ["/runs?head_sha", "/jobs"]) expect((await world({ broken }).push()).jobs).toEqual(JOBS);
  });
});

describe("the verdict", () => {
  const needs = (planned, over = {}) => ({
    plan: { result: "success", outputs: { jobs: JSON.stringify(planned) } },
    ...Object.fromEntries(JOBS.map((name) => [name, { result: planned.includes(name) ? "success" : "skipped" }])),
    ...over,
  });

  it("passes when the planned jobs did and the others were skipped", () => {
    for (const planned of [JOBS, UI, []]) expect(problems(needs(planned))).toEqual([]);
  });

  it.each([
    ["a planned job skipped after something before it failed", needs(UI, { unit: { result: "skipped" } }), "unit: skipped, and the plan expects success"],
    ["a planned job cancelled", needs(UI, { unit: { result: "cancelled" } }), "unit: cancelled, and the plan expects success"],
    ["an unplanned job that ran and failed", needs(UI, { "device-ios": { result: "failure" } }), "device-ios: failure, and the plan expects skipped"],
    ["a failed plan, which skips every job", needs([], { plan: { result: "failure" } }), "plan: failure"],
    ["a plan without a list", needs([], { plan: { result: "success", outputs: {} } }), "plan: its list of jobs cannot be read"],
    ["a plan naming a job there is not", needs([], { plan: { result: "success", outputs: { jobs: '["uint"]' } } }), "plan: its list of jobs cannot be read"],
  ])("fails on %s", (_, given, said) => {
    expect(problems(given)).toEqual([said]);
  });

  it("fails when a job is not waited for", () => {
    const rest = needs(JOBS);
    delete rest.docker;
    expect(problems(rest)).toEqual(["docker: not waited for"]);
  });
});

describe("the workflow", () => {
  const text = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const parts = text.slice(text.indexOf("\njobs:\n")).split(/\n {2}(?=[\w-]+:\n)/).slice(1);
  const jobs = new Map(parts.map((part) => [part.slice(0, part.indexOf(":")), part]));

  it("has the plan, the jobs of the list and the check, which waits for them all", () => {
    expect([...jobs.keys()].sort()).toEqual(["plan", "check", ...JOBS].sort());
    const needs = /\n {4}needs: \[(.*)\]\n/.exec(jobs.get("check"))[1].split(", ");
    expect(needs.sort()).toEqual(["plan", ...JOBS].sort());
    expect(jobs.get("check")).toContain("\n    if: always()\n");
  });

  it("runs each job exactly when the plan names it, over the shards the list says", () => {
    for (const name of JOBS) {
      expect(jobs.get(name), name).toContain(`\n    needs: plan\n    if: contains(fromJSON(needs.plan.outputs.jobs), '${name}')\n`);
      const matrix = /\n {8}shard: \[(.*)\]\n/.exec(jobs.get(name))?.[1].split(", ").map(Number);
      expect(matrix, name).toEqual(SHARDS[name] && Array.from({ length: SHARDS[name] }, (_, i) => i + 1));
    }
  });

  it("gives every job a time limit, as the check waits for them all", () => {
    for (const [name, text] of jobs) expect(Number(/\n {4}timeout-minutes: (\d+)\n/.exec(text)?.[1]), name).toBeLessThanOrEqual(30);
  });

  it("names every action by its digest", () => {
    const used = [...text.matchAll(/uses: (.*)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(5);
    for (const action of used) expect(action).toMatch(/^[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  });

  it("records the tree last in the check, under the name the plan looks for", () => {
    const steps = jobs.get("check").split("\n      - ");
    expect(steps.at(-1)).toContain(`name: ${treeStep("${{ needs.plan.outputs.tree }}")}\n        run: "true"\n`);
    expect(steps.at(-1)).not.toContain("if:");
  });
});
