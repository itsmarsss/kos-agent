import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { Plugin } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";
import { FREE_FRAMES, pageTime } from "./chrometime.js";

/**
 * Where the dashboard's own frame puts things, read from the page in a real
 * Chrome: the whole app as main.tsx draws it, its reads answered from
 * phonetaps.fixture.json (a read can be held, to see what waits for it, or
 * changed, to give a page something to show).
 *
 * - What is docked at a window's foot (a rail's foot row, the sidebar's
 *   status, a composer, Files' Trash) ends one foot inset over the window's
 *   edge, the same room as over it in its row, and a home indicator's
 *   inset adds nothing to that (--safe-bottom is 0: the owner's call).
 * - Settings holds its place while it is read: the bar, the rail and the
 *   pane's strip and cards are where the read page has them.
 * - The Overview's Failed card: its rows, its strip and its foot share the
 *   card's edges, the row's action under the head's link, the trail's gap
 *   between how long and what to do.
 * - Usage draws its series in the Overview's spend card's colours.
 * - A phone: the app, the menu and its dim reach the window's foot, the menu
 *   stops dead at open and at shut under a finger, and no page pans
 *   sideways. Chrome cannot be an installed app (its display mode is not
 *   emulated), so what an installed app is given is read from the sheet's
 *   own cascade.
 * - An installed app (said to the page as iOS says it, navigator.standalone)
 *   takes its left edge from the system: a touch that starts there is
 *   prevented, on a pushed page too, and still opens the menu, pulls the
 *   pushed page back, taps a row and scrolls the page; a long press there
 *   leaves its menu open.
 *
 * Nothing here leans on hover: every figure is read from boxes, with the
 * pointer wherever the last test left it. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 20_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** How often a wait looks whether it is over. */
const LOOK_MS = 10;

/** The fixture's day, noon in UTC (phonetaps.chrome.test.ts). */
const OPENED = "2026-12-16T12:00:00Z";

/**
 * The reads a test changes: the commit KOS runs (the sidebar's last line),
 * three failures and a strip of runs for the Overview, and five models, so
 * the spend card and Usage both fold a tail into Other.
 */
const PATCHES = `(() => {
  const now = Date.now();
  const model = (name, calls, cost) => ({ provider: "custom", model: name, inputTokens: calls * 6000, outputTokens: calls * 600, cacheReadTokens: 0, cacheCreationTokens: 0, reportedCostUSD: cost, reportedCalls: calls, calls, unpricedCalls: 0, cost });
  const models = [model("atlas-large", 300, 9), model("swift-mini", 200, 2), model("comet-pro", 120, 1), model("breeze-small", 60, 0.5), model("local-8b", 30, 0.2)];
  const failing = [
    { key: "cron:7", label: "Morning brief", streak: 2, error: "It was written to post with notify, and posted nothing.", since: now - 32 * 3600e3, lastAt: now - 3600e3, fixing: { conversationId: "primary:owner", activity: "idle" } },
    { key: "cron:8", label: "Invoice check", streak: 5, error: "The model was busy.", since: now - 3 * 86400e3, lastAt: now - 7200e3 },
    { key: "cron:9", label: "A schedule with a very long name that runs past the end of its row", streak: 1, error: "The page it reads did not answer in time, twice in a row.", since: now - 2400e3, lastAt: now - 2400e3 },
  ];
  const runs = Array.from({ length: 60 }, (_, i) => ({ id: 100 - i, kind: "chat", status: i % 9 === 4 ? "error" : "ok", error: i % 9 === 4 ? "The model was busy." : null, startedAt: now - i * 1500e3 }));
  window.PATCH = {
    "/api/status": (s) => ({ ...s, version: { sha: "2e6884f7aa11bb22cc33dd44ee55ff6677889900", short: "2e6884f", date: "2026-12-16T09:00:00Z", branch: "main" } }),
    "/api/update": () => ({ version: { sha: "2e6884f7aa11bb22cc33dd44ee55ff6677889900", short: "2e6884f", date: "2026-12-16T09:00:00Z", branch: "main" }, installed: false, running: false, status: null, config: { enabled: true, hour: 4 }, requested: null, available: null }),
    "/api/home": (h) => ({ ...h, health: { ok: false, failing, recent: { total: 100, errors: 7, rate: 0.07 } }, runs, spend: { ...h.spend, models } }),
    "/api/spend": (s) => ({ ...s, models, byModelDay: s.dates.flatMap((day, d) => models.map((m, i) => ({ provider: m.provider, model: m.model, day, inputTokens: 1000, outputTokens: 100, calls: 3, unpricedCalls: 0, cost: (i + 1) * 0.1 + (d % 3) * 0.05 }))) }),
  };
})();`;

/** The dashboard as main.tsx draws it. A read whose path `window.HOLD` matches waits until it no longer does; one `window.PATCH` names is changed by it. */
const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax } from "motion/react";
import { App } from "./App.js";
import { isIosApp } from "./pwa.js";
import { takeEdges } from "./touch.js";
import kitCss from "@kos/kit/kit.css";
import barsCss from "@kos/kit/scrollbars.css";
import appCss from "./styles.css";
import touchCss from "./touch.css";
const style = document.createElement("style");
style.textContent = kitCss + barsCss + appCss + touchCss;
document.head.append(style);
const theme = new URLSearchParams(location.search).get("theme") ?? "light";
try { localStorage.setItem("kos.theme", theme); } catch {}
document.documentElement.dataset.theme = theme;
const answers = window.ANSWERS;
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
window.HOLD = null;
window.POSTED = [];
window.fetch = async (input, init) => {
  if (init && init.method === "POST") window.POSTED.push([new URL(String(input), location.href).pathname, JSON.parse(init.body || "{}")]);
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  while (window.HOLD && new RegExp(window.HOLD).test(url.pathname)) await new Promise((r) => setTimeout(r, 30));
  const key = url.pathname + url.search;
  // A read of a path the fixture does not hold is answered as the host answers one it does not serve: 404, which each reader handles; never an empty 200 a page would take for its data.
  const known = key in answers || url.pathname in byPath;
  if (!known && (init?.method ?? "GET") === "GET" && !(input instanceof Request && input.method !== "GET")) return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
  let body = key in answers ? answers[key] : url.pathname in byPath ? byPath[url.pathname] : {};
  if (window.PATCH[url.pathname]) body = window.PATCH[url.pathname](body);
  if (url.pathname === "/api/status") body = { ...body, drawn: theme };
  if (url.pathname === "/api/settings/theme") body = { theme };
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
// As main.tsx does.
if (isIosApp()) takeEdges();
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(App)));
`;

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

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Helpers every read in the page shares: a box by selector (the last drawn match), and the foot inset the stylesheet declares. */
const PAGE = `
window.boxOf = (sel) => { const e = [...document.querySelectorAll(sel)].filter((x) => x.getBoundingClientRect().height > 0).at(-1); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
window.footInset = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--foot-inset"));
// An installed app, as iOS says it; and each touch's start, kept as the window first hears it, so whether the page prevented it is read once it has been through the page (a pushed page stops it going back up).
if (new URLSearchParams(location.search).has("installed")) Object.defineProperty(navigator, "standalone", { value: true });
window.TOUCHES = [];
window.starts = () => window.TOUCHES.map((t) => ({ x: t.x, prevented: t.e.defaultPrevented }));
addEventListener("touchstart", (e) => window.TOUCHES.push({ x: e.touches[0].clientX, e }), { capture: true, passive: true });
// How the last touch ended, in this document: a swipe the browser kept for itself ends in a cancel, or in another page.
window.ended = null;
for (const type of ["touchend", "touchcancel"]) addEventListener(type, () => (window.ended = type), { capture: true, passive: true });
`;

const DESK = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
/** An iPad upright, or a large phone on its side: the sidebar beside the page, and a home indicator. */
const WIDE = { width: 1024, height: 768 };
/** The first card of a Settings tab's pane, where it is drawn. */
const FIRST_CARD = `(() => { const r = document.querySelector(".set-pane .settings-card").getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`;
/** A home indicator's inset, as an iPhone's. */
const SAFE = 34;

describe.skipIf(!CHROME)("the dashboard's frame, in a real Chrome", () => {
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
  /** `ms` of the page's own time gone by, and the page at rest after it. */
  const pass = (ms: number): Promise<void> => value(`window.__pass(${ms})`);
  const until = async (expression: string, what: string): Promise<void> => {
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(expression).catch(() => false)); await pause(LOOK_MS)) if (Date.now() >= end) throw new Error(`${what} did not happen`);
  };
  /** The window: a desk's or a phone's (a finger, no hover), with the home indicator's inset or none. */
  const frame = async (size: { width: number; height: number }, safe = 0): Promise<void> => {
    const phone = size.width < 700;
    await raw("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: phone });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: phone, maxTouchPoints: 5 });
    await raw("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: safe } });
    await raw("Emulation.setEmulatedMedia", { features: phone ? [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] : [] });
  };
  /** A page of the dashboard, drawn: its reads in and its boxes still. */
  const open = async (route: string, ready: string, theme = "light", installed = false): Promise<void> => {
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}&theme=${theme}${installed ? "&installed" : ""}#${route}` });
    await until(`typeof window.boxOf === "function" && !!document.querySelector(${JSON.stringify(ready)})`, `${route} drawn`);
    let last = "";
    for (const end = Date.now() + BOUND_MS; Date.now() < end; await pass(150)) {
      const now = await value<string>(`JSON.stringify([document.querySelectorAll("*").length, boxOf(${JSON.stringify(ready)})])`);
      if (now === last) return;
      last = now;
    }
  };
  const box = (sel: string): Promise<Box | null> => value<Box | null>(`boxOf(${JSON.stringify(sel)})`);
  const touch = (type: string, x: number, y: number): Promise<Record<string, unknown>> => raw("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" || type === "touchCancel" ? [] : [{ x, y }] });
  /** A finger from `x0` across to `x1` at `y`, `fall` px down as it goes, the menu read at the end of the move, still held, and again once it has let go and settled. */
  const drag = async (x0: number, x1: number, end: "touchEnd" | "touchCancel" = "touchEnd", y = 420, fall = 0): Promise<{ held: MenuAt; after: MenuAt }> => {
    await touch("touchStart", x0, y);
    for (let i = 1; i <= 12; i++) {
      await touch("touchMove", x0 + ((x1 - x0) * i) / 12, y + (fall * i) / 12);
      await pause(16);
    }
    const held = await value<MenuAt>(MENU);
    await touch(end, x1, y + fall);
    // The browser's own Back, were the swipe its own, is no timer of the page's: it has this long to leave.
    await pause(150);
    await pass(500);
    return { held, after: await value<MenuAt>(MENU) };
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", jsx: "automatic", loader: { ".css": "text", ".svg": "text", ".woff2": "empty", ".woff": "empty", ".ttf": "empty" }, define: { "process.env.NODE_ENV": '"production"' }, plugins: [rawText] })).outputFiles[0]!.text;
    const answers = readFileSync(join(here, "phonetaps.fixture.json"), "utf8");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script>window.ANSWERS = ${answers};${PATCHES}${PAGE}</script></head><body><div id="root" data-phone=""></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-shellgeometry-chrome-", args: ["--window-size=1280,900", "--hide-scrollbars", ...FREE_FRAMES] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Page.enable");
    await raw("Page.addScriptToEvaluateOnNewDocument", { source: pageTime({ at: OPENED }) });
    await raw("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
  }, 90_000);

  afterAll(async () => {
    ws?.close();
    host?.close();
    await chrome?.close();
  });

  /**
   * A foot: the page it is on, its last control, the row that holds it, and
   * what it is docked in when that is not the window. `over` is the room
   * over the control in its row, when the row is the control's alone.
   */
  const FEET: Array<{ what: string; route: string; last: string; row?: string; dock?: string; phone?: "menu" | false }> = [
    { what: "the chats rail's foot row", route: "/chats", last: ".chats-foot-btn", row: ".chats-foot" },
    { what: "the sidebar's status", route: "/chats", last: ".side-foot > :last-child", dock: ".side", phone: "menu" },
    { what: "a chat's composer", route: "/chats/primary%3Aowner", last: ".composer-box", row: ".chats-composer" },
    // A project's chat: its composer, or under it at a phone's width the strip of what the project made, folded to its one row.
    { what: "a project chat's last row", route: "/project/bakery/project%3Abakery", last: ".chats-view .composer-box, .chats-view .artifact-strip > .drawer-row, .chats-view .artifact-strip .collapse-body" },
    { what: "Files' Trash", route: "/files", last: ".finder-side-foot .finder-side-item", phone: false },
  ];
  for (const [name, size, safe] of [["a desk", DESK, 0], ["a phone", PHONE, 0], ["a phone with a home indicator", PHONE, SAFE], ["a wide window with a home indicator", WIDE, 20]] as const) {
    for (const foot of FEET) {
      if (size === PHONE && foot.phone === false) continue;
      it(`${foot.what} on ${name}: one foot inset over the window's edge${safe ? ", the home indicator's inset not added" : ""}`, async () => {
        await frame(size, safe);
        await open(foot.route, foot.last);
        if (size === PHONE && foot.phone === "menu") {
          await value(`(document.querySelector('[aria-controls="side-drawer"]').click(), true)`);
          await until(`document.querySelector(".side").classList.contains("is-open") && Math.abs(boxOf(".side").x) < 0.5`, "the menu out");
        }
        const inset = await value<number>("footInset()");
        expect(inset).toBeGreaterThan(0);
        const last = (await box(foot.last))!;
        const dock = foot.dock ? (await box(foot.dock))! : { x: 0, y: 0, w: size.width, h: size.height };
        // What it is docked in reaches the window's foot.
        expect(dock.y + dock.h).toBeCloseTo(size.height, 0);
        expect(dock.y + dock.h - (last.y + last.h), "under the last control").toBeCloseTo(inset, 0);
        if (foot.row) {
          // The same room over it, inside its row's own edge (a hairline, when it draws one).
          const over = await value<number>(`(() => { const row = [...document.querySelectorAll(${JSON.stringify(foot.row)})].filter((x) => x.getBoundingClientRect().height > 0).at(-1); const top = row.getBoundingClientRect().top + parseFloat(getComputedStyle(row).borderTopWidth); return boxOf(${JSON.stringify(foot.last)}).y - top; })()`);
          expect(over, "over the last control").toBeCloseTo(inset, 0);
        }
      }, 60_000);
    }
  }

  for (const [name, size] of [["a desk", DESK], ["a phone", PHONE]] as const) {
    it(`Settings on ${name} holds its place while it is read: the bar, the rail and the pane's strip where the read page has them`, async () => {
      await frame(size);
      await open("/chats", ".chats-foot-btn");
      // Every read of Settings waits: the page is drawn with none of them in.
      await value(`(window.HOLD = "^/api/(settings|secrets|connections|devices)", location.hash = "#/settings/models", true)`);
      await until(`!!document.querySelector('.set-pane [role="status"][aria-label="Loading"]')`, "the pane's skeleton");
      await pass(300);
      const waiting = { bar: await box(".page-bar"), side: await box(".set-side"), strip: await box(".set-pane > .status-strip"), card: await value<Box>(FIRST_CARD), title: await value<string>(`document.querySelector(".page-bar").textContent`) };
      // Nothing that waits is in the rail's column or over the whole window: it is the pane's.
      expect(await value<boolean>(`[...document.querySelectorAll(".skeleton")].every((s) => !!s.closest(".set-pane"))`)).toBe(true);
      // Where the first card is on each frame from the one the read page is first drawn in.
      await value(`(window.__way = [], (function frame() { const card = document.querySelector(".set-pane .settings-card:not([aria-hidden], [role])"); if (card && !document.querySelector('.set-pane [role="status"][aria-label="Loading"]')) window.__way.push(card.getBoundingClientRect().top); if (window.__way.length < 90) requestAnimationFrame(frame); })(), true)`);
      await value(`(window.HOLD = null, true)`);
      await until(`!document.querySelector('.set-pane [role="status"][aria-label="Loading"]') && !!document.querySelector(".set-pane .status-strip")`, "the settings read");
      await pass(900);
      const read = { bar: await box(".page-bar"), side: await box(".set-side"), strip: await box(".set-pane > .status-strip"), card: await value<Box>(FIRST_CARD), title: await value<string>(`document.querySelector(".page-bar").textContent`) };
      expect(waiting.title).toBe(read.title);
      for (const part of ["bar", "side", "strip"] as const) {
        // A phone draws neither the rail beside the pane nor the strip of facts over it.
        if (size === PHONE && (part === "side" || part === "strip")) continue;
        for (const k of ["x", "y", "w", "h"] as const) expect(waiting[part]![k], `${part} ${k}`).toBeCloseTo(read[part]![k], 0);
      }
      // The first card starts where the read one does, as wide; how tall is its rows'.
      for (const k of ["x", "w"] as const) expect(waiting.card![k], `card ${k}`).toBeCloseTo(read.card![k], 0);
      if (size !== PHONE) {
        expect(waiting.card!.y, "card y").toBeCloseTo(read.card!.y, 0);
        return;
      }
      // A phone keeps of the strip only a fact that waits on the owner, known once read (here, no provider key). It never
      // moves the cards at once. Read for the first time, it opens to its height from where the first card waited: the card
      // is first drawn where it waited, and is seen on its way down before it rests under the strip.
      const kept = (await box(".set-pane .status-kept"))!;
      expect(kept.h).toBeGreaterThan(20);
      expect(kept.y).toBeCloseTo(waiting.card!.y, 0);
      expect(read.card!.y).toBeCloseTo(kept.y + kept.h, 0);
      const way = await value<number[]>("window.__way");
      expect(way[0], "the card's first frame").toBeLessThan(waiting.card!.y + 8);
      expect(way.filter((y) => y > waiting.card!.y + 2 && y < read.card!.y - 2).length, "frames on the way").toBeGreaterThanOrEqual(2);
      // Opened again, the page is drawn from what it kept: the strip is there with the first frame, before KOS answers, and nothing moves when it does.
      await value(`(location.hash = "#/chats", true)`);
      await until(`!document.querySelector(".set-pane")`, "Settings left");
      await value(`(window.HOLD = "^/api/(settings|secrets|connections|devices)", location.hash = "#/settings/models", true)`);
      await until(`!!document.querySelector(".set-pane .settings-card")`, "the kept page");
      // The strip is in the page as it is first drawn; where things rest is read once the page's own arrival is over, the reads still held.
      // Its whole height in that same first look: a strip opening from nothing on a second visit would be caught here.
      const drawn = await value<{ kept: number; loading: boolean }>(`({ kept: document.querySelector(".set-pane .status-kept")?.offsetHeight ?? 0, loading: !!document.querySelector('.set-pane [role="status"][aria-label="Loading"]') })`);
      expect(drawn.loading).toBe(false);
      expect(drawn.kept, "the kept strip, in the first frame").toBeCloseTo(kept.h, 0);
      await pass(600);
      const first = await value<{ kept: number; card: number }>(`({ kept: document.querySelector(".set-pane .status-kept")?.getBoundingClientRect().height ?? 0, card: ${FIRST_CARD}.y })`);
      expect(first.kept, "the kept strip, before the read").toBeCloseTo(kept.h, 0);
      expect(first.card).toBeCloseTo(read.card!.y, 0);
      await value(`(window.HOLD = null, true)`);
      await pass(600);
      expect((await value<Box>(FIRST_CARD)).y, "card y, once read again").toBeCloseTo(read.card!.y, 0);
    }, 60_000);

    it(`Settings on ${name}: a tab's own late reads hold their place too (Devices, Connections' accounts, System's version)`, async () => {
      await frame(size);
      // From another page, so Settings reads its devices as the tab opens: once the page has them the tab draws them at once, with nothing to wait for.
      await open("/chats", ".chats-foot-btn");
      for (const [tab, hold, waitingSel, readSel] of [
        // A phone draws no strip where nothing waits on the owner (no device is behind): its first card is what holds its place.
        size === PHONE
          ? ["devices", "^/api/devices", ".set-pane .settings-card[aria-hidden]", ".set-pane .settings-card:not([role]):not([aria-hidden])"]
          : ["devices", "^/api/devices", '.set-pane > .status-strip[role="status"]', ".set-pane > .status-strip:not([role])"],
        ["connections", "^/api/connections", '.set-pane .settings-card[role="status"]', ".set-pane .settings-card:not([role]):not([aria-hidden])"],
      ] as const) {
        await value(`(window.HOLD = ${JSON.stringify(hold)}, location.hash = "#/settings/${tab}", true)`);
        await until(`!!document.querySelector(${JSON.stringify(waitingSel)})`, `${tab}'s skeleton`);
        await pass(300);
        const waiting = await value<Box>(`(() => { const r = document.querySelector(${JSON.stringify(waitingSel)}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
        await value(`(window.HOLD = null, true)`);
        await until(`!document.querySelector('.set-pane [role="status"][aria-label="Loading"]') && !!document.querySelector(${JSON.stringify(readSel)})`, `${tab} read`);
        await pass(300);
        const read = await value<Box>(`(() => { const r = document.querySelector(${JSON.stringify(readSel)}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
        for (const k of ["x", "y", "w"] as const) expect(waiting[k], `${tab} ${k}`).toBeCloseTo(read[k], 0);
        // A strip is the same tiles: as tall too.
        if (tab === "devices" && size !== PHONE) expect(waiting.h).toBeCloseTo(read.h, 0);
      }
      // System: the Version card keeps its frame, so the Restart card under it does not move as it is read.
      const restartTop = `(() => { const c = [...document.querySelectorAll(".set-pane .settings-card")].find((x) => x.querySelector(".settings-card-title")?.textContent === "Restart"); return c ? c.getBoundingClientRect().top + document.querySelector(".set-pane-scroll").scrollTop + scrollY : null; })()`;
      await value(`(window.HOLD = "^/api/update", location.hash = "#/settings/system", true)`);
      await until(`${restartTop} !== null && !!document.querySelector(".set-pane .settings-card > .setting-row[aria-hidden]")`, "System waiting on its version");
      await pass(300);
      const waiting = await value<number>(restartTop);
      await value(`(window.HOLD = null, true)`);
      await until(`!document.querySelector(".set-pane .settings-card > .setting-row[aria-hidden]")`, "the version read");
      await pass(300);
      expect(await value<number>(restartTop)).toBeCloseTo(waiting, 0);
    }, 60_000);
  }

  for (const [name, size] of [["a desk", DESK], ["a phone", PHONE]] as const) {
    it(`the Overview's Failed card on ${name}: rows, strip and foot on the card's edges, the action under the head's link, the trail's gap before it`, async () => {
      await frame(size);
      await open("/home", ".panel .list-rows--bare > .list-row .list-row-action");
      const m = await value<{ inner: [number, number]; link: number; rows: Array<{ words: number; action: number; gap: number; trail: number; line: [number, number] | null; acts: number }>; ticks: [number, number]; foot: [number, number]; footWords: string }>(`(() => {
        const panel = document.querySelector(".panel .list-rows--bare").closest(".panel");
        panel.scrollIntoView({ block: "center" });
        const cs = getComputedStyle(panel), p = panel.getBoundingClientRect();
        const ends = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.right]; };
        const rows = [...panel.querySelectorAll(".list-rows--bare > .list-row")].map((row) => {
          const trail = row.querySelector(".list-row-trail"), end = row.querySelector(".list-row-end"), action = row.querySelector(".list-row-action"), acts = row.querySelector(".list-row-acts");
          const line = getComputedStyle(row, "::after");
          const r = row.getBoundingClientRect();
          return { words: row.querySelector(".list-row-title").getBoundingClientRect().left, action: action.getBoundingClientRect().right, gap: action.getBoundingClientRect().left - end.getBoundingClientRect().right, trail: parseFloat(getComputedStyle(trail).columnGap), line: line.content === "none" ? null : [r.left + parseFloat(line.left), r.right - parseFloat(line.right)], acts: acts && getComputedStyle(acts).display !== "none" && getComputedStyle(acts).visibility !== "hidden" ? acts.getBoundingClientRect().width : 0 };
        });
        const foot = panel.querySelector(".panel-foot"), footCs = getComputedStyle(foot), f = foot.getBoundingClientRect();
        return { inner: [p.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft), p.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight)], link: panel.querySelector(".panel-more").getBoundingClientRect().right, rows, ticks: ends(panel.querySelector(".chart-ticks")), foot: [f.left + parseFloat(footCs.paddingLeft), f.right - parseFloat(footCs.paddingRight)], footWords: foot.textContent };
      })()`);
      const [left, right] = m.inner;
      expect(m.link).toBeCloseTo(right, 0);
      expect(m.rows).toHaveLength(3);
      for (const row of m.rows) {
        expect(row.words, "a row's words").toBeCloseTo(left, 0);
        // A phone's row draws no button: what to do is in its long press menu (kit.css, a phone's rows).
        if (size === PHONE) expect(row.action, "a row's action, not drawn").toBe(0);
        else {
          expect(row.action, "a row's action").toBeCloseTo(right, 0);
          // How long, then the kit's gap, then what to do: never butted together.
          expect(row.trail).toBeGreaterThan(0);
          expect(row.gap).toBeCloseTo(row.trail, 0);
        }
        if (row.line) {
          expect(row.line[0]).toBeCloseTo(left, 0);
          expect(row.line[1]).toBeCloseTo(right, 0);
        }
      }
      // No finger, no column kept for a pointer's Dismiss.
      if (size === PHONE) expect(m.rows.every((r) => r.acts === 0)).toBe(true);
      // The strip is the card's width, its ticks packed from the start: a bad patch reads as one.
      expect(m.ticks[0]).toBeCloseTo(left, 0);
      expect(m.ticks[1]).toBeCloseTo(right, 0);
      const strip = `document.querySelector(".panel .list-rows--bare").closest(".panel")`;
      expect(await value<number>(`${strip}.querySelector(".chart-tick").getBoundingClientRect().left`)).toBeCloseTo(left, 0);
      expect(await value<string>(`getComputedStyle(${strip}.querySelector(".chart-ticks")).justifyContent`)).toBe("normal");
      // Under a finger the foot's Runs is a finger's box.
      if (size === PHONE) {
        const runs = await value<{ w: number; h: number }>(`(() => { const r = ${strip}.querySelector(".panel-foot .link").getBoundingClientRect(); return { w: r.width, h: r.height }; })()`);
        expect(runs.w).toBeGreaterThanOrEqual(44);
        expect(runs.h).toBeGreaterThanOrEqual(43.5);
      }
      expect(m.foot[0]).toBeCloseTo(left, 0);
      expect(m.foot[1]).toBeCloseTo(right, 0);
      expect(m.footWords).toMatch(/^7 of last 100 runs failed( · \d+ of \d+ steps, 24h)? · Runs$/);
    }, 60_000);
  }

  it("a finger dismisses a failure from the card: a long press on its row opens the row's menu, Dismiss in it", async () => {
    await frame(PHONE);
    await open("/home", ".panel .list-rows--bare > .list-row .list-row-action");
    const at = await value<{ x: number; y: number }>(`(() => { const row = document.querySelectorAll(".panel .list-rows--bare > .list-row")[1]; row.scrollIntoView({ block: "center" }); const r = row.querySelector(".list-row-title").getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
    // No control for it is drawn on the row: a phone's row keeps no column of icons.
    expect(await value<number>(`[...document.querySelectorAll(".panel .list-row-acts")].filter((e) => getComputedStyle(e).display !== "none").length`)).toBe(0);
    await touch("touchStart", at.x, at.y);
    await until(`!!document.querySelector('[role="menu"]')`, "the row's menu");
    await touch("touchEnd", at.x, at.y);
    await pass(200);
    // Still open once the finger lifts, the page where it was, and its rows a finger's height.
    const menu = await value<{ rows: string[]; least: number; hash: string }>(`({ rows: [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((e) => e.textContent), least: Math.min(...[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((e) => e.getBoundingClientRect().height)), hash: location.hash })`);
    expect(menu.rows).toEqual(["Open", "Put KOS on it", "Dismiss"]);
    expect(menu.least).toBeGreaterThanOrEqual(44);
    expect(menu.hash).toBe("#/home");
    const dismiss = await value<{ x: number; y: number }>(`(() => { const r = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((e) => e.textContent === "Dismiss").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await touch("touchStart", dismiss.x, dismiss.y);
    await touch("touchEnd", dismiss.x, dismiss.y);
    await until(`window.POSTED.some(([path, body]) => path === "/api/health/dismiss" && body.key === "cron:8")`, "the failure dismissed");
    await until(`!document.querySelector('[role="menu"]')`, "the menu shut");
  }, 60_000);

  for (const theme of ["light", "dark"] as const) {
    it(`Usage draws its series in the Overview's spend card's colours, ${theme}: the same tokens, in the same order, Other last`, async () => {
      await frame(DESK);
      await open("/home", ".chart-share .chart-dot", theme);
      const home = await value<{ series: string[]; lead: string; tokens: string[] }>(`(() => { const root = getComputedStyle(document.documentElement); const probe = document.createElement("i"); document.body.append(probe); const tokens = ["--series-1", "--series-2", "--series-3", "--series-other"].map((t) => { probe.style.background = "var(" + t + ")"; return getComputedStyle(probe).backgroundColor; }); probe.remove(); return { series: [...document.querySelectorAll(".chart-share .chart-legend .chart-dot")].map((d) => getComputedStyle(d).backgroundColor), lead: getComputedStyle(document.querySelector(".panel-stat--lead")).color, tokens }; })()`);
      // Five models: three series, and the tail as Other.
      expect(home.series).toEqual(home.tokens);
      expect(home.lead).toBe(home.tokens[0]);
      await open("/usage", ".usage-chart svg .mark", theme);
      const usage = await value<{ swatches: string[]; marks: string[]; meters: string[]; lead: string }>(`(() => { const uniq = (a) => [...new Set(a)]; const paint = (e) => { const f = getComputedStyle(e).fill; return f; }; return { swatches: uniq([...document.querySelectorAll(".usage-swatch:not(.usage-swatch--none)")].map((s) => getComputedStyle(s).backgroundColor)), marks: uniq([...document.querySelectorAll(".usage-chart svg .mark")].map(paint)), meters: uniq([...document.querySelectorAll(".usage-meter > span")].map((s) => getComputedStyle(s).backgroundColor)), lead: getComputedStyle(document.querySelector(".usage-figures .stat--lead .stat-value")).color }; })()`);
      expect(usage.lead).toBe(home.tokens[0]);
      // Every colour Usage draws a series in is one of the card's, and all four are drawn.
      for (const drawn of [usage.swatches, usage.marks, usage.meters]) {
        expect(drawn.length).toBeGreaterThan(0);
        for (const c of drawn) expect(home.tokens, c).toContain(c);
      }
      expect([...usage.marks].sort()).toEqual([...home.tokens].sort());
    }, 60_000);
  }

  it("the window's height is the dynamic viewport in a tab, and an installed app's large one wins the cascade over it", async () => {
    await frame({ width: 375, height: 812 });
    await open("/chats", ".chats-foot-btn");
    // As computed here, in a tab.
    expect(await value<string>(`getComputedStyle(document.documentElement).getPropertyValue("--window-h").trim()`)).toBe("100dvh");
    // Chrome cannot be told it is an installed app, so the cascade is walked as the browser walks it with that one
    // query taken as true: every rule that declares the token, in the sheet's order, the last of equal weight kept.
    // A rule for the installed app set before the tokens' own block is there and loses, and reads here as the tab's.
    const installed = await value<{ selectors: string[]; last: string }>(`(() => {
      const found = [];
      const walk = (rules) => { for (const r of rules) {
        if (r instanceof CSSMediaRule) { if (/display-mode:\\s*standalone/.test(r.conditionText) || matchMedia(r.conditionText).matches) walk(r.cssRules); }
        else if (r instanceof CSSSupportsRule) { if (CSS.supports(r.conditionText)) walk(r.cssRules); }
        else if (r instanceof CSSStyleRule && [...r.style].includes("--window-h")) found.push([r.selectorText, r.style.getPropertyValue("--window-h").trim()]);
        else if (r.cssRules && !(r instanceof CSSStyleRule)) walk(r.cssRules);
      } };
      for (const sheet of document.styleSheets) walk(sheet.cssRules);
      return { selectors: [...new Set(found.map((f) => f[0]))], last: found.at(-1)?.[1] ?? "" };
    })()`);
    // One selector declares it everywhere, so the order alone decides.
    expect(installed.selectors).toEqual([":root"]);
    expect(installed.last).toBe("100lvh");
  }, 60_000);

  it("a phone's sheet ends above the keyboard on screen: its foot over what the keyboard covers, not under it", async () => {
    await frame(PHONE, SAFE);
    await open("/schedule/kos.backup", ".drawer-backdrop .drawer");
    const at = `(() => { const b = document.querySelector(".drawer-backdrop").getBoundingClientRect(), d = document.querySelector(".drawer-backdrop .drawer").getBoundingClientRect(); return { hold: b.bottom, sheet: d.bottom, top: d.top }; })()`;
    const rest = await value<{ hold: number; sheet: number; top: number }>(at);
    expect(rest.hold).toBeCloseTo(PHONE.height, 0);
    expect(rest.sheet).toBeCloseTo(PHONE.height, 0);
    // The keyboard up, as watchKeyboard says it (iOS shrinks only the visible viewport, which Chrome's window cannot).
    const keyboard = 300;
    await value(`(document.documentElement.style.setProperty("--kb-inset", "${keyboard}px"), true)`);
    await pass(300);
    const typing = await value<{ hold: number; sheet: number; top: number }>(at);
    expect(typing.hold).toBeCloseTo(PHONE.height - keyboard, 0);
    expect(typing.sheet).toBeLessThanOrEqual(PHONE.height - keyboard + 0.5);
    // Still on screen, under the status bar's strip.
    expect(typing.top).toBeGreaterThanOrEqual(0);
    await value(`(document.documentElement.style.removeProperty("--kb-inset"), true)`);
  }, 60_000);

  for (const [what, route, ready, page] of [["the Overview", "/home", ".panel", ".ops-page"], ["Settings", "/settings/general", ".set-pane .settings-card", ".ops-page"], ["Files", "/files/.", ".finder [data-row-id]", ".ops-page"]] as const) {
    it(`a phone's page ends 0.75rem under its last line, the home indicator's inset or none: ${what}`, async () => {
      await frame(PHONE, SAFE);
      await open(route, ready);
      // Long enough to scroll, whatever the fixture holds: the end is read with the page scrolled to it.
      await value(`(document.querySelector(${JSON.stringify(page)}).style.minHeight = "1400px", document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight, true)`);
      await pass(200);
      const end = await value<{ page: number; last: number; whole: number }>(`(() => { const el = document.querySelector(${JSON.stringify(page)}), p = el.getBoundingClientRect(), cs = getComputedStyle(el); const kids = [...el.querySelectorAll("*")].filter((e) => getComputedStyle(e).position !== "fixed").map((e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return r.height > 0 ? r.bottom + parseFloat(c.marginBottom) : 0; }); return { page: p.bottom, last: p.bottom - parseFloat(cs.paddingBottom), whole: Math.max(...kids) }; })()`);
      expect(end.page).toBeCloseTo(PHONE.height, 0);
      expect(PHONE.height - end.last, "the page's own end").toBeCloseTo(12, 0);
      // Nothing in it adds to that: no box's own deep foot under its last line.
      expect(end.whole).toBeLessThanOrEqual(end.last + 0.5);
    }, 60_000);
  }

  it("an installed app takes its left edge from the system: the touch is prevented, and still opens the menu, pulls a pushed page back, taps a row and scrolls", async () => {
    await frame(PHONE, SAFE);
    await open("/chats", ".chats-foot-btn", "light", true);
    const last = (): Promise<{ x: number; prevented: boolean }> => value(`starts().at(-1)`);

    // From the left edge across: the menu comes out with the finger, as in a tab.
    const out = await drag(5, 370);
    expect(await last()).toEqual({ x: 5, prevented: true });
    expect(out.held.left).toBe(0);
    expect(out.after).toMatchObject({ open: true, left: 0, held: "" });
    const back = await drag(250, -300);
    expect(back.after).toMatchObject({ open: false, held: "" });
    // Only the left edge: the right one, and the page's middle, stay the browser's.
    await drag(PHONE.width - 5, 200);
    expect(await last()).toEqual({ x: PHONE.width - 5, prevented: false });
    await drag(150, 160);
    expect(await last()).toEqual({ x: 150, prevented: false });

    // A tap that starts in the strip still presses what is under it: the browser sends no click for a prevented touch, so the page does.
    // At 20 px, where a row's own gutter has ended: nothing to press is drawn nearer the edge.
    const row = await value<{ y: number; hash: string }>(`(() => { for (let y = 120; y < innerHeight; y += 4) if (document.elementFromPoint(20, y)?.closest("[data-row-main], a[href]")) return { y: y + 8, hash: location.hash }; })()`);
    await touch("touchStart", 20, row.y);
    await touch("touchEnd", 20, row.y);
    expect(await last()).toEqual({ x: 20, prevented: true });
    await until(`location.hash !== ${JSON.stringify(row.hash)}`, "the row under the edge pressed");

    // A drag down from the strip scrolls the page by the finger's travel (the page's own, so with no glide after).
    await open("/home", ".panel", "light", true);
    expect(await value<number>(`document.scrollingElement.scrollHeight - innerHeight`)).toBeGreaterThan(300);
    await touch("touchStart", 5, 600);
    for (let i = 1; i <= 10; i++) {
      await touch("touchMove", 5, 600 - 30 * i);
      await pause(16);
    }
    await touch("touchEnd", 5, 300);
    expect(await last()).toEqual({ x: 5, prevented: true });
    expect(await value<number>(`document.scrollingElement.scrollTop`)).toBeCloseTo(300, 0);
  }, 60_000);

  it("an installed app's left edge on a pushed page: the touch is prevented though the page keeps it from going up, and the pull brings the list back", async () => {
    await frame(PHONE, SAFE);
    await open("/runs", '[data-row-id="13"] [data-row-main]', "light", true);
    await value(`(document.querySelector('[data-row-id="13"] [data-row-main]').click(), true)`);
    await until(`location.hash !== "#/runs"`, "the run's page pushed");
    await pass(700);
    const pushed = await value<string>(`location.hash`);
    // From inside the page's own gutter, where the pushed page hears it and keeps it from the menu.
    const pull = await drag(20, 370);
    expect(await value<{ x: number; prevented: boolean }>(`starts().at(-1)`)).toEqual({ x: 20, prevented: true });
    // The page's own pull, not the menu's: the list is back and the menu shut.
    await until(`location.hash !== ${JSON.stringify(pushed)}`, "the pushed page pulled back");
    expect(pull.after.open).toBe(false);
  }, 60_000);

  it("an installed app's left edge under a long press: the row's menu stays open as the finger lifts, and nothing in it is chosen", async () => {
    await frame(PHONE, SAFE);
    await open("/home", ".panel .list-rows--bare > .list-row .list-row-action", "light", true);
    const at = await value<{ x: number; y: number; left: number }>(`(() => { const row = document.querySelectorAll(".panel .list-rows--bare > .list-row")[1]; row.scrollIntoView({ block: "center" }); const r = row.getBoundingClientRect(); return { x: Math.max(r.left + 2, 20), y: r.top + r.height / 2, left: r.left }; })()`);
    // The row's left end is in the strip.
    expect(at.x).toBeLessThanOrEqual(24);
    const posted = await value<number>(`POSTED.length`);
    await touch("touchStart", at.x, at.y);
    await until(`!!document.querySelector('[role="menu"]')`, "the row's menu");
    expect(await value<{ x: number; prevented: boolean }>(`starts().at(-1)`)).toEqual({ x: at.x, prevented: true });
    await touch("touchEnd", at.x, at.y);
    await pass(300);
    expect(await value<string[]>(`[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((e) => e.textContent)`)).toEqual(["Open", "Put KOS on it", "Dismiss"]);
    expect(await value<string>(`location.hash`)).toBe("#/home");
    expect(await value<number>(`POSTED.length`)).toBe(posted);
  }, 60_000);

  it("a phone in a tab: a swipe across a list, a chat, the calendar's grid or a strip of chips is never the browser's Back; from the edge it opens the menu", async () => {
    await frame({ width: 375, height: 812 }, 0);
    // Each route, what says it is drawn, what is swiped where that is not the middle of the window, and whether it is pushed over its list.
    const PAGES: Array<{ route: string; ready: string; on?: string; pushed?: true }> = [
      { route: "/home", ready: ".panel" },
      { route: "/chats", ready: ".chats-foot-btn" },
      { route: "/chats/primary%3Aowner", ready: ".composer-box", pushed: true },
      { route: "/project/bakery", ready: ".project-ov-ask" },
      { route: "/inbox", ready: ".list-row" },
      { route: "/settings/general", ready: ".settings-card", pushed: true },
      { route: "/files", ready: ".finder .list-row" },
      { route: "/calendar?view=week", ready: ".cal-grid-scroll", on: ".cal-grid-scroll" },
      { route: "/inbox", ready: ".list-filter-bar .chips", on: ".list-filter-bar .chips" },
    ];
    for (const { route, ready, on, pushed } of PAGES) {
      // A page before it to go Back to.
      await open("/usage", ".page-bar");
      await open(route, ready);
      const page = await value<string>(`location.href`);
      const at = !on ? 420 : await value<number>(`(() => { const r = document.querySelector(${JSON.stringify(on)}).getBoundingClientRect(); return Math.round(r.top + Math.min(r.height, innerHeight - r.top) / 2); })()`);
      if (on) expect(await value<boolean>(`!!document.elementFromPoint(150, ${at})?.closest(${JSON.stringify(on)})`), `${on} under the finger`).toBe(true);
      // Across the middle both ways and on a slant, then in from the edge, where a page pushed over its list is pulled back instead (PagePush).
      for (const [x0, x1, fall] of [[150, 370, 0], [300, 10, 0], [150, 370, 60], ...(pushed ? [] : [[5, 370, 0]])] as Array<[number, number, number]>) {
        const swiped = await drag(x0, x1, "touchEnd", at, fall);
        const which = `${route}, ${x0} to ${x1}, ${fall} down`;
        expect(swiped.after.page, which).toBe(page);
        expect(swiped.after.ended, which).toBe("touchend");
        expect(swiped.after.open, which).toBe(x0 === 5);
      }
    }
  }, 120_000);

  for (const [name, safe] of [["in a tab", 0], ["with a home indicator", SAFE]] as const) {
    it(`a phone ${name}: the app, the menu and its dim reach the window's foot; the menu stops at open and at shut; nothing pans sideways`, async () => {
      const size = { width: 375, height: 812 };
      await frame(size, safe);
      await open("/chats", ".chats-foot-btn");
      const foot = async (): Promise<{ app: number; view: number; wide: number; left: number }> => value(`({ app: document.querySelector(".app").getBoundingClientRect().bottom, view: visualViewport.offsetTop + visualViewport.height, wide: document.scrollingElement.scrollWidth - innerWidth, left: document.scrollingElement.scrollLeft + visualViewport.pageLeft })`);
      const shut = await foot();
      expect(shut.app).toBeCloseTo(shut.view, 0);
      expect(shut.view).toBe(size.height);
      expect(shut.wide).toBe(0);

      // In from the edge, far past open: it follows the finger to open and stops dead there.
      const out = await drag(5, 370);
      expect(out.held.left).toBe(0);
      // The swipe was the page's to the end: the browser neither took the touch nor went Back with it.
      expect({ page: out.after.page, ended: out.after.ended }).toEqual({ page: out.held.page, ended: "touchend" });
      expect(out.after).toMatchObject({ open: true, left: 0, held: "" });
      for (const m of [out.held, out.after]) expect(m.pan).toBe(0);
      expect(out.after.sideFoot).toBeCloseTo(size.height, 0);
      expect(out.after.dimFoot).toBeCloseTo(size.height, 0);
      // Its last line: the foot inset over the menu's own foot, the home indicator's inset adding nothing under it.
      const last = (await box(".side-foot > :last-child"))!;
      expect(size.height - (last.y + last.h)).toBeCloseTo(await value<number>("footInset()"), 0);

      // Open, a finger going on to the right moves nothing: from the edge again, on the menu, on the dim.
      for (const [x0, x1] of [[5, 370], [120, 360], [310, 372]] as const) {
        const more = await drag(x0, x1);
        if (x0 === 310) {
          // A tap's worth of travel on the dim is not a tap: the menu is as it was, or shut by the dim's own press, never moved aside.
          expect([0, -more.after.width]).toContain(more.after.left);
          if (!more.after.open) await drag(5, 370);
          continue;
        }
        expect(more.held.left).toBe(0);
        expect(more.after).toMatchObject({ open: true, left: 0, held: "" });
        expect(more.after.pan).toBe(0);
      }

      // Back to the edge, far past shut: it stops at its own width off the edge.
      const back = await drag(250, -300);
      expect(back.held.left).toBe(-back.held.width);
      expect(back.after).toMatchObject({ open: false, held: "" });
      expect(back.after.pan).toBe(0);

      // A swipe the browser takes for itself (iOS's Back from the same edge) opens nothing and leaves nothing held.
      const taken = await drag(5, 300, "touchCancel");
      expect(taken.after).toMatchObject({ open: false, held: "" });
      // In a tab the edge is the browser's: no touch that started there was prevented.
      expect(await value<boolean>("starts().length > 0 && starts().every((s) => !s.prevented)")).toBe(true);

      // And the page itself, swiped across its middle either way, does not move.
      for (const [x0, x1] of [[150, 370], [300, 10]] as const) {
        const page = await drag(x0, x1);
        expect(page.held.pan).toBe(0);
        expect(page.after.pan).toBe(0);
        expect(page.after.open).toBe(false);
      }
      expect((await foot()).wide).toBe(0);
    }, 60_000);
  }
});

/** Where the menu is: its left edge, whether it is open, what a finger holds it at, its and its dim's foot, and how far the page has panned sideways. */
interface MenuAt {
  left: number;
  width: number;
  open: boolean;
  held: string;
  /** The address of the document it was read in, and how the last touch in it ended. */
  page: string;
  ended: string | null;
  sideFoot: number;
  dimFoot: number | null;
  pan: number;
}
const MENU = `(() => { const s = document.querySelector(".side"), r = s.getBoundingClientRect(), dim = document.querySelector(".side-backdrop"); return { left: Math.round(r.left), width: Math.round(r.width), open: s.classList.contains("is-open"), held: s.style.transform, page: location.href, ended: window.ended, sideFoot: r.bottom, dimFoot: dim ? dim.getBoundingClientRect().bottom : null, pan: document.scrollingElement.scrollLeft + visualViewport.pageLeft }; })()`;
