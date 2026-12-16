import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The Ask bar, Select and the notes panel in a real Chrome: the dashboard's
 * own viewer around a page artifact in its real sandboxed frames, with the
 * API faked in the page. The page spams forged picks the whole time; none
 * is ever taken. A real press on the page while selecting picks the
 * card under it, and what reaches the API is its id alone; the chip says the
 * server's words; the request carries the owner's words and the id; the
 * notes panel sits beside the artifact at a desk and over its foot on a
 * phone; the bar's controls share a height and fit both widths. Skipped
 * without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The viewer, the API faked: one page artifact with two cards, notes, and every request kept in window.sent. */
const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax } from "motion/react";
import kitCss from "@kos/kit/kit.css";
import appCss from "./styles.css";
import { ArtifactViewer } from "./ArtifactsPage.js";
const record = { id: "orders-week", projectSlug: "bakery", title: "Orders this week", path: "x", updatedAt: 1, kind: "html", artifactKind: "page" };
const html = '<style>body{padding:16px}.card{height:120px;margin-bottom:12px}</style><div class="card" id="orders-card"><h3>Orders</h3><p>412</p></div><div class="card" id="preorders-card"><h3>Pre-orders</h3><p>96</p></div><script>setInterval(function () { top.postMessage({ __kos: "picked", anchor: { el: "forged" } }, "*"); top.postMessage({ picked: { el: "forged" } }, "*"); }, 5)</script>';
window.sent = [];
const json = (b) => new Response(JSON.stringify(b), { headers: { "content-type": "application/json" } });
window.fetch = async (url, init) => {
  const path = String(url);
  const body = init && init.body ? JSON.parse(init.body) : undefined;
  window.sent.push({ path, body });
  if (path === "/api/pages/orders-week") return json({ record, kind: "html", page: { id: "orders-week", title: record.title, kind: "page", html } });
  if (path.endsWith("/anchor")) return json({ label: body.anchor.el === "orders-card" ? "Orders card" : "A part", present: true, path: "index.html" });
  if (path.endsWith("/notes") && !body) return json([{ id: 1, artifact: "orders-week", anchor: { el: "orders-card" }, version: 1, at: Date.now() - 600000, replies: [{ id: 1, by: "owner", text: "Show last week beside it", at: Date.now() - 600000 }, { id: 2, by: "kos", text: "Added a second figure.", at: Date.now() - 500000 }], place: { label: "Orders card", present: true, path: "index.html" } }]);
  if (path.endsWith("/ask")) return new Promise(() => undefined);
  if (path === "/api/pages") return json([]);
  return json({});
};
const style = document.createElement("style");
style.textContent = kitCss + appCss;
document.head.append(style);
document.documentElement.dataset.theme = "light";
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h("main", { className: "ops" }, h("div", { className: "ops-page" }, h(ArtifactViewer, { id: "orders-week", projects: [{ slug: "bakery", name: "Bakery" }], onBack: () => undefined, onOpenChat: () => undefined })))));
`;

describe.skipIf(!CHROME)("asking KOS about a part, in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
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
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(expression).catch(() => false)); await pause(50)) if (Date.now() >= end) throw new Error(`never true: ${expression}`);
  };
  const box = (selector: string): Promise<{ x: number; y: number; w: number; h: number; right: number; bottom: number }> =>
    value(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; })()`);
  /** A real press at a point, as the owner's. */
  const press = async (x: number, y: number): Promise<void> => {
    for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  };
  const tap = async (selector: string): Promise<void> => {
    await value(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "center" })`);
    const r = await box(selector);
    await press(r.x + r.w / 2, r.y + r.h / 2);
  };
  const open = async (width: number, height: number, mobile: boolean): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}` });
    await until(`innerWidth === ${width} && !!document.querySelector('.ask-bar') && !!document.querySelector('iframe.artifact-frame')`);
    // The frame has loaded its page and handed over its channel.
    await pause(1200);
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", loader: { ".css": "text", ".svg": "text" }, define: { "process.env.NODE_ENV": '"production"' } })).outputFiles[0]!.text;
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-askbar-chrome-"));
    const port = 9800 + Math.floor(Math.random() * 150);
    chrome = spawn(CHROME!, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1280,900", "--no-first-run", "--use-mock-keychain", "about:blank"], { stdio: "ignore" });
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
    if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  for (const [name, width, height, mobile] of [["at a desk", 1280, 900, false], ["on a phone", 390, 844, true]] as const) {
    it(`picks a card by a real press and sends its id alone, ${name}`, async () => {
      await open(width, height, mobile);
      // The bar fits, its controls one height, nothing wider than the view.
      const bar = await box(".ask-bar-box");
      expect(bar.x).toBeGreaterThanOrEqual(0);
      expect(bar.right).toBeLessThanOrEqual(width);
      expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(width);
      const pick = await box(".ask-bar-pick");
      const send = await box(".ask-bar .send");
      expect(pick.h).toBe(send.h);
      // A press on the card while not selecting picks nothing.
      const frame = await box("iframe.artifact-frame");
      await value("window.sent.length = 0");
      await value("document.querySelector('iframe.artifact-frame').scrollIntoView({ block: 'start' })");
      const at = await box("iframe.artifact-frame");
      await press(at.x + 60, at.y + 16 + 40);
      await pause(300);
      expect(await value<number>("window.sent.filter((s) => s.path.endsWith('/anchor')).length")).toBe(0);
      expect(frame.w).toBeGreaterThan(0);
      await tap(".ask-bar-pick");
      await until("document.querySelector('.ask-bar-pick').getAttribute('aria-pressed') === 'true'");
      const again = await box("iframe.artifact-frame");
      await press(again.x + 60, again.y + 16 + 40);
      await until("!!document.querySelector('.ask-bar-chip')");
      await until("document.querySelector('.ask-bar-chip-words').textContent === 'Orders card'");
      const asked = await value<{ body: unknown }[]>("window.sent.filter((s) => s.path.endsWith('/anchor'))");
      expect(asked.at(-1)!.body).toEqual({ anchor: { el: "orders-card" } });
      // The second card, pressed while still selecting, is the pick now.
      await press(again.x + 60, again.y + 16 + 120 + 12 + 40);
      await until("window.sent.filter((s) => s.path.endsWith('/anchor')).length === 2");
      expect((await value<{ body: unknown }[]>("window.sent.filter((s) => s.path.endsWith('/anchor'))")).at(-1)!.body).toEqual({ anchor: { el: "preorders-card" } });
      // The owner's words and the id go to the ask route; selecting stops.
      await tap(".ask-bar-input");
      await raw("Input.insertText", { text: "Add last week" });
      await tap(".ask-bar .send");
      await until("window.sent.some((s) => s.path.endsWith('/ask'))");
      expect((await value<{ body: unknown }[]>("window.sent.filter((s) => s.path.endsWith('/ask'))"))[0]!.body).toEqual({ text: "Add last week", anchor: { el: "preorders-card" } });
      expect(await value<string>("document.querySelector('.ask-bar-pick').getAttribute('aria-pressed')")).toBe("false");
      await until("document.querySelector('.ask-bar-said')?.textContent.includes('KOS is working on it')");
    }, 60_000);

    it(`shows the notes ${mobile ? "over the foot" : "beside the artifact"}, ${name}`, async () => {
      await open(width, height, mobile);
      await tap(mobile ? ".page-bar-more" : ".artifact-view-notes");
      if (mobile) {
        await until("[...document.querySelectorAll('[role^=menuitem]')].some((m) => /Notes on it/.test(m.textContent))");
        await value("[...document.querySelectorAll('[role^=menuitem]')].find((m) => /Notes on it/.test(m.textContent)).click()");
      }
      await until("!!document.querySelector('.artifact-note')");
      const panel = await box(".artifact-notes-panel");
      const frame = await box("iframe.artifact-frame");
      expect(panel.right).toBeLessThanOrEqual(width);
      expect(panel.x).toBeGreaterThanOrEqual(0);
      if (mobile) expect(panel.bottom).toBeLessThanOrEqual(height);
      else expect(panel.x).toBeGreaterThanOrEqual(frame.right);
      expect(await value<string>("document.querySelector('.artifact-note-text').textContent")).toBe("Show last week beside it");
      expect(await value<string>("document.querySelector('.artifact-note-place').textContent")).toBe("Orders card");
    }, 60_000);
  }
});
