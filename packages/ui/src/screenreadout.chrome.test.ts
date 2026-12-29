import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * Settings, System, Screen in a real Chrome at a phone's size: every figure
 * the device measures is a row with a number in it; a turn of the device on
 * another page is in the log when the card is opened, with that page's
 * name; swipes move the live rows and never the log; the probe takes no
 * room; and Copy takes all of it as plain text. Nothing leans on hover: the
 * window has a finger and no pointer. The host is a stub in the page.
 * Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
/** The recorder's burst window (LOG_BURST_MS in screenreadout.ts): changes further apart are entries of their own. */
const LOG_BURST_MS = 1000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The page: the shell's boxes around Settings' System tab, the stylesheets, and a host that answers from memory. */
const ENTRY = `
import { createElement as h, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax } from "motion/react";
import { ToastHost } from "@kos/kit";
import kitCss from "@kos/kit/kit.css";
import appCss from "./styles.css";
import touchCss from "./touch.css";
import { SettingsPage } from "./SettingsPage.js";
import { startScreenRecorder } from "./settings/screenrecorder.js";

const how = { engine: "api", autoFix: false, jobsPostUnasked: false, maxSteps: 10, screenSteps: 40, fixSteps: 24, selfPromptsPerHour: 10, catchUpHours: 3, agentMinutes: 15, agentTurns: 60, stallMinutes: 3, approvalMinutes: 30, approvalExpiryHours: 24, heartbeatMinutes: 0, memoryExtraction: false, smartContext: true, extractEveryChars: 6000, memoryDecideAbove: 80, undoDays: 14 };
const retention = { maxChars: 120000, maxToolResultChars: 20000, maxExchanges: 40, autoTrim: true };
const answers = {
  "/api/settings": () => ({ workspace: "/home/ada/workspace", profile: { name: "Ada", timezone: "UTC", ownerId: "owner_1a2b" }, retention, retentionDefaults: retention, buildModel: null, halted: false, envPath: "/home/ada/.kos/env", envWritable: true, secrets: {}, settings: {}, sitesUrl: null, host: { contained: true, platform: "linux", finder: false, imessage: false } }),
  "/api/settings/behaviour": () => ({ behaviour: how, defaults: how, limits: { maxSteps: [1, 100] } }),
  "/api/status": () => ({ halted: false, queueDepth: 0, crons: 0, pendingApprovals: 0 }),
  "/api/secrets/status": () => ({ state: "locked", slots: [], scrubbed: 0 }),
  "/api/connections": () => ({ accounts: [], primary: null, clients: { google: { problem: "not set" }, microsoft: { problem: "not set" } }, redirectUris: { google: "", microsoft: "" } }),
  "/api/devices": () => ({ devices: [], settings: { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" } }),
  "/api/update": () => ({ version: null, installed: false, running: false, status: null, config: { enabled: false, hour: 4 }, requested: null, available: null }),
};
window.fetch = async (input) => {
  const url = new URL(typeof input === "string" ? input : input.url, location.href);
  const answer = answers[url.pathname];
  return new Response(JSON.stringify(answer ? answer() : {}), { status: answer ? 200 : 404, headers: { "content-type": "application/json" } });
};
window.copied = null;
navigator.clipboard.writeText = async (text) => void (window.copied = text);
const style = document.createElement("style");
style.textContent = kitCss + appCss + touchCss;
document.head.append(style);
document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") ?? "light";
// As main.tsx does: the recorder runs from the app's start, on every page.
startScreenRecorder();
function App() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const page = hash.startsWith("#/settings") ? h(SettingsPage, { tab: "system" }) : h("p", { id: "elsewhere" }, "Chats");
  return h("div", { className: "app" }, h("main", { className: "ops-page ops-page--list ops-page--split" }, page, h(ToastHost)));
}
createRoot(document.getElementById("root")).render(h(StrictMode, null, h(LazyMotion, { features: domMax, strict: true }, h(App))));
`;

/** Every row of the readout, and what its value must look like. */
const N = String.raw`-?\d+(\.\d+)?`;
const ROWS: Array<[label: string, value: RegExp]> = [
  ["Window", /^390 × 844$/],
  ["Fixed layer t / b / h", /^0 \/ 844 \/ 844$/],
  ["--window-h h / bottom", /^844 \/ 844$/],
  ["vh / svh / dvh / lvh", /^844 \/ 844 \/ 844 \/ 844$/],
  ["Visual viewport", /^390 × 844, scale 1$/],
  ["clientHeight", /^844$/],
  ["Safe area t / r / b / l", /^0 \/ 0 \/ 34 \/ 0$/],
  ["--kb-inset", /^(unset|\d+px)$/],
  ["data-scroll-lock", /^unset$/],
  ["Installed", /^No$/],
  ["Device screen", new RegExp(`^${N} × ${N} @${N}x$`)],
  ["Editing", /^No$/],
  ["scrollY / scrollTop", new RegExp(`^${N} / ${N}$`)],
  ["Visual offsetTop / pageTop", new RegExp(`^${N} / ${N}$`)],
  ["Scroll height root / body", new RegExp(`^${N} / ${N}$`)],
  ["Shell .app", new RegExp(`^bottom ${N} of 844$`)],
  ["Shell .ops-page", new RegExp(`^bottom ${N} of 844$`)],
  ["Shell foot", /^none$/],
  ["User agent", /^Mozilla\/5\.0 .*…$/],
];

describe.skipIf(!CHROME)("Settings' Screen readout on a phone, in a real Chrome", () => {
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
  const until = async (expression: string, what: string): Promise<void> => {
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(expression).catch(() => false)); await pause(50)) if (Date.now() >= end) throw new Error(`${what} did not happen`);
  };
  /** The card's rows as the page draws them: each label and its value. */
  const rows = (): Promise<Record<string, string>> =>
    value(`Object.fromEntries([...document.querySelectorAll('.settings-card[data-field="Screen"] .setting-row')].map((r) => [r.dataset.field, r.querySelector(".setting-value")?.textContent ?? ""]))`);
  /** A real press at the middle of an element, as a finger's. */
  const tap = async (selector: string): Promise<void> => {
    const at = await value<{ x: number; y: number }>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
  };
  const frame = async (width: number, height: number): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: import.meta.dirname, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", loader: { ".css": "text", ".svg": "text" }, define: { "process.env.NODE_ENV": '"production"' } })).outputFiles[0]!.text;
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-phone=""><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    // No hover anywhere: the engine's own setting, and the media a phone answers.
    chrome = await launchChrome(CHROME!, { prefix: "kos-screenreadout-chrome-", args: ["--window-size=500,900", "--hide-scrollbars", "--blink-settings=primaryHoverType=1,availableHoverTypes=1"] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await frame(390, 844);
    await raw("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await raw("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: 34 } });
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] });
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    host?.close();
    await chrome?.close();
  });

  const TURN = "chats: Window 390 × 844 → 844 × 390";
  const changes = (): Promise<string[]> => value(`[...document.querySelectorAll("[data-screen-change]")].map((p) => p.textContent)`);

  it("shows every figure as a row, a turn made on another page in its log, swipes live and unlogged, and copies all of it", async () => {
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/chats` });
    await until(`innerWidth === 390 && !!document.querySelector("#elsewhere") && !!document.querySelector("[data-screen-probe]")`, "the app started");
    expect(await value<boolean>(`matchMedia("(hover: none)").matches`)).toBe(true);
    // The probe draws nothing and takes no room: the page is as tall and as wide with it as without.
    expect(await value<string>(`getComputedStyle(document.querySelector("[data-screen-probe]")).visibility`)).toBe("hidden");
    const sized = `JSON.stringify([document.documentElement.scrollHeight, document.documentElement.scrollWidth, document.body.scrollHeight])`;
    const withProbe = await value<string>(sized);
    expect(await value<string>(`(() => { const p = document.querySelector("[data-screen-probe]"); p.style.display = "none"; const s = ${sized}; p.style.display = ""; return s; })()`)).toBe(withProbe);

    // The device on its side and back, on a page that is not Settings.
    await pause(LOG_BURST_MS + 100);
    await frame(844, 390);
    await until("innerWidth === 844", "the turn");
    await pause(LOG_BURST_MS + 100);
    await frame(390, 844);
    await until("innerWidth === 390", "the turn back");
    await pause(300);

    await value(`(location.hash = "#/settings/system", true)`);
    await until(`!!document.querySelector('.settings-card[data-field="Screen"] [data-field="User agent"]') && !!document.querySelector('.settings-card[data-field="Restart"]')`, "the Screen card drawn");
    await pause(300);
    const shown = await rows();
    for (const [label, pattern] of ROWS) expect(shown[label], label).toMatch(pattern);
    expect(Object.keys(shown)).toEqual([...ROWS.map(([label]) => label), "Changes"]);
    // Nothing runs off the right edge, and every figure's row is one height, the user agent's too (Changes grows with its log).
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(390);
    const heights = await value<number[]>(`[...document.querySelectorAll('.settings-card[data-field="Screen"] .setting-row')].slice(0, -1).map((r) => Math.round(r.getBoundingClientRect().height))`);
    expect(new Set(heights).size, `row heights ${heights.join(",")}`).toBe(1);
    // What happened on Chats is here, by its page and its time.
    const logged = await changes();
    expect(logged.some((line) => new RegExp(`^\\d\\d:\\d\\d:\\d\\d ${TURN}`).test(line)), logged.join(" | ")).toBe(true);
    expect(logged.some((line) => line.includes("chats: Window 844 × 390 → 390 × 844"))).toBe(true);

    // Ten swipes, each its own: the rows follow, the log does not move.
    for (let i = 1; i <= 10; i++) {
      await value(`(scrollTo(0, ${i * 60}), true)`);
      await pause(120);
    }
    await until(`document.querySelector('[data-field="scrollY / scrollTop"] .setting-value')?.textContent === "600 / 600"`, "the scroll read");
    expect(await changes()).toEqual(logged);

    await tap('.settings-card[data-field="Screen"] .settings-card-action button');
    await until("typeof window.copied === 'string'", "the copy");
    const copied = (await value<string>("window.copied")).split("\n");
    expect(copied[0]).toBe("Window: 390 × 844");
    expect(copied[1]).toBe("Fixed layer t / b / h: 0 / 844 / 844");
    expect(copied.find((line) => line.startsWith("User agent: "))).toMatch(/Chrome\//);
    expect(copied.slice(copied.indexOf("Changes:") + 1).some((line) => line.includes(TURN))).toBe(true);
    await until(`document.querySelector('.settings-card[data-field="Screen"] .settings-card-action button').textContent === "Copied"`, "Copied said");
  }, 60_000);
});
