import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Runs' History on the kit's list, in a real Chrome with the dashboard's own
 * stylesheets and a stand-in KOS behind `fetch`: at a desk a run is one row
 * of one height, its steps fold under it from the chevron or Space with
 * every time in one column, and a failed run opens the 380 px pane with Fix
 * in a chat first, Escape giving the focus back to its row; at 390 the rows
 * fit the window, the sub-pages are one segmented row, and the pane is the
 * page with its primary pair at the thumb. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion } from "motion/react";
import { HistoryPage } from "./HistoryPage.js";
const now = new Date(); now.setHours(12, 0, 0, 0);
const at = now.getTime();
const run = (id, over) => ({ id, kind: "chat", ref: "c1", status: "ok", error: null, startedAt: at - id * 600000, finishedAt: at - id * 600000 + 42000, durationMs: 42000, inner: [], steps: 0, failedSteps: 0, parentId: null, ...over });
const runs = [
  run(1, { steps: 6 }),
  run(2, { kind: "cron", ref: "9", status: "error", error: "The supplier portal asked for a sign-in at portal.example.com.", steps: 3, failedSteps: 1, inner: [{ id: 20, kind: "chat", ref: "cron:9", status: "error", error: null, startedAt: at, parentId: 2 }] }),
  run(3, { kind: "memory.extract", ref: null, durationMs: 3000 }),
  run(4, { kind: "cron", ref: "10", steps: 2 }),
  run(5, { ref: "c2", steps: 1 }),
];
const step = (id, title, detail, isError) => ({ id, runId: 1, title, detail, isError, ...(isError ? { error: "Page asked for a sign-in" } : {}), createdAt: at });
const steps = { 1: [step(11, "Read a file", "invoices/rogers-mill-1182.pdf"), step(12, "Web fetch", "https://portal.example.com/orders"), step(13, "Write an artifact", "Weekend menu, version 4"), step(14, "Write a file", "menus/weekend-dec-19.md"), step(15, "Work with memory", "loaf cost ceiling"), step(16, "Send you a message", "The menu is ready")], 2: [step(21, "Work in a page", "https://portal.example.com/invoices"), step(22, "Fill in a secret", "Rogers Mill portal"), step(23, "Work in a page", "https://portal.example.com/login", true)] };
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
window.fetch = async (path) => {
  const url = String(path);
  if (url.startsWith("/api/runs/timeline")) return json({ runs, before: null, loose: [{ at: at - 7200000, origin: "you", n: 2, failed: 0, last: at - 7000000 }], looseFrom: 0 });
  if (url.startsWith("/api/runs/loose")) return json({ steps: [step(31, "Reveal in Finder", "menus/weekend.md")], total: 1 });
  const id = Number(new URL(url, location.href).searchParams.get("id"));
  if (url.startsWith("/api/runs/steps")) return json({ run: runs.find((r) => r.id === id), steps: steps[id] ?? [], total: (steps[id] ?? []).length });
  return json({});
};
const crons = [
  { id: 9, name: "Invoice check", schedule: "0 8 * * 2", type: "self_prompt", enabled: true, projectSlug: "bakery", conversationId: "cron:9", nextRunAt: at + 86400000 },
  { id: 10, name: "Study plan", schedule: "0 7 * * 1-5", type: "self_prompt", enabled: true, projectSlug: "school" },
];
const conversations = [
  { id: "c1", title: "Weekend menu", projectSlug: "bakery", kind: "chat" },
  { id: "c2", title: "Trip ideas", projectSlug: null, kind: "chat" },
  { id: "cron:9", title: "Invoice check", projectSlug: "bakery", kind: "schedule" },
];
const projects = [{ slug: "bakery", name: "Bakery", colour: null }, { slug: "school", name: "School", colour: null }];
window.fixed = [];
const props = { crons, conversations, projects, onOpenStep: () => {}, onOpenChat: () => {}, onOpenSchedule: () => {}, onFix: async (d) => { window.fixed.push(d.label); }, onRunAgain: async () => {}, onAskAgain: async () => {} };
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax }, h(HistoryPage, props)));
`;

describe.skipIf(!CHROME)("the Runs page, in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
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
  const CODES: Record<string, number> = { Enter: 13, Escape: 27, " ": 32, j: 74, k: 75 };
  const key = async (k: string): Promise<void> => {
    const text = k === "Enter" ? "\r" : k.length === 1 ? k : undefined;
    const code = k === " " ? "Space" : k.length === 1 ? `Key${k.toUpperCase()}` : k;
    await raw("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: CODES[k] ?? 0, ...(text ? { text } : {}) });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: CODES[k] ?? 0 });
    await pause(80);
  };
  const rect = (sel: string): Promise<{ top: number; bottom: number; left: number; right: number; width: number; height: number } | null> =>
    value(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; })()`);
  /**
   * Where a pointer lands on an element: its middle, or `dx` in from its
   * left, read from the page as drawn (fonts differ from one Chrome to the
   * next), and only once the element is what is under that point.
   */
  const pointAt = async (sel: string, dx?: number): Promise<{ x: number; y: number }> => {
    const at = await value<{ x: number; y: number; there: string } | null>(`(() => {
      const e = document.querySelector(${JSON.stringify(sel)});
      if (!e) return null;
      const r = e.getBoundingClientRect();
      const x = ${dx === undefined ? "r.left + r.width / 2" : `r.left + ${dx}`}, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      const there = hit && (e.contains(hit) || hit.contains(e)) ? "" : hit ? hit.tagName.toLowerCase() + (hit.className ? "." + String(hit.className).trim().split(/\\s+/).join(".") : "") + " " + JSON.stringify((hit.textContent ?? "").trim().slice(0, 40)) : "nothing";
      return { x, y, there };
    })()`);
    if (!at) throw new Error(`nothing matches ${sel}`);
    if (at.there) throw new Error(`under ${sel} at (${Math.round(at.x)}, ${Math.round(at.y)}) is ${at.there}`);
    return { x: at.x, y: at.y };
  };
  /** A CSS length the page computed for an element, in px. */
  const computed = (sel: string, prop: string): Promise<number> => value(`parseFloat(getComputedStyle(document.querySelector(${JSON.stringify(sel)}))[${JSON.stringify(prop)}])`);
  const open = async (width: number, height: number): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await raw("Page.navigate", { url: `${base}/?w=${width}` });
    await until(`document.querySelectorAll(".list-rows:not(.list-rows--fold) > .list-row").length === 6`, "the rows");
    await pause(200);
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "tsx" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" } })).outputFiles[0]!.text;
    const css = ["../../kit/src/kit.css", "../../kit/src/scrollbars.css", "./styles.css", "./touch.css"].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main class="ops"><div class="ops-page ops-page--list" id="root"></div></main><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-runs-chrome-"));
    chrome = spawn(CHROME!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--use-mock-keychain", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
    let port = 0;
    for (let i = 0; i < 300 && !port; i++) {
      port = Number(existsSync(join(profile, "DevToolsActivePort")) ? readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0] : 0);
      if (!port) await pause(100);
    }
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
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    if (chrome && chrome.exitCode === null) await new Promise((r) => (chrome.once("exit", r), chrome.kill()));
    host?.close();
    if (profile) {
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch {
        // The OS clears tmp.
      }
    }
  });

  const ROWS = ".list-rows:not(.list-rows--fold) > .list-row";

  it("at a desk, draws a run a row at one height, folds its steps under it with every time in one column", async () => {
    await open(1280, 800);
    const heights = await value<number[]>(`[...document.querySelectorAll(${JSON.stringify(ROWS)})].map((r) => Math.round(r.getBoundingClientRect().height))`);
    // One height, the row's own, whatever the fonts' lines come to.
    expect(new Set(heights).size).toBe(1);
    expect(heights[0]).toBeGreaterThanOrEqual(Math.round(await computed(ROWS, "minHeight")));
    const times = await value<number[]>(`[...document.querySelectorAll(${JSON.stringify(`${ROWS} .list-row-time`)})].map((t) => Math.round(t.getBoundingClientRect().right))`);
    expect(new Set(times).size).toBe(1);
    // The chevron folds the steps open under the run, the first five and the rest in its pane.
    await value(`document.querySelector('[data-row-id="1"] .list-row-fold-btn').click(), true`);
    await until(`document.querySelectorAll("#steps-1 .list-row").length === 6`, "the steps");
    const stepHeights = await value<number[]>(`[...document.querySelectorAll("#steps-1 .list-row")].map((r) => Math.round(r.getBoundingClientRect().height))`);
    // Compact: lower than the runs' rows.
    expect(Math.max(...stepHeights)).toBeLessThan(heights[0]!);
    expect(await value<string>(`document.querySelector('[data-row-id="1"] .list-row-fold-btn').getAttribute("aria-expanded")`)).toBe("true");
    // Their times sit under the runs' times.
    const stepTime = await value<number>(`Math.round(document.querySelector("#steps-1 .list-row-time").getBoundingClientRect().right)`);
    expect(Math.abs(stepTime - times[0]!)).toBeLessThanOrEqual(2);
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(1280);
    // A row with nothing to show under the pointer keeps its time there.
    const loose = await pointAt('[data-row-id^="loose:"] .list-row-main', 20);
    await raw("Input.dispatchMouseEvent", { type: "mouseMoved", x: loose.x, y: loose.y, button: "none", buttons: 0 });
    await pause(150);
    expect(await value<string>(`getComputedStyle(document.querySelector('[data-row-id^="loose:"] .list-row-time')).visibility`)).toBe("visible");
    // Space on the run folds them again.
    await key("j");
    expect(await value<string>(`document.activeElement.closest(".list-row")?.dataset.rowId`)).toBe("1");
    await key(" ");
    await until(`!document.querySelector("#steps-1")`, "the fold shutting");
  });

  it("opens a failed run in the 380 px pane, its error quoted and Fix in a chat first, and Escape gives the row the focus", async () => {
    await open(1280, 800);
    await key("j");
    await key("j");
    expect(await value<string>(`document.activeElement.closest(".list-row")?.dataset.rowId`)).toBe("2");
    await key("Enter");
    await until(`!!document.querySelector(".list-pane--beside .runs-error")`, "the pane");
    const pane = await rect(".list-pane--beside");
    expect(Math.round(pane!.width)).toBe(380);
    // A card, as the Blobs pane is, ending a gap above the window's foot.
    const foot = await value<number>("innerHeight");
    expect(pane!.bottom).toBeLessThan(foot);
    expect(foot - pane!.bottom).toBeLessThanOrEqual(24);
    expect(await value<string>(`document.querySelector(".runs-error").textContent`)).toBe("The supplier portal asked for a sign-in at portal.example.com.");
    await until(`document.querySelectorAll(".runs-steps .list-row").length === 3`, "the pane's steps");
    expect(await value<string[]>(`[...document.querySelectorAll(".list-pane-acts button")].map((b) => b.textContent)`)).toEqual(["Fix in a chat", "Run again", "Open its chat", "Open the schedule"]);
    expect((await rect(".list-pane-acts"))!.bottom).toBeLessThanOrEqual(800);
    await value(`document.querySelector(".list-pane-acts .btn--primary").click(), true`);
    await until(`window.fixed.join() === "Invoice check"`, "the fix asked for");
    await key("Escape");
    await until(`!document.querySelector(".list-pane")`, "the pane shutting");
    await until(`document.activeElement?.closest(".list-row")?.dataset.rowId === "2"`, "the focus back on the row");
  });

  it("on a phone, keeps the rows inside the window under one row of sub-pages, and opens the pane as the page", async () => {
    await open(390, 844);
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(390);
    const rows = await value<{ h: number; right: number }[]>(`[...document.querySelectorAll(${JSON.stringify(ROWS)})].map((r) => ({ h: Math.round(r.getBoundingClientRect().height), right: r.getBoundingClientRect().right }))`);
    // One height, the row's own on a phone, whatever the fonts' lines come to.
    expect(new Set(rows.map((r) => r.h)).size).toBe(1);
    expect(rows[0]!.h).toBeGreaterThanOrEqual(Math.round(await computed(ROWS, "minHeight")));
    for (const r of rows) expect(r.right).toBeLessThanOrEqual(390);
    const pages = await value<{ top: number; width: number }[]>(`[...document.querySelectorAll(".list-pages .list-page")].map((a) => ({ top: Math.round(a.getBoundingClientRect().top), width: a.getBoundingClientRect().width }))`);
    expect(pages).toHaveLength(3);
    expect(new Set(pages.map((p) => p.top)).size).toBe(1);
    // The filters under them stay one row.
    const chips = await value<number[]>(`[...document.querySelectorAll(".list-filter-bar .chips button")].map((b) => Math.round(b.getBoundingClientRect().top))`);
    expect(new Set(chips).size).toBe(1);
    expect(await value<boolean>(`getComputedStyle(document.querySelector(".runs-project")).display === "none"`)).toBe(true);
    // In its place, the bar's menu holds today's count and the projects.
    await value(`document.querySelector('.page-bar button[aria-label="More"]').click(), true`);
    await until(`[...document.querySelectorAll(".kos-menu-row")].some((r) => r.textContent.includes("No project"))`, "the menu's projects");
    expect(await value<string>(`document.querySelector(".runs-menu-note")?.textContent ?? ""`)).toMatch(/runs? today$/);
    await key("Escape");
    await key("j");
    await key("j");
    await key("Enter");
    await until(`!!document.querySelector(".list-pane--page") && !document.querySelector(".list-over.is-floating")`, "the page");
    const bottom = await rect(".list-pane-bottom");
    expect(Math.round(bottom!.bottom)).toBe(await value<number>("innerHeight"));
    expect(await value<string[]>(`[...document.querySelectorAll(".list-pane-bottom button")].map((b) => b.textContent)`)).toEqual(["Fix in a chat", "Run again"]);
    expect(await value<string>(`document.querySelector(".list-pane--page .page-bar .status-chip-word")?.textContent ?? ""`)).toBe("Failed");
    await until(`document.querySelectorAll(".runs-steps .list-row").length === 3`, "the steps on the page");
    // A step's words wrap in the pane rather than being cut, and stay inside it.
    const cut = await value<boolean[]>(`[...document.querySelectorAll(".runs-steps .runs-step-detail")].map((d) => d.scrollWidth > d.clientWidth + 1 || d.getBoundingClientRect().right > 390)`);
    expect(cut.length).toBeGreaterThan(0);
    expect(cut.every((c) => !c)).toBe(true);
    await value(`document.querySelector('.list-pane--page .page-bar button[aria-label="Back to Runs"]').click()`);
    await until(`document.querySelectorAll(${JSON.stringify(ROWS)}).length === 6`, "the list again");
  });
});
