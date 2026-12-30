import type { ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devtoolsOf, startChrome } from "@kos/shared/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { stopChrome } from "./chrometest.js";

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
import { startHistory, ToastHost } from "@kos/kit";
import kitCss from "@kos/kit/kit.css";
import appCss from "./styles.css";
import { hrefFor, parseRoute } from "./routes.js";
import { SettingsPage } from "./SettingsPage.js";

const how = { engine: "api", autoFix: false, jobsPostUnasked: false, maxSteps: 10, screenSteps: 40, fixSteps: 24, selfPromptsPerHour: 10, catchUpHours: 3, agentMinutes: 15, agentTurns: 60, stallMinutes: 3, approvalMinutes: 30, approvalExpiryHours: 24, heartbeatMinutes: 0, memoryExtraction: false, smartContext: true, extractEveryChars: 6000, memoryDecideAbove: 80, undoDays: 14 };
const retention = { maxChars: 120000, maxToolResultChars: 20000, maxExchanges: 40, autoTrim: true };
window.posted = [];
// As main.tsx does: Back steps through what the dashboard stamps.
startHistory();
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
  return h("main", { className: "ops-page ops-page--list ops-page--split" }, h(SettingsPage, { ...props, onPlace: (section, sub) => (location.hash = hrefFor({ name: "settings", ...(section ? { section } : {}), ...(sub ? { sub } : {}) })) }), h(ToastHost));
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

  /** How far across the tab's page is, in px. */
  const ACROSS = `new DOMMatrixReadOnly(getComputedStyle(document.querySelector(".list-over")).transform).m41`;
  const AT_REST = `!document.querySelector(".list-over.is-floating")`;
  /** The page at rest, and how far its bar is from where the last frame moving drew it. */
  const SETTLED = `(() => ({ hash: location.hash, list: !!document.querySelector(".set-index-list"), sideways: document.documentElement.scrollWidth > innerWidth, step: Math.round(document.querySelector(".set-page .settings-page").getBoundingClientRect().top - window.LAST_TOP) }))()`;
  interface Frame { x: number; list: boolean; title: string }
  /** `act`, then each frame the page is drawn moving, until it is at rest. */
  const film = (act: string): Promise<Frame[]> => value(`(async () => {
    const frames = [];
    const frame = () => new Promise(requestAnimationFrame);
    ${act};
    let moved = false;
    for (const end = performance.now() + 3000; performance.now() < end; await frame()) {
      const over = document.querySelector(".list-over.is-floating");
      if (!over && (moved || performance.now() > end - 2600)) break;
      if (!over) continue;
      moved = true;
      window.LAST_TOP = over.querySelector(".settings-page").getBoundingClientRect().top;
      frames.push({ x: ${ACROSS}, list: !!document.querySelector(".list-under .set-index-list"), title: over.querySelector(".page-bar-title").textContent });
    }
    await frame();
    return frames;
  })()`);

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", loader: { ".css": "text", ".svg": "text" }, define: { "process.env.NODE_ENV": '"production"' } })).outputFiles[0]!.text;
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root" data-phone=""></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-settings-chrome-"));
    chrome = startChrome(CHROME!, profile, ["--window-size=500,900"]);
    ws = new WebSocket(await devtoolsOf(chrome, profile));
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
    host?.close();
    // Its whole group gone first, then the profile: a helper writes it until it has gone.
    await stopChrome(chrome, profile);
  });

  it("lists the tabs as a page, opens one with a way back, and goes back to the list", async () => {
    // The list is the page: no rail, no pane.
    expect(await value(shown(".set-index-list"))).toBe(true);
    expect(await value(shown(".set-side"))).toBe(false);
    expect(await value(shown(".set-pane"))).toBe(false);
    await until(`document.querySelector('.set-index-list')?.textContent.includes("Vault locked")`);
    await tap('.set-index-list a[href="#/settings/security"]');
    await until(`location.hash === "#/settings/security" && ${shown(".set-pane")} && document.querySelector(".set-bar .page-bar-title")?.textContent === "Security"`);
    await until(AT_REST);
    expect(await value(shown(".set-index-list"))).toBe(false);
    expect(await value(shown(".set-bar .page-bar-back"))).toBe(true);
    // Nothing runs off the right edge.
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(390);
    await tap(".set-bar .page-bar-back");
    await until(`location.hash === "#/settings" && ${shown(".set-index-list")} && !document.querySelector(".set-pane")`);
  }, 30_000);

  it("lands on the card an address names, clear of the bar, and keeps the address", async () => {
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 420, deviceScaleFactor: 2, mobile: true });
    try {
      await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/settings/system/updates` });
      const card = `document.querySelector('.settings-card[data-field="Version and updates"]')`;
      await until(`!!${card} && ${card}.getBoundingClientRect().top >= document.querySelector(".set-bar").getBoundingClientRect().bottom && ${card}.getBoundingClientRect().top < 160`);
      expect(await value("location.hash")).toBe("#/settings/system/updates");
      // Back is the list of tabs, as from any other.
      await until(AT_REST);
      await tap(".set-bar .page-bar-back");
      await until(`location.hash === "#/settings"`);
    } finally {
      await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    }
  }, 30_000);

  it.each(["general", "models", "security"])("pushes %s in over the list and takes it back off, by its back and by the browser's", async (tab) => {
    const link = `.set-index-list a[href="#/settings/${tab}"]`;
    const coming = await film(`document.querySelector(${JSON.stringify(link)}).click()`);
    expect(coming.length, "the page on its way in").toBeGreaterThan(3);
    expect(coming.every((f) => f.list), "the list under it").toBe(true);
    expect(coming[0]!.x).toBeGreaterThan(195);
    expect(coming.at(-1)!.x).toBeLessThan(40);
    // Where it rests is where it stopped: no step as it becomes the window's own.
    expect(await value(SETTLED)).toEqual({ hash: `#/settings/${tab}`, list: false, sideways: false, step: 0 });
    for (const back of ["document.querySelector('.set-bar .page-bar-back').click()", "history.back()"]) {
      const going = await film(back);
      expect(going.length, "the page on its way out").toBeGreaterThan(3);
      expect(going.every((f) => f.list), "the list under it").toBe(true);
      expect(going.at(-1)!.x).toBeGreaterThan(195);
      expect(new Set(going.map((f) => f.title)).size, "it keeps its title").toBe(1);
      expect(await value("location.hash")).toBe("#/settings");
      expect(await value("!!document.querySelector('.set-pane')")).toBe(false);
      if (back !== "history.back()") await film(`document.querySelector(${JSON.stringify(link)}).click()`);
    }
  }, 30_000);

  it("follows a finger pulled from the window's edge, and goes back to the list", async () => {
    await film(`document.querySelector('.set-index-list a[href="#/settings/security"]').click()`);
    const touch = (type: string, x: number): Promise<unknown> => raw("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: 400 }] });
    await touch("touchStart", 4);
    for (let i = 1; i <= 10; i += 1) await touch("touchMove", 4 + 23 * i);
    expect(await value(`${ACROSS} > 150 && !!document.querySelector(".list-under .set-index-list")`)).toBe(true);
    await touch("touchEnd", 234);
    await until(`location.hash === "#/settings" && ${shown(".set-index-list")} && !document.querySelector(".set-pane")`);
  }, 30_000);

  /** The steps a turn may take, typed over and not yet left. */
  const TYPED = `(() => { const e = document.querySelector('input[aria-label="Steps in a turn"]'); e.focus(); e.select(); })()`;
  const SAVED = `window.posted.some((p) => p.body.behaviour?.maxSteps === 37) && [...document.querySelectorAll(".kos-toast")].some((t) => t.querySelector(".kos-toast-act"))`;
  const typeSteps = async (): Promise<void> => {
    await film(`document.querySelector('.set-index-list a[href="#/settings/behaviour"]').click()`);
    await until(`document.querySelector('input[aria-label="Steps in a turn"]')?.value === "10"`);
    await value(TYPED);
    await raw("Input.insertText", { text: "37" });
    expect(await value("window.posted.length")).toBe(0);
  };
  const finger = (type: string, x: number): Promise<unknown> => raw("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: 700 }] });

  it("saves what is typed in a tab as it is pulled off, and keeps it in a tab let go back", async () => {
    await typeSteps();
    // Not far enough: the tab goes back in, its words with it.
    await finger("touchStart", 4);
    for (const x of [20, 34, 48, 62, 70]) await finger("touchMove", x);
    await pause(200);
    await finger("touchMove", 70);
    await finger("touchEnd", 70);
    await until(`${AT_REST} && ${shown(".set-pane")}`);
    await until(SAVED);
    expect(await value(`[location.hash, document.querySelector('input[aria-label="Steps in a turn"]').value]`)).toEqual(["#/settings/behaviour", "37"]);
    await value(`window.posted.length = 0`);
    await value(TYPED);
    await raw("Input.insertText", { text: "38" });
    await finger("touchStart", 4);
    for (let i = 1; i <= 10; i += 1) await finger("touchMove", 4 + 23 * i);
    await finger("touchEnd", 234);
    await until(`location.hash === "#/settings" && !document.querySelector(".set-pane")`);
    expect(await value(`window.posted.map((p) => p.body.behaviour.maxSteps)`)).toEqual([38]);
  }, 30_000);

  it.each(["no-preference", "reduce"])("saves what is typed in a tab as the browser's Back leaves it (motion: %s)", async (motion) => {
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: motion }] });
    try {
      await typeSteps();
      await value("history.back()");
      await until(`location.hash === "#/settings" && !document.querySelector(".set-pane")`);
      await until(SAVED);
      expect(await value("window.posted.length")).toBe(1);
    } finally {
      await raw("Emulation.setEmulatedMedia", { features: [] });
    }
  }, 30_000);

  it("goes back to the tab that sent it, then to the one before", async () => {
    await value(`(location.hash = "#/settings/models", 1)`);
    await until(`${AT_REST} && document.querySelector(".set-bar .page-bar-title")?.textContent === "Models"`);
    await value(`(location.hash = "#/settings/security", 1)`);
    await until(`document.querySelector(".set-bar .page-bar-title")?.textContent === "Security"`);
    await tap(".set-bar .page-bar-back");
    await until(`document.querySelector(".set-bar .page-bar-title")?.textContent === "Models"`);
    // Out to the list, where the next begins.
    await film("history.back()");
    await until(`location.hash === "#/settings" && ${shown(".set-index-list")} && !document.querySelector(".set-pane")`);
  }, 30_000);

  it("acts on what a search found once, not in the next tab opened", async () => {
    await tap('.set-bar [aria-label="Search settings"]');
    await until(`document.activeElement?.matches(".set-bar input")`);
    await raw("Input.insertText", { text: "steps in a turn" });
    await until(`!!document.querySelector(".set-index-found .set-result")`);
    await tap(".set-index-found .set-result");
    await until(`document.activeElement?.getAttribute("aria-label") === "Steps in a turn"`);
    await film("history.back()");
    // The tab with the same setting in it, by its own row.
    await film(`document.querySelector('.set-index-list a[href="#/settings/behaviour"]').click()`);
    await pause(400);
    expect(await value(`!!document.querySelector(".set-pane") && !document.querySelector(".set-pane").contains(document.activeElement)`)).toBe(true);
  }, 30_000);

  it("keeps what is typed in a tab as the phone is turned on its side and back", async () => {
    await film(`document.querySelector('.set-index-list a[href="#/settings/general"]').click()`);
    await value(`(() => { window.FIELD = document.querySelector(".set-pane input:not([type=checkbox])"); window.FIELD.focus(); window.FIELD.select(); })()`);
    await raw("Input.insertText", { text: "Ada L" });
    try {
      await raw("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
      await until("innerWidth === 844");
      expect(await value("window.FIELD.isConnected && window.FIELD.value === 'Ada L' && document.activeElement === window.FIELD")).toBe(true);
    } finally {
      await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    }
    await until("innerWidth === 390");
    expect(await value("window.FIELD.isConnected && window.FIELD.value === 'Ada L'")).toBe(true);
  }, 30_000);

  it("changes at once under reduced motion", async () => {
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    try {
      const link = `document.querySelector('.set-index-list a[href="#/settings/models"]').click()`;
      expect((await film(link)).filter((f) => f.x !== 0)).toEqual([]);
      expect(await value(shown(".set-pane"))).toBe(true);
      expect(await film("history.back()")).toEqual([]);
      expect(await value(shown(".set-index-list"))).toBe(true);
    } finally {
      await raw("Emulation.setEmulatedMedia", { features: [] });
    }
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
