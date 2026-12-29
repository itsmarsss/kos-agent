import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { Plugin } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * What is over the page holds it still, on a 390 px phone under a finger in
 * a real Chrome, with phonetaps' made-up answers: a drawer and a sheet from
 * the foot take a swipe without the page or the thread behind them moving,
 * and Back shuts a drawer and leaves the page where it was. Skipped without
 * Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 20_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, MotionConfig, domMax } from "motion/react";
import { App } from "./App.js";
import { startHistory } from "./navhistory.js";
import kitCss from "@kos/kit/kit.css";
import appCss from "./styles.css";
import touchCss from "./touch.css";
const style = document.createElement("style");
style.textContent = kitCss + appCss + touchCss;
document.head.append(style);
document.documentElement.dataset.theme = "light";
const answers = window.ANSWERS;
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const key = url.pathname + url.search;
  // A read of a path the fixture does not hold is answered as the host answers one it does not serve: 404, which each reader handles; never an empty 200 a page would take for its data.
  const known = key in answers || url.pathname in byPath;
  if (!known && (init?.method ?? "GET") === "GET" && !(input instanceof Request && input.method !== "GET")) return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
  const body = key in answers ? answers[key] : url.pathname in byPath ? byPath[url.pathname] : {};
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
startHistory(window);
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(MotionConfig, { reducedMotion: "always" }, h(App))));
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

describe.skipIf(!CHROME)("what is over the page under a finger at 390 px, in a real Chrome", () => {
  let host: Server;
  let chrome: TestChrome;
  let base = "";
  let ws: WebSocket;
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
  const until = async (expression: string): Promise<void> => {
    for (const end = Date.now() + BOUND_MS; Date.now() < end; await pause(100)) if (await value<boolean>(expression)) return;
    throw new Error(`never true: ${expression}`);
  };
  /** A finger's swipe up from (x, y): what is under it scrolls down, if anything there may. */
  const swipe = async (x: number, y: number): Promise<void> => {
    await raw("Input.synthesizeScrollGesture", { x, y, yDistance: -300, gestureSourceType: "touch", speed: 1200 });
    await pause(400);
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", jsx: "automatic", loader: { ".css": "text", ".svg": "text", ".woff2": "empty", ".woff": "empty", ".ttf": "empty" }, define: { "process.env.NODE_ENV": '"production"' }, plugins: [rawText] })).outputFiles[0]!.text;
    const answers = readFileSync(join(here, "phonetaps.fixture.json"), "utf8");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script>window.ANSWERS = ${answers};</script></head><body><div id="root" data-phone=""></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-overlays-chrome-", args: ["--window-size=500,900", "--hide-scrollbars"] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] });
  }, 90_000);

  afterAll(async () => {
    ws?.close();
    host?.close();
    await chrome?.close();
  });

  it("holds the page still under a drawer, and Back shuts it where the page was", async () => {
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/schedule` });
    await until(`!!document.querySelector(".page-bar")`);
    // Room to scroll whatever the fixture's list is, and the page scrolled into it.
    await value(`(() => { const room = document.createElement("div"); room.style.height = "2400px"; document.querySelector(".ops-page").append(room); scrollTo(0, 300); return true; })()`);
    await pause(300);
    expect(await value<number>("scrollY")).toBe(300);
    await value(`([...document.querySelectorAll("button")].find((b) => /New schedule/.test(b.getAttribute("aria-label") ?? b.textContent ?? "")).click(), true)`);
    await until(`!!document.querySelector(".drawer.kos-sheet")`);
    await pause(400);
    expect(await value<boolean>(`document.documentElement.hasAttribute("data-scroll-lock")`)).toBe(true);
    // On the sheet's head, which does not scroll, and on the dimmed page over it.
    const head = await value<{ x: number; y: number }>(`(() => { const r = document.querySelector(".drawer .sheet-head").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await swipe(head.x, head.y);
    await swipe(195, 4);
    expect(await value<number>("scrollY")).toBe(300);
    await value("(history.back(), true)");
    await until(`!document.querySelector(".drawer")`);
    expect(await value<string>("location.hash")).toBe("#/schedule");
    expect(await value<boolean>(`document.documentElement.hasAttribute("data-scroll-lock")`)).toBe(false);
    expect(await value<number>("scrollY")).toBe(300);
  }, 60_000);

  it("lightens only the dim as a finger pulls a sheet down, the sheet itself whole", async () => {
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/schedule` });
    await until(`!!document.querySelector(".page-bar")`);
    await value(`([...document.querySelectorAll("button")].find((b) => /New schedule/.test(b.getAttribute("aria-label") ?? b.textContent ?? "")).click(), true)`);
    await until(`!!document.querySelector(".drawer.kos-sheet")`);
    await pause(500);
    const head = await value<{ x: number; y: number }>(`(() => { const r = document.querySelector(".drawer .sheet-head").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: head.x, y: head.y }] });
    for (let d = 10; d <= 140; d += 10) await raw("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: head.x, y: head.y + d }] });
    await pause(100);
    // The sheet and everything it hangs in draw at full strength; the dim alone is lighter.
    const seen = await value<{ sheet: string[]; dim: string }>(`(() => {
      const sheet = [];
      for (let e = document.querySelector(".drawer"); e && e !== document.documentElement; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.opacity !== "1" || cs.filter !== "none") sheet.push(e.className + " " + cs.opacity + " " + cs.filter); }
      return { sheet, dim: getComputedStyle(document.querySelector(".drawer-dim")).filter };
    })()`);
    await raw("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    expect(seen.sheet).toEqual([]);
    expect(seen.dim).toMatch(/^opacity\(0\.\d+\)$/);
  }, 60_000);

  it("keeps the Inbox's BulkBar under the page bar as the list scrolls, on a small phone", async () => {
    await raw("Emulation.setDeviceMetricsOverride", { width: 375, height: 667, deviceScaleFactor: 1, mobile: true });
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/inbox` });
    await until(`document.querySelectorAll("button.list-row-lead").length > 1`);
    await value(`([...document.querySelectorAll("button.list-row-lead")].slice(0, 2).forEach((b) => b.click()), true)`);
    await until(`!!document.querySelector(".list-bulk")`);
    await value(`(() => { const room = document.createElement("div"); room.style.height = "2400px"; document.querySelector(".inbox-filters").parentElement.append(room); scrollTo(0, 400); return true; })()`);
    await pause(300);
    const at = await value<{ bar: number; bulk: number; pos: string }>(`({ bar: document.querySelector(".page-bar").getBoundingClientRect().bottom, bulk: document.querySelector(".list-bulk").getBoundingClientRect().top, pos: getComputedStyle(document.querySelector(".inbox-filters")).position })`);
    expect(at.pos).toBe("sticky");
    expect(at.bulk - at.bar).toBe(-1);
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  }, 60_000);

  it("holds the thread still under a sheet from the foot", async () => {
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/chats/primary%3Aowner` });
    await until(`!!document.querySelector(".composer-plus")`);
    // The thread made long enough to scroll, and scrolled into it.
    await value(`(() => { const t = document.querySelector(".chats-scroll"); const room = document.createElement("div"); room.style.height = "2400px"; t.prepend(room); t.scrollTop = 500; return true; })()`);
    // The scroll's own event is past before the panel is opened: a scroll of the page shuts a panel that is not a sheet.
    await pause(400);
    const before = await value<number>(`document.querySelector(".chats-scroll").scrollTop`);
    const row = `[...document.querySelectorAll(".kos-menu-row")].find((r) => r.textContent.startsWith("What KOS remembered"))`;
    await value(`(document.querySelector(".composer-plus").click(), true)`);
    await until(`!!${row}`);
    await value(`(${row}.click(), true)`);
    await until(`!!document.querySelector(".recall-pop.kos-sheet")`);
    await pause(400);
    const head = await value<{ x: number; y: number }>(`(() => { const r = document.querySelector(".recall-head").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await swipe(head.x, head.y);
    await swipe(195, 20);
    expect(await value<number>(`document.querySelector(".chats-scroll").scrollTop`)).toBe(before);
    expect(await value<number>("scrollY")).toBe(0);
  }, 60_000);
});
