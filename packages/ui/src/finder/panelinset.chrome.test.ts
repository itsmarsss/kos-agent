import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The finder in a project's panel, in a real Chrome with the dashboard's
 * own sheets: one inset, the panel's. Its rows run to the panel's edges,
 * the toolbar's divider spans what every other section's divider does, and
 * what a row and the toolbar lead with sits on the edge every other
 * section's content does, in the column beside the chat and in the drawer
 * a phone opens. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A project's panel as ChatsPage and ProjectPanel draw it: another section, then the files' card with a finder's toolbar and list. */
const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { Card } from "@kos/kit";
import { ListView } from "./ListView.js";
const noop = () => undefined;
const handlers = { selected: new Set(), lead: null, editing: null, over: null, press: noop, release: noop, open: noop, menu: noop, renamed: noop, drag: () => ({ draggable: true, onDragStart: noop, onDragEnd: noop }), drop: () => ({ onDragOver: noop, onDragLeave: noop, onDrop: noop }) };
let root;
window.mount = (width, drawer) => {
  root?.unmount();
  const box = document.getElementById("root");
  box.style.width = width + "px";
  root = createRoot(box);
  const rows = [["notes", "dir"], ["README.md", "file"]].map(([name, kind]) => ({ entry: { name, path: "projects/school/" + name, kind, size: 10, modifiedAt: 1 }, depth: 0 }));
  const panel = h("aside", { className: "project-panel", style: drawer ? {} : { width: "320px", height: "560px" } },
    h(Card, { title: "Tables", className: "project-panel-section" }, h("p", { className: "hint" }, "None yet")),
    h(Card, { title: "Files & folders", className: "project-panel-section project-files" },
      h("div", { className: "finder" },
        h("div", { className: "finder-toolbar" }, h("div", { className: "finder-nav" }, h("button", { className: "icon-btn", "aria-label": "Back" }, h("svg", { width: 14, height: 14 })), h("h2", { className: "finder-title" }, "School"))),
        h("div", { className: "finder-main" }, h(ListView, { rows, compact: true, sort: { key: "name", desc: false }, onSort: noop, onToggle: noop, h: handlers, empty: "Empty" })))));
  root.render(h("div", { className: "ops-page--full", style: { position: "relative", height: "600px" } },
    h("div", { className: "chats is-project" + (drawer ? " is-panel-drawer" : ""), style: { position: "relative", height: "100%" } }, panel)));
};
`;

interface Edges {
  panel: { left: number; right: number };
  section: number;
  /** The other section's divider: its card's top border. */
  divider: { left: number; right: number };
  toolbar: { left: number; right: number; lead: number };
  row: { left: number; right: number; lead: number };
}

describe.skipIf(!CHROME)("the finder in a project's panel, in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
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
  const value = async <T>(expression: string): Promise<T> => ((await raw("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result as { value: T }).value;
  /** Where things are drawn: the panel's inner edges (inside its border, its scrollbar hidden), the other section's title, the toolbar and the first row with what each leads with. */
  const edges = async (width: number, drawer: boolean): Promise<Edges> => {
    await value(`mount(${width}, ${drawer}); new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
    return value<Edges>(`(() => {
      const r = (sel) => document.querySelector(sel).getBoundingClientRect();
      const panel = document.querySelector(".project-panel");
      const p = panel.getBoundingClientRect();
      const left = p.left + panel.clientLeft;
      return {
        panel: { left, right: left + panel.clientWidth },
        section: r(".project-panel-section:not(.project-files) .card-title").left,
        divider: { left: r(".project-panel-section:not(.project-files)").left, right: r(".project-panel-section:not(.project-files)").right },
        toolbar: { left: r(".finder-toolbar").left, right: r(".finder-toolbar").right, lead: r(".finder-toolbar .icon-btn svg").left },
        row: { left: r(".finder-row").left, right: r(".finder-row").right, lead: r(".finder-row .finder-col--name > :first-child").left },
      };
    })()`);
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "tsx" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" } })).outputFiles[0]!.text;
    const css = ["../../../kit/src/kit.css", "../styles.css"].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-theme="light"><head><style>${css}</style></head><body style="margin:0"><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-panelinset-chrome-"));
    const port = 9950 + Math.floor(Math.random() * 40);
    chrome = spawn(CHROME!, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--use-mock-keychain", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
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
    await raw("Emulation.setDeviceMetricsOverride", { width: 1200, height: 700, deviceScaleFactor: 1, mobile: false });
    await raw("Page.navigate", { url: base });
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`typeof window.mount === "function"`).catch(() => false)); await pause(50)) if (Date.now() >= end) throw new Error("the page did not load");
  }, 60_000);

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

  for (const [where, width, drawer] of [["beside the chat", 1200, false], ["in a phone's drawer", 390, true]] as const) {
    it(`runs the rows to the panel's edges, the divider as wide as the others, and leads from the sections' edge, ${where}`, async () => {
      const e = await edges(width, drawer);
      expect(e.row.left).toBeCloseTo(e.panel.left, 0);
      expect(e.row.right).toBeCloseTo(e.panel.right, 0);
      // The toolbar's divider (its bottom border) starts and ends where every other section's does.
      expect(e.toolbar.left).toBeCloseTo(e.divider.left, 0);
      expect(e.toolbar.right).toBeCloseTo(e.divider.right, 0);
      // The row's first glyph and the toolbar's first button sit on the other section's content edge, not a second inset in.
      expect(Math.abs(e.row.lead - e.section)).toBeLessThanOrEqual(1);
      expect(Math.abs(e.toolbar.lead - e.section)).toBeLessThanOrEqual(7);
    });
  }
});
