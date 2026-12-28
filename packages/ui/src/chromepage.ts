import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Plugin } from "esbuild";

import { launchChrome, type TestChrome } from "./chrometest.js";
import { FREE_FRAMES, pageTime, type PageTime } from "./chrometime.js";

/**
 * A page of the dashboard's own code in a real Chrome, for the suites that
 * test one page in several files (`*.chrome.test.ts`): its script built and
 * served, a Chrome with one tab whose time the test moves on
 * (chrometime.ts), and what a test asks of that tab. Test-only: nothing in
 * the dashboard imports it.
 */

/** The Chrome there is, if any: a suite is skipped without one. */
export const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 20_000;
/** How often a wait looks whether it is over. */
const LOOK_MS = 10;
export const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * How long a move was seen under way, in ms, of what was read of it, each as
 * [where, when]: from the first to the last that is neither where it began
 * nor where it ended. Frames come as fast as they are drawn here, so how many
 * there were says nothing of how long it took.
 */
export function underWay(read: readonly (readonly [number, number])[]): number {
  const between = read.filter(([where]) => Math.abs(where - read[0]![0]) > 0.5 && Math.abs(where - read.at(-1)![0]) > 0.5);
  return between.length ? between.at(-1)![1] - between[0]![1] : 0;
}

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

export interface PagePlan {
  /** The start of its Chrome's profile folder's name: kos-, then what is tested. */
  prefix: string;
  /** The page's script, in TypeScript, as if it stood in this folder. */
  entry: string;
  /** What the page's head holds, for the address it is opened at. */
  head: (at: URL) => string;
  /** The attributes of its html element. */
  root?: (at: URL) => string;
  time?: PageTime;
  args?: string[];
}

export interface ChromePage {
  start(): Promise<void>;
  /** Safe whatever start got to. */
  stop(): Promise<void>;
  /** Where it is served. */
  base(): string;
  /** A DevTools command to its tab. */
  raw(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** What an expression is in the page, waited for if it is a promise. */
  value<T>(expression: string): Promise<T>;
  /** At least `ms` of the page's own time gone by, and the page at rest after it: never for "soon after" (chrometime.ts). */
  pass(ms: number): Promise<void>;
  /** Until an expression is true in the page; one that throws is not yet. */
  until(expression: string, what?: string): Promise<void>;
}

export function chromePage(plan: PagePlan): ChromePage {
  let host: Server | undefined;
  let chrome: TestChrome | undefined;
  let ws: WebSocket | undefined;
  let session = "";
  let n = 0;
  const wait = new Map<number, (m: { result?: Record<string, unknown>; error?: { message: string } }) => void>();
  const raw = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const id = ++n;
      const timer = setTimeout(() => (wait.delete(id), reject(new Error(`Chrome did not answer ${method}`))), BOUND_MS);
      wait.set(id, (m) => (clearTimeout(timer), wait.delete(id), m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result ?? {})));
      ws!.send(JSON.stringify({ id, method, params, sessionId: session }));
    });
  const value = async <T>(expression: string): Promise<T> => {
    const out = (await raw("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? "the page threw");
    return out.result.value;
  };
  return {
    raw,
    value,
    pass: (ms) => value(`window.__pass(${ms})`),
    base: () => `http://127.0.0.1:${(host!.address() as AddressInfo).port}`,
    async until(expression, what = expression) {
      for (const end = Date.now() + BOUND_MS; !(await value<boolean>(expression).catch(() => false)); await pause(LOOK_MS)) if (Date.now() >= end) throw new Error(`${what} did not happen`);
    },
    async start() {
      const { build } = await import("esbuild");
      const app = (await build({ stdin: { contents: plan.entry, resolveDir: import.meta.dirname, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", jsx: "automatic", loader: { ".css": "text", ".svg": "text", ".woff2": "empty", ".woff": "empty", ".ttf": "empty" }, define: { "process.env.NODE_ENV": '"production"' }, plugins: [rawText] })).outputFiles[0]!.text;
      const server = createServer((req, res) => {
        const at = new URL(req.url ?? "/", "http://page");
        // Kept by Chrome, compiled too: a suite opens the page a hundred times.
        if (at.pathname === "/app.js") return void res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "max-age=3600" }).end(app);
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><html ${plan.root?.(at) ?? ""}><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${plan.head(at)}</head><body><div id="root" data-phone=""></div><script type="module" src="/app.js"></script></body></html>`);
      });
      host = server;
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      chrome = await launchChrome(CHROME!, { prefix: plan.prefix, args: [...(plan.args ?? []), ...FREE_FRAMES] });
      const line = (ws = new WebSocket(chrome.wsUrl));
      await new Promise((r) => (line.onopen = r));
      line.onmessage = (e) => {
        const m = JSON.parse(String(e.data)) as { id?: number };
        if (m.id) wait.get(m.id)?.(m as never);
      };
      const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
      session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
      await raw("Page.enable");
      await raw("Page.addScriptToEvaluateOnNewDocument", { source: pageTime(plan.time) });
      await raw("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
    },
    async stop() {
      ws?.close();
      host?.close();
      await chrome?.close();
    },
  };
}
