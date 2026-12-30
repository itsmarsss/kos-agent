import { readFileSync } from "node:fs";
import { join } from "node:path";

import { chromePage } from "./chromepage.js";

/**
 * What the suites of the dashboard's frame share: the dashboard as main.tsx
 * draws it, over phonetaps' made-up answers changed where one looks at them,
 * its window, and a finger on it.
 */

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
import { keepOneEntry } from "./navhistory.js";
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
if (isIosApp()) takeEdges(keepOneEntry().more);
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(App)));
`;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Helpers every read in the page shares: a box by selector (the last drawn match), and the foot insets the stylesheet declares (a control's, a message box's). */
const PAGE = `
window.boxOf = (sel) => { const e = [...document.querySelectorAll(sel)].filter((x) => x.getBoundingClientRect().height > 0).at(-1); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
window.footInset = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--foot-inset"));
window.boxFoot = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--box-foot"));
// An installed app, as iOS says it; and each touch's start, kept as the window first hears it, so whether the page prevented it is read once it has been through the page (a pushed page stops it going back up).
if (new URLSearchParams(location.search).has("installed")) {
  Object.defineProperty(navigator, "standalone", { value: true });
  // How many entries the browser says it holds: a test opens its pages one after another in one tab.
  const held = Number(new URLSearchParams(location.search).get("installed"));
  Object.defineProperty(History.prototype, "length", { get: () => held });
}
window.TOUCHES = [];
window.starts = () => window.TOUCHES.map((t) => ({ x: t.x, prevented: t.e.defaultPrevented }));
addEventListener("touchstart", (e) => window.TOUCHES.push({ x: e.touches[0].clientX, e }), { capture: true, passive: true });
// How the last touch ended, in this document: a swipe the browser kept for itself ends in a cancel, or in another page.
window.ended = null;
for (const type of ["touchend", "touchcancel"]) addEventListener(type, () => (window.ended = type), { capture: true, passive: true });
`;

export const DESK = { width: 1280, height: 800 };
export const PHONE = { width: 390, height: 844 };
/** An iPad upright, or a large phone on its side: the sidebar beside the page, and a home indicator. */
export const WIDE = { width: 1024, height: 768 };
/** A home indicator's inset, as an iPhone's. */
export const SAFE = 34;

const answers = readFileSync(join(import.meta.dirname, "phonetaps.fixture.json"), "utf8");
export const page = chromePage({
  prefix: "kos-shellgeometry-chrome-",
  entry: ENTRY,
  head: () => `<script>window.ANSWERS = ${answers};${PATCHES}${PAGE}</script>`,
  time: { at: OPENED },
  args: ["--window-size=1280,900", "--hide-scrollbars"],
});
const { raw, value, pass, until } = page;

/** The window: a desk's or a phone's (a finger, no hover), with the home indicator's inset or none. */
export const frame = async (size: { width: number; height: number }, safe = 0): Promise<void> => {
  const phone = size.width < 700;
  await raw("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: phone });
  await raw("Emulation.setTouchEmulationEnabled", { enabled: phone, maxTouchPoints: 5 });
  await raw("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: safe } });
  await raw("Emulation.setEmulatedMedia", { features: phone ? [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] : [] });
};
/** A page of the dashboard, drawn: its reads in and its boxes still. `installed`: as an app on the Home Screen whose browser holds that many history entries, 0 for a tab. */
export const open = async (route: string, ready: string, theme = "light", installed = 0): Promise<void> => {
  await raw("Page.navigate", { url: `${page.base()}/?n=${Math.random()}&theme=${theme}${installed ? `&installed=${installed}` : ""}#${route}` });
  await until(`typeof window.boxOf === "function" && !!document.querySelector(${JSON.stringify(ready)})`, `${route} drawn`);
  await pass(300);
};
export const box = (sel: string): Promise<Box | null> => value<Box | null>(`boxOf(${JSON.stringify(sel)})`);
export const touch = (type: string, x: number, y: number): Promise<Record<string, unknown>> => raw("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" || type === "touchCancel" ? [] : [{ x, y }] });
