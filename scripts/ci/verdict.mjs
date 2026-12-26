// Whether a run passed: every job the plan asked for succeeded, and only those it left out were skipped.
//   NEEDS='<toJSON(needs)>' node scripts/ci/verdict.mjs
import { fileURLToPath } from "node:url";
import { JOBS } from "./jobs.mjs";

/**
 * @param {Record<string, { result: string, outputs?: Record<string, string> }>} needs
 * @returns {string[]} what is wrong; nothing when the run passed
 */
export function problems(needs) {
  const { plan, ...jobs } = needs;
  if (plan?.result !== "success") return [`plan: ${plan?.result ?? "missing"}`];
  const planned = JSON.parse(plan.outputs?.jobs || "null");
  if (!Array.isArray(planned) || !planned.every((job) => JOBS.includes(job))) return ["plan: its list of jobs cannot be read"];
  const wrong = JOBS.filter((job) => !jobs[job]).map((job) => `${job}: not waited for`);
  for (const [job, { result }] of Object.entries(jobs)) {
    const expected = planned.includes(job) ? "success" : "skipped";
    if (result !== expected) wrong.push(`${job}: ${result}, and the plan expects ${expected}`);
  }
  return wrong;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const needs = JSON.parse(process.env.NEEDS);
  for (const [job, { result }] of Object.entries(needs)) console.log(`${job}: ${result}`);
  const wrong = problems(needs);
  for (const problem of wrong) console.error(problem);
  if (wrong.length > 0) process.exit(1);
}
