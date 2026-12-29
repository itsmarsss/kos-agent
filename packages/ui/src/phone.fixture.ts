import { readFileSync } from "node:fs";
import { join } from "node:path";

import { chromePage } from "./chromepage.js";

/**
 * What the suites of the dashboard on a phone share: every page of it, as
 * main.tsx draws it, in a 390 px window under a finger, with a scratch
 * host's made-up answers (phonetaps.fixture.json).
 */

/** The fixture's day, noon in UTC: the calendar asks for its span by date, so on another day its reads would find nothing. */
const OPENED = "2026-12-16T12:00:00Z";

/** With `?ask=` in the address, the fixture's first ask waits in that conversation, so its chat draws the card. */
const ASKED = `(() => {
  const chat = new URLSearchParams(location.search).get("ask");
  if (chat) window.ANSWERS["/api/approvals"] = [{ ...window.ANSWERS["/api/inbox"].approvals[0], conversationId: chat }];
})();`;

/** The dashboard as main.tsx draws it, its reads answered from the fixture: by path and query, else by path, else nothing. */
const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax, MotionConfig } from "motion/react";
import { clearToasts, Row, toast } from "@kos/kit";
import { App } from "./App.js";
import { startHistory } from "./navhistory.js";
import { keepScroll } from "./scrollmemory.js";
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
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const key = url.pathname + url.search;
  // A read of a path the fixture does not hold is answered as the host answers one it does not serve: 404, which each reader handles; never an empty 200 a page would take for its data.
  const known = key in answers || url.pathname in byPath;
  if (!known && (init?.method ?? "GET") === "GET" && !(input instanceof Request && input.method !== "GET")) return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
  const body = key in answers ? answers[key] : url.pathname in byPath ? byPath[url.pathname] : {};
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
};
Object.assign(window, { toast, clearToasts });
window.EventSource = class { close() {} addEventListener() {} };
// Silent, until a test has the host say something on it.
window.WebSocket = class { constructor() { window.SOCKET = this; } close() {} addEventListener() {} send() {} tell(said) { this.onmessage?.({ data: JSON.stringify(said) }); } };
startHistory();
keepScroll();
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(MotionConfig, { reducedMotion: "user" }, h(App))));
// A row that opens and does not choose, as a blob's own chats are: its lead is words, not a control.
window.mountRow = () => {
  window.rowOpened = 0;
  const box = document.createElement("div");
  box.id = "lone-row";
  box.style.cssText = "position: fixed; inset: 200px 10px auto; z-index: 999; background: var(--bg)";
  document.body.append(box);
  createRoot(box).render(h("ul", { className: "list-rows" }, h(Row, { id: "own", title: "Its own chat", lead: h("span", null, "C"), onOpen: () => window.rowOpened++ })));
};
`;

const answers = readFileSync(join(import.meta.dirname, "phonetaps.fixture.json"), "utf8");
export const page = chromePage({
  prefix: "kos-phonetaps-chrome-",
  entry: ENTRY,
  head: () => `<script>window.ANSWERS = ${answers};${ASKED}</script>`,
  time: { at: OPENED },
  args: ["--window-size=500,900", "--hide-scrollbars"],
});
const { raw } = page;

/** Every page of the dashboard, by its address. */
export const PAGES = ["/chats/primary%3Aowner", "/chats", "/projects", "/project/bakery", "/settings", "/settings/general", "/settings/memory", "/settings/security", "/settings/models", "/files", "/memory", "/runs", "/schedule", "/builds", "/inbox", "/artifacts", "/blobs", "/blobs/recap", "/home", "/calendar", "/usage", "/secrets"];

/** The dashboard opened anew at a route. */
export const go = (route: string, query = ""): Promise<unknown> => raw("Page.navigate", { url: `${page.base()}/?n=${Math.random()}${query}#${route}` });

/** Its Chrome started, the window a phone's under a finger. */
export const startPhone = async (): Promise<void> => {
  await page.start();
  await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await raw("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] });
};
