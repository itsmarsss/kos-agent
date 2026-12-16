import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { pageDocument } from "@kos/shared";
import { FRAME_CSS } from "./framecss.js";

/**
 * The artifact look in a real Chrome: a sample of each kind (a dashboard of
 * figures, charts and a table; a form with a search and filters; a doc; a
 * deck), drawn as the frame draws it (the kit's sheets, the tokens, the
 * kind's runtime and the charts library), at 1280 and 390 px, light and dark.
 * Nothing runs wider than the page, controls sharing a row share a height,
 * and chart text draws at 11 px or more whatever the width. Set
 * KOS_LOOK_SHOTS to a folder to keep the renders for review. Skipped without
 * Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const PAGELIB = join(import.meta.dirname, "..", "..", "pagelib");

/** The dashboard's tokens in a theme, every :root block as pagelib.mjs reads them for tokens.json. */
function tokens(mode: "dark" | "light"): Record<string, string> {
  const styles = readFileSync(join(import.meta.dirname, "..", "styles.css"), "utf8");
  const block = (selector: string): Record<string, string> => {
    const props: Record<string, string> = {};
    const escaped = selector.replace(/[[\]"]/g, "\\$&");
    for (const rule of styles.matchAll(new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`, "g"))) {
      for (const m of rule[1]!.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) props[m[1]!] = m[2]!.trim();
    }
    return props;
  };
  const dark = block(":root");
  return mode === "dark" ? dark : { ...dark, ...block(':root[data-theme="light"]') };
}

/** A runtime or library as pagelib.mjs builds it: one script, nothing imported. */
async function script(entry: string): Promise<string> {
  const out = await build({ entryPoints: [join(PAGELIB, `${entry}.ts`)], bundle: true, format: "iife", write: false, target: "chrome120", logLevel: "silent" });
  return out.outputFiles[0]!.text;
}

const DASHBOARD = `<h1>Garden club</h1><p><strong>41</strong> members have not renewed.</p>
<div class="grid"><div class="stat"><span class="stat-label">Members</span><span class="stat-value">412</span><span>From the roster</span></div><div class="stat"><span class="stat-label">Renewed</span><span class="stat-value">338</span><span>82%</span></div><div class="stat"><span class="stat-label">Lapsed</span><span class="stat-value">74</span><span>18%</span></div></div>
<section class="card"><h2>Dues by month</h2><p>Paid in each month this year.</p><div id="line"></div></section>
<section class="card"><h2>Plots by size</h2><div class="hint">Plots let this season.</div><div id="bar"></div></section>
<section class="card"><h2>How they joined</h2><div id="stack"></div></section>
<section class="card"><h2>By plot</h2><div id="pie"></div></section>
<div class="table-wrap"><table><thead><tr><th>Member</th><th>Plot</th><th>Status</th><th class="num">Years</th></tr></thead><tbody><tr><td>Ada Fenwick</td><td><span class="tag">Allotment</span></td><td><span class="pill pill--ok">Renewed</span></td><td class="num">6</td></tr><tr><td>Clem Ostrova</td><td><span class="tag">Orchard</span></td><td><span class="pill pill--danger">Lapsed</span></td><td class="num">1</td></tr></tbody></table></div>
<script>
KosCharts.line(document.getElementById("line"), { labels: ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug"], values: [120,180,90,240,310,280,200,260] });
KosCharts.bar(document.getElementById("bar"), { labels: ["Small","Medium","Large","Shared","Greenhouse"], values: [40,96,72,30,18] });
KosCharts.bar(document.getElementById("stack"), { labels: ["At the fair","Through a friend","From the website"], series: [{ name: "Renewed", values: [12,86,22] }, { name: "Lapsed", values: [42,29,29] }], across: true });
KosCharts.pie(document.getElementById("pie"), { labels: ["Allotment","Greenhouse","Orchard","Shared"], values: [188,96,72,56] });
</script>`;

const FORM = `<h1>Reading list</h1><p class="hint">Books to finish before March.</p>
<div class="grid form"><label>Title<input placeholder="A title"></label><label>Shelf<select><option>Fiction</option></select></label><label>Due<input type="date" value="2026-12-31"></label></div>
<div class="row" data-row><button class="btn btn--primary">Add book</button><button class="btn">Import</button><button class="btn btn--ghost">Clear</button><button class="btn btn--danger">Delete</button></div>
<div class="row" data-row><input type="search" placeholder="Search" style="flex:1 1 200px;width:auto"><div class="chips"><button aria-pressed="true">All <span class="count">6</span></button><button aria-pressed="false">Reading <span class="count">2</span></button></div></div>
<p><span class="tag">Essays</span> <span class="pill pill--accent">Reading</span></p>
<style>h3 { margin-top: 3px; }</style><section class="card"><h3>On the shelf</h3><p class="hint">Six books, two started.</p></section>`;

const DOC = `<article data-doc><header><h1>Setting up the recipe server</h1><p class="byline"><time datetime="2026-12-15">Dec 15, 2026</time><span>Dana Whitfield</span></p></header>
<h2>Overview</h2><p>A small server on a spare machine gives the household one shared cookbook.</p>
<table><thead><tr><th>Part</th><th>What it does</th><th>Notes</th></tr></thead><tbody><tr><td>Mini PC</td><td>Runs the server and its database</td><td>Any machine from the last eight years will do</td></tr></tbody></table>
<aside class="callout warn"><p><strong>Keep a backup.</strong> The first import writes many rows at once.</p></aside>
<h2>Install</h2><pre><code class="language-bash">docker compose up -d</code></pre><pre class="long"><code class="language-bash">sudo chown -R 1000:1000 ~/recipes/photos &amp;&amp; docker compose restart importer &amp;&amp; docker compose logs --tail 20 importer &amp;&amp; docker compose exec database pg_dump --username recipes --format custom --file /backups/first-run.dump recipes</code></pre><ol><li>Pick the machine.</li><li>Reserve its address.</li></ol></article>`;

const DECK = `<main data-deck><section class="title"><p class="kicker">Owners' meeting</p><h1>Online pre-orders</h1><p>Why the counter needs the morning back.</p></section><section class="statement"><p class="kicker">Last four weeks</p><p><span class="big">212</span></p><p>calls before nine.</p></section></main>`;

type Kind = "page" | "doc" | "deck";
const SAMPLES: { name: string; kind: Kind; html: string; libraries: string[] }[] = [
  { name: "dashboard", kind: "page", html: DASHBOARD, libraries: ["charts"] },
  { name: "form", kind: "page", html: FORM, libraries: [] },
  { name: "doc", kind: "doc", html: DOC, libraries: ["doc"] },
  { name: "deck", kind: "deck", html: DECK, libraries: ["deck"] },
];
const WIDTHS = { desktop: 1280, phone: 390 } as const;

interface Measure {
  overflow: number;
  rows: { heights: number[]; where: string }[];
  chartText: { size: number; text: string }[];
  kicker?: { kicker: number; statement: number };
  /** A doc's code block too long for any width: how wide it is drawn, where its right edge falls, and whether it scrolls itself. */
  longCode?: { width: number; right: number; scrolls: boolean; overflowX: string; text: number };
  /** Each card's title and the note under it, against the body's text. */
  cards: { title: { size: number; top: number }; note?: { size: number; top: number; muted: boolean } }[];
  body: { size: number; small: number };
}

/** What the page is measured for, run in it once it has drawn. */
const MEASURE = `(() => {
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const rows = [...document.querySelectorAll(".row, .chips, .grid.form")].map((row) => {
    const controls = [...row.querySelectorAll(":scope > :is(input, select, .btn), :scope > label > :is(input, select), :scope > .chips > button, :scope > button")].filter(visible);
    const byLine = new Map();
    for (const c of controls) { const r = c.getBoundingClientRect(); const key = Math.round(r.top / 8); byLine.set(key, [...(byLine.get(key) ?? []), Math.round(r.height)]); }
    return [...byLine.values()].filter((h) => h.length > 1).map((heights) => ({ heights, where: row.className }));
  }).flat();
  const chartText = [...document.querySelectorAll("svg.kos-chart text")].filter(visible).map((t) => {
    const svg = t.ownerSVGElement; const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
    return { size: parseFloat(getComputedStyle(t).fontSize) * scale, text: t.textContent };
  });
  const st = document.querySelector("section.statement");
  const kicker = st && { kicker: parseFloat(getComputedStyle(st.querySelector(".kicker")).fontSize), statement: parseFloat(getComputedStyle(st.querySelector("p:last-child")).fontSize) };
  const pre = document.querySelector("pre.long");
  const longCode = pre && { width: pre.getBoundingClientRect().width, right: pre.getBoundingClientRect().right, scrolls: pre.scrollWidth > pre.clientWidth, overflowX: getComputedStyle(pre).overflowX, text: document.querySelector("[data-doc] p").getBoundingClientRect().width };
  const px = (e, prop) => parseFloat(getComputedStyle(e)[prop]);
  const muted = getComputedStyle(document.documentElement).getPropertyValue("--muted").trim();
  const ink = (e) => { const probe = document.createElement("i"); probe.style.color = muted; e.append(probe); const c = getComputedStyle(probe).color; probe.remove(); return getComputedStyle(e).color === c; };
  const cards = [...document.querySelectorAll(".card > :is(h2, h3):first-child")].map((t) => {
    const n = t.nextElementSibling; const note = n && n.matches("p, .hint") ? n : null;
    return { title: { size: px(t, "fontSize"), top: px(t, "marginTop") }, ...(note ? { note: { size: px(note, "fontSize"), top: px(note, "marginTop"), muted: ink(note) } } : {}) };
  });
  const small = document.createElement("span"); small.className = "hint"; document.body.append(small);
  const body = { size: px(document.body, "fontSize"), small: px(small, "fontSize") }; small.remove();
  return { overflow: document.documentElement.scrollWidth - innerWidth, rows, chartText, cards, body, ...(kicker ? { kicker } : {}), ...(longCode ? { longCode } : {}) };
})()`;

describe.skipIf(!CHROME)("the artifact look in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
  let base = "";
  let ws: WebSocket;
  let n = 0;
  let session = "";
  const scripts: Record<string, string> = {};
  const docs = new Map<string, string>();
  const shots = process.env.KOS_LOOK_SHOTS;
  const wait = new Map<number, (m: { result?: Record<string, unknown>; error?: { message: string } }) => void>();
  const raw = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const id = ++n;
      const timer = setTimeout(() => (wait.delete(id), reject(new Error(`Chrome did not answer ${method}`))), BOUND_MS);
      wait.set(id, (m) => (clearTimeout(timer), wait.delete(id), m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result ?? {})));
      ws.send(JSON.stringify({ id, method, params, sessionId: session }));
    });
  const value = async <T>(expression: string): Promise<T> => {
    const out = (await raw("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? "the page threw");
    return out.result.value;
  };

  /** Draws a sample at a width and in a theme, as the frame would, and measures it. */
  const draw = async (sample: (typeof SAMPLES)[number], width: number, mode: "light" | "dark"): Promise<Measure> => {
    const key = `${sample.name}-${width}-${mode}`;
    docs.set(key, pageDocument({ html: sample.html, tokens: tokens(mode), mode, css: FRAME_CSS, libraries: sample.libraries.map((l) => scripts[l]!), kind: sample.kind }));
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 500 });
    await raw("Page.navigate", { url: `${base}/${key}` });
    await pause(400);
    // A frame of layout for the charts' redraw at the width they were given.
    await value("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
    if (shots) {
      mkdirSync(shots, { recursive: true });
      const { data } = (await raw("Page.captureScreenshot", { format: "png", captureBeyondViewport: true })) as { data: string };
      writeFileSync(join(shots, `${key}.png`), Buffer.from(data, "base64"));
    }
    return value<Measure>(MEASURE);
  };

  beforeAll(async () => {
    for (const name of ["charts", "doc", "deck"]) scripts[name] = await script(name);
    host = createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html" }).end(docs.get((req.url ?? "/").slice(1)) ?? "");
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-look-chrome-"));
    const port = 9800 + Math.floor(Math.random() * 150);
    chrome = spawn(CHROME!, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--use-mock-keychain", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
    let version: { webSocketDebuggerUrl: string } | undefined;
    for (let i = 0; i < 300 && !version; i++) {
      version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json() as Promise<{ webSocketDebuggerUrl: string }>).catch(() => undefined);
      if (!version) await pause(100);
    }
    ws = new WebSocket(version!.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Page.enable");
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    chrome?.kill();
    await new Promise((r) => (chrome?.exitCode !== null ? r(undefined) : chrome.once("exit", r)));
    host?.close();
    if (profile) {
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch {
        // Chrome may still be writing its profile as it exits; the OS clears tmp, and the test's verdict stands.
      }
    }
  });

  for (const sample of SAMPLES) {
    for (const [view, width] of Object.entries(WIDTHS)) {
      for (const mode of ["light", "dark"] as const) {
        it(`draws the ${sample.name} at ${width} px in ${mode}: nothing wider than the page, one height a row, chart text readable`, async () => {
          const m = await draw(sample, width, mode);
          expect(m.overflow, `${view} overflow`).toBeLessThanOrEqual(0);
          for (const row of m.rows) expect(new Set(row.heights).size, `${row.where}: ${row.heights.join(", ")}`).toBe(1);
          const small = m.chartText.filter((t) => t.size < 11);
          expect(small.map((t) => `${t.text} at ${t.size.toFixed(1)} px`)).toEqual([]);
          if (sample.name === "dashboard") expect(m.chartText.length).toBeGreaterThan(20);
          // A card's title is a body-sized line with no section gap, its note a small grey line tucked under it; an artifact's own later h3 rule still wins.
          for (const card of m.cards) {
            expect(card.title.size).toBe(m.body.size);
            expect(card.title.top).toBe(sample.name === "form" ? 3 : 0);
            if (card.note) expect(card.note).toEqual({ size: m.body.small, top: -4, muted: true });
          }
          if (sample.name === "dashboard") expect(m.cards.filter((c) => c.note)).toHaveLength(2);
          if (sample.name === "form") expect(m.cards).toHaveLength(1);
          if (m.kicker) expect(m.kicker.kicker).toBeLessThan(m.kicker.statement / 2);
          // A long line runs the block out past the text to the wide measure (980 px) or the page's edge, and scrolls inside it.
          if (m.longCode) {
            expect(m.longCode.overflowX).toBe("auto");
            expect(m.longCode.scrolls).toBe(true);
            expect(m.longCode.right).toBeLessThanOrEqual(width);
            expect(m.longCode.width).toBeLessThanOrEqual(980);
            if (width > 1000) expect(m.longCode.width).toBeGreaterThan(m.longCode.text);
          }
        }, 30_000);
      }
    }
  }
});
