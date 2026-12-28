import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * The menus in a real Chrome, under a real mouse, keyboard and finger: one
 * with more than its room goes where it is told and nowhere by itself, its
 * rows keep their height and their presses, and it stands inside the window.
 * Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { LazyMotion, MotionConfig, domMax } from "motion/react";
import { Menu } from "@kos/kit";
import { BoxMenu } from "../../kit/src/BoxMenu.js";
import { ArtifactMenu } from "./ArtifactHead.js";
import { Select } from "./Select.js";
const none = () => undefined;
const words = (count) => Array.from({ length: count }, (_, i) => "Model " + i);
function Choose({ count, chosen }) {
  const [value, setValue] = useState(String(chosen));
  window.picked = value;
  return h(Select, { value, label: "Model", options: words(count).map((label, i) => ({ value: String(i), label })), onChange: (v) => (window.acts++, setValue(v)) });
}
function Verbs({ count, hint }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef(null);
  return h("div", null, h("button", { ref: anchor, "aria-label": "More", onClick: () => setOpen(!open) }, "More"),
    h(Menu, { open, anchor, label: "More", onClose: () => setOpen(false), items: words(count).map((label) => ({ label, act: () => void window.acts++, ...(hint ? { hint: "What it is good for, in words that take a second line of the menu" } : {}) })) }));
}
function Box({ count }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef(null), box = useRef(null);
  const choices = [{ label: "Model", value: "0", options: words(count).map((label, i) => ({ value: String(i), label })), onChange: () => void window.acts++ }];
  return h("div", { ref: box }, h("button", { ref: anchor, "aria-label": "More", onClick: () => setOpen(!open) }, "More"),
    h(BoxMenu, { open, anchor, box, onClose: () => setOpen(false), mode: { mode: "ask" }, onMode: none, model: { choices } }));
}
window.acts = 0;
const KINDS = { box: Box, choose: Choose, verbs: Verbs, artifact: ({ count }) => h(ArtifactMenu, { label: "More", items: words(count).map((label) => ({ label, act: none })) }) };
const root = createRoot(document.getElementById("root"));
let turn = 0;
window.draw = ({ kind, top, ...state }) => flushSync(() => root.render(h(LazyMotion, { features: domMax, strict: true }, h(MotionConfig, { reducedMotion: "always" }, h("div", { key: ++turn, style: { position: "fixed", left: 40, top } }, h(KINDS[kind], state))))));
`;

const MENU = `document.querySelector(".kos-menu, .sel-menu, .box-menu")`;

describe.skipIf(!CHROME)("a menu in a real Chrome", () => {
  let host: Server;
  let chrome: TestChrome | undefined;
  let ws: WebSocket;
  let base = "";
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
  const show = async (state: Record<string, unknown>, { height = 400, finger = false }: { height?: number; finger?: boolean } = {}): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width: 500, height, deviceScaleFactor: 1, mobile: finger });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: finger, maxTouchPoints: finger ? 5 : 1 });
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: finger ? "coarse" : "fine" }, { name: "hover", value: finger ? "none" : "hover" }] });
    await raw("Page.navigate", { url: `${base}/?n=${++n}` });
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`typeof window.draw === "function"`).catch(() => false)); await pause(30)) if (Date.now() >= end) throw new Error("the page did not load");
    await value(`draw(${JSON.stringify(state)})`);
  };
  const mouse = (type: string, x: number, y: number, clickCount = 0): Promise<unknown> => raw("Input.dispatchMouseEvent", { type, x, y, clickCount, button: type === "mouseMoved" ? "none" : "left" });
  /** The opener pressed at its middle, and the pointer left there. */
  const open = async (): Promise<{ x: number; y: number }> => {
    // The menu before it gone first: one still fading takes the press.
    for (let i = 0; i < 50 && (await value(`Boolean(${MENU})`)); i++) await pause(50);
    const at = await value<{ x: number; y: number }>(`(() => { const r = document.querySelector("#root button").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await mouse("mouseMoved", at.x, at.y);
    await mouse("mousePressed", at.x, at.y, 1);
    await mouse("mouseReleased", at.x, at.y, 1);
    await pause(150);
    return at;
  };
  const key = async (name: string): Promise<void> => {
    for (const type of ["rawKeyDown", "keyUp"]) await raw("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: { ArrowDown: 40, Enter: 13 }[name] ?? 0 });
    await pause(30);
  };
  const scrolled = (): Promise<number> => value(`${MENU}.scrollTop`);

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", loader: { ".css": "text" }, define: { "process.env.NODE_ENV": '"production"' } })).outputFiles[0]!.text;
    const css = ["../../kit/src/kit.css", "styles.css", "touch.css"].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    host = createServer((req, res) => {
      if (req.url === "/app.js") return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-theme="dark"><head><meta name="viewport" content="width=device-width"><style>${css}</style></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-menus-chrome-", args: ["--hide-scrollbars"] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Page.enable");
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    host?.close();
    await chrome?.close();
  });

  it("opens at the choice whatever row comes under the pointer, and the keys go a row at a time", async () => {
    await show({ kind: "choose", count: 30, chosen: 5, top: 200 });
    await open();
    await key("Enter");
    expect(await value("window.picked")).toBe("5");
    await open();
    for (let i = 0; i < 20; i++) await key("ArrowDown");
    await key("Enter");
    expect(await value("window.picked")).toBe("25");
    // A pointer that is moved points.
    await open();
    const row = await value<{ x: number; y: number }>(`(() => { const r = ${MENU}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await mouse("mouseMoved", row.x, row.y);
    await pause(60);
    expect(await value(`document.elementFromPoint(${row.x}, ${row.y}).closest(".sel-option").classList.contains("is-cursor")`)).toBe(true);
  }, 60_000);

  it("stays where it is under a still pointer, and goes on under one moved to its chevron", async () => {
    // The opener where the chevron of the menu that comes over it stands.
    await show({ kind: "verbs", count: 40, top: 372 });
    const at = await open();
    expect(await value(`Boolean(document.elementFromPoint(${at.x}, ${at.y}).closest(".menu-more"))`), "the chevron came under the pointer").toBe(true);
    // A mouse at rest may report the same place again, and a browser tells of a still pointer as rows move under it.
    await mouse("mouseMoved", at.x, at.y);
    await pause(900);
    expect(await scrolled()).toBe(0);
    await value(`void (${MENU}.scrollTop = 40)`);
    await mouse("mouseMoved", at.x, at.y);
    await pause(900);
    expect(await scrolled()).toBe(40);
    await mouse("mouseMoved", at.x + 1, at.y);
    await pause(900);
    expect(await scrolled()).toBeGreaterThan(100);
  }, 60_000);

  it("takes no press once it is leaving, so two on a row do its thing once", async () => {
    for (const kind of ["verbs", "choose", "box"]) {
      await show({ kind, count: 6, chosen: 0, top: kind === "box" ? 340 : 20 });
      await open();
      const row = await value<{ x: number; y: number }>(`(() => { const r = [...${MENU}.querySelectorAll("[role=menuitem], [role=option], .box-menu-rows [role=menuitemradio]")][3].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await mouse("mouseMoved", row.x, row.y);
      for (const nth of [1, 2]) {
        await mouse("mousePressed", row.x, row.y, nth);
        await mouse("mouseReleased", row.x, row.y, nth);
      }
      expect(await value("window.acts"), kind).toBe(1);
    }
  }, 60_000);

  it("leaves a finger every row that is drawn whole", async () => {
    for (const kind of ["choose", "verbs"]) {
      await show({ kind, count: 40, chosen: 12, top: 20 }, { finger: true });
      await value(`document.querySelector("#root button").click()`);
      await pause(150);
      for (const top of [0, 7, 100, 113, 241]) {
        const taken = await value<string[]>(`(async () => {
          const menu = ${MENU};
          menu.scrollTop = ${top};
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const box = menu.getBoundingClientRect();
          const more = (way) => { const el = menu.querySelector("[data-way=" + way + "]"); return el.hidden ? 0 : parseFloat(el.style.getPropertyValue("--reach")); };
          const [from, to] = [box.top + 1 + more("up"), box.bottom - 1 - more("down")];
          return [...menu.querySelectorAll("[role=menuitem], [role=option]")].filter((row) => {
            const r = row.getBoundingClientRect();
            if (r.top < from - 0.5 || r.bottom > to + 0.5) return false;
            for (let y = Math.ceil(r.top) + 1; y < Math.floor(r.bottom); y++) if (!row.contains(document.elementFromPoint(r.x + r.width / 2, y))) return true;
            return false;
          }).map((row) => row.textContent);
        })()`);
        expect(taken, `${kind} at ${top}`).toEqual([]);
      }
    }
  }, 60_000);

  it("keeps each row's height in a short window, its hint inside it", async () => {
    await show({ kind: "verbs", count: 8, hint: true, top: 20 }, { height: 260 });
    await open();
    const rows = await value<{ top: number; bottom: number; foot: number }[]>(`[...${MENU}.querySelectorAll("[role=menuitem]")].map((row) => ({ top: row.getBoundingClientRect().top, bottom: row.getBoundingClientRect().bottom, foot: row.querySelector(".kos-menu-hint").getBoundingClientRect().bottom }))`);
    expect(rows).toHaveLength(8);
    rows.forEach((row, i) => {
      expect(row.foot, `row ${i}`).toBeLessThanOrEqual(row.bottom);
      if (i) expect(row.top, `row ${i}`).toBeGreaterThanOrEqual(rows[i - 1]!.bottom);
    });
  }, 60_000);

  it("stands an artifact's menu inside the window, with a chevron where it has more", async () => {
    for (const [count, more] of [[6, false], [30, true]] as const) {
      await show({ kind: "artifact", count, top: 350 });
      await open();
      const seen = await value<{ top: number; bottom: number; more: boolean }>(`(() => { const r = ${MENU}.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, more: ${MENU}.querySelector("[data-way=down]")?.hidden === false }; })()`);
      expect(seen.top).toBeGreaterThanOrEqual(8);
      expect(seen.bottom).toBeLessThanOrEqual(392);
      expect(seen.more).toBe(more);
    }
  }, 60_000);
});
