// Runs into a table: per task and runner, how often it passed and the median time, tool calls and tokens.

import { EXTRAS, TASKS } from "./tasks.mjs";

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

/** Device calls under this far apart are one tool call's; the model takes longer than this between two. */
const BURST_MS = 1200;

/**
 * Where a Mac run's time went, from its device calls alone: a tool call is a burst of them (act,
 * settle, picture), and the gaps between bursts are the model and the host.
 */
function deviceTime(run) {
  const calls = (run.device ?? []).filter((c) => c.method !== "session.status");
  if (!calls.length) return undefined;
  const bursts = [];
  for (const c of calls) {
    const last = bursts.at(-1);
    if (last && c.at - last.end < BURST_MS) last.end = c.at + c.ms;
    else bursts.push({ start: c.at, end: c.at + c.ms });
  }
  const pictures = calls.filter((c) => c.bytes);
  return {
    bursts: bursts.length,
    toolS: bursts.reduce((n, b) => n + (b.end - b.start), 0) / 1000,
    pictures: pictures.length,
    pictureKb: pictures.length ? pictures.reduce((n, c) => n + c.bytes, 0) / pictures.length / 1024 : 0,
  };
}

/** Each run's steps in order, with the seconds since the step before: where a run spent its time. */
export function trace(files, { tasks, runners } = {}) {
  const runs = files.flatMap((f) => f.runs).filter((r) => r.steps && (!tasks || tasks.includes(r.task)) && (!runners || runners.includes(r.runner)));
  return runs
    .map((r) => {
      const lines = r.steps.map((s, i) => `  ${s.at.toFixed(1).padStart(6)} s  +${(s.at - (r.steps[i - 1]?.at ?? 0)).toFixed(1).padStart(4)}  ${s.tool}${s.error ? " (error)" : ""}  ${s.what}`);
      const end = r.wall === null ? [] : [`  ${r.wall.toFixed(1).padStart(6)} s  +${(r.wall - (r.steps.at(-1)?.at ?? 0)).toFixed(1).padStart(4)}  ${r.ok ? "answer" : "end"}`];
      const d = deviceTime(r);
      const device = d ? [`  device: ${d.bursts} tool calls took ${d.toolS.toFixed(1)} s in all; ${d.pictures} pictures, ${d.pictureKb.toFixed(0)} KB each (base64)`] : [];
      return [`${r.runner} ${r.task} ${r.n}: ${r.ok ? "pass" : `FAIL (${r.why})`}, ${fmt(r.wall, 1)} s, ${k(r.input)} in (${k(r.cached)} cached), ${k(r.output)} out`, ...lines, ...end, ...device].join("\n");
    })
    .join("\n\n");
}

/** Every file's runs side by side, by runner: a table of pass rate and time, one of calls and tokens, and each failure's reason. */
export function report(files) {
  const runs = files.flatMap((f) => f.runs);
  const runners = [...new Set(runs.map((r) => r.runner))];
  const cell = (task, runner) => summarize(runs.filter((r) => r.task === task && r.runner === runner));
  const tasks = [...TASKS, ...EXTRAS].map((t) => t.name).filter((t) => runs.some((r) => r.task === t));
  const head = (cols) => [`| Task | ${cols.join(" | ")} |`, `| --- | ${cols.map(() => "---").join(" | ")} |`];
  const time = tasks.map((t) => `| ${t} | ${runners.map((r) => cell(t, r)).map((s) => (s.runs ? `${s.passed}/${s.runs}, ${fmt(s.wall, 1)} s` : "not run")).join(" | ")} |`);
  const totals = runners.map((r) => {
    const cells = tasks.map((t) => cell(t, r)).filter((s) => s.runs);
    const walls = cells.filter((s) => s.passed).map((s) => s.wall);
    return `${cells.reduce((n, s) => n + s.passed, 0)}/${cells.reduce((n, s) => n + s.runs, 0)}, ${fmt(walls.reduce((n, w) => n + w, 0), 0)} s over ${walls.length} tasks passed`;
  });
  const cost = tasks.map((t) => `| ${t} | ${runners.map((r) => cell(t, r)).map((s) => (s.runs ? `${fmt(s.tools)} tools${s.input === null ? "" : `, ${k(s.input)} in (${k(s.cached)} cached), ${k(s.output)} out`}` : "not run")).join(" | ")} |`);
  const failures = tasks.flatMap((t) => runners.flatMap((r) => cell(t, r).why.map((why) => `- ${t}, ${r}: ${why}`)));
  const models = runners.map((r) => `- ${r}: ${[...new Set(runs.filter((x) => x.runner === r).flatMap((x) => x.models ?? (x.model ? [x.model] : [])))].join(", ") || "not recorded"}`);
  return [
    "### Passed, and median seconds of the runs that passed",
    "",
    ...head(runners),
    ...time,
    `| **all** | ${totals.join(" | ")} |`,
    "",
    "### Median tool calls, and tokens over the whole turn where recorded (prompt, of which read from cache; output)",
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
