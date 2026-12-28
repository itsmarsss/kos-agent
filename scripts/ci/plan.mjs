// Plans a run of ci.yml: which jobs it needs, and whether an earlier run already passed them on this very tree.
//   node scripts/ci/plan.mjs   (in Actions; writes jobs, tree and why to GITHUB_OUTPUT)
// What it trusts, and how that could be fooled, is in docs/ci.md. Anything it cannot read or prove runs every job.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isPipeline, JOBS, jobsFor, SHARDS } from "./jobs.mjs";

const WORKFLOW = ".github/workflows/ci.yml";
/** The events whose runs on main are always of every job. */
const FULL = ["schedule", "workflow_dispatch"];
/** The name of the `check` job's last step: how a run records, with GitHub, the tree it passed. */
export const treeStep = (tree) => `Tree ${tree} passed`;

/**
 * @param {{ event: string, ref: string, repo: string }} run
 * @param {{ tree: string, parents: string[], history: string[], branched: () => string[], changedSince: (sha: string) => string[] }} git
 *   history is the first parents of the tested commit, nearest first; branched, where it last met main and the first
 *   parents of that: a branch's own first parents are its commits, not main's
 * @param {(path: string) => Promise<any>} api a GET of GitHub's REST API
 * @returns {Promise<{ jobs: string[], why: string }>}
 */
export async function plan({ event, ref, repo }, git, api) {
  const all = (why) => ({ jobs: JOBS, why: `Every job: ${why}.` });
  const toMain = event === "push" && ref === "refs/heads/main";
  const onBranch = event === "workflow_dispatch" && ref.startsWith("refs/heads/") && ref !== "refs/heads/main";
  if (event !== "pull_request" && !toMain && !onBranch) return all(`a ${event} run`);
  try {
    const history = onBranch ? git.branched() : git.history;
    // A fork's branch can be called main too, and a run of another workflow file can have its name.
    const finished = (run) => run.path === WORKFLOW && run.head_repository?.full_name === repo && run.status === "completed";
    const ours = (run) => finished(run) && run.conclusion === "success";
    const onMain = async (query) => (await api(`repos/${repo}/actions/workflows/ci.yml/runs?branch=main&${query}`)).workflow_runs.filter((run) => finished(run) && run.head_branch === "main");
    const passed = (await onMain("status=success&per_page=100")).filter((run) => ours(run) && ["push", ...FULL].includes(run.event));
    const newest = (await Promise.all(FULL.map((name) => onMain(`event=${name}&status=completed&per_page=1`)))).flat().sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    if (newest && !ours(newest) && !(await fullSince(newest, passed, history, repo, api))) return all(`the newest full run of main ended in ${newest.conclusion} (${newest.html_url})`);
    const green = new Set(passed.map((run) => run.head_sha));
    const base = history.find((sha) => green.has(sha));
    if (!base) return all("no earlier commit of main is known to have passed");
    const changed = git.changedSince(base);
    if (changed.some(isPipeline)) return all("the pipeline itself changed");
    const jobs = jobsFor(changed);
    const since = `${changed.length} files changed since ${base.slice(0, 8)}, the last commit of main that passed`;
    // A merge's second parent is the pull request's head.
    if (toMain && jobs.length > 0 && git.parents.length === 2) {
      const passed = await passedOn(git.tree, git.parents[1], jobs, repo, ours, api);
      if (passed) return { jobs: [], why: `This tree passed on its pull request: ${passed}. ${since}.` };
    }
    return { jobs, why: `${since}.` };
  } catch (error) {
    return all(`the plan could not be made (${error instanceof Error ? error.message : error})`);
  }
}

/** Whether a push to main behind the tested commit has run and passed every job since that full run failed. */
async function fullSince(failed, passed, history, repo, api) {
  const since = passed.filter((run) => run.event === "push" && Date.parse(run.created_at) > Date.parse(failed.created_at) && history.includes(run.head_sha));
  for (const run of since) if (allPassed(JOBS, await jobsOf(run, repo, api))) return true;
  return false;
}

/** The run in which this tree passed all these jobs, on a pull request of this repository; undefined when none is proven. */
async function passedOn(tree, head, jobs, repo, ours, api) {
  const { workflow_runs: runs } = await api(`repos/${repo}/actions/runs?head_sha=${head}&event=pull_request&per_page=100`);
  for (const run of runs.filter((r) => ours(r) && r.event === "pull_request" && r.head_sha === head)) {
    const ran = await jobsOf(run, repo, api);
    const check = ran.filter((job) => job.name === "check");
    if (check.length !== 1 || check[0].conclusion !== "success") continue;
    if (!check[0].steps.some((step) => step.name === treeStep(tree) && step.conclusion === "success")) continue;
    if (allPassed(jobs, ran)) return run.html_url;
  }
  return undefined;
}

/** A run's jobs in its latest attempt; none when GitHub does not give them all. */
async function jobsOf(run, repo, api) {
  const { jobs, total_count: total } = await api(`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
  return jobs.length === total ? jobs : [];
}

/** Whether each of these jobs ran once and passed. One split into shards is named "unit (1)": every shard must have. */
function allPassed(jobs, ran) {
  const names = jobs.flatMap((job) => (SHARDS[job] ? Array.from({ length: SHARDS[job] }, (_, i) => `${job} (${i + 1})`) : [job]));
  return names.every((name) => {
    const found = ran.filter((r) => r.name === name);
    return found.length === 1 && found[0].conclusion === "success";
  });
}

function repository() {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 << 20 }).trim();
  const firstParents = (...from) => git("rev-list", "--first-parent", "-n", "100", ...from).split("\n").filter(Boolean);
  const [, ...parents] = git("rev-list", "--parents", "-n", "1", "HEAD").split(" ");
  return {
    tree: git("rev-parse", "HEAD^{tree}"),
    parents,
    history: firstParents("--skip=1", "HEAD"),
    branched: () => firstParents(git("merge-base", "HEAD", "origin/main")),
    // A rename is its old path and its new one.
    changedSince: (sha) => git("diff", "--name-only", "--no-renames", "-z", sha, "HEAD").split("\0").filter(Boolean),
  };
}

async function github(path) {
  const { GITHUB_API_URL, GH_TOKEN } = process.env;
  const answer = await fetch(`${GITHUB_API_URL}/${path}`, { headers: { authorization: `Bearer ${GH_TOKEN}`, accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20_000) });
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
  return answer.json();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { GITHUB_EVENT_NAME: event, GITHUB_REF: ref, GITHUB_REPOSITORY: repo, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  const git = repository();
  const { jobs, why } = await plan({ event, ref, repo }, git, github);
  appendFileSync(GITHUB_OUTPUT, `tree=${git.tree}\njobs=${JSON.stringify(jobs)}\n`);
  const said = `${why}\n\nJobs: ${jobs.join(", ") || "none"}\n`;
  appendFileSync(GITHUB_STEP_SUMMARY, said);
  console.log(said);
}
