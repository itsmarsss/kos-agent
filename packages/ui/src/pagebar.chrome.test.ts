import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * The page bar on a phone, in a real Chrome at 390 wide: one bar, not the
 * phone bar over a page head; it stays at the top as the page scrolls, with
 * its hairline once the page runs under it; and the sidebar is a press away
 * through the menu button the bar holds. The shell is the dashboard's own
 * sidebar and sheets around a long page. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The page: the sidebar and its phone bar, then a list page under its PageBar, long enough to scroll. */
const ENTRY = `
import { createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax } from "motion/react";
import { PageBar, PageBarShell } from "@kos/kit";
import kitCss from "@kos/kit/kit.css";
import appCss from "./styles.css";
import { PhoneMenuButton, Sidebar } from "./Sidebar.js";
window.fetch = async () => new Response("{}", { headers: { "content-type": "application/json" } });
const style = document.createElement("style");
style.textContent = kitCss + appCss;
document.head.append(style);
document.documentElement.dataset.theme = "light";
const noop = () => undefined;
// One route for the life of the page, as the dashboard keeps it: a new one each render would read as a move and shut the drawer.
const route = { name: "inbox" };
function Shell() {
  const [open, setOpen] = useState(false);
  const deep = location.hash === "#/deep";
  const menu = h(PhoneMenuButton, { className: "phonebar-menu page-bar-menu", inboxCount: 2, open, onOpen: () => setOpen(true) });
  const rows = Array.from({ length: 80 }, (_, i) => h("p", { key: i }, "Row " + i));
  return h("div", { className: "app" },
    h(Sidebar, { route, status: null, down: false, inboxCount: 2, busy: null, onSearch: noop, onAsk: noop, onBrowser: noop, browsing: false, onRefresh: noop, onSnapshot: noop, onOpenWorkspace: noop, onCopyWorkspace: noop, onToggleKill: noop, open, setOpen }),
    h("main", { className: "ops" },
      h(PageBarShell.Provider, { value: { menu } },
        h("div", { className: "ops-page ops-page--list" },
          h(PageBar, { title: deep ? "Ingredient costs" : "Inbox", crumbs: deep ? [{ label: "Artifacts", href: "#/" }] : [], ...(deep ? { back: { label: "Back to Artifacts", onBack: noop } } : {}), actions: h("button", { type: "button", className: "btn btn--primary" }, "New") }),
          ...rows))));
}
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(Shell)));
`;

describe.skipIf(!CHROME)("the page bar on a phone, in a real Chrome", () => {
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
    profile = mkdtempSync(join(tmpdir(), "kos-pagebar-chrome-"));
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
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/` });
    await until("innerWidth === 390 && !!document.querySelector('.page-bar')");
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

  it("is the one bar at the top, 48 high (a finger's 44 and a little), the phone bar gone", async () => {
    expect(await value(shown(".phonebar"))).toBe(false);
    expect(await value(shown(".page-bar"))).toBe(true);
    expect(await value<number>("document.querySelector('.page-bar').getBoundingClientRect().height")).toBe(48);
    expect(await value<number>("document.querySelector('.page-bar').getBoundingClientRect().top")).toBe(0);
    // Nothing else sits over the page: the bar is the first thing drawn under the status bar.
    expect(await value<string>("document.elementFromPoint(200, 26).closest('header')?.className ?? ''")).toContain("page-bar");
  }, 30_000);

  it("stays at the top as the page scrolls, its hairline drawn only then", async () => {
    expect(await value<boolean>("document.querySelector('.page-bar').classList.contains('is-stuck')")).toBe(false);
    await value("window.scrollTo(0, 900)");
    await until("scrollY >= 900 && document.querySelector('.page-bar').classList.contains('is-stuck')");
    expect(await value<number>("document.querySelector('.page-bar').getBoundingClientRect().top")).toBe(0);
    expect(await value<string>("getComputedStyle(document.querySelector('.page-bar'), '::before').borderBottomColor")).not.toBe("rgba(0, 0, 0, 0)");
  }, 30_000);

  it("holds the menu button that opens the sidebar", async () => {
    expect(await value(shown(".page-bar .page-bar-menu"))).toBe(true);
    await tap(".page-bar .page-bar-menu");
    await until("document.querySelector('.side')?.classList.contains('is-open')");
    expect(await value<string | null>("document.querySelector('.side').getAttribute('role')")).toBe("dialog");
    expect(await value(shown(".side-backdrop"))).toBe(true);
  }, 30_000);

  it("leads with back, not the menu, on a page opened from another", async () => {
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/deep` });
    await until("!!document.querySelector('.page-bar-back')");
    expect(await value(shown(".page-bar-back"))).toBe(true);
    expect(await value(shown(".page-bar .page-bar-menu"))).toBe(false);
    // The parents fold away on a phone: the title alone.
    expect(await value(shown(".page-bar .crumb:not(.crumb--here)"))).toBe(false);
  }, 30_000);
});
