import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { Plugin } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * Projects, a project's own page and the panel beside one of its chats, in
 * a real Chrome: the dashboard as main.tsx draws it, its reads answered from
 * phonetaps' made-up answers with a fuller project laid over them. At a
 * desk the cards are walked by the list's keys and open the kit's pane; a
 * project opens on its page, whose rows open what they name, and the
 * address follows; narrower, the pane is a sheet, then the page; on a phone
 * the panel is a sheet from the foot and Back shuts one layer at a time.
 * Every geometry is read off the page. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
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

/** The dashboard as main.tsx draws it, its reads answered from the fixture, what it sends kept in `window.posted`. */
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
document.documentElement.dataset.theme = "light";
const answers = window.ANSWERS;
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
window.posted = [];
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const key = url.pathname + url.search;
  if (init?.method && init.method !== "GET") window.posted.push(url.pathname + " " + String(init.body ?? ""));
  // A read of a path the fixture does not hold is answered as the host answers one it does not serve: 404, which each reader handles; never an empty 200 a page would take for its data.
  const known = key in answers || url.pathname in byPath;
  if (!known && (init?.method ?? "GET") === "GET" && !(input instanceof Request && input.method !== "GET")) return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
  const body = key in answers ? answers[key] : url.pathname in byPath ? byPath[url.pathname] : {};
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
startHistory(window);
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(App)));
`;

/** The fixture's clock, held still, so times read the same on every run. */
const CLOCK = `(() => {
  const start = Date.parse("2026-12-17T01:00:00Z") - performance.now();
  const Real = Date;
  class Pinned extends Real {
    constructor(...args) { if (args.length) super(...args); else super(start + performance.now()); }
    static now() { return start + performance.now(); }
  }
  globalThis.Date = Pinned;
})();`;

type Answers = Record<string, unknown>;
type Rec = Record<string, unknown>;

/** Phonetaps' answers with more projects, and Bakery's chats, schedules, a blob at work for it, tables and files. */
function answersOf(base: Answers): Answers {
  const at = 1797467887000;
  const day = 86_400_000;
  const kept = (base["/api/projects"] as Rec[]).filter((p) => p["slug"] !== "bakery");
  const bakery = { id: 2, name: "Bakery", slug: "bakery", type: "tracker", status: "active", description: "Orders, suppliers and the weekend menu.", colour: null, module: null, createdAt: at - 40 * day, lastTouchedAt: at - 120_000, tableCount: 2 };
  const school = { id: 4, name: "School", slug: "school", type: "notes", status: "dormant", description: null, colour: null, module: null, createdAt: at - 90 * day, lastTouchedAt: at - 9 * day, tableCount: 0 };
  const reno = { id: 3, name: "Home reno", slug: "home-reno", type: "budget", status: "active", description: "Quotes and the budget.", colour: "#e0a23c", module: null, createdAt: at - 20 * day, lastTouchedAt: at - 3_600_000, tableCount: 1 };
  const all = base["/api/conversations"] as Rec[];
  const own = all.find((c) => c["id"] === "project:bakery")!;
  const chat = (id: string, title: string, updatedAt: number, over: Rec = {}): Rec => ({ ...own, id, title, kind: "chat", projectSlug: "bakery", updatedAt, activity: "idle", ...over });
  const chats = [chat("bakery:supplier-emails", "Supplier emails", at - 3_600_000, { activity: "needs-you" }), chat("bakery:holiday-hours", "Holiday hours", at - 2 * day)];
  const asked = chat("bakery:price-watch", "Price watch", at - 5 * 3_600_000, { kind: "agent", role: "price-watch", blob: "price-watch" });
  const crons = base["/api/crons"] as Rec[];
  const job = (id: number, name: string, schedule: string, over: Rec = {}): Rec => ({ ...crons[0], id, name, schedule, type: "self_prompt", prompt: "Do it.", projectSlug: "bakery", enabled: true, nextRunAt: at + 2 * day, ...over });
  const jobs = [job(41, "Invoice check", "0 8 * * 2"), job(42, "Stock count", "0 7 * * 1", { enabled: false })];
  const file = (name: string, kind: string, size: number, modifiedAt: number): Rec => ({ name, path: `projects/bakery/${name}`, kind, size, modifiedAt });
  const detail = base["/api/projects/bakery/detail"] as Rec;
  const thread = base["/api/conversations/project%3Abakery/messages?last=200"] as Rec;
  const empty = (p: Rec): Rec => ({ project: p, tables: [], pages: [], crons: [], sites: [], sitesBase: null, migrations: [], activity: [], folder: `projects/${String(p["slug"])}`, agents: [], files: [], skills: [] });
  const out: Answers = {
    ...base,
    "/api/projects": [bakery, reno, school, ...kept],
    "/api/conversations": [...all, ...chats, asked],
    "/api/crons": [...crons, ...jobs],
    "/api/health/report": { ok: false, failing: [{ key: "cron:41", label: "Invoice check", streak: 2, error: "The supplier portal asked for a sign-in.", since: at, lastAt: at }], recent: { total: 0, errors: 0, rate: 0 } },
    "/api/projects/bakery/detail": { ...detail, project: bakery, files: [file("menus", "dir", 0, at - 3_600_000), file("README.md", "file", 1024, at - 14 * day), file("supplier-contacts.csv", "file", 4096, at - 18 * day)] },
    "/api/projects/school/detail": empty(school),
    "/api/projects/home-reno/detail": empty(reno),
  };
  // A chat that is in no list, as an old link names one: its thread reads empty.
  out["/api/conversations/gone/messages?last=200"] = { ...thread, id: "gone", events: [], messages: [], pending: [] };
  out["/api/context?conversationId=gone"] = base["/api/context?conversationId=project%3Abakery"];
  out["/api/undo/turns?conversationId=gone"] = base["/api/undo/turns?conversationId=project%3Abakery"];
  for (const c of chats) {
    const id = encodeURIComponent(String(c["id"]));
    out[`/api/conversations/${id}/messages?last=200`] = { ...thread, id: c["id"] };
    out[`/api/context?conversationId=${id}`] = base["/api/context?conversationId=project%3Abakery"];
    out[`/api/undo/turns?conversationId=${id}`] = base["/api/undo/turns?conversationId=project%3Abakery"];
  }
  return out;
}

/** Every control in sight: its own box, or the finger's box round it (::after), in px. */
const TAPS = `(() => {
  const small = [];
  for (const e of document.querySelectorAll('.ops-page button, .ops-page a[href], .drawer button, .project-panel button, .project-panel a[href]')) {
    if (e.closest('[aria-hidden="true"], [inert]') || e.disabled) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= innerHeight) continue;
    const at = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, (r.left + r.right) / 2)), (r.top + r.bottom) / 2);
    if (!at || !(e.contains(at) || at.contains(e))) continue;
    if (e.closest("p, .md")) continue;
    const a = getComputedStyle(e, "::after");
    const boxed = a.content !== "none" && a.position === "absolute";
    const w = Math.max(r.width, boxed ? parseFloat(a.width) : 0), h = Math.max(r.height, boxed ? parseFloat(a.height) : 0);
    if (w < 42.5 || h < 42.5) small.push((e.getAttribute("aria-label") || e.textContent || e.className).trim().slice(0, 30) + " " + Math.round(w) + "x" + Math.round(h));
  }
  return small;
})()`;

describe.skipIf(!CHROME)("Projects, a project's page and its panel, in a real Chrome", () => {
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
  const CODES: Record<string, number> = { Enter: 13, Escape: 27, " ": 32, j: 74, k: 75, e: 69 };
  const key = async (k: string): Promise<void> => {
    const code = k === " " ? "Space" : k.length === 1 ? `Key${k.toUpperCase()}` : k;
    const text = k === "Enter" ? "\r" : k.length === 1 ? k : undefined;
    await raw("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: CODES[k] ?? 0, ...(text ? { text } : {}) });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: CODES[k] ?? 0 });
    await pause(80);
  };
  const rect = (sel: string): Promise<{ top: number; bottom: number; left: number; right: number; width: number; height: number } | null> =>
    value(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; })()`);
  /** A window of this width at this address, under a pointer at a desk and a finger on a phone. */
  const open = async (width: number, height: number, route: string, ready: string): Promise<void> => {
    const phone = width < 640;
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: phone });
    await raw("Emulation.setTouchEmulationEnabled", phone ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
    await raw("Emulation.setEmulatedMedia", { features: phone ? [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] : [] });
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#${route}` });
    await until(ready, `${route} at ${width}`);
    await pause(250);
  };
  /** Nothing slides any more: a pushed page or a sheet is where it rests. */
  const settled = (what: string): Promise<void> => until(`!document.querySelector(".list-over.is-floating") && document.getAnimations().filter((a) => a.playState === "running" && a.effect?.target?.closest?.(".list-pane, .project-panel, .drawer")).length === 0`, what);
  const wide = (): Promise<{ scroll: number; window: number }> => value(`({ scroll: document.documentElement.scrollWidth, window: innerWidth })`);
  const rowOf = (id: string): string => `[...document.querySelectorAll("[data-row-id]")].find((r) => r.dataset.rowId === ${JSON.stringify(id)})`;
  const pressRow = (id: string): Promise<unknown> => value(`(${rowOf(id)}.querySelector("[data-row-main]").click(), true)`);
  const hash = (): Promise<string> => value<string>("location.hash");
  const OVERVIEW = `document.querySelectorAll(".project-ov .list-rows-section").length >= 3 && !!${rowOf("job:41")}`;
  // A desk draws cards, a phone tiles.
  const CARDS = `document.querySelectorAll(".project-card, .projects-page .list-row").length >= 3`;

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", jsx: "automatic", loader: { ".css": "text", ".svg": "text", ".woff2": "empty", ".woff": "empty", ".ttf": "empty" }, define: { "process.env.NODE_ENV": '"production"' }, plugins: [rawText] })).outputFiles[0]!.text;
    const answers = JSON.stringify(answersOf(JSON.parse(readFileSync(join(here, "phonetaps.fixture.json"), "utf8")) as Answers));
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script>${CLOCK}window.ANSWERS = ${answers};</script></head><body><div id="root" data-phone=""></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-project-chrome-", args: ["--hide-scrollbars"] });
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

  it("at a desk, walks the cards with the list's keys, opens a card's pane beside them with Space, and gives the focus back on Escape", async () => {
    await open(1280, 860, "/projects", CARDS);
    const cards = await value<{ id: string; left: number; right: number }[]>(`[...document.querySelectorAll(".project-card")].map((c) => ({ id: c.dataset.rowId, left: c.getBoundingClientRect().left, right: c.getBoundingClientRect().right }))`);
    // By name within a status, the active first, KOS's own last.
    expect(cards.map((c) => c.id)).toEqual(["bakery", "home-reno", "school", "maintenance"]);
    await key("j");
    await key("j");
    expect(await value<string>(`document.activeElement?.closest(".project-card")?.dataset.rowId ?? ""`)).toBe("home-reno");
    await key("k");
    await key(" ");
    await until(`!!document.querySelector(".list-pane--beside") && document.querySelector(".list-aside").offsetWidth === 400`, "the pane");
    const pane = (await rect(".list-pane--beside"))!;
    expect(Math.round(pane.width)).toBe(380);
    // Beside the cards, never over one.
    const after = await value<number[]>(`[...document.querySelectorAll(".project-card")].map((c) => c.getBoundingClientRect().right)`);
    for (const right of after) expect(right).toBeLessThanOrEqual(pane.left);
    expect(await value<string>(`document.querySelector(".list-pane .pane-title, .list-pane h2")?.textContent ?? ""`)).toBe("Bakery");
    expect(await value<string>(`document.querySelector(".project-card.is-open")?.dataset.rowId ?? ""`)).toBe("bakery");
    await key("Escape");
    await until(`!document.querySelector(".list-pane")`, "the pane shut");
    await until(`document.activeElement?.closest(".project-card")?.dataset.rowId === "bakery"`, "the focus back on its card");
    // Enter on a card opens the project's own page.
    await key("Enter");
    await until(`location.hash === "#/project/bakery" && ${OVERVIEW}`, "the project's page");
    const w = await wide();
    expect(w.scroll).toBeLessThanOrEqual(w.window);
  }, 60_000);

  it("at a desk, a project's page lays its groups in two columns of the kit's rows, and each row opens what it names, the address following", async () => {
    await open(1280, 860, "/project/bakery", OVERVIEW);
    const groups = await value<{ title: string; left: number; top: number; rows: number[] }[]>(
      `[...document.querySelectorAll(".project-ov .list-rows-section")].map((s) => ({ title: (s.querySelector(".group-title")?.textContent ?? "").replace(/\\d+$/, "").trim(), left: Math.round(s.getBoundingClientRect().left), top: Math.round(s.getBoundingClientRect().top), rows: [...s.querySelectorAll(".list-row")].map((r) => Math.round(r.getBoundingClientRect().height)) }))`,
    );
    const by = new Map(groups.map((g) => [g.title, g]));
    expect([...by.keys()]).toEqual(["Chats", "Schedules", "Blobs", "Artifacts", "Tables", "Files"]);
    // Two columns: Chats and Tables start one, Schedules and Files the other, on one line each.
    expect(by.get("Chats")!.top).toBe(by.get("Schedules")!.top);
    expect(by.get("Tables")!.top).toBe(by.get("Files")!.top);
    expect(by.get("Chats")!.left).toBe(by.get("Tables")!.left);
    expect(by.get("Schedules")!.left).toBe(by.get("Files")!.left);
    expect(by.get("Schedules")!.left).toBeGreaterThan(by.get("Chats")!.left);
    // The kit's two heights under a pointer that hovers; a finger's rows are never under 44.
    const hovers = await value<boolean>(`matchMedia("(hover: hover)").matches`);
    if (hovers) {
      expect(new Set(by.get("Chats")!.rows)).toEqual(new Set([40]));
      expect(new Set(by.get("Schedules")!.rows)).toEqual(new Set([56]));
    } else {
      for (const h of [...by.get("Chats")!.rows, ...by.get("Schedules")!.rows]) expect(h).toBeGreaterThanOrEqual(40);
    }
    // The orchestrator first, then the chats newest first; a blob's work is the blob's.
    expect(await value<string[]>(`[...document.querySelectorAll('.project-ov .list-rows-section')].find((s) => s.querySelector(".group-title").textContent.startsWith("Chats")) && [...document.querySelectorAll('.project-ov [data-row-id^="chat:"] .list-row-title')].map((t) => t.textContent)`)).toEqual(["Orchestrator", "Weekend menu", "Supplier emails", "Holiday hours", "Price watch"]);
    // The bar says what wants the owner, the failing schedule before the chat that waits.
    expect(await value<string>(`document.querySelector(".page-bar .status-chip")?.textContent ?? ""`)).toBe("Schedule failing");
    await pressRow("chat:bakery:supplier-emails");
    await until(`location.hash === "#/project/bakery/bakery%3Asupplier-emails" && !!document.querySelector(".project-panel")`, "the chat, in the project");
    expect(await value<string[]>(`[...document.querySelectorAll(".page-bar .crumb-link, .page-bar .page-bar-title-text")].map((e) => e.textContent)`)).toEqual(["Projects", "Bakery", "Supplier emails"]);
    // The rail's first row is the way back to the project's page; Back then returns to the chat.
    await value(`(document.querySelector(".chats-overview").click(), true)`);
    await until(`location.hash === "#/project/bakery" && ${OVERVIEW}`, "the project's page again");
    await value(`(history.back(), true)`);
    await until(`location.hash === "#/project/bakery/bakery%3Asupplier-emails"`, "Back to the chat");
    await value(`(history.back(), true)`);
    await until(`location.hash === "#/project/bakery" && ${OVERVIEW}`, "Back to the project's page");
    await pressRow("chat:project:bakery");
    await until(`location.hash === "#/project/bakery/project%3Abakery" && document.querySelector(".page-bar .page-bar-title-text")?.textContent === "Orchestrator"`, "the orchestrator's chat");
  }, 60_000);

  it("at a desk, the panel beside a chat says the page's sections in compact rows, and a schedule's row opens its editor", async () => {
    await open(1280, 860, "/project/bakery/project%3Abakery", `document.querySelectorAll(".project-panel .card-title").length >= 3 && document.querySelectorAll(".project-panel .list-row").length >= 5`);
    expect(await value<string[]>(`[...document.querySelectorAll(".project-panel .card-title")].map((t) => t.textContent.replace(/\\d+$/, "").trim())`)).toEqual(["Artifacts", "Schedules", "Tables", "Files & folders"]);
    const hovers = await value<boolean>(`matchMedia("(hover: hover)").matches`);
    const heights = await value<number[]>(`[...document.querySelectorAll(".project-panel .project-panel-section:not(.project-files) .list-row")].map((r) => Math.round(r.getBoundingClientRect().height))`);
    if (hovers) expect(new Set(heights)).toEqual(new Set([34]));
    const panel = (await rect(".project-panel"))!;
    const past = await value<number[]>(`[...document.querySelectorAll(".project-panel .list-row")].map((r) => Math.ceil(r.getBoundingClientRect().right))`);
    for (const right of past) expect(right).toBeLessThanOrEqual(Math.ceil(panel.right));
    // The schedule failing says so in its row; the one switched off, Off.
    expect(await value<string>(`${rowOf("41")}.querySelector(".status-chip")?.textContent ?? ""`)).toBe("Failed");
    expect(await value<string>(`${rowOf("42")}.querySelector(".status-chip")?.textContent ?? ""`)).toBe("Off");
    await pressRow("41");
    await until(`!!document.querySelector(".drawer") && location.hash.startsWith("#/project/bakery/")`, "the schedule's editor, over the chat");
  }, 60_000);

  it("at 768, a card's details are a sheet inside the window, a project's page is one column, and the panel a drawer over the chat", async () => {
    await open(768, 900, "/projects", CARDS);
    await value(`(document.querySelector('[aria-label="Details of Bakery"]').click(), true)`);
    await until(`!!document.querySelector(".list-pane--sheet")`, "the sheet");
    await until(`Math.round(document.querySelector(".list-pane--sheet").getBoundingClientRect().right) === innerWidth`, "the sheet all the way in");
    await settled("the sheet at rest");
    const sheet = (await rect(".list-pane--sheet"))!;
    expect(sheet.left).toBeGreaterThanOrEqual(0);
    expect(Math.ceil(sheet.right)).toBeLessThanOrEqual(768);
    expect(Math.ceil(sheet.bottom)).toBeLessThanOrEqual(900);
    // Back shuts the sheet and stays on Projects.
    await value(`(history.back(), true)`);
    await until(`!document.querySelector(".list-pane") && location.hash === "#/projects"`, "Back shut the sheet");

    await open(768, 900, "/project/bakery", OVERVIEW);
    const lefts = await value<number[]>(`[...document.querySelectorAll(".project-ov .list-rows-section")].map((s) => Math.round(s.getBoundingClientRect().left))`);
    expect(new Set(lefts).size).toBe(1);
    const w = await wide();
    expect(w.scroll).toBeLessThanOrEqual(w.window);

    await open(768, 900, "/project/bakery/project%3Abakery", `!!document.querySelector(".chats-panel-toggle")`);
    await value(`(document.querySelector(".chats-panel-toggle").click(), true)`);
    await until(`document.querySelector(".project-panel")?.getAttribute("role") === "dialog"`, "the panel as a drawer");
    await settled("the drawer at rest");
    const drawer = (await rect(".project-panel"))!;
    expect(Math.ceil(drawer.right)).toBeLessThanOrEqual(768);
    expect(drawer.left).toBeGreaterThan(0);
    await key("Escape");
    await until(`document.querySelector(".project-panel")?.getAttribute("role") !== "dialog"`, "Escape shut the drawer");
  }, 60_000);

  it("on a phone, a project's page is flush rows a finger can press, a chat is pushed and goes back to it, and the panel is a sheet from the foot that Back shuts", async () => {
    await open(390, 844, "/project/bakery", OVERVIEW);
    expect(await value<boolean>(`matchMedia("(pointer: coarse)").matches`)).toBe(true);
    const w = await wide();
    expect(w.scroll).toBeLessThanOrEqual(w.window);
    // The name is whole in the bar, New chat in its menu.
    const title = await value<{ scroll: number; client: number; primary: number }>(`(() => { const t = document.querySelector(".page-bar-title-text"); return { scroll: t.scrollWidth, client: t.clientWidth, primary: document.querySelectorAll(".page-bar .btn--primary").length }; })()`);
    expect(title.scroll, "the title is cut").toBeLessThanOrEqual(title.client);
    expect(title.primary).toBe(0);
    // Rows run to the window's edges and are a finger tall; no group is a box.
    const rows = await value<{ left: number; right: number; h: number }[]>(`[...document.querySelectorAll(".project-ov .list-row")].map((r) => ({ left: Math.round(r.getBoundingClientRect().left), right: Math.round(r.getBoundingClientRect().right), h: Math.round(r.getBoundingClientRect().height) }))`);
    for (const r of rows) {
      expect(r.left).toBe(0);
      expect(r.right).toBe(390);
      expect(r.h).toBeGreaterThanOrEqual(44);
    }
    expect(await value<string[]>(`[...document.querySelectorAll(".project-ov .list-rows")].map((g) => getComputedStyle(g).borderTopWidth)`).then((b) => new Set(b))).toEqual(new Set(["0px"]));
    expect(await value<string[]>(TAPS)).toEqual([]);
    // The ask box takes no focus on its own: no keyboard until it is tapped.
    expect(await value<string>(`document.activeElement?.tagName ?? ""`)).not.toBe("INPUT");

    await pressRow("chat:bakery:weekend-menu");
    await until(`location.hash === "#/project/bakery/bakery%3Aweekend-menu" && !!document.querySelector(".chats-view .chat-head .chats-panel-toggle")`, "the chat");
    await settled("the chat at rest");
    // No list from the chat's name: back is the project's page.
    expect(await value<number>(`document.querySelectorAll(".chat-head-open").length`)).toBe(0);
    await value(`(document.querySelector(".chats-panel-toggle").click(), true)`);
    await until(`document.querySelector(".project-panel")?.getAttribute("role") === "dialog"`, "the panel");
    await settled("the panel at rest");
    const sheet = (await rect(".project-panel"))!;
    const bar = (await rect(".chats-view .chat-head"))!;
    expect(Math.round(sheet.left)).toBe(0);
    expect(Math.round(sheet.right)).toBe(390);
    expect(Math.round(sheet.bottom)).toBe(844);
    expect(sheet.top).toBeGreaterThanOrEqual(bar.bottom);
    expect(await value<string[]>(TAPS)).toEqual([]);
    // Back shuts the sheet and leaves the chat; Back again leaves the chat for the project's page.
    await value(`(history.back(), true)`);
    await until(`document.querySelector(".project-panel")?.getAttribute("role") !== "dialog"`, "Back shut the panel");
    expect(await hash()).toBe("#/project/bakery/bakery%3Aweekend-menu");
    await value(`(document.querySelector('.chats-view .chat-head button[aria-label="Back to Bakery"]').click(), true)`);
    await until(`location.hash === "#/project/bakery" && ${OVERVIEW}`, "the project's page");
    // Reached from the Inbox, the chat's back goes to the Inbox; the project's page, come to again, goes back in turn: never a ping-pong.
    await value(`(location.hash = "#/inbox", true)`);
    await until(`location.hash === "#/inbox" && !!document.querySelector(".page-bar")`, "the Inbox");
    await value(`(location.hash = "#/project/bakery/bakery%3Aweekend-menu", true)`);
    await until(`!!document.querySelector('.chats-view .chat-head button[aria-label="Back to Inbox"]')`, "the chat, from the Inbox");
    await settled("the chat at rest");
    await value(`(document.querySelector('.chats-view .chat-head button[aria-label="Back to Inbox"]').click(), true)`);
    await until(`location.hash === "#/inbox" && !!document.querySelector('.page-bar button[aria-label="Back to Bakery"]')`, "the Inbox again");
    await value(`(document.querySelector('.page-bar button[aria-label="Back to Bakery"]').click(), true)`);
    await until(`location.hash === "#/project/bakery" && ${OVERVIEW}`, "the project's page, where it began");
    await value(`(document.querySelector('.project-ov .page-bar button[aria-label="Back to Projects"]').click(), true)`);
    await until(`location.hash === "#/projects" && ${CARDS}`, "Projects");
    // A chat that is not there: the back to what sent you, no toggle for a list that is not drawn.
    await value(`(location.hash = "#/project/bakery/gone", true)`);
    await until(`location.hash === "#/project/bakery/gone" && !!document.querySelector(".chats-view .chat-head") && !document.querySelector(".project-ov")`, "the missing chat's page");
    await pause(400);
    expect(await value<number>(`document.querySelectorAll(".chat-head-open").length`)).toBe(0);
    expect(await value<number>(`document.querySelectorAll('.chats-view .chat-head button[aria-label="Back to Projects"]').length`)).toBe(1);
  }, 60_000);

  it("on a phone, a card's details are the page with Open at the thumb, Edit raises no keyboard, and a changed draft saves only what changed", async () => {
    await open(390, 844, "/projects", CARDS);
    const w = await wide();
    expect(w.scroll).toBeLessThanOrEqual(w.window);
    expect(await value<string[]>(TAPS)).toEqual([]);
    // A phone's tile draws no Details button: its held menu has it, which a keyboard reaches by More.
    await value(`(document.querySelector('[aria-label="More for Bakery"]').click(), true)`);
    await until(`[...document.querySelectorAll(".kos-menu-row")].some((r) => r.textContent.trim() === "Details")`, "the tile's menu");
    await value(`([...document.querySelectorAll(".kos-menu-row")].find((r) => r.textContent.trim() === "Details").click(), true)`);
    await until(`!!document.querySelector(".list-pane--page")`, "the details as the page");
    await settled("the page at rest");
    expect(await value<string>(`document.querySelector(".list-pane--page .page-bar-title-text")?.textContent ?? ""`)).toBe("Bakery");
    const open1 = await value<{ bottom: number; href: string }>(`(() => { const a = [...document.querySelectorAll(".list-pane--page a.btn--primary")].find((e) => e.textContent === "Open"); return { bottom: a.getBoundingClientRect().bottom, href: a.getAttribute("href") }; })()`);
    expect(open1.href).toBe("#/project/bakery");
    expect(open1.bottom).toBeGreaterThan(844 - 120);
    expect(await value<string[]>(TAPS)).toEqual([]);
    await value(`(document.querySelector('.list-pane--page .page-bar [aria-label="More"]').click(), true)`);
    await until(`[...document.querySelectorAll(".kos-menu-row")].some((r) => r.textContent === "Edit")`, "the menu");
    await value(`([...document.querySelectorAll(".kos-menu-row")].find((r) => r.textContent === "Edit").click(), true)`);
    await until(`!!document.querySelector("#project-edit-form")`, "the form");
    await settled("the form at rest");
    expect(await value<string>(`document.activeElement?.tagName ?? ""`)).not.toBe("INPUT");
    const save = `[...document.querySelectorAll(".drawer button")].find((b) => b.textContent === "Save")`;
    expect(await value<boolean>(`${save}.disabled`)).toBe(true);
    await value(`(() => { const i = document.querySelectorAll("#project-edit-form input")[1]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, "Bread and orders."); i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await until(`!${save}.disabled && document.querySelector("#project-edit-form").hasAttribute("data-changed")`, "Save, once changed");
    expect(await value<string[]>(TAPS)).toEqual([]);
    await value(`(${save}.click(), true)`);
    await until(`window.posted.some((p) => p.startsWith("/api/projects/update"))`, "the save");
    const sent = await value<string[]>(`window.posted.filter((p) => p.startsWith("/api/projects/"))`);
    expect(sent).toEqual([`/api/projects/update {"slug":"bakery","description":"Bread and orders."}`]);
  }, 60_000);

  it("at 320, keeps a project's name whole and every row inside the window", async () => {
    await open(320, 700, "/project/bakery", OVERVIEW);
    const w = await wide();
    expect(w.scroll).toBeLessThanOrEqual(w.window);
    const title = await value<{ scroll: number; client: number }>(`(() => { const t = document.querySelector(".page-bar-title-text"); return { scroll: t.scrollWidth, client: t.clientWidth }; })()`);
    expect(title.scroll, "the title is cut").toBeLessThanOrEqual(title.client);
    const past = await value<number[]>(`[...document.querySelectorAll(".project-ov .list-row, .project-ov .artifact-card, .project-ov-ask")].map((r) => Math.ceil(r.getBoundingClientRect().right))`);
    for (const right of past) expect(right).toBeLessThanOrEqual(320);
    await open(320, 700, "/projects", CARDS);
    const cards = await wide();
    expect(cards.scroll).toBeLessThanOrEqual(cards.window);
  }, 60_000);
});
