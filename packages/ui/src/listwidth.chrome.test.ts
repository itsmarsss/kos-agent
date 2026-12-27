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
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}${query}#${route}` });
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
  /** Every frame's reading of `expression` for the length of the move, after `act` runs in the page. */
  const during = <T>(act: string, expression: string): Promise<T[]> =>
    value(`new Promise((done) => { const out = []; const from = performance.now(); ${act}; const step = () => { out.push(${expression}); performance.now() - from < 400 ? requestAnimationFrame(step) : done(out); }; requestAnimationFrame(step); })`);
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
      const at = p.name === "projects" ? 4 : 6;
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
