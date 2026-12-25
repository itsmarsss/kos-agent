#!/usr/bin/env node
// KOS for Chrome, KOS for Mac and an agent driven by hand, on the same twelve tasks.
//
//   node scripts/bench/agents.mjs --label main --dir <scratch folder> --port 4441 --claude-home ~ \
//     [--runners chrome,mac] [--tasks read,form,...] [--runs 3] [--out bench-out] [--unread-reports] [--pictures] [--no-settle]
//   node scripts/bench/agents.mjs --serve --site-port 4460 --label claude-in-chrome [--out bench-out]
//   node scripts/bench/agents.mjs --report bench-out/main.json bench-out/claude-in-chrome.json
//   node scripts/bench/agents.mjs --trace bench-out/main.json [--tasks scroll] [--runners mac]
//   node scripts/bench/agents.mjs --steps bench-out/main.json [--tasks scroll] [--runners mac]
//   node scripts/bench/agents.mjs --live --label live --dir <scratch folder> --port 4551 [--runs 3] [--latency 300]
//
// It starts a scratch KOS of its own in --dir (a workspace, a HOME and a port of its own) and
// stops it afterwards; it never talks to another host. See scripts/bench/README.md.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { launchChrome } from "../evals/lib/chrome.mjs";
import { Host, sql } from "../evals/lib/host.mjs";
import { Kos } from "../evals/lib/kos.mjs";
import { chromePanel } from "../evals/lib/panel.mjs";
import { benchMac } from "./lib/mac.mjs";
import { report, trace } from "./lib/report.mjs";
import { startSite } from "./lib/site.mjs";
import { breakdown, stepLines, stepsOf } from "./lib/steps.mjs";
import { EXTRAS, TASKS } from "./lib/tasks.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
const args = Object.fromEntries(argv.reduce((acc, a, i) => (a.startsWith("--") ? [...acc, [a.slice(2), argv[i + 1] === undefined || argv[i + 1].startsWith("--") ? "true" : argv[i + 1]]] : acc), []));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT = resolve(args.out ?? join(ROOT, "bench-out"));
const LABEL = args.label ?? "run";

if (args.report || args.trace || args.steps) {
  const flag = args.report ? "--report" : args.trace ? "--trace" : "--steps";
  const named = argv.slice(argv.indexOf(flag) + 1);
  const files = named.slice(0, named.findIndex((a) => a.startsWith("--")) >>> 0).map((f) => JSON.parse(readFileSync(f, "utf8")));
  const only = { tasks: args.tasks?.split(","), runners: args.runners?.split(",") };
  const picked = files.map((f) => ({ ...f, runs: f.runs.filter((r) => (!only.tasks || only.tasks.includes(r.task)) && (!only.runners || only.runners.includes(r.runner))) }));
  if (args.steps) console.log([breakdown(picked), "", ...picked.flatMap((f) => f.runs).flatMap((r) => [`${r.runner} ${r.task} ${r.n}: ${r.ok ? "pass" : "FAIL"}, ${r.wall?.toFixed(1)} s`, ...stepLines(r)])].join("\n"));
  else console.log(args.report ? report(files) : trace(files, only));
  process.exit(0);
}

mkdirSync(OUT, { recursive: true });
const file = join(OUT, `${LABEL}.json`);
const kept = existsSync(file) && (args.resume || args.serve) ? JSON.parse(readFileSync(file, "utf8")).runs : [];
const save = (extra = {}) => writeFileSync(file, JSON.stringify({ label: LABEL, at: new Date().toISOString(), ...extra, runs: kept }, null, 1));

// ---------------------------------------------------------------- an agent driven by hand

if (args.serve) {
  // Whoever drives the agent opens /prompt/<task>/<run>, gives the agent that page and those words, and posts its answer to /grade.
  const site = await startSite({
    port: Number(args["site-port"] ?? 4460),
    onGrade: (r) => {
      kept.push({ ...r, runner: LABEL, n: Number(String(r.run).replace(/\D/g, "")) || 1 });
      save();
      log(r.task, r.run, r.ok ? "pass" : `FAIL: ${r.why}`, `${r.wall?.toFixed(1)} s`);
    },
  });
  log(`serving ${TASKS.map((t) => t.name).join(", ")} at ${site.url}; results in ${file}`);
  await new Promise(() => undefined);
}

// ---------------------------------------------------------------- the live plumbing, with no model

if (args.live) {
  // A scratch KOS whose live route is a script: what a live session's plumbing costs with the model's latency taken out.
  const { benchLive } = await import("./lib/live.mjs");
  await benchLive({ root: ROOT, args, out: OUT, label: LABEL, log });
  process.exit(0);
}

// ---------------------------------------------------------------- a scratch KOS

const RUNNERS = (args.runners ?? "chrome,mac").split(",");
// The twelve, or the ones named: a task beside the twelve (EXTRAS) runs only when named.
const WANTED = args.tasks ? [...TASKS, ...EXTRAS].filter((t) => args.tasks.split(",").includes(t.name)) : TASKS;
const RUNS = Number(args.runs ?? 3);
const PORT = Number(args.port ?? 4441);
if (!args.dir) throw new Error("--dir is a scratch folder for this run's KOS: its workspace, its HOME and its log");
const DIR = resolve(args.dir);
const MARK = join(DIR, ".kos-bench");
if (existsSync(DIR) && !existsSync(MARK)) throw new Error(`${DIR} exists and is not a bench folder; name a new one`);
/** Whether nothing listens on a port: the host's own, and the one after it, which it serves sites on. */
const free = (port) =>
  new Promise((done) => {
    const s = createServer();
    s.once("error", () => done(false));
    s.listen(port, "127.0.0.1", () => s.close(() => done(true)));
  });
for (const p of [PORT, PORT + 1]) if (!(await free(p))) throw new Error(`port ${p} is taken; pick another (never the owner's KOS)`);
if (!existsSync(join(ROOT, "packages/cli/dist/main.js")) || !existsSync(join(ROOT, "packages/browser-extension/dist/manifest.json"))) throw new Error(`${ROOT} is not built: pnpm build there first`);

rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });
writeFileSync(MARK, "");
// The model login: a key from --env, or the Claude Code signed in under --claude-home; nothing else of that home is used.
const host = new Host({ root: ROOT, dir: DIR, port: PORT, envSource: args.env ? resolve(args.env) : join(DIR, "none"), extraEnv: { KOS_STEP_TIMES: "1", ...(args["claude-home"] ? { KOS_CLAUDE_HOME: resolve(args["claude-home"]) } : {}) } });
await host.start();
const kos = new Kos(host, log);
const ENGINE = args.engine ?? "sdk";
// No schedules, no caretaker and no memory written from one run to the next: each run starts knowing nothing of the last.
await kos.api("/api/settings/behaviour", { engine: ENGINE, autoFix: false, memoryExtraction: false });
sql(host.workspace, "update crons set enabled = 0; update daemons set enabled = 0;");
// --engine-model sonnet[:low]: the owner's default model (and thinking level) on the chat engine, as Settings, Models sets it.
if (args["engine-model"]) {
  const [model, effort] = args["engine-model"].split(":");
  log("models the engine offers:", ((await kos.api(`/api/chat/models`)).models ?? []).map((m) => m.value).join(", "));
  const set = await kos.api("/api/settings/models/engine", { ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
  if (set.error) throw new Error(`--engine-model: ${set.error}`);
}
const site = await startSite({ unread: args["unread-reports"] === "true" });
const chrome = await launchChrome();
let stopping = false;
const shutDown = async () => {
  if (stopping) return;
  stopping = true;
  await chrome.close().catch(() => undefined);
  await host.stop();
  site.close();
};
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => void shutDown().then(() => process.exit(130)));

/** When KOS's last reply in a chat landed: the turn's end, without the polling that noticed it. */
const answeredAt = async (chat) => (await kos.api(`/api/conversations/${encodeURIComponent(chat)}/messages`)).events?.findLast((e) => e.kind === "message" && e.role === "kos")?.at;

/** What a run cost and did, from KOS's own records: the turn's tokens by model, and every tool call in order. */
function recorded(chat, t0) {
  const id = chat.replaceAll("'", "''");
  const usage = sql(host.workspace, `select at, model, input_tokens as input, output_tokens as output, cache_read_tokens as cached, cache_creation_tokens as written from token_usage where conversation_id = '${id}' and at >= ${t0} order by id`);
  const tools = sql(host.workspace, `select tool, substr(args, 1, 600) as args, is_error as isError, created_at as at from audit_log where conversation_id = '${id}' and created_at >= ${t0} order by id`);
  return {
    models: [...new Set(usage.map((u) => u.model))],
    // KOS counts a prompt whole: what was read from the cache and what was written to it are parts of `input`.
    input: usage.reduce((n, u) => n + u.input, 0),
    cached: usage.reduce((n, u) => n + u.cached, 0),
    written: usage.reduce((n, u) => n + u.written, 0),
    output: usage.reduce((n, u) => n + u.output, 0),
    steps: tools.map((t) => ({ at: (t.at - t0) / 1000, tool: t.tool, what: brief(t.args), ...(t.isError ? { error: true } : {}) })),
    // Each model call of the turn, with where its time went (the host's step times).
    model: stepsOf(join(DIR, "host.log"), chat, t0),
  };
}
/** A tool call in a few words: what it was for, or what it did. */
function brief(raw) {
  try {
    const a = JSON.parse(raw);
    const acts = Array.isArray(a.actions) ? a.actions.map((x) => x.action ?? Object.keys(x)[0]).join("+") : (a.action ?? "");
    return [a.intent ?? a.task ?? "", acts].filter(Boolean).join(" | ").slice(0, 120);
  } catch {
    return String(raw).slice(0, 80);
  }
}

async function measure(runner, task, n, ask) {
  const run = `${runner[0]}${n}`;
  const { open, prompt } = site.task(task.name, run);
  const record = { runner, task: task.name, n, run };
  try {
    const turn = await ask(open, prompt, task.limitS * 1000);
    if (turn.timedOut && turn.chat) await kos.api("/api/conversations/stop", { sessionId: turn.chat });
    const t1 = turn.timedOut ? turn.t0 + task.limitS * 1000 : ((await answeredAt(turn.chat)) ?? turn.t1);
    await sleep(500);
    const why = turn.timedOut ? `no answer in ${task.limitS} s` : site.judge(task.name, run, turn.answer);
    Object.assign(record, { ok: why === undefined, ...(why ? { why } : {}), wall: (t1 - turn.t0) / 1000, answer: String(turn.answer ?? "").slice(0, 400), ...recorded(turn.chat, turn.t0), ...turn.extra?.() });
  } catch (err) {
    Object.assign(record, { ok: false, why: `the run broke: ${String(err?.message ?? err).slice(0, 200)}`, wall: null, steps: [] });
  }
  kept.push(record);
  save({ engine: ENGINE, root: ROOT });
  log(runner, task.name, n, record.ok ? "pass" : `FAIL: ${record.why}`, record.wall === null ? "" : `${record.wall.toFixed(1)} s`, `${record.steps.length} tool calls`);
}
const todo = (runner) => WANTED.flatMap((task) => Array.from({ length: RUNS }, (_, i) => [task, i + 1])).filter(([task, n]) => !kept.some((r) => r.runner === runner && r.task === task.name && r.n === n));

try {
  if (RUNNERS.includes("chrome")) {
    const panel = await chromePanel({ chrome, kos, extDist: join(ROOT, "packages/browser-extension/dist"), workDir: DIR, tabUrl: site.task("read", "warm").open });
    for (const [task, n] of todo("chrome")) {
      await measure("chrome", task, n, async (open, prompt, limitMs) => {
        await chrome.send("Page.navigate", { url: open }, panel.tab.session);
        await sleep(700);
        await panel.newChat();
        return panel.say(prompt, { limitMs });
      });
    }
  }
  if (RUNNERS.includes("mac")) {
    const mac = await benchMac({ root: ROOT, kos, chrome, pictures: args.pictures === "true", settles: args["no-settle"] !== "true" });
    for (const [task, n] of todo("mac")) {
      await measure("mac", task, n, async (open, prompt, limitMs) => {
        await mac.show(open);
        mac.take();
        const chat = await kos.newChat(`bench ${task.name} ${n}`);
        const turn = await kos.turn(chat, `On ${mac.name}, a web page is open in the browser window in front. ${prompt} End the session when you are done.`, { limitMs });
        return { ...turn, answer: turn.final || turn.answer, extra: () => ({ device: mac.take() }) };
      });
    }
    await mac.close();
  }
} finally {
  await shutDown();
}
writeFileSync(join(OUT, `${LABEL}.md`), report([JSON.parse(readFileSync(file, "utf8"))]));
log("wrote", file, "and", `${LABEL}.md`);
process.exit(0);
