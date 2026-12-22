// Runs into a table: per task and runner, how often it passed and the median time, tool calls and tokens.

import { TASKS } from "./tasks.mjs";

const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const fmt = (x, digits = 0) => (x === null || x === undefined ? "-" : Number(x).toFixed(digits));
const k = (x) => (x === null || x === undefined ? "-" : `${Math.round(x / 1000)}k`);

/** One runner's runs of one task, summed up. A run that passed is timed; a failed one only counts against it. */
function summarize(runs) {
  const passed = runs.filter((r) => r.ok);
  const timed = passed.length ? passed : runs;
  return {
    runs: runs.length,
    passed: passed.length,
    wall: median(timed.map((r) => r.wall)),
    // KOS records a tool call per step; an agent driven by hand reports its own.
    tools: median(timed.map((r) => r.tools ?? r.steps?.length)),
    input: median(timed.map((r) => r.input)),
    cached: median(timed.map((r) => r.cached)),
    output: median(timed.map((r) => r.output)),
    models: [...new Set(runs.flatMap((r) => r.models ?? (r.model ? [r.model] : [])))],
    why: [...new Set(runs.filter((r) => !r.ok).map((r) => r.why))],
  };
}

/** Every file's runs side by side, by runner: a table of pass rate and time, one of calls and tokens, and each failure's reason. */
export function report(files) {
  const runs = files.flatMap((f) => f.runs);
  const runners = [...new Set(runs.map((r) => r.runner))];
  const cell = (task, runner) => summarize(runs.filter((r) => r.task === task && r.runner === runner));
  const tasks = TASKS.map((t) => t.name).filter((t) => runs.some((r) => r.task === t));
  const head = (cols) => [`| Task | ${cols.join(" | ")} |`, `| --- | ${cols.map(() => "---").join(" | ")} |`];
  const time = tasks.map((t) => `| ${t} | ${runners.map((r) => cell(t, r)).map((s) => (s.runs ? `${s.passed}/${s.runs}, ${fmt(s.wall, 1)} s` : "not run")).join(" | ")} |`);
  const totals = runners.map((r) => {
    const cells = tasks.map((t) => cell(t, r)).filter((s) => s.runs);
    const walls = cells.filter((s) => s.passed).map((s) => s.wall);
    return `${cells.reduce((n, s) => n + s.passed, 0)}/${cells.reduce((n, s) => n + s.runs, 0)}, ${fmt(walls.reduce((n, w) => n + w, 0), 0)} s over ${walls.length} tasks passed`;
  });
  const cost = tasks.map((t) => `| ${t} | ${runners.map((r) => cell(t, r)).map((s) => (s.runs ? `${fmt(s.tools)} tools, ${k(s.input)} in, ${k(s.cached)} cached, ${k(s.output)} out` : "not run")).join(" | ")} |`);
  const failures = tasks.flatMap((t) => runners.flatMap((r) => cell(t, r).why.map((why) => `- ${t}, ${r}: ${why}`)));
  const models = runners.map((r) => `- ${r}: ${[...new Set(runs.filter((x) => x.runner === r).flatMap((x) => x.models ?? (x.model ? [x.model] : [])))].join(", ") || "not recorded"}`);
  return [
    "### Passed, and median seconds of the runs that passed",
    "",
    ...head(runners),
    ...time,
    `| **all** | ${totals.join(" | ")} |`,
    "",
    "### Median tool calls and tokens (uncached in, cached in, out; where recorded)",
    "",
    ...head(runners),
    ...cost,
    "",
    "### Models",
    "",
    ...models,
    "",
    "### Failures",
    "",
    ...(failures.length ? failures : ["None."]),
    "",
  ].join("\n");
}
