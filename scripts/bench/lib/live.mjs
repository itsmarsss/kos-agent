// The live plumbing, measured with no model in it.
//
// A scratch KOS whose live route is the scripted provider (packages/harness/src/live/scripted.ts)
// replaying a recorded good run of two tasks, form and wizard, on a stand-in Mac that streams its
// screen (screen.watch). Every act goes through the real turn, guard, hub and device line, so what
// is timed is what KOS itself adds to a live session: the stream's rate, the guard, the device call.
//
// It is not a model result. No model looked at anything: the script knows the answers. It says
// what a live session costs once the model's own latency is taken out, and nothing about whether a
// model would get there.

import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";

import { launchChrome } from "../../evals/lib/chrome.mjs";
import { Host, sql } from "../../evals/lib/host.mjs";
import { Kos } from "../../evals/lib/kos.mjs";
import { domScreen } from "../../lib/domscreen.mjs";
import { startSite } from "./site.mjs";
import { TASKS, randOf } from "./tasks.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** How often the stand-in looks at its own screen for something to stream: well under the watch's own interval, which is what bounds the rate. */
const POLL_MS = 25;

const act = (input, find, nth) => ({ act: "computer.act", input: { ...input, then: "none" }, ...(find ? { find } : {}), ...(nth !== undefined ? { nth } : {}) });
const fill = (find, text, intent, nth) => act({ action: "fill", text, intent }, find, nth);
const press = (find, intent) => act({ action: "left_click", intent }, find);

/**
 * The recorded good run of each task, as a script: what a model that got it right did, in order,
 * waiting on the screen wherever it had to see something before it could go on. Each value comes
 * from the run's own seed, as the page's do.
 */
const RECORDED = {
  form(built) {
    const m = /name (.+?), email (\S+), phone \((\d{3})\) (\d{3})-(\d{4}), the (\w+) session/.exec(built.prompt);
    const reference = /Your reference is (REG-\d+)/.exec(built.pages[""])[1];
    const [, name, email, a, b, c, session] = m;
    return [
      { until: "screen", has: 'button "Next"' },
      fill("textbox", name, "enter the name", 0),
      fill("textbox", email, "enter the email", 1),
      press('button "Next"', "go to step 2"),
      { until: "screen", has: `radio "${session}"` },
      fill("textbox", `${a}${b}${c}`, "enter the phone number"),
      press(`radio "${session}"`, `choose the ${session} session`),
      press('button "Next"', "go to the review"),
      { until: "screen", has: "checkbox" },
      press("checkbox", "confirm the details"),
      press('button "Submit registration"', "submit the registration"),
      { until: "screen", has: "Your reference is" },
      { done: `Registered. The reference is ${reference}.` },
    ];
  },
  wizard(built) {
    const words = JSON.parse(/const words=(\[.*?\]);/.exec(built.pages[""])[1]);
    const final = /Final code: <code>(.+?)<\/code>/.exec(built.pages[""])[1];
    return [
      // Each Next says which step it leaves, as a model's would: the guard refuses a call made a third time in the very same words.
      ...words.flatMap((word, i) => [{ until: "screen", has: `text "${word}"` }, fill('textbox "Type the code"', word, `type the code ${word}`), press('button "Next"', `finish step ${i + 1} of ${words.length}`)]),
      { until: "screen", has: "All done" },
      { done: `All done. The final code is ${final}.` },
    ];
  },
};

/** A Mac whose screen is a page in a headless Chrome, indexed in words and streamed while watched. */
async function liveMac({ root, kos, chrome, name = "Live Bench Mac" }) {
  const { nonce, rawPublicKey, signText } = await import(join(root, "packages/computer/dist/keys.js"));
  const { PROTOCOL_VERSION, SOCKET_PATH, deviceProof } = await import(join(root, "packages/computer/dist/protocol.js"));
  const key = generateKeyPairSync("ed25519").privateKey;
  const { code } = await kos.api("/api/devices/pairings", {});
  const paired = await kos.api("/api/devices/pair", { code, name, platform: "macos", publicKey: rawPublicKey(key) });
  const id = paired.device ?? paired.id;
  const screen = await chrome.open("about:blank");
  const size = { width: 1024, height: 640 };
  const metrics = () => chrome.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: false }, screen.session);
  await metrics();
  const click = async (x, y) => {
    for (const type of ["mousePressed", "mouseReleased"]) await chrome.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }, screen.session);
  };
  const shot = async () => (await chrome.send("Page.captureScreenshot", { format: "jpeg", quality: 80 }, screen.session)).data;
  const words = await domScreen({ root, evaluate: (expr) => chrome.evaluate(screen.session, expr), click, insert: (text) => chrome.send("Input.insertText", { text }, screen.session) });
  const ws = new WebSocket(`${kos.url.replace(/^http/, "ws")}${SOCKET_PATH}`);
  /** What the stream sent since the last take: each event's weight in characters, and whether it was the whole screen. */
  let streamed = [];
  let calls = [];
  const watching = words.watching((data) => {
    streamed.push({ at: Date.now(), bytes: JSON.stringify(data).length, full: data.full });
    ws.send(JSON.stringify({ t: "event", name: "screen.changed", data }));
  });
  const handle = async (method, p) => {
    switch (method) {
      case "session.begin":
        if (typeof p.maxEdge === "number") Object.assign(size, { width: p.maxEdge, height: Math.round(p.maxEdge * 0.625) });
        await metrics();
        return { granted: true, until: Date.now() + 30 * 60_000, space: { ...size }, target: { kind: "screen" } };
      case "session.end":
        watching.source.unwatch();
        return {};
      case "screen.capture":
        return { ...(p.index ? await words.look(p, size, shot) : { image: await shot() }), mediaType: "image/jpeg", ...size, cursor: { x: 0, y: 0 }, app: { name: "Bench Browser", bundle: "dev.kos.bench.browser" } };
      case "screen.watch":
        watching.source.watch(p);
        return {};
      case "screen.unwatch":
        watching.source.unwatch(p.watch);
        return {};
      case "element.act":
        return { cursor: await words.act(p) };
      case "element.at":
        return words.at(p);
      case "pointer.click": {
        const at = await words.point(p);
        await click(at.x, at.y);
        return { cursor: at };
      }
      case "keys.type":
        await words.keys(p);
        await chrome.send("Input.insertText", { text: p.text }, screen.session);
        return {};
      default:
        return {};
    }
  };
  const mine = nonce();
  ws.onmessage = async (e) => {
    const m = JSON.parse(e.data);
    if (m.t === "challenge") {
      ws.send(JSON.stringify({ t: "hello", protocol: PROTOCOL_VERSION, device: id, nonce: mine, signature: signText(key, deviceProof(m.nonce, id)), app: { version: "0.1.0", platform: "macos", os: "26.4" }, consent: "device", permissions: { screen: true, input: true }, displays: [{ id: 1, ...size, scale: 1, main: true }], index: words.version, watch: words.watchVersion }));
    } else if (m.t === "ack") {
      watching.source.ack(m.watch, m.seq);
    } else if (m.t === "call") {
      const at = Date.now();
      try {
        ws.send(JSON.stringify({ t: "reply", id: m.id, ok: true, result: await handle(m.method, m.params ?? {}) }));
      } catch (err) {
        ws.send(JSON.stringify({ t: "reply", id: m.id, ok: false, error: { code: err.code ?? "internal", message: String(err.message ?? err) } }));
      }
      calls.push({ method: m.method, at, ms: Date.now() - at });
    }
  };
  await new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = () => fail(new Error(`${name} could not reach KOS`));
  });
  for (let i = 0; i < 50 && !(await kos.api("/api/devices")).devices?.find((d) => d.id === id)?.online; i++) await sleep(200);
  // The device looks at its own screen on a timer; nothing is read, let alone sent, unless a watch is on and an event could go.
  const looking = setInterval(() => void watching.poll(size, shot).catch(() => undefined), POLL_MS);
  return {
    name,
    show: async (url) => {
      await chrome.send("Page.navigate", { url }, screen.session);
      await sleep(600);
    },
    /** The owner's Stop for the device on the dashboard: the session ends, so the next chat can have one. */
    end: () => kos.api("/api/devices/stop", { id }),
    take: () => {
      const taken = { calls, streamed };
      calls = [];
      streamed = [];
      return taken;
    },
    close: async () => {
      clearInterval(looking);
      ws.close();
      await kos.api("/api/devices/remove", { id }).catch(() => undefined);
    },
  };
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** The table a run is read from. */
export function liveReport(file) {
  const head = [
    `# Live plumbing, no model: ${file.label}`,
    "",
    `${file.at}. The live route is a script replaying a recorded good run${file.latencyMs ? `, with ${file.latencyMs} ms put before each thing it says to stand in for a model` : ", with no latency of its own"}.`,
    "**This is not a model result.** No model looked at anything. It shows what KOS's own plumbing costs in a live session: the stream, the guard, the device call.",
    "",
    "Wall is the whole turn, from the owner's words to the answer. Acting is from the session being allowed to the last act, and acts a minute is over that: the stream and the acts alone.",
    "",
    "| Task | Passed | Wall, median | Acting, median | Acts | Acts a minute | Stream events | Of them whole | Stream weight | Device calls | Model requests |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  const tasks = [...new Set(file.runs.map((r) => r.task))];
  const rows = tasks.map((task) => {
    const runs = file.runs.filter((r) => r.task === task);
    const ok = runs.filter((r) => r.ok);
    const wall = ok.length ? median(ok.map((r) => r.wall)) : null;
    const acting = ok.length ? median(ok.map((r) => r.acting)) : null;
    const of = ok[0] ?? runs[0];
    const perMinute = acting ? Math.round((of.acts / acting) * 60) : null;
    return `| ${task} | ${ok.length}/${runs.length} | ${wall === null ? "-" : `${wall.toFixed(2)} s [${runs.map((r) => (r.wall ?? 0).toFixed(2)).join(" ")}]`} | ${acting === null ? "-" : `${acting.toFixed(2)} s`} | ${of.acts} | ${perMinute ?? "-"} | ${of.stream.events} | ${of.stream.whole} | ${(of.stream.bytes / 1024).toFixed(1)} KB | ${of.deviceCalls} | ${of.modelRequests} |`;
  });
  const failed = file.runs.filter((r) => !r.ok).map((r) => `- ${r.task} ${r.n}: ${r.why}`);
  return [...head, ...rows, ...(failed.length ? ["", "Failed:", ...failed] : []), ""].join("\n");
}

export async function benchLive({ root, args, out, label, log }) {
  if (!args.dir) throw new Error("--dir is a scratch folder for this run's KOS: its workspace, its HOME and its log");
  const dir = resolve(args.dir);
  const mark = join(dir, ".kos-bench");
  if (existsSync(dir) && !existsSync(mark)) throw new Error(`${dir} exists and is not a bench folder; name a new one`);
  const port = Number(args.port ?? 4551);
  const free = (p) =>
    new Promise((done) => {
      const s = createServer();
      s.once("error", () => done(false));
      s.listen(p, "127.0.0.1", () => s.close(() => done(true)));
    });
  for (const p of [port, port + 1]) if (!(await free(p))) throw new Error(`port ${p} is taken; pick another (never the owner's KOS)`);
  if (!existsSync(join(root, "packages/cli/dist/main.js"))) throw new Error(`${root} is not built: pnpm build:ts there first`);
  const runs = Number(args.runs ?? 3);
  const latencyMs = Number(args.latency ?? 0);
  const wanted = (args.tasks ?? "form,wizard").split(",");
  for (const name of wanted) if (!RECORDED[name]) throw new Error(`no recorded run of ${name}: one of ${Object.keys(RECORDED).join(", ")}`);

  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(mark, "");
  const site = await startSite();
  // One script a task and run, picked by the run's own words in what is asked.
  const plan = wanted.flatMap((name) => Array.from({ length: runs }, (_, i) => ({ name, n: i + 1, run: `l${i + 1}` })));
  const scripts = plan.map(({ name, run }) => ({ when: `[${name} ${run}]`, steps: RECORDED[name](TASKS.find((t) => t.name === name).build(randOf(`${name}/${run}`))) }));
  const scriptFile = join(dir, "live-script.json");
  writeFileSync(scriptFile, JSON.stringify(scripts));
  // No model key and no engine login: the home is the scratch's own, the engine is the API loop, and the live route runs no model.
  const host = new Host({ root, dir, port, envSource: join(dir, "none"), extraEnv: { KOS_LIVE_SCRIPT: scriptFile, KOS_LIVE_SCRIPT_LATENCY_MS: String(latencyMs), CLAUDE_CONFIG_DIR: join(dir, "home", ".claude") } });
  await host.start();
  const kos = new Kos(host, log);
  // The host's own write key, from its scratch home: the dashboard's page, which carries it, is not built for this run.
  const keyFile = [`write-${port}.key`, "write.key"].map((name) => join(dir, "home", ".kos", name)).find((path) => existsSync(path));
  if (keyFile) kos.key = readFileSync(keyFile, "utf8").trim();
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
  const kept = [];
  const file = join(out, `${label}.json`);
  try {
    await kos.api("/api/settings/behaviour", { engine: "api", autoFix: false, memoryExtraction: false });
    sql(host.workspace, "update crons set enabled = 0; update daemons set enabled = 0;");
    const set = await kos.api("/api/settings/models", { live: { provider: "scripted", model: "recorded" } });
    if (!set.routes?.live) throw new Error(`the live route did not set: ${JSON.stringify(set)}`);
    const mac = await liveMac({ root, kos, chrome });
    for (const { name, n, run } of plan) {
      const { open } = site.task(name, run);
      await mac.show(open);
      mac.take();
      const chat = await kos.newChat(`live bench ${name} ${n}`);
      const id = chat.replaceAll("'", "''");
      const turn = await kos.turn(chat, `[${name} ${run}] ${site.task(name, run).prompt}`, { limitMs: 60_000, live: true });
      const answer = turn.final || turn.answer;
      const t1 = (await kos.api(`/api/conversations/${encodeURIComponent(chat)}/messages`)).events?.findLast((e) => e.kind === "message" && e.role === "kos")?.at ?? turn.t1;
      await sleep(300);
      const audit = sql(host.workspace, `select tool, is_error as isError, created_at as at from audit_log where conversation_id = '${id}' and created_at >= ${turn.t0} order by id`);
      const acts = audit.filter((a) => a.tool === "computer.act");
      const session = sql(host.workspace, `select result from audit_log where conversation_id = '${id}' and tool = 'live.session' order by id desc limit 1`)[0]?.result ?? "";
      const { calls, streamed } = mac.take();
      // Live all the way: a run that fell back to stepwise is a failure here, whatever it answered.
      const why = turn.timedOut ? "no answer in time" : !session.startsWith("done") ? `the live session did not finish: ${session || "no session"}` : acts.some((a) => a.isError) ? "an act failed" : site.judge(name, run, answer);
      const record = {
        task: name,
        n,
        run,
        ok: why === undefined,
        ...(why ? { why } : {}),
        wall: (t1 - turn.t0) / 1000,
        // From the session being allowed to the last act: the stream and the acts alone, without the turn's own start and end.
        acting: acts.length ? (acts.at(-1).at - (audit.find((a) => a.tool === "computer.start")?.at ?? turn.t0)) / 1000 : null,
        acts: acts.length,
        stream: { events: streamed.length, whole: streamed.filter((s) => s.full).length, bytes: streamed.reduce((sum, s) => sum + s.bytes, 0) },
        deviceCalls: calls.length,
        modelRequests: sql(host.workspace, `select count(*) as n from token_usage where conversation_id = '${id}'`)[0]?.n ?? 0,
        answer: String(answer ?? "").slice(0, 200),
      };
      await mac.end();
      kept.push(record);
      writeFileSync(file, JSON.stringify({ label, at: new Date().toISOString(), latencyMs, root, runs: kept }, null, 1));
      log("live", name, n, record.ok ? "pass" : `FAIL: ${record.why}`, `${record.wall.toFixed(2)} s`, `${record.acts} acts`, `${record.stream.events} stream events`);
    }
    await mac.close();
  } finally {
    await shutDown();
  }
  const text = liveReport(JSON.parse(readFileSync(file, "utf8")));
  writeFileSync(join(out, `${label}.md`), text);
  log("wrote", file);
  console.log(text);
}
