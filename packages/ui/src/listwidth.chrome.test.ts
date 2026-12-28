import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { Plugin } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * How wide a list page is, in a real Chrome: the dashboard as main.tsx draws
 * it, over phonetaps' made-up answers with many rows laid over them. On every
 * page on the kit's ListLayout the bar, the filter row and the list share
 * both edges with no pane open; with one, the pane takes the right edge and
 * the list gives way, the row pressed where it was; a very wide window keeps
 * the page at one width in its middle. The projects' cards fill that width
 * with their feet in line, none cut by the bar. With KOS_SNAPSHOT_DIR set,
 * each page is drawn into it, its pane shut and open. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const SHOTS = process.env["KOS_SNAPSHOT_DIR"];
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A stylesheet or SVG imported `?raw` is its text, as Vite gives it. */
const rawText: Plugin = {
  name: "raw",
  setup(b) {
    b.onResolve({ filter: /\?raw$/ }, async (a) => {
      const found = await b.resolve(a.path.replace(/\?raw$/, ""), { resolveDir: a.resolveDir, kind: a.kind });
      return { path: found.path, namespace: "raw" };
    });
    b.onLoad({ filter: /.*/, namespace: "raw" }, (a) => ({ contents: readFileSync(a.path, "utf8"), loader: "text" }));
  },
};

/** The dashboard as main.tsx draws it, its reads answered from the fixture. */
const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax } from "motion/react";
import { App } from "./App.js";
import { startHistory } from "./navhistory.js";
import kitCss from "@kos/kit/kit.css";
import barsCss from "@kos/kit/scrollbars.css";
import appCss from "./styles.css";
import touchCss from "./touch.css";
const style = document.createElement("style");
style.textContent = kitCss + barsCss + appCss + touchCss;
document.head.append(style);
const theme = new URLSearchParams(location.search).get("theme") ?? "dark";
localStorage.setItem("kos.theme", theme);
document.documentElement.dataset.theme = theme;
const answers = { ...window.ANSWERS, ...window.FEW?.[new URLSearchParams(location.search).get("rows")] };
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const key = url.pathname + url.search;
  const known = key in answers || url.pathname in byPath;
  if (!known && (init?.method ?? "GET") === "GET") return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
  const body = key in answers ? answers[key] : url.pathname in byPath ? byPath[url.pathname] : {};
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
startHistory(window);
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(App)));
`;

/** The fixture's clock, so times read the same on every run. */
const CLOCK = `(() => {
  const start = Date.parse("2026-12-17T01:00:00Z") - performance.now();
  const Real = Date;
  class Pinned extends Real {
    constructor(...args) { if (args.length) super(...args); else super(start + performance.now()); }
    static now() { return start + performance.now(); }
  }
  globalThis.Date = Pinned;
})();`;

type Rec = Record<string, unknown>;
type Answers = Record<string, unknown>;
const AT = 1797467887000;
const DAY = 86_400_000;

/** `n` of these, each as `more` says it differs. */
const many = (from: readonly Rec[], n: number, more: (i: number, of: Rec) => Rec): Rec[] => Array.from({ length: n }, (_, i) => ({ ...from[i % from.length]!, ...more(i, from[i % from.length]!) }));

/** Phonetaps' answers with enough rows on every page to scroll, and projects of every shape. */
function answersOf(base: Answers): Answers {
  const list = (path: string, key?: string): Rec[] => (key ? (base[path] as Rec)[key] : base[path]) as Rec[];
  const project = (id: number, name: string, type: string, description: string | null, more: Rec = {}): Rec => ({ id, name, slug: name.toLowerCase().replace(/\W+/g, "-"), type, status: "active", description, colour: null, module: null, createdAt: AT - 40 * DAY, lastTouchedAt: AT - id * 3_600_000, tableCount: id % 3, ...more });
  const projects = [
    project(2, "Bakery", "tracker", "Orders, suppliers and the weekend menu, with what each order costs and who is waiting on an answer."),
    project(3, "Garden", "notes", null),
    project(4, "Home reno", "budget", "Quotes and the budget.", { colour: "#e0a23c" }),
    project(5, "Reading list", "list", null),
    project(6, "Taxes", "tracker", "Receipts by month."),
    project(7, "A very long project name that has to end in dots on its card", "notes", null),
    // Enough that the cards run past the window's foot, and one whose column goes is on another line.
    ...many([project(8, "Orchard", "notes", "What was planted, and when.")], 24, (i) => ({ id: 8 + i, name: `Orchard ${i + 1}`, slug: `orchard-${i + 1}` })),
    list("/api/projects").find((p) => p["type"] === "system")!,
  ];
  const pages = list("/api/pages").map((p, i) => (i === 0 ? { ...p, projectSlug: "home-reno", headline: { value: "$1,240", label: "spent this month" } } : p));
  const chats = list("/api/conversations");
  const claims = ["supplier.flour", "bakery.hours", "owner.coffee", "bakery.oven", "supplier.eggs"];
  const inbox = base["/api/inbox"] as Rec;
  const agents = base["/api/agents"] as Rec;
  const servers = ["ledger", "calendar", "shop"].map((name) => ({ ...list("/api/mcp", "servers")[0]!, name, transport: "http", at: `https://${name}.example.com` }));
  const secrets = many(list("/api/secrets", "secrets"), 24, (i, s) => ({ handle: `${String(s["handle"])}-${i}`, label: `${String(s["label"])} ${i + 1}`, ...(s["kind"] === "apikey" ? { source: "vault", createdAt: AT - 9 * DAY, updatedAt: AT - DAY } : {}) }));
  return {
    ...base,
    ...Object.fromEntries(secrets.map((s) => [`/api/secrets/${String(s["handle"])}/uses`, { uses: [] }])),
    "/api/projects": projects,
    "/api/pages": pages,
    "/api/runs/timeline": { ...(base["/api/runs/timeline"] as Rec), runs: many(list("/api/runs/timeline", "runs"), 40, (i) => ({ id: 200 - i, startedAt: AT - i * 5_000_000, finishedAt: AT - i * 5_000_000 + 4_200, inner: [] })) },
    "/api/memory?limit=300": { facts: many(list("/api/memory?limit=300", "facts"), 40, (i) => ({ id: 100 + i, key: `${claims[i % claims.length]!}_${i}` })), tags: [] },
    "/api/memory/log": { events: many([{ role: "user", trust: "owner", caller: null, conversationId: "primary:owner", projectSlug: null, shadowed: false }], 40, (i) => ({ id: 500 - i, ts: AT - i * 900_000, text: `Move the flour order to Tuesday, and tell Rogers Mill (${i}).`, role: i % 2 ? "assistant" : "user", trust: i % 2 ? "kos" : "owner" })) },
    "/api/memory/review": { pending: [], recent: [], pages: many([{}], 30, (i) => ({ name: `note-${i}`, path: `memory/note-${i}.md`, updatedAt: AT - i * DAY })), edited: ["note-0"] },
    "/api/memory/page": { name: "note-2", markdown: "# Note 2\n\nThe bakery opens at 7.\n" },
    "/api/secrets": { secrets },
    "/api/mcp": { servers },
    "/api/agents": { ...agents, agents: many(agents["agents"] as Rec[], 24, (i, a) => ({ name: `${String(a["name"])}-${i}`, conversationId: `agent:${String(a["name"])}-${i}`, path: `blobs/${String(a["name"])}-${i}/blob.md`, thread: { ...(a["thread"] as Rec), id: `agent:${String(a["name"])}-${i}` } })) },
    "/api/crons": many(list("/api/crons"), 30, (i, c) => ({ id: i + 1, name: i < 9 ? c["name"] : `Bakery check ${i}`, ...(i < 9 ? {} : { projectSlug: "bakery" }) })),
    "/api/inbox": { ...inbox, approvals: many(inbox["approvals"] as Rec[], 24, (i) => ({ id: 300 + i, requestedAt: AT - i * 60_000 })) },
    "/api/approvals/history": many(list("/api/approvals/history"), 40, (i) => ({ id: 400 - i, requestedAt: AT - i * 4_000_000, decidedAt: AT - i * 4_000_000 + 60_000 })),
    "/api/conversations": chats,
    "/api/connections": {
      ...(base["/api/connections"] as Rec),
      accounts: [
        { id: "acc_1", provider: "google", kind: "personal", address: "ada@example.com", label: "Personal", color: "blue", capabilities: { mail: true, calendar: true, files: true }, primary: true, status: "connected", scopes: [], server: { connected: true }, jail: "kos", createdAt: "2026-12-01T00:00:00Z", connectedAt: "2026-12-01T00:01:00Z" },
        { id: "acc_2", provider: "google", kind: "work", address: null, label: "Bakery", color: "green", capabilities: { mail: true, calendar: true, files: true }, primary: false, status: "signing_in", signInUrl: "https://accounts.google.com/o/oauth2/v2/auth?client_id=made-up", scopes: [], server: null, jail: "kos", createdAt: "2026-12-01T00:00:00Z", connectedAt: null },
      ],
    },
    "/api/modules": {
      builtins: [{ name: "calendar", description: "Reads calendars and holds times.", enabled: true }],
      modules: [
        { name: "ledger", description: "Keeps the bakery's books.", dir: "modules/ledger", enabled: true, connected: true, tools: ["ledger.read"], origin: "https://git.example.com/ada/ledger" },
        { name: "household", description: "A home's jobs and bills.", dir: "modules/household", enabled: true, blueprint: { type: "tracker", instancing: "multi", schema: 2, pages: 1, jobs: 1, instances: [{ slug: "home-reno", name: "Home reno", status: "active" }] } },
      ],
      invalid: [],
    },
  };
}

/** The same with one of each, and none. */
function fewOf(all: Answers): Record<string, Answers> {
  const cut = (n: number): Answers => {
    const rec = (path: string, key: string): Rec => ({ ...(all[path] as Rec), [key]: ((all[path] as Rec)[key] as Rec[]).slice(0, n) });
    const system = (all["/api/projects"] as Rec[]).filter((p) => p["type"] === "system");
    return {
      "/api/projects": [...(all["/api/projects"] as Rec[]).slice(0, n), ...system],
      "/api/runs/timeline": { ...rec("/api/runs/timeline", "runs"), loose: [] },
      "/api/memory?limit=300": rec("/api/memory?limit=300", "facts"),
      "/api/memory/log": rec("/api/memory/log", "events"),
      "/api/memory/review": rec("/api/memory/review", "pages"),
      "/api/secrets": rec("/api/secrets", "secrets"),
      "/api/agents": rec("/api/agents", "agents"),
      "/api/crons": (all["/api/crons"] as Rec[]).slice(0, n),
      "/api/inbox": { ...rec("/api/inbox", "approvals"), decisions: [], suggestions: [], failures: [] },
      "/api/approvals/history": (all["/api/approvals/history"] as Rec[]).slice(0, n),
    };
  };
  return { one: cut(1), none: cut(0) };
}

/** Every page on the ListLayout: its name, its address, and how a row of it is opened (`n` from the top); Usage opens its rates, and a schedule a drawer. */
const row = (n: number): string => `document.querySelectorAll(".list-col [data-row-main]")[${n}]`;
const PAGES: { name: string; route: string; opens?: (n: number) => string }[] = [
  { name: "inbox", route: "/inbox", opens: row },
  { name: "decided", route: "/inbox/decided", opens: row },
  { name: "runs", route: "/runs", opens: row },
  { name: "schedule", route: "/schedule" },
  { name: "memory", route: "/memory", opens: row },
  { name: "notes", route: "/memory?tab=pages", opens: row },
  { name: "log", route: "/memory?tab=log", opens: row },
  { name: "blobs", route: "/blobs", opens: row },
  { name: "secrets", route: "/secrets", opens: row },
  { name: "usage", route: "/usage", opens: () => `[...document.querySelectorAll(".page-bar button")].find((b) => b.textContent === "Rates")` },
  { name: "projects", route: "/projects", opens: (n) => `document.querySelectorAll(".project-card-details")[${n}]` },
];

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

describe.skipIf(!CHROME)("How wide a list page is, in a real Chrome", () => {
  let host: Server;
  let chrome: TestChrome;
  let ws: WebSocket;
  let base = "";
  let n = 0;
  let session = "";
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
  const until = async (expression: string, what: string): Promise<void> => {
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(expression).catch(() => false)); await pause(50)) if (Date.now() >= end) throw new Error(`${what} did not happen`);
  };
  /** A page in a window this wide, its rows drawn and nothing moving. */
  const open = async (width: number, route: string, query = "", height = 900): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: SHOTS ? 2 : 1, mobile: false });
    // A page with words typed in it can keep its address: asked again until it has gone.
    const n = String(Math.random());
    do await raw("Page.navigate", { url: `${base}/?n=${n}${query}#${route}` });
    while (!(await value<boolean>(`location.search.includes(${JSON.stringify(n)})`)));
    await until(`!!document.querySelector(".list-layout .page-bar") && !document.querySelector(".list-rows--loading, .usage-loading, .empty[aria-busy='true']")`, `${route} at ${width}`);
    await still();
  };
  const still = async (): Promise<void> => {
    await pause(120);
    await until(`document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity)`, "the page at rest");
    await pause(60);
  };
  const shoot = async (name: string): Promise<void> => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const { data } = (await raw("Page.captureScreenshot", { format: "png" })) as { data: string };
    writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
  };
  const boxes = (): Promise<{ bar: Box; filter: Box | null; list: Box; first: Box | null; pane: Box | null; room: Box; scroll: number }> =>
    value(`(() => {
      const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      const q = (s) => box(document.querySelector(s));
      return { bar: q(".list-layout .page-bar"), filter: q(".list-layout > .list-filter-bar, .list-layout > .inbox-filters"), list: q(".list-col"), first: q(".list-col .list-rows, .list-col .project-card, .list-col .usage-figures"), pane: q(".list-pane--beside"), room: q(".ops"), scroll: document.documentElement.scrollWidth - innerWidth };
    })()`);

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", jsx: "automatic", loader: { ".css": "text", ".svg": "text", ".woff2": "empty", ".woff": "empty", ".ttf": "empty" }, define: { "process.env.NODE_ENV": '"production"' }, plugins: [rawText] })).outputFiles[0]!.text;
    const answers = answersOf(JSON.parse(readFileSync(join(here, "phonetaps.fixture.json"), "utf8")) as Answers);
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(app);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><script>${CLOCK}window.ANSWERS = ${JSON.stringify(answers)}; window.FEW = ${JSON.stringify(fewOf(answers))};</script></head><body><div id="root" data-phone=""></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-listwidth-chrome-", args: [] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
  }, 90_000);

  afterAll(async () => {
    ws?.close();
    await chrome?.close();
    host?.close();
  });

  const near = (a: number, b: number, what: string): void => expect(Math.abs(a - b), `${what}: ${a} for ${b}`).toBeLessThanOrEqual(0.6);
  /** Where a row is in the window; the row stays named by what it is, not where. */
  const rowTop = (id: string): Promise<number> => value(`document.querySelector('.list-col [data-row-id=${JSON.stringify(id)}]').getBoundingClientRect().top`);
  const nameOf = (press: string): Promise<string> => value(`${press}.closest("[data-row-id]")?.dataset.rowId ?? ""`);
  const press = (expression: string): Promise<boolean> => value(`(${expression}.click(), true)`);
  /** Every frame's reading of `expression` as it is painted, for the length of the move, after `act` runs in the page. */
  const during = <T>(act: string, expression: string): Promise<T[]> =>
    value(`new Promise((done) => { const out = []; const from = performance.now(); ${act}; const step = () => setTimeout(() => { out.push(${expression}); performance.now() - from < 400 ? requestAnimationFrame(step) : done(out); }); requestAnimationFrame(step); })`);
  const GUTTER = 24;
  const ROOM = 1400;

  for (const width of [1280, 1512, 1920])
    it(`keeps the bar, the filter row, the list and its pane on the same two edges on every list page at ${width}`, async () => {
      for (const p of PAGES) {
        await open(width, p.route);
        const shut = await boxes();
        const side = Math.max(GUTTER, (shut.room.right - shut.room.left - ROOM) / 2);
        const [left, right] = [shut.room.left + side, shut.room.right - side];
        for (const [name, box] of [["bar", shut.bar], ["filter", shut.filter], ["list", shut.list]] as const) {
          if (!box) continue;
          near(box.left, left, `${p.name}'s ${name}, left`);
          near(box.right, right, `${p.name}'s ${name}, right`);
        }
        // The first row whole, 12 px clear of what is over it.
        expect(shut.list.top - (shut.filter ?? shut.bar).bottom, `${p.name}'s first row`).toBeGreaterThanOrEqual(p.name === "inbox" ? 0 : 12);
        expect(shut.scroll, `${p.name} scrolls sideways`).toBeLessThanOrEqual(0);
        if (!p.opens) continue;
        const id = await nameOf(p.opens(2));
        const before = id && (await rowTop(id));
        await press(p.opens(2));
        await still();
        const wide = await boxes();
        near(wide.bar.right, right, `${p.name}'s bar with a pane, right`);
        near(wide.list.left, left, `${p.name}'s list with a pane, left`);
        near(wide.pane!.right, right, `${p.name}'s pane, right`);
        near(wide.list.right, wide.pane!.left - 20, `${p.name}'s list beside its pane`);
        expect(wide.scroll, `${p.name} scrolls sideways with a pane`).toBeLessThanOrEqual(0);
        // A card whose column goes takes the next line, which a page at its top cannot scroll back up: it is still in view.
        const now = before === "" ? null : await rowTop(id);
        if (p.name === "projects") expect(now! > 48 && now! < 900, "the pressed card in view").toBe(true);
        else if (now !== null) near(now, before as number, `${p.name}'s pressed row`);
        // At the page's end too the pane is whole: under the bar, over the window's foot.
        const room = await value<number>(`scrollY`);
        await value(`(scrollTo(0, 99999), true)`);
        await pause(80);
        const end = await boxes();
        expect(Math.round(end.pane!.top), `${p.name}'s pane at the page's end`).toBeGreaterThanOrEqual(end.bar.bottom + 8);
        near(end.pane!.bottom, 888, `${p.name}'s pane's foot at the page's end`);
        await value(`(scrollTo(0, ${room}), true)`);
        await pause(80);
        await press(`document.querySelector(".list-pane--beside .pane-head-close")`);
        await until(`!document.querySelector(".list-pane")`, `${p.name}'s pane shut`);
        await still();
        near((await boxes()).list.right, right, `${p.name}'s list again, right`);
        if (before !== "") near(await rowTop(id), before, `${p.name}'s row again`);
      }
    }, 120_000);

  it("gives way in one move, the pressed row still under the pointer far down the page, and swaps panes without one", async () => {
    for (const p of PAGES.filter((each) => ["runs", "log", "projects"].includes(each.name))) {
      await open(1512, p.route, "", 420);
      await value(`(scrollTo(0, 220), true)`);
      await still();
      // Of the cards, one that goes down a line as a column goes: only a scroll holds it.
      const at = p.name === "projects" ? 9 : 6;
      const id = await nameOf(p.opens!(at));
      const from = await rowTop(id);
      const read = `[document.querySelector(".list-col").getBoundingClientRect().width, document.querySelector('.list-col [data-row-id=${JSON.stringify(id)}]').getBoundingClientRect().top]`;
      const frames = await during<[number, number]>(`${p.opens!(at)}.click()`, read);
      const widths = frames.map(([w]) => Math.round(w));
      expect(new Set(widths).size, `${p.name}'s list moves`).toBeGreaterThan(3);
      expect([...widths].sort((a, b) => b - a), `${p.name}'s list only narrows`).toEqual(widths);
      for (const [, top] of frames) expect(Math.abs(top - from), `${p.name}'s row moved to ${top} from ${from}`).toBeLessThanOrEqual(1.5);
      const other = await during<[number, number]>(`${p.opens!(at + 1)}.click()`, read);
      expect(new Set(other.map(([w]) => Math.round(w))).size, `${p.name}'s list at a swap`).toBe(1);
      expect(new Set(other.map(([, top]) => Math.round(top))).size, `${p.name}'s row at a swap`).toBe(1);
    }
  }, 60_000);

  it("moves nothing by degrees under Reduce Motion", async () => {
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    try {
      await open(1512, "/runs");
      const width = `Math.round(document.querySelector(".list-col").getBoundingClientRect().width)`;
      expect(new Set(await during<number>(`${row(2)}.click()`, width))).toEqual(new Set([880]));
      const shut = await during<[number, number]>(`document.querySelector(".pane-head-close").click()`, `[${width}, document.querySelectorAll(".list-pane").length]`);
      expect(new Set(shut.map(String))).toEqual(new Set(["1280,0"]));
    } finally {
      await raw("Emulation.setEmulatedMedia", { features: [] });
    }
  }, 60_000);

  it("runs a pane's rules to both its edges, keeps its head's icons on one line, and fades what goes on under its foot", async () => {
    await open(1512, "/secrets", "", 700);
    // A key: its MCP servers are boxes to tick.
    await press(row(3));
    await still();
    const pane = await value<{ sections: number[]; inner: number; icons: number[]; more: string | null; checks: string[]; foot: number }>(`(() => {
      const pane = document.querySelector(".list-pane--beside"), body = pane.querySelector(".list-pane-body");
      return {
        inner: pane.clientWidth,
        sections: [...body.children].map((s) => s.getBoundingClientRect().width),
        icons: [...pane.querySelectorAll(".pane-head-tools button")].map((b) => { const r = b.querySelector("svg").getBoundingClientRect(); return r.top + r.height / 2; }),
        more: body.dataset.moreY ?? null,
        checks: [...pane.querySelectorAll("input[type=checkbox]")].map((c) => getComputedStyle(c).appearance),
        foot: pane.getBoundingClientRect().bottom - pane.lastElementChild.getBoundingClientRect().bottom,
      };
    })()`);
    for (const width of pane.sections) near(width, pane.inner, "a section's rule");
    expect(pane.icons.length).toBe(2);
    near(pane.icons[0]!, pane.icons[1]!, "the pencil and the ×");
    expect(pane.more).toBe("end");
    expect(new Set(pane.checks)).toEqual(new Set(["none"]));
    near(pane.foot, 1, "the danger line at the pane's foot");
    await value(`(document.querySelector(".list-pane-body").scrollTo(0, 9999), true)`);
    await still();
    expect(await value(`document.querySelector(".list-pane-body").dataset.moreY`)).toBe("start");
  }, 60_000);

  it("lays every project's card on one grid that fills the width, one height and one gap, whatever each says", async () => {
    for (const width of [1100, 1180, 1280, 1400, 1512, 1700, 1920]) {
      await open(width, "/projects");
      const [bar, grids] = await value<[Box, (Box & { foot: number })[][]]>(`[document.querySelector(".page-bar").getBoundingClientRect().toJSON(), [...document.querySelectorAll(".project-grid")].map((g) => [...g.children].map((c) => ({ ...c.getBoundingClientRect().toJSON(), foot: c.querySelector(".project-card-foot").getBoundingClientRect().top })))]`);
      const cards = grids[0]!;
      const line = cards.filter((c) => c.top === cards[0]!.top);
      near(line.at(-1)!.right, bar.right, `the last card of the first row at ${width}`);
      expect(new Set(grids.flat().map((c) => Math.round(c.bottom - c.top))).size, `one height at ${width}`).toBe(1);
      expect(new Set(line.map((c) => Math.round(c.foot))).size, `the feet at ${width}`).toBe(1);
      for (let i = 1; i < line.length; i++) near(line[i]!.left - line[i - 1]!.right, 12, `the gap at ${width}`);
      const next = cards.find((c) => c.top > cards[0]!.top);
      if (next) near(next.top - cards[0]!.bottom, 12, `the gap between rows at ${width}`);
      // KOS's upkeep on the same grid.
      near(grids[1]![0]!.right, cards[0]!.right, `the upkeep at ${width}`);
    }
  }, 60_000);

  /** A real key, as the keyboard sends it. */
  const key = async (name: string, code = name, text?: string): Promise<void> => {
    const vk = { Enter: 13, PageDown: 34, Tab: 9, Escape: 27, j: 74, " ": 32 }[name]!;
    const all = { key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
    await raw("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...all, ...(text ? { text } : {}) });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", ...all });
  };
  const resize = async (width: number): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 700, deviceScaleFactor: 1, mobile: false });
    await still();
  };
  /** Marks `field`, types into it, and says what of it is left later: the element itself, its words, its caret, the focus. */
  const typeInto = async (field: string, words: string): Promise<void> => {
    await value(`(() => { const f = ${field}; f.focus(); f.select?.(); window.FIELD = f; return true; })()`);
    await raw("Input.insertText", { text: words });
    await value(`(window.FIELD.setSelectionRange(1, 2), true)`);
  };
  const left = (): Promise<{ same: boolean; words: string; focus: boolean; caret: number[] }> => value(`(() => { const f = window.FIELD; return { same: f.isConnected && !!f.closest(".list-pane"), words: f.value, focus: document.activeElement === f, caret: [f.selectionStart, f.selectionEnd] }; })()`);
  const RATES = `[...document.querySelectorAll(".page-bar button")].find((b) => b.textContent === "Rates")`;

  // Without moveBefore (Safari), the pane is moved by hand.
  for (const by of ["moveBefore", "hand"])
    it(`keeps what is typed in a pane, and where, as the window crosses 1100 px either way, moved by ${by}`, async () => {
      const cases = [
        { route: "/usage", opens: RATES, edit: null, field: `document.querySelector(".usage-rate-fields input")`, words: "4.25" },
        { route: "/secrets", opens: row(3), edit: `document.querySelector(".list-pane button[aria-label='Edit its label and values']")`, field: `document.querySelector(".list-pane .secret-form input")`, words: "Mill, new key" },
      ];
      for (const c of cases) {
        await open(1512, c.route, "", 700);
        if (by === "hand") await value(`(delete Element.prototype.moveBefore, delete DocumentFragment.prototype.moveBefore, delete Document.prototype.moveBefore, true)`);
        await until(`!!${c.opens}`, `${c.route}'s rows`);
        await press(c.opens);
        await still();
        if (c.edit) await press(c.edit);
        await until(`!!${c.field}`, `${c.route}'s field`);
        await typeInto(c.field, c.words);
        const kept = { same: true, words: c.words, focus: true, caret: [1, 2] };
        expect(await left(), `${c.route} as typed`).toEqual(kept);
        for (const width of [1000, 1512, 756, 1100, 1099]) {
          await resize(width);
          expect(await left(), `${c.route} at ${width}`).toEqual(kept);
          expect(await value(`document.querySelectorAll(".list-pane").length`), `${c.route}'s panes at ${width}`).toBe(1);
          expect(await value(`!!document.querySelector("body > .list-pane-seat .list-pane--sheet")`), `${c.route}, over the page at ${width}`).toBe(width < 1100);
        }
      }
    }, 90_000);

  it("draws a sheet over the page and dimmed list, holds the focus in it, and gives it back to the row", async () => {
    await open(900, "/runs", "", 700);
    const id = await nameOf(row(2));
    await value(`(${row(2)}.focus(), true)`);
    await key("Enter", "Enter", "\r");
    await still();
    const at = await value<{ sheet: Box; dim: Box; list: Box; over: boolean }>(`(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect().toJSON();
      return { sheet: box(".list-pane--sheet"), dim: box(".list-pane-backdrop"), list: box(".list-col"), over: !!document.elementFromPoint(20, 300).closest(".list-pane-backdrop") };
    })()`);
    near(at.sheet.right, 900, "the sheet, right");
    near(at.sheet.right - at.sheet.left, 420, "the sheet's width");
    near(at.sheet.bottom - at.sheet.top, 700, "the sheet's height");
    near(at.dim.right - at.dim.left, 900, "the dim, all the window");
    expect(at.over, "the menu under it").toBe(true);
    near(at.list.right, 900 - GUTTER, "the list, as wide as before");
    for (let i = 0; i < 12; i++) {
      await key("Tab");
      expect(await value(`!!document.activeElement.closest(".list-pane--sheet")`), `Tab ${i}`).toBe(true);
    }
    await key("Escape");
    await until(`!document.querySelector(".list-pane")`, "the sheet shut");
    await until(`document.activeElement?.closest("[data-row-id]")?.dataset.rowId === ${JSON.stringify(id)}`, "the focus on the row");
  }, 60_000);

  it("gives the focus back to what opened the pane, however it shuts", async () => {
    for (const width of [1512, 900]) {
      for (const shut of ["x", "back"]) {
        await open(width, "/usage");
        await value(`(${RATES}.focus(), true)`);
        await press(RATES);
        await still();
        await value(`(document.querySelector(".usage-rate-fields input").focus(), true)`);
        await value(shut === "x" ? `(document.querySelector(".list-pane .pane-head-close").click(), true)` : `(history.back(), true)`);
        await until(`!document.querySelector(".list-pane")`, "the rates shut");
        expect(await value(`document.activeElement === ${RATES}`), `the Rates button, ${shut} at ${width}`).toBe(true);
      }
    }
    await open(1512, "/runs");
    const id = await nameOf(row(2));
    await press(row(2));
    await still();
    await value(`(() => { const x = document.querySelector(".list-pane .pane-head-close"); x.focus(); x.click(); return true; })()`);
    await until(`!document.querySelector(".list-pane")`, "the pane shut");
    expect(await value(`document.activeElement.closest("[data-row-id]")?.dataset.rowId`)).toBe(id);
  }, 60_000);

  it("leaves the page to the owner's keys while the list gives way", async () => {
    // PageDown, a moment after the pane opens.
    await open(1512, "/runs", "", 500);
    await value(`(${row(1)}.focus({ preventScroll: true }), true)`);
    await key("Enter", "Enter", "\r");
    await key("PageDown");
    await still();
    expect(await value(`scrollY`), "PageDown while the pane comes").toBeGreaterThan(200);
    // The script's own scroll, as a drag of the scrollbar is to the page: no key, no wheel.
    await open(1512, "/runs", "", 500);
    await press(row(1));
    await value(`new Promise((r) => requestAnimationFrame(() => { scrollTo({ top: 300, behavior: "instant" }); r(true); }))`);
    await still();
    expect(await value(`scrollY`), "a scroll that is no key's").toBe(300);
    // The keys that walk the list, faster than it moves, on rows and on cards whose lines change.
    for (const [route, opens] of [["/runs", "Enter"], ["/projects", " "]] as const) {
      await open(1512, route, "", 500);
      const at = route === "/runs" ? 5 : 14;
      await value(`(${row(at)}.focus(), ${row(at)}.scrollIntoView({ block: "end" }), true)`);
      await pause(80);
      // As in Safari, which keeps no row in its place by itself; and all of them before a column has gone.
      await value(`(document.head.insertAdjacentHTML("beforeend", "<style>* { overflow-anchor: none !important; }</style>"), true)`);
      await value(`(async () => { for (const key of [${JSON.stringify(opens)}, "j", "j", "j", "j"]) { const on = document.activeElement; if (on.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })) && key === "Enter") on.click(); await new Promise((r) => setTimeout(r)); } })()`);
      await still();
      const seen = await value<{ top: number; bottom: number; bar: number }>(`(() => { const r = document.activeElement.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, bar: document.querySelector(".page-bar").getBoundingClientRect().bottom }; })()`);
      expect(seen.bottom, `${route}'s focused row over the foot`).toBeLessThanOrEqual(501);
      expect(seen.top, `${route}'s focused row under the bar`).toBeGreaterThanOrEqual(seen.bar - 1);
    }
  }, 60_000);

  it("keeps the pane until its room has shut, the toasts moving with it, never over it", async () => {
    await open(1512, "/runs");
    await value(`(() => { const t = document.querySelector(".kos-toasts") ?? document.body.appendChild(Object.assign(document.createElement("div"), { className: "kos-toasts" })); window.TOASTS = t; return true; })()`);
    const read = `[Math.round(document.querySelector(".list-aside").getBoundingClientRect().width), document.querySelectorAll(".list-pane").length, TOASTS.getBoundingClientRect().right, document.querySelector(".list-aside").getBoundingClientRect().left]`;
    const moves = { open: `${row(2)}.click()`, shut: `document.querySelector(".pane-head-close").click()` };
    for (const [name, act] of Object.entries(moves)) {
      const frames = await during<number[]>(act, read);
      const partly = frames.filter(([w]) => w! > 0 && w! < 400);
      expect(partly.length, `${name}: the room by degrees`).toBeGreaterThan(3);
      for (const [w, panes, toast, room] of partly) {
        expect(panes, `${name}: the pane while its room is ${w}`).toBe(1);
        expect(toast! - room!, `${name}: the toasts over the pane's room at ${w}`).toBeLessThanOrEqual(24);
      }
      const rights = frames.map(([, , right]) => right!);
      const steps = rights.slice(1).map((r, i) => Math.abs(r - rights[i]!));
      expect(Math.max(...steps), `${name}: the toasts' longest step of ${Math.abs(rights.at(-1)! - rights[0]!)}`).toBeLessThan(200);
      if (name === "open") expect(rights.at(-1)!).toBeLessThanOrEqual((await boxes()).pane!.left);
      else expect(frames.at(-1)!.slice(0, 2)).toEqual([0, 0]);
    }
  }, 60_000);

  it("fades the list under its bar, and lets few projects fill their row", async () => {
    await open(1512, "/runs", "", 500);
    await value(`(scrollTo(0, 210), true)`);
    await still();
    const fade = await value<{ content: string; top: number; height: number; image: string }>(`(() => { const s = getComputedStyle(document.querySelector(".list-col"), "::before"); return { content: s.content, top: parseFloat(s.top), height: parseFloat(s.height), image: s.backgroundImage, position: s.position }; })()`);
    expect(fade).toMatchObject({ content: '""', height: 12, position: "sticky" });
    near(fade.top, (await boxes()).bar.bottom, "the fade under the bar");
    expect(fade.image).toContain("linear-gradient");
    await open(1512, "/projects", "&rows=one");
    const [bar, card] = await value<[Box, Box]>(`[document.querySelector(".page-bar").getBoundingClientRect().toJSON(), document.querySelector(".project-card").getBoundingClientRect().toJSON()]`);
    near(card.right - card.left, (bar.right - bar.left - 12) / 2, "one card, half the row");
  }, 60_000);

  it("keeps a page's pencil at a phone's own edge", async () => {
    await open(390, "/secrets", "", 844);
    await press(row(3));
    await until(`!!document.querySelector(".list-pane--page") && !document.querySelector(".list-over.is-floating")`, "the secret's page");
    const [tools, head] = await value<[Box, Box]>(`[".pane-head-tools", ".pane-head-top"].map((s) => document.querySelector(".list-pane--page " + s).getBoundingClientRect().toJSON())`);
    near(tools.right, head.right, "the pencil's right");
  }, 60_000);

  const SETTINGS = ["general", "models", "connections", "connections/channels", "connections/calendars", "devices", "behaviour", "memory", "security", "extensions", "extensions/mcp", "extensions/modules", "system"];
  const settings = async (width: number, tab: string, query = ""): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: SHOTS ? 2 : 1, mobile: false });
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}${query}#/settings/${tab}` });
    await until(`!!document.querySelector(".set-pane :is(.settings-card, .ops-card, .card, section)") && !document.querySelector(".set-pane[aria-busy]")`, `${tab} at ${width}`);
    await still();
  };

  it("fills the same frame with every tab of Settings", async () => {
    for (const width of [1280, 1512, 1700, 1920])
      for (const tab of SETTINGS) {
        await settings(width, tab);
        const at = await value<{ bar: Box; rail: Box; room: Box; cards: Box[]; wide: number }>(`(() => {
          const box = (e) => e.getBoundingClientRect().toJSON();
          const q = (s) => box(document.querySelector(s));
          return { bar: q(".page-bar"), rail: q(".set-side"), room: q(".ops"), cards: [...document.querySelector(".set-pane").children].map(box).filter((b) => b.width > 0), wide: Math.max(...[...document.querySelectorAll(".set-pane, .set-pane-scroll, html")].map((e) => e.scrollWidth - e.clientWidth)) };
        })()`);
        const side = Math.max(GUTTER, (at.room.right - at.room.left - ROOM) / 2);
        near(at.bar.left, at.room.left + side, `${tab}'s bar at ${width}, left`);
        near(at.bar.right, at.room.right - side, `${tab}'s bar at ${width}, right`);
        near(at.rail.left, at.bar.left, `${tab}'s rail at ${width}`);
        near(Math.max(...at.cards.map((c) => c.right)), at.bar.right, `${tab}'s cards at ${width}`);
        expect(at.wide, `${tab} scrolls sideways at ${width}`).toBeLessThanOrEqual(0);
      }
  }, 120_000);

  /** A tab as a finger (at 380) or a mouse has it, its forms open, in a window as tall as the page. */
  const opened = async (width: number, tab: string, choose = ""): Promise<void> => {
    const finger = width < 640;
    await raw("Emulation.setTouchEmulationEnabled", { enabled: finger, maxTouchPoints: finger ? 5 : 1 });
    await raw("Emulation.setEmulatedMedia", { features: finger ? [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] : [] });
    await settings(width, tab);
    await value(`(() => {
      for (const d of document.querySelectorAll(".set-pane details")) d.open = true;
      for (const b of document.querySelectorAll(".set-pane button")) if (b.matches(".howto-head") || ${JSON.stringify(["Set", ...(choose ? [choose] : [])])}.includes(b.textContent.trim())) b.click();
      document.activeElement?.blur();
    })()`);
    await still();
    const high = await value<number>(`Math.max(...[...document.querySelectorAll(".set-pane, .set-pane-scroll, .ops, html")].map((e) => e.scrollHeight)) + 160`);
    await raw("Emulation.setDeviceMetricsOverride", { width, height: Math.max(900, Math.min(high, 7000)), deviceScaleFactor: SHOTS ? 2 : 1, mobile: false });
    await still();
  };
  const FORMS = [...SETTINGS.map((tab) => [tab, ""]), ["extensions", "Search GitHub"], ["extensions", "From a URL"], ["extensions", "Other…"], ["extensions/mcp", "By hand"]] as const;

  it.each([380, 900, 1280, 1920])("squeezes no field and leaves no button out of line in Settings, %i wide", async (width) => {
    const wrong: string[] = [];
    let lines = 0;
    for (const [tab, choose] of FORMS) {
      await opened(width, tab, choose);
      const at = await value<{ lines: number; wrong: string[] }>(`(() => {
        const wrong = [];
        const fields = [...document.querySelectorAll(".set-pane .kos-input:not(.setting-num)")];
        for (const e of fields) {
          const name = e.getAttribute("aria-label") ?? e.placeholder;
          const f = e.getBoundingClientRect();
          if (f.width < 170) wrong.push(name + " is " + Math.round(f.width) + " wide");
          if (f.height < 28) wrong.push(name + " is " + Math.round(f.height) + " high");
          if (e.value && e.scrollWidth > e.clientWidth) wrong.push(name + " cuts what is in it");
          // A button is on its field's line, as tall as it, or starts a line of its own with every other there.
          const line = e.closest("form, .set-inline") ?? e.parentElement;
          if (line.querySelector(".kos-field")) continue;
          const last = [...line.querySelectorAll(".kos-input")].at(-1) === e;
          const btns = [...line.querySelectorAll(".btn")].map((b) => b.getBoundingClientRect());
          if (!last || !btns.length) continue;
          if (btns.some((b) => b.height < 28)) wrong.push(name + "'s buttons are cut short");
          const beside = btns.every((b) => Math.abs(b.top - f.top) <= 1 && Math.abs(b.bottom - f.bottom) <= 1);
          const under = btns.every((b) => b.top >= f.bottom && Math.abs(b.top - btns[0].top) <= 1);
          if (!beside && !under) wrong.push(name + "'s buttons are out of line");
          // Under it only where the line is too short, or something else is between them.
          if (under && btns.length === 1 && !line.querySelector(".set-toggle") && f.width + btns[0].width + 16 < line.getBoundingClientRect().width) wrong.push(name + "'s button is under it");
        }
        return { lines: fields.length, wrong };
      })()`);
      lines += at.lines;
      wrong.push(...at.wrong.map((w) => `${tab} ${choose}: ${w}`));
      await shoot(`${tab.replace("/", "-")}${choose ? `-${choose.replace(/\W+/g, "")}` : ""}-${width}`);
    }
    await raw("Emulation.setTouchEmulationEnabled", { enabled: false });
    await raw("Emulation.setEmulatedMedia", { features: [] });
    expect(wrong).toEqual([]);
    expect(lines).toBeGreaterThan(20);
  }, 120_000);

  it.runIf(SHOTS)("draws every tab of Settings", async () => {
    for (const width of [1280, 1512, 1920])
      for (const tab of SETTINGS)
        for (const theme of ["dark", "light"]) {
          if (theme === "light" && tab !== "general") continue;
          await settings(width, tab, `&theme=${theme}`);
          await shoot(`settings-${tab.replace("/", "-")}-${width}-${theme}`);
        }
  }, 300_000);

  it.runIf(SHOTS)("draws each page, its pane shut and open", async () => {
    const said: string[] = [];
    for (const width of [1280, 1512, 1920])
      for (const theme of ["dark", "light"])
        for (const p of PAGES) {
          if (theme === "light" && !["secrets", "projects"].includes(p.name)) continue;
          await open(width, p.route, `&theme=${theme}`);
          const shut = await boxes();
          await shoot(`${p.name}-${width}-shut-${theme}`);
          const at = JSON.stringify(shut, (_, v: unknown) => (typeof v === "number" ? Math.round(v) : v));
          said.push(`${p.name} ${width} shut ${at}`);
          if (!p.opens) continue;
          await value(`(${p.opens(2)}.click(), true)`);
          await still();
          await shoot(`${p.name}-${width}-open-${theme}`);
          said.push(`${p.name} ${width} open ${JSON.stringify(await boxes(), (_, v: unknown) => (typeof v === "number" ? Math.round(v) : v))}`);
        }
    for (const rows of ["one", "none"])
      for (const p of PAGES) {
        await open(1512, p.route, `&rows=${rows}`);
        await shoot(`${p.name}-1512-${rows}-dark`);
      }
    for (const theme of ["dark", "light"]) {
      await open(1512, "/secrets", `&theme=${theme}`, 700);
      await press(row(3));
      await still();
      await shoot(`secrets-1512-short-${theme}`);
      await open(1512, "/projects", `&theme=${theme}`, 420);
      await value(`(scrollTo(0, 60), true)`);
      await still();
      await shoot(`projects-1512-scrolled-${theme}`);
    }
    writeFileSync(join(SHOTS!, "boxes.txt"), said.join("\n"));
  }, 600_000);
});
