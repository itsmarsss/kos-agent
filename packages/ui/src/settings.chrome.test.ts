import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Settings in a real Chrome at a phone's size: the tabs as a page of their
 * own, a tab opened from it with a way back, and a change saved at once with
 * Undo on its toast. The host is a stub in the page that answers made-up
 * settings and keeps what is posted. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The page: Settings at the address's tab, the toast host, the stylesheets, and a host that answers from memory. */
const ENTRY = `
import { createElement as h, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax } from "motion/react";
import { ToastHost } from "@kos/kit";
import kitCss from "@kos/kit/kit.css";
import appCss from "./styles.css";
import { parseRoute } from "./routes.js";
import { SettingsPage } from "./SettingsPage.js";

const how = { engine: "api", autoFix: false, jobsPostUnasked: false, maxSteps: 10, screenSteps: 40, fixSteps: 24, selfPromptsPerHour: 10, catchUpHours: 3, agentMinutes: 15, agentTurns: 60, stallMinutes: 3, approvalMinutes: 30, approvalExpiryHours: 24, heartbeatMinutes: 0, memoryExtraction: false, smartContext: true, extractEveryChars: 6000, memoryDecideAbove: 80, undoDays: 14 };
const retention = { maxChars: 120000, maxToolResultChars: 20000, maxExchanges: 40, autoTrim: true };
window.posted = [];
const answers = {
  "/api/settings": () => ({ workspace: "/home/ada/workspace", profile: { name: "Ada", timezone: "UTC", ownerId: "owner_1a2b" }, retention, retentionDefaults: retention, buildModel: null, halted: false, envPath: "/home/ada/.kos/env", envWritable: true, secrets: {}, settings: {}, sitesUrl: null, host: { contained: true, platform: "linux", finder: false, imessage: false } }),
  "/api/settings/behaviour": () => ({ behaviour: how, defaults: how, limits: { maxSteps: [1, 100] } }),
  "/api/status": () => ({ halted: false, queueDepth: 0, crons: 0, pendingApprovals: 0 }),
  "/api/secrets/status": () => ({ state: "locked", slots: [], scrubbed: 0 }),
  "/api/connections": () => ({ accounts: [], primary: null, clients: { google: { problem: "not set" }, microsoft: { problem: "not set" } }, redirectUris: { google: "", microsoft: "" } }),
  "/api/devices": () => ({ devices: [], settings: { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" } }),
};
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input.url, location.href);
  const method = (init && init.method) || "GET";
  if (method === "POST") {
    const body = JSON.parse(init.body || "{}");
    window.posted.push({ path: url.pathname, body });
    if (url.pathname === "/api/settings/behaviour") {
      const next = { ...body.behaviour, maxSteps: Math.min(body.behaviour.maxSteps, 100) };
      Object.assign(how, next);
      return new Response(JSON.stringify({ behaviour: next }), { headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { headers: { "content-type": "application/json" } });
  }
  const answer = answers[url.pathname];
  return new Response(JSON.stringify(answer ? answer() : {}), { status: answer ? 200 : 404, headers: { "content-type": "application/json" } });
};
const style = document.createElement("style");
style.textContent = kitCss + appCss;
document.head.append(style);
document.documentElement.dataset.theme = "light";
function App() {
  const [route, setRoute] = useState(parseRoute(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const props = route.name === "settings" ? { ...(route.section ? { tab: route.section } : {}), ...(route.sub ? { sub: route.sub } : {}) } : {};
  return h("main", { className: "ops-page ops-page--list ops-page--split" }, h(SettingsPage, { key: route.section ?? "root", ...props }), h(ToastHost));
}
createRoot(document.getElementById("root")).render(h(StrictMode, null, h(LazyMotion, { features: domMax, strict: true }, h(App))));
`;

describe.skipIf(!CHROME)("Settings on a phone, in a real Chrome", () => {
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
  /** Waits for an expression to be true in the page. */
  const until = async (expression: string): Promise<void> => {
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(expression).catch(() => false)); await pause(50)) if (Date.now() >= end) throw new Error(`never true: ${expression}`);
  };
  /** Whether an element is drawn: in the layout, with a size. */
  const shown = (selector: string): string => `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; })()`;
  /** A real press at the middle of an element, as a finger's. */
  const tap = async (selector: string): Promise<void> => {
    const at = await value<{ x: number; y: number }>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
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
    profile = mkdtempSync(join(tmpdir(), "kos-settings-chrome-"));
    const port = 9800 + Math.floor(Math.random() * 150);
    chrome = spawn(CHROME!, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=500,900", "--no-first-run", "--use-mock-keychain", "about:blank"], { stdio: "ignore" });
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
    // A phone's width: a headless window is never narrower than 500.
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  }, 60_000);

  beforeEach(async () => {
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/settings` });
    await until("innerWidth === 390 && !!document.querySelector('.set-index-list')");
  });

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

  it("lists the tabs as a page, opens one with a way back, and goes back to the list", async () => {
    // The list is the page: no rail, no pane.
    expect(await value(shown(".set-index-list"))).toBe(true);
    expect(await value(shown(".set-side"))).toBe(false);
    expect(await value(shown(".set-pane"))).toBe(false);
    await until(`document.querySelector('.set-index-list')?.textContent.includes("Vault locked")`);
    await tap('.set-index-list a[href="#/settings/security"]');
    await until(`location.hash === "#/settings/security" && ${shown(".set-pane")} && document.querySelector(".set-bar .page-bar-title")?.textContent === "Security"`);
    expect(await value(shown(".set-index-list"))).toBe(false);
    expect(await value(shown(".set-bar .page-bar-back"))).toBe(true);
    // Nothing runs off the right edge.
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(390);
    await tap(".set-bar .page-bar-back");
    await until(`location.hash === "#/settings" && ${shown(".set-index-list")}`);
  }, 30_000);

  it("saves a change at once, says what was kept, and puts it back on Undo", async () => {
    await tap('.set-index-list a[href="#/settings/behaviour"]');
    const steps = 'input[aria-label="Steps in a turn"]';
    await until(`document.querySelector(${JSON.stringify(steps)})?.value === "10"`);
    await tap(steps);
    await value(`(() => { const e = document.querySelector(${JSON.stringify(steps)}); e.select(); })()`);
    await raw("Input.insertText", { text: "500" });
    await raw("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await until(`[...document.querySelectorAll(".kos-toast-title")].some((t) => t.textContent.includes("Steps in a turn set to 100, the most allowed"))`);
    expect(await value(`document.querySelector(${JSON.stringify(steps)}).value`)).toBe("100");
    expect(await value<{ body: { behaviour: { maxSteps: number } } }[]>("window.posted").then((p) => p.map((x) => x.body.behaviour.maxSteps))).toEqual([500]);
    // The toast sits clear of the field it speaks of, and its Undo is a real press away.
    await tap(".kos-toast-act");
    await until(`document.querySelector(${JSON.stringify(steps)}).value === "10"`);
    expect(await value<{ body: { behaviour: { maxSteps: number } } }[]>("window.posted").then((p) => p.map((x) => x.body.behaviour.maxSteps))).toEqual([500, 10]);
    await until(`[...document.querySelectorAll(".kos-toast-title")].some((t) => t.textContent.startsWith("Put back"))`);
  }, 30_000);
});
