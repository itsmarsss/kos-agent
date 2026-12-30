import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import type { Plugin } from "esbuild";

import { launchChrome } from "../chrometest.js";
import type { Viewport } from "./pages.js";

/**
 * The scan's rig: the dashboard as main.tsx draws it, its reads answered by
 * the made-up host phonetaps.chrome.test.ts uses (phonetaps.fixture.json,
 * and answers.json for the reads it has none for),
 * with probe.ts beside it as `window.phoneProbe`; and a browser to open it
 * in, behind one small interface so Chrome and WebKit are driven alike.
 */

export const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));

/** Without a Chrome a file skips itself, which on a runner would count as run: there it is a fault (a new image, a moved path). */
export function needsChrome(found: string | undefined = CHROME, ci: string | undefined = process.env.CI): void {
  if (ci && !found) throw new Error("No Chrome where CHROME looks (phonechecks/harness.ts), so the phone checks would not run at all.");
}

const BOUND_MS = 30_000;

/** The fixture's day, noon in UTC, ticking from there (as phonetaps.chrome.test.ts pins it). */
const CLOCK = `(() => {
  const start = Date.parse("2026-12-16T12:00:00Z") - performance.now();
  const Real = Date;
  class Pinned extends Real {
    constructor(...args) { if (args.length) super(...args); else super(start + performance.now()); }
    static now() { return start + performance.now(); }
  }
  globalThis.Date = Pinned;
})();`;

const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, MotionConfig, domMax } from "motion/react";
import { App } from "../App.js";
import kitCss from "@kos/kit/kit.css";
import barsCss from "@kos/kit/scrollbars.css";
import appCss from "../styles.css";
import touchCss from "../touch.css";
import * as probe from "./probe.js";
const style = document.createElement("style");
style.textContent = kitCss + barsCss + appCss + touchCss;
document.head.append(style);
document.documentElement.dataset.theme = "dark";
const answers = window.ANSWERS;
Object.assign(answers["/api/status"], { theme: "dark", drawn: "dark" });
// Reads the made-up host has no answer for: each fails the scan (probe.ts, broken), since what is drawn from {} is not the page.
window.UNANSWERED = [];
// Reads on their way: until they land the page has not settled.
window.READING = 0;
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
// A secret nobody used has a list of uses all the same: every one is answered, not only the one the fixture opens.
for (const { handle } of answers["/api/secrets"].secrets) byPath["/api/secrets/" + encodeURIComponent(handle) + "/uses"] ??= { uses: [] };
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const key = url.pathname + url.search;
  const body = key in answers ? answers[key] : url.pathname in byPath ? byPath[url.pathname] : ((init?.method ?? "GET") === "GET" && window.UNANSWERED.push(key), {});
  // A host slow to answer, for a page opened under /late.
  if (location.pathname.startsWith("/late")) {
    window.READING += 1;
    await new Promise((r) => setTimeout(r, 900));
    window.READING -= 1;
  }
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
window.phoneProbe = probe;
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(MotionConfig, { reducedMotion: "user" }, h(App))));
`;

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

export interface Host {
  base: string;
  close(): void;
}

export async function startHost(): Promise<Host> {
  const { build } = await import("esbuild");
  const here = import.meta.dirname;
  const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: ["chrome120", "safari17"], logLevel: "silent", jsx: "automatic", loader: { ".css": "text", ".svg": "text", ".woff2": "empty", ".woff": "empty", ".ttf": "empty" }, define: { "process.env.NODE_ENV": '"production"' }, plugins: [rawText] })).outputFiles[0]!.text;
  // The shared made-up host, and over it this scan's own answers: the reads that host has none for, and those it answers with nothing to see.
  const answers = JSON.stringify({ ...(JSON.parse(readFileSync(join(here, "..", "phonetaps.fixture.json"), "utf8")) as object), ...(JSON.parse(readFileSync(join(here, "answers.json"), "utf8")) as object) });
  const server = createServer((req, res) => {
    if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
    res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script>${CLOCK}window.ANSWERS = ${answers};</script></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => void server.close() };
}

/** A browser, as much of one as the scan asks for. */
export interface Driver {
  engine: string;
  version: string;
  /** The window's size and kind; set before a page is opened. */
  viewport(view: Viewport): Promise<void>;
  reducedMotion(on: boolean): Promise<void>;
  open(url: string): Promise<void>;
  /** An expression's value in the page; a promise is awaited. */
  evaluate<T>(expression: string): Promise<T>;
  close(): Promise<void>;
}

export async function chromeDriver(): Promise<Driver> {
  if (!CHROME) throw new Error("no Chrome on this machine");
  const chrome = await launchChrome(CHROME, { prefix: "kos-phonescan-chrome-", args: ["--window-size=1400,950", "--hide-scrollbars"] });
  const ws = new WebSocket(chrome.wsUrl);
  await new Promise((r) => (ws.onopen = r));
  let n = 0;
  let session = "";
  const wait = new Map<number, (m: { result?: Record<string, unknown>; error?: { message: string } }) => void>();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as { id?: number };
    if (m.id) wait.get(m.id)?.(m as never);
  };
  const raw = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const id = ++n;
      const timer = setTimeout(() => (wait.delete(id), reject(new Error(`Chrome did not answer ${method}`))), BOUND_MS);
      wait.set(id, (m) => (clearTimeout(timer), wait.delete(id), m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result ?? {})));
      ws.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }));
    });
  const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
  session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
  await raw("Page.enable");
  const { product } = (await raw("Browser.getVersion")) as { product: string };
  await raw("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
  // A page nobody looks at is still drawn: its timers and animations run as a seen one's do.
  await raw("Emulation.setFocusEmulationEnabled", { enabled: true });
  let phone = false, reduced = false;
  const media = (): Promise<unknown> =>
    raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: phone ? "coarse" : "fine" }, { name: "hover", value: phone ? "none" : "hover" }, { name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" }, { name: "prefers-color-scheme", value: "dark" }] });
  return {
    engine: "chrome",
    version: product.replace(/^Headless/, ""),
    async viewport(view) {
      phone = view.name === "phone";
      await raw("Emulation.setDeviceMetricsOverride", { width: view.width, height: view.height, deviceScaleFactor: 1, mobile: phone });
      await raw("Emulation.setTouchEmulationEnabled", { enabled: phone, maxTouchPoints: 5 });
      await media();
    },
    async reducedMotion(on) {
      reduced = on;
      await media();
    },
    async open(url) {
      await raw("Page.navigate", { url });
    },
    async evaluate<T>(expression: string): Promise<T> {
      const out = (await raw("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
      if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? "the page threw");
      return out.result.value;
    },
    async close() {
      ws.close();
      await chrome.close();
    },
  };
}
