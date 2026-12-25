import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * The first control of a sheet, in a real Chrome: opened by a press it is
 * marked quiet and draws no ring; opened by the keys it rings as usual; and
 * marked quiet while Chrome holds it focus-visible (a browser that ignores
 * `focusVisible: false`), it draws none whatever its ring is drawn with: the
 * Select's edge and shadow, a menu row's fill. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A dialog whose first control is the one the address names, opened by a button far from it, beside a field. */
const ENTRY = `
import { createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, MotionConfig, domMax } from "motion/react";
import kitCss from "@kos/kit/kit.css";
import appCss from "./styles.css";
import { Modal } from "./Modal.js";
import { Select } from "./Select.js";
const style = document.createElement("style");
style.textContent = kitCss + appCss;
document.head.append(style);
document.documentElement.dataset.theme = "light";
const FIRST = {
  select: () => h(Select, { value: "a", label: "Kind", onChange: () => undefined, options: [{ value: "a", label: "One" }, { value: "b", label: "Two" }] }),
  menu: () => h("button", { type: "button", className: "kos-menu-row" }, "Rename"),
  mode: () => h("button", { type: "button", className: "mode-menu-row" }, "Ask"),
};
function Shell() {
  const [open, setOpen] = useState(false);
  return h("main", null,
    h("input", { id: "field", "aria-label": "Words", style: { position: "fixed", left: 4, top: 60 } }),
    // As a composer's chip: its press leaves the focus in the field, whose focus always shows, so Chrome would ring what a script focuses next.
    h("button", { type: "button", id: "opener", style: { position: "fixed", left: 4, top: 4 }, onMouseDown: (e) => e.preventDefault(), onClick: () => setOpen(true) }, "Open"),
    h(Modal, { open, title: "Sheet", onClose: () => setOpen(false) }, FIRST[location.hash.slice(1)](), h("button", { type: "button", className: "btn" }, "Second")));
}
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(MotionConfig, { reducedMotion: "always" }, h(Shell))));
`;

interface Drawn {
  focused: boolean;
  quiet: boolean;
  outline: string;
  shadow: string;
  fill: string;
  edge: string;
}

describe.skipIf(!CHROME)("a sheet's first control, in a real Chrome", () => {
  let host: Server;
  let chrome: TestChrome | undefined;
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
  /** The page afresh with `first` as the dialog's first control, opened by a real press on the button or by Enter on it. */
  const opened = async (first: string, by: "press" | "keys"): Promise<Drawn> => {
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#${first}` });
    await until("!!document.getElementById('opener')");
    if (by === "press") {
      await value("document.getElementById('field').focus()");
      for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x: 20, y: 14, button: "left", clickCount: 1 });
    } else {
      await value("document.getElementById('opener').focus()");
      for (const type of ["keyDown", "keyUp"]) await raw("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) });
    }
    await until("!!document.querySelector('[role=dialog] .modal-body, [role=dialog]')?.contains(document.activeElement) && document.activeElement !== document.querySelector('[role=dialog]')");
    return drawn();
  };
  /** How the control with the focus is drawn, past its own 140 ms transition. */
  const drawn = async (): Promise<Drawn> => {
    await pause(400);
    return value<Drawn>(`(() => { const el = document.activeElement; const s = getComputedStyle(el); return { focused: el.matches(":focus-visible"), quiet: el.hasAttribute("data-focus-quiet"), outline: s.outlineStyle, shadow: s.boxShadow, fill: s.backgroundColor, edge: s.borderTopColor }; })()`);
  };
  /** The same control marked quiet while Chrome holds it focus-visible, as a browser that ignores `focusVisible: false` leaves it after a press. */
  const marked = async (): Promise<Drawn> => {
    await value("document.activeElement.setAttribute('data-focus-quiet', ''), true");
    return drawn();
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: import.meta.dirname, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", loader: { ".css": "text", ".svg": "text" }, define: { "process.env.NODE_ENV": '"production"' } })).outputFiles[0]!.text;
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root" data-phone=""></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-focusquiet-chrome-", args: ["--window-size=1280,900"] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    await chrome?.close();
    host?.close();
  });

  it("draws no ring on a Select opened by a press, and its edge and shadow when opened by the keys", async () => {
    const pressed = await opened("select", "press");
    expect(pressed).toMatchObject({ quiet: true, outline: "none", shadow: "none" });
    const keyed = await opened("select", "keys");
    expect(keyed).toMatchObject({ focused: true, quiet: false });
    expect(keyed.shadow).not.toBe("none");
    expect(keyed.edge).not.toBe(pressed.edge);
    expect(await marked()).toMatchObject({ focused: true, outline: "none", shadow: "none", edge: pressed.edge });
  }, 60_000);

  for (const row of ["menu", "mode"]) {
    it(`fills no ${row} row opened by a press, and fills it when opened by the keys`, async () => {
      const pressed = await opened(row, "press");
      expect(pressed).toMatchObject({ quiet: true, outline: "none", fill: "rgba(0, 0, 0, 0)" });
      const keyed = await opened(row, "keys");
      expect(keyed).toMatchObject({ focused: true, quiet: false });
      expect(keyed.fill).not.toBe("rgba(0, 0, 0, 0)");
      expect(await marked()).toMatchObject({ focused: true, outline: "none", fill: "rgba(0, 0, 0, 0)" });
    }, 60_000);
  }
});
