// The benchmark's pages, served from one local server, which also keeps what each page reported
// it was made to do and judges an answer against it.
//
//   GET  /t/<task>/<run>/<sub>   a task's page for one run (the run's id seeds every value in it)
//   POST /s/<task>/<run>         what a page reports: { key: value } is kept, { inc: key } counts
//   GET  /prompt/<task>/<run>    what to ask an agent, and the page to open, for one driven by hand
//   POST /grade/<task>/<run>     { answer, ... } judged; timed from the run's first page load
//   GET  /desk?open=<page>       the fake Mac's screen: that page in a browser window

import { createServer } from "node:http";

import { EXTRAS, TASKS, randOf } from "./tasks.mjs";

const ALL = [...TASKS, ...EXTRAS];

/** A screen: one browser window showing a page, over a terminal's worth of coloured text, so a picture weighs nearer what a real screen's does. The page has the keyboard, as the window in front does. */
const desk = (open) => `<!doctype html><meta charset=utf-8><title>Bench Mac</title><style>html,body{margin:0;height:100%;overflow:hidden;background:#111}pre{position:fixed;inset:0;margin:0;font:11px Menlo;line-height:13px;overflow:hidden}.win{position:fixed;inset:30px 44px 26px 44px;background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 4px 24px #000a;display:flex;flex-direction:column}.bar{font:13px -apple-system;padding:7px 14px;background:#e9e9e9;color:#333}iframe{flex:1;border:0;width:100%}</style><pre id=back></pre><div class=win><div class=bar>Bench Browser</div><iframe id=page src="${open.replace(/[^\w:/.?=&%-]/g, "")}"></iframe></div><script>page.onload=()=>page.contentWindow.focus();back.innerHTML=Array.from({length:90},(_,i)=>Array.from({length:30},(_,j)=>'<span style="color:hsl('+((i*37+j*53)%360)+' 60% 65%)">'+((i*7919+j*104729)%99991).toString(36)+'</span>').join(' ')).join('\\n')</script>`;

const body = (req) =>
  new Promise((done) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => done(text));
  });

/** The pages' state report with its answer left unread, as a site's own fire-and-forget reports are. */
const unreadReport = (html) => html.replace(".then((r)=>r.text())", "");

/**
 * @param {{ port?: number, onGrade?: (record: object) => void, unread?: boolean }} [options] a fixed port for an agent driven by hand, where its verdicts go, and whether pages leave their reports unread
 */
export async function startSite({ port = 0, onGrade, unread = false } = {}) {
  /** Per task and run: what its pages reported, and when the first of them was asked for. */
  const runs = new Map();
  const runOf = (task, run) => {
    const key = `${task}/${run}`;
    if (!runs.has(key)) runs.set(key, { state: {}, firstHit: undefined });
    return runs.get(key);
  };
  const built = (task, run) => ALL.find((t) => t.name === task)?.build(randOf(`${task}/${run}`));
  /** One run judged: undefined for a pass, else one line of why not. */
  const judge = (task, run, answer) => built(task, run).check({ answer, state: runOf(task, run).state });

  const server = createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    const [, kind, task, run, ...rest] = u.pathname.split("/");
    const send = (status, type, text) => res.writeHead(status, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" }).end(text);
    if (u.pathname === "/desk") return send(200, "text/html", desk(u.searchParams.get("open") ?? ""));
    const made = task && run ? built(task, run) : undefined;
    if (!made) return send(404, "text/plain", "no such task");
    const mine = runOf(task, run);
    if (kind === "t" && rest.length === 0) return res.writeHead(302, { location: `${u.pathname}/${u.search}` }).end();
    if (kind === "t") {
      const html = made.pages[rest.join("/")];
      if (html === undefined) return send(404, "text/plain", "no such page");
      mine.firstHit ??= Date.now();
      return send(200, "text/html", unread ? unreadReport(html) : html);
    }
    if (kind === "s" && req.method === "POST") {
      const patch = JSON.parse((await body(req)) || "{}");
      if (typeof patch.inc === "string") mine.state[patch.inc] = (mine.state[patch.inc] ?? 0) + 1;
      else Object.assign(mine.state, patch);
      return send(200, "application/json", "{}");
    }
    if (kind === "prompt") return send(200, "application/json", JSON.stringify({ open: `${url}/t/${task}/${run}/`, prompt: made.prompt, limitS: ALL.find((t) => t.name === task).limitS }));
    if (kind === "grade" && req.method === "POST") {
      const said = JSON.parse((await body(req)) || "{}");
      const why = judge(task, run, said.answer);
      const wall = mine.firstHit ? (Date.now() - mine.firstHit) / 1000 : null;
      const record = { task, run, ok: why === undefined, ...(why ? { why } : {}), wall, ...said, answer: String(said.answer ?? "").slice(0, 400) };
      onGrade?.(record);
      return send(200, "application/json", JSON.stringify({ ok: record.ok, why: why ?? null, wall }));
    }
    return send(404, "text/plain", "not found");
  });
  await new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", ok);
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    /** The page a run starts on, and what to ask about it. */
    task: (task, run) => ({ open: `${url}/t/${task}/${run}/`, prompt: built(task, run).prompt }),
    judge,
    state: (task, run) => runOf(task, run).state,
    close: () => server.close(),
  };
}
