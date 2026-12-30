import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { Plugin } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * The Files page on the kit's list, in a real Chrome with the dashboard's
 * own stylesheets and a stand-in KOS behind `fetch`. At a desk: the rows
 * are one compact height with every cell under its head, the places, the
 * files and the 340 px pane share the window, the keys walk and pick, and
 * in columns the pane is the last column to the window's edge. On a phone
 * (390 and 320, under a finger): the root lists the places flush, a folder
 * is pushed with two-line rows, a tapped file is the pane as the page with
 * its pair at the thumb, a long press picks into the bulk bar, the rename
 * field takes the focus, and Back shuts one layer. Every size is read from
 * the page, never assumed, and nothing is wider than the window. Skipped
 * without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const TAP = 44;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The Files page as the app routes it, by the address; a made-up workspace behind `fetch`. */
const ENTRY = `
import { createElement as h, Fragment, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion } from "motion/react";
import { ToastHost } from "@kos/kit";
import { FilesPage } from "./FilesPage.js";
import { startHistory } from "./navhistory.js";
import { hrefFor, parseRoute } from "./routes.js";
const now = Date.now();
const e = (path, kind = "file", size = 2048, days = 1) => ({ name: path.split("/").pop(), path, kind, size: kind === "dir" ? 0 : size, modifiedAt: now - days * 864e5 });
const B = "projects/bakery";
const tree = {
  ".": [e("projects", "dir"), e("downloads", "dir"), e("blobs", "dir"), e("README.md")],
  projects: [e(B, "dir")],
  blobs: [e("blobs/recap", "dir")],
  "blobs/recap": [],
  downloads: [],
  [B]: [e(B + "/menus", "dir"), e(B + "/recipes", "dir"), e(B + "/README.md", "file", 60, 19), e(B + "/a-very-long-file-name-for-the-quarterly-supplier-price-comparison-2026.md", "file", 31, 5), e(B + "/supplier-contacts.csv", "file", 111, 23)],
  // The second's name holds a right-to-left override, as a file made to pass for another kind does.
  [B + "/menus"]: [e(B + "/menus/weekend-dec-19.md", "file", 235, 0.1), e(B + "/menus/holiday-hours.md", "file", 81, 8), e(B + "/menus/notes\u202Etxt.exe", "file", 9, 2)],
  [B + "/recipes"]: [],
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
window.sent = [];
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const path = url.searchParams.get("path") ?? ".";
  if (init && init.method && init.method !== "GET") {
    window.sent.push(url.pathname + " " + (init.body ?? ""));
    const body = JSON.parse(String(init.body ?? "{}"));
    if (url.pathname === "/api/files/rename") return json({ path: body.to });
    if (url.pathname === "/api/files/trash") return json({ id: "t-" + body.path, path: body.path, name: body.path.split("/").pop(), kind: "file", size: 1, trashedAt: now });
    return json({});
  }
  if (url.pathname === "/api/files") return tree[path] ? json({ path, entries: tree[path] }) : json({ error: "There is no folder called that" }, 404);
  if (url.pathname === "/api/files/info") {
    const found = Object.values(tree).flat().find((x) => x.path === path);
    return found ? json({ ...found, createdAt: now - 864e6 }) : tree[path] ? json({ ...e(path, "dir"), createdAt: now, items: tree[path].length }) : json({ error: "gone" }, 404);
  }
  if (url.pathname === "/api/file") return json({ path, size: 235, modifiedAt: now, text: "# Weekend menu\\n\\nRye sourdough, seeded batch loaf, honey oat rolls.", language: "markdown" });
  if (url.pathname === "/api/file/office") return json({ kind: "sheet", format: "csv", notes: [], sheets: [{ name: "Sheet", rows: [[{ v: "supplier", t: "s" }, { v: "phone", t: "s" }]], cols: 2, totalRows: 1, totalCols: 2, widths: [], merges: [] }] });
  if (url.pathname === "/api/projects") return json([{ id: 1, slug: "bakery", name: "Bakery", type: "tracker", status: "active", lastTouchedAt: now }]);
  if (url.pathname === "/api/files/trash") return json({ items: [{ id: "t1", path: B + "/menus/old-menu.md", name: "old-menu.md", kind: "file", size: 21, trashedAt: now - 36e5 }, { id: "t2", path: B + "/draft-prices.csv", name: "draft-prices.csv", kind: "file", size: 8, trashedAt: now - 72e5 }] });
  if (url.pathname === "/api/files/recents") return json({ entries: tree[B + "/menus"] });
  if (url.pathname === "/api/artifacts") return json([]);
  return json({});
};
startHistory(window);
function Shell() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const route = parseRoute(hash);
  return h(FilesPage, { ...(route.name === "files" && route.path ? { path: route.path } : {}), onOpen: (p) => void (location.hash = hrefFor({ name: "files", ...(p === undefined ? {} : { path: p }) })) });
}
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax }, h(Fragment, null, h(Shell), h(ToastHost))));
`;

/** A stylesheet imported `?raw` is its text, as Vite gives it (a file's viewer reaches the kit's scrollbars sheet). */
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

interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

describe.skipIf(!CHROME)("the Files page, in a real Chrome", () => {
  let host: Server;
  let chrome: TestChrome;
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
  const until = async (expression: string, what: string): Promise<void> => {
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(expression).catch(() => false)); await pause(50)) if (Date.now() >= end) throw new Error(`${what} did not happen`);
  };
  /** A phone's menu is a sheet: come up all the way, for a finger to press a row where it is seen. */
  const risen = (): Promise<void> => until(`Math.round(document.querySelector(".kos-menu").getBoundingClientRect().bottom) === innerHeight`, "the sheet up").then(() => pause(200));
  const CODES: Record<string, number> = { Enter: 13, Escape: 27, " ": 32, ArrowUp: 38, ArrowDown: 40, j: 74, s: 83, F2: 113 };
  /** A key; `shift` held with it. */
  const key = async (k: string, shift = false): Promise<void> => {
    const text = k === "Enter" ? "\r" : k.length === 1 ? k : undefined;
    const code = k === " " ? "Space" : k.length === 1 ? `Key${k.toUpperCase()}` : k;
    const modifiers = shift ? 8 : 0;
    await raw("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: CODES[k] ?? 0, modifiers, ...(text ? { text } : {}) });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: CODES[k] ?? 0, modifiers });
    await pause(80);
  };
  const rect = (el: string): Promise<Box | null> => value(`(() => { const e = ${el}; if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; })()`);
  const q = (sel: string): string => `document.querySelector(${JSON.stringify(sel)})`;
  const row = (name: string): string => `[...document.querySelectorAll("[data-row-id]")].find((r) => r.dataset.rowId.endsWith(${JSON.stringify(name)}))`;
  const words = (name: string): string => `${row(name)}?.querySelector("[data-row-main]")`;
  /** The window's width, and how far the document runs past it. */
  const wider = (): Promise<number> => value(`document.documentElement.scrollWidth - innerWidth`);
  const settled = `!document.querySelector(".list-over.is-floating")`;
  let touch = false;
  /** A press where a pointer or a finger would make it: at the middle of what is drawn, held `hold` ms. */
  const press = async (el: string, hold = 0): Promise<void> => {
    const at = await rect(el);
    if (!at) throw new Error(`nothing to press: ${el}`);
    const x = at.left + Math.min(at.width / 2, 60);
    const y = at.top + at.height / 2;
    if (touch) {
      await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      if (hold) await pause(hold);
      await raw("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      await raw("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
      await raw("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
    }
    await pause(150);
  };
  const open = async (width: number, height: number, hash: string, ready: string): Promise<void> => {
    touch = width < 600;
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: touch });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: touch });
    await raw("Emulation.setEmulatedMedia", { features: touch ? [{ name: "hover", value: "none" }, { name: "pointer", value: "coarse" }] : [] });
    await raw("Page.navigate", { url: "about:blank" });
    await raw("Page.navigate", { url: `${base}/?w=${width}#${hash}` });
    await until(ready, `the page at ${hash}`);
    await value(`localStorage.clear(), true`);
    await pause(250);
  };
  /**
   * Every control a finger can press, by its box: the control's own, or the
   * 44 px one touch.css centres on it (`::after`). What is under 44 either way.
   */
  const smallBoxes = (inside: string): Promise<string[]> =>
    value(`(() => {
      const out = [];
      for (const e of document.querySelectorAll(${JSON.stringify(inside)} + ' :is(button, a[href], [role="button"])')) {
        const cs = getComputedStyle(e);
        const r = e.getBoundingClientRect();
        if (cs.visibility === "hidden" || cs.pointerEvents === "none" || e.disabled || r.width < 1 || r.bottom <= 0 || r.top >= innerHeight) continue;
        if (e.closest('[aria-hidden="true"], [inert]')) continue;
        const a = getComputedStyle(e, "::after");
        const boxed = a.content !== "none" && a.position === "absolute";
        const w = Math.max(r.width, boxed ? parseFloat(a.width) || 0 : 0), h = Math.max(r.height, boxed ? parseFloat(a.height) || 0 : 0);
        if (w < ${TAP} - 0.5 || h < ${TAP} - 0.5) out.push((e.getAttribute("aria-label") || e.textContent.trim().slice(0, 24)) + " " + Math.round(w) + "x" + Math.round(h));
      }
      return out;
    })()`);

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "tsx" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" }, plugins: [rawText] })).outputFiles[0]!.text;
    const css = ["../../kit/src/kit.css", "../../kit/src/scrollbars.css", "./styles.css", "./touch.css"].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-phone="" data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main class="ops"><div class="ops-page ops-page--full ops-page--files" id="root"></div></main><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-files-chrome-", args: ["--hide-scrollbars"] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    await chrome?.close();
    host?.close();
  });

  it("at a desk, draws compact rows with every cell under its head, the pane beside them, and walks and picks by the keys", async () => {
    await open(1280, 800, "/files/projects%2Fbakery", `document.querySelectorAll(".finder-list .list-row").length === 5`);
    const heights = await value<number[]>(`[...document.querySelectorAll(".finder-list .list-row")].map((r) => Math.round(r.getBoundingClientRect().height))`);
    expect(new Set(heights).size).toBe(1);
    // The kit's compact row, read from the kit's own rule rather than assumed.
    expect(heights[0]).toBe(await value<number>(`parseFloat(getComputedStyle(document.querySelector(".finder-list .list-row--compact")).minHeight)`));
    const adrift = (): Promise<number> =>
      value(`Math.max(0, ...[...document.querySelectorAll('.finder-list-head [data-head]:not([data-head="name"])')].flatMap((head) => { const at = head.getBoundingClientRect(); return [...document.querySelectorAll('.list-row [data-col="' + head.dataset.head + '"]')].map((c) => { const r = c.getBoundingClientRect(); return Math.max(Math.abs(r.left - at.left), Math.abs(r.right - at.right)); }); }))`);
    expect(await value<string[]>(`[...document.querySelectorAll(".finder-list-head [data-head]")].map((c) => c.dataset.head)`)).toEqual(["name", "modified", "size", "kind"]);
    expect(await adrift()).toBeLessThanOrEqual(0.5);
    // The path is the bar's: the project by its name, never the projects folder; no bar at the foot.
    const bar = await value<string>(`document.querySelector(".page-bar").textContent`);
    expect(bar).toContain("Files");
    expect(bar).toContain("Bakery");
    expect(bar).not.toContain("projects");
    expect(await value<boolean>(`!!document.querySelector(".finder-pathbar")`)).toBe(false);

    // A press points: the pane opens beside the list, the places, the list and the pane inside the window.
    await press(words("README.md"));
    await until(`!!document.querySelector(".finder-body .list-pane--beside")`, "the pane");
    const side = (await rect(q(".finder-side")))!;
    const stage = (await rect(q(".finder-stage")))!;
    const pane = (await rect(q(".list-pane--beside")))!;
    expect(Math.round(pane.width)).toBe(340);
    expect(side.right).toBeLessThanOrEqual(stage.left + 0.5);
    expect(stage.right).toBeLessThanOrEqual(pane.left + 0.5);
    expect(Math.round(pane.right)).toBe(await value<number>("innerWidth"));
    // It fills its column to the window's foot, its verbs at its own.
    expect(Math.round(pane.bottom)).toBe(await value<number>("innerHeight"));
    expect(Math.round((await rect(q(".list-pane--beside .list-pane-acts")))!.bottom)).toBe(Math.round(pane.bottom));
    // With the pane beside it the list still shows every column, each cell under its head.
    expect(await value<number>(`document.querySelectorAll(".finder-list-head [data-head]").length`)).toBe(4);
    expect(await adrift()).toBeLessThanOrEqual(0.5);
    expect(await wider()).toBeLessThanOrEqual(0);

    // The keys: an arrow moves and the pane follows; a letter goes to the name that starts with it; Shift with an arrow picks, and the bulk bar takes the row under the page's bar.
    await key("ArrowUp");
    expect(await value<string>(`document.querySelector(".list-row.is-open")?.dataset.rowId ?? ""`)).toMatch(/price-comparison-2026\.md$/);
    expect(await value<string>(`document.activeElement?.closest(".list-row")?.dataset.rowId ?? ""`)).toMatch(/price-comparison-2026\.md$/);
    await key("s");
    expect(await value<string>(`document.querySelector(".list-row.is-open")?.dataset.rowId ?? ""`)).toMatch(/supplier-contacts\.csv$/);
    await key("ArrowUp", true);
    await until(`!!document.querySelector(".list-bulk")`, "the bulk bar");
    expect(await value<string>(`document.querySelector(".list-bulk-count").textContent`)).toBe("2 items chosen");
    expect(await value<number>(`document.querySelectorAll(".list-row.is-chosen .list-row-box").length`)).toBe(2);
    const bulk = (await rect(q(".list-bulk")))!;
    // Over the files alone, not the places; the pane is put away while rows are picked.
    const room = (await rect(q(".finder-stage")))!;
    expect(bulk.left).toBeGreaterThanOrEqual(room.left);
    expect(bulk.right).toBeLessThanOrEqual(room.right);
    expect(await value<boolean>(`!!document.querySelector(".list-pane--beside")`)).toBe(false);
    // Rows keep their height while chosen, and under the pointer where there is one.
    const hovers = await value<boolean>(`matchMedia("(hover: hover)").matches`);
    if (hovers) {
      const at = (await rect(words("menus")))!;
      await raw("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.left + 20, y: at.top + at.height / 2, button: "none", buttons: 0 });
      await pause(150);
    }
    expect(new Set(await value<number[]>(`[...document.querySelectorAll(".finder-list .list-row")].map((r) => Math.round(r.getBoundingClientRect().height))`))).toEqual(new Set([heights[0]]));
    await key("Escape");
    await until(`!document.querySelector(".list-bulk")`, "the bulk bar to go");

    // F2 renames in the row: the field has the focus, the row its height, and a letter typed is the field's.
    await press(words("README.md"));
    await key("F2");
    await until(`document.activeElement?.classList.contains("finder-rename")`, "the rename field");
    await key("j");
    expect(await value<string>(`document.activeElement.value`)).toContain("j");
    expect(Math.round((await rect(row("README.md")))!.height)).toBe(heights[0]);
    await key("Escape");
    expect(await value<boolean>(`!!document.querySelector(".finder-rename")`)).toBe(false);
  }, 60_000);

  it("at a desk, opens a folder in place with its cells under their heads, and makes the pane the columns' last column", async () => {
    await open(1280, 800, "/files/projects%2Fbakery", `document.querySelectorAll(".finder-list .list-row").length === 5`);
    await press(`${row("menus")}?.querySelector(".list-row-fold-btn")`);
    await until(`document.querySelectorAll(".finder-list .list-row").length === 8`, "the folder's rows");
    // A name with a direction override of its own is isolated: its row's cells and the rows round it keep their order and place.
    expect(await value<string>(`getComputedStyle([...document.querySelectorAll(".finder-list .finder-name")].find((n) => n.title.includes("\u202E"))).unicodeBidi`)).toBe("plaintext");
    await pause(400);
    const lefts = await value<number[]>(`["menus", "weekend-dec-19.md"].map((n) => [...document.querySelectorAll("[data-row-id]")].find((r) => r.dataset.rowId.endsWith(n)).querySelector(".finder-name").getBoundingClientRect().left)`);
    expect(lefts[1]! - lefts[0]!).toBeGreaterThanOrEqual(16);
    expect(await value<number>(`Math.max(0, ...[...document.querySelectorAll('.finder-list-head [data-head]:not([data-head="name"])')].flatMap((head) => { const at = head.getBoundingClientRect(); return [...document.querySelectorAll('.list-row [data-col="' + head.dataset.head + '"]')].map((c) => Math.abs(c.getBoundingClientRect().right - at.right)); }))`)).toBeLessThanOrEqual(0.5);

    await press(`document.querySelector('[aria-label="View"] button:nth-child(2)')`);
    await until(`!!document.querySelector(".finder-columns")`, "the columns");
    await press(words("README.md"));
    await until(`!!document.querySelector(".finder-body .list-pane--beside")`, "the pane");
    const strip = (await rect(q(".finder-columns")))!;
    const pane = (await rect(q(".list-pane--beside")))!;
    // No empty half: the columns end where the pane starts, and the pane runs to the window's edge.
    expect(Math.abs(pane.left - strip.right)).toBeLessThanOrEqual(1);
    expect(Math.round(pane.right)).toBe(await value<number>("innerWidth"));
    expect(pane.width).toBeGreaterThanOrEqual(340);
    expect(await wider()).toBeLessThanOrEqual(0);
  }, 60_000);

  for (const width of [390, 320]) {
    it(`at ${width}, lists the places, pushes a folder and a file's page under a finger, picks from a long press's menu, and Back shuts one layer`, async () => {
      await open(width, 780, "/files", `document.querySelectorAll(".finder-places .list-row").length >= 4`);
      const inner = await value<number>("innerWidth");
      expect(await value<boolean>(`matchMedia("(pointer: coarse)").matches`)).toBe(true);
      // The root: places, flush (no box round a group), each a finger tall, inside the window.
      expect(await value<string>(`document.querySelector(".page-bar").textContent`)).toContain("Files");
      const boxed = (): Promise<string[]> =>
        value(`[...document.querySelectorAll(".finder .list-rows:not(.list-rows--bare)")].filter((e) => { const cs = getComputedStyle(e); return parseFloat(cs.borderLeftWidth) > 0 || parseFloat(cs.borderTopLeftRadius) > 0; }).map((e) => e.getAttribute("aria-label") ?? "rows")`);
      expect(await boxed()).toEqual([]);
      const places = await value<{ h: number; l: number; r: number }[]>(`[...document.querySelectorAll(".finder-places .list-row")].map((r) => { const b = r.getBoundingClientRect(); return { h: b.height, l: b.left, r: b.right }; })`);
      for (const p of places) {
        expect(p.h).toBeGreaterThanOrEqual(TAP);
        // A row's press runs to the window's edges.
        expect(Math.round(p.l)).toBe(0);
        expect(Math.round(p.r)).toBe(inner);
      }
      expect(await wider()).toBeLessThanOrEqual(0);
      expect(await smallBoxes(".finder")).toEqual([]);

      // A place pushes its folder: the address follows, back leads the bar, the rows are the kit's phone rows.
      await press(words("projects/bakery"));
      await until(`location.hash === "#/files/projects%2Fbakery" && document.querySelectorAll(".finder-list--phone .list-row").length === 5`, "the folder");
      const rows = await value<{ h: number; l: number; r: number; lines: number }[]>(`[...document.querySelectorAll(".finder-list--phone .list-row")].map((r) => { const b = r.getBoundingClientRect(); return { h: Math.round(b.height), l: Math.round(b.left), r: Math.round(b.right), lines: r.querySelectorAll(".list-row-title, .list-row-meta").length }; })`);
      expect(new Set(rows.map((r) => r.h)).size).toBe(1);
      expect(rows[0]!.h).toBeGreaterThanOrEqual(TAP);
      expect(rows.every((r) => r.l === 0 && r.r === inner && r.lines === 2)).toBe(true);
      // No column of icons at a row's end: nothing but its words and its mark.
      expect(await value<number>(`document.querySelectorAll(".finder-list--phone .list-row-trail button, .finder-list--phone .list-row-trail svg").length`)).toBe(0);
      expect(await boxed()).toEqual([]);
      expect(await value<boolean>(`!!document.querySelector('.page-bar [aria-label="Back to Files"]')`)).toBe(true);
      // Nothing between the bar and the rows: the sort is in the bar's menu.
      expect(await value<boolean>(`!!document.querySelector(".list-filter-bar")`)).toBe(false);
      // A long name is cut inside the row, never wider than the window.
      expect(await wider()).toBeLessThanOrEqual(0);
      expect(await smallBoxes(".finder")).toEqual([]);

      // A tapped file is the pane as the page, pushed; no keyboard: nothing typed into has the focus.
      await press(words("README.md"));
      await until(`!!document.querySelector(".list-pane--page") && ${settled}`, "the file's page");
      expect(await value<string>(`document.querySelector(".list-pane--page .page-bar").textContent`)).toContain("README.md");
      expect(await value<boolean>(`["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName ?? "")`)).toBe(false);
      const foot = (await rect(q(".list-pane-bottom")))!;
      expect(Math.round(foot.left)).toBe(0);
      expect(Math.round(foot.right)).toBe(inner);
      expect(Math.round(foot.bottom)).toBe(await value<number>("innerHeight"));
      expect(await value<string[]>(`[...document.querySelectorAll(".list-pane-bottom button")].map((b) => b.textContent)`)).toEqual(["Open"]);
      expect((await rect(q(".list-pane-bottom button")))!.height).toBeGreaterThanOrEqual(TAP);
      expect(await value<boolean>(`!!document.querySelector(".list-pane--page .finder-peek")`)).toBe(true);
      expect(await wider()).toBeLessThanOrEqual(0);
      expect(await smallBoxes(".list-pane--page")).toEqual([]);

      // Back shuts one layer: the page, then the folder, then Files' root.
      await value(`history.back(), true`);
      await until(`!document.querySelector(".list-pane--page") && ${settled} && document.querySelectorAll(".finder-list--phone .list-row").length === 5`, "the folder again");
      expect(await value<string>("location.hash")).toBe("#/files/projects%2Fbakery");

      // Rename from a long press's menu: the field takes the focus and keeps it, and its words, once the menu has gone. The
      // lift of the tap that chose it used to pull the focus back into the closing menu, and the blur shut the field.
      await press(words("README.md"), 700);
      await until(`[...document.querySelectorAll(".kos-menu [role=menuitem]")].some((e) => e.textContent.trim().startsWith("Rename"))`, "the file's menu, Rename in it");
      await risen();
      await press(`[...document.querySelectorAll(".kos-menu [role=menuitem]")].find((e) => e.textContent.trim().startsWith("Rename"))`);
      await until(`document.activeElement?.classList.contains("finder-rename")`, "the rename field");
      await pause(400);
      expect(await value<{ menu: boolean; focused: boolean; words: string }>(`({ menu: !!document.querySelector(".kos-menu"), focused: document.activeElement?.classList.contains("finder-rename") === true, words: document.querySelector(".finder-rename")?.value ?? "" })`)).toEqual({ menu: false, focused: true, words: "README.md" });
      await value(`document.activeElement.blur(), true`);
      await until(`!document.querySelector(".finder-rename")`, "the field shut");

      // A long press opens the file's menu, Select in it; the bulk bar holds the verbs, inside the window; a tap then picks more.
      await press(words("README.md"), 700);
      await until(`[...document.querySelectorAll(".kos-menu [role=menuitem]")].some((e) => e.textContent.trim() === "Select")`, "the file's menu");
      await pause(200);
      await value(`([...document.querySelectorAll(".kos-menu [role=menuitem]")].find((e) => e.textContent.trim() === "Select").click(), true)`);
      await until(`!!document.querySelector(".list-bulk") && !document.querySelector(".kos-menu")`, "the bulk bar");
      await pause(200);
      await press(words("supplier-contacts.csv"));
      expect(await value<string>(`document.querySelector(".list-bulk-count").textContent`)).toBe("2 items chosen");
      expect(await value<boolean>(`!!document.querySelector(".list-pane--page")`)).toBe(false);
      const bulk = (await rect(q(".list-bulk")))!;
      expect(bulk.left).toBeGreaterThanOrEqual(0);
      expect(bulk.right).toBeLessThanOrEqual(inner + 0.5);
      const verbs = await value<number[]>(`[...document.querySelectorAll(".list-bulk button")].map((b) => b.getBoundingClientRect().right)`);
      expect(Math.max(...verbs)).toBeLessThanOrEqual(inner + 0.5);
      expect(await wider()).toBeLessThanOrEqual(0);
      expect(await smallBoxes(".finder")).toEqual([]);

      // Rename, from the bar's ⋯ with one chosen: the one field that takes the focus unasked.
      await press(words("supplier-contacts.csv"));
      await press(`[...document.querySelectorAll(".list-bulk button")].find((b) => b.textContent === "More")`);
      await until(`!!document.querySelector(".kos-menu")`, "the menu");
      await risen();
      await press(`[...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.includes("Rename"))`);
      await until(`document.activeElement?.classList.contains("finder-rename")`, "the rename field");
      const field = (await rect(q(".finder-rename")))!;
      expect(field.right).toBeLessThanOrEqual(inner);
      // 16 px words, or iOS zooms the page in on the focus.
      expect(await value<number>(`parseFloat(getComputedStyle(document.querySelector(".finder-rename")).fontSize)`)).toBeGreaterThanOrEqual(16);
      await value(`document.activeElement.blur(), true`);

      await value(`history.back(), true`);
      await until(`location.hash === "#/files" && document.querySelectorAll(".finder-places .list-row").length >= 4`, "the places again");
    }, 60_000);
  }

  it("at 768, where the bar draws no crumbs, gives it a back that goes up a level", async () => {
    await open(768, 900, "/files/projects%2Fbakery%2Fmenus", `document.querySelectorAll(".finder-list .list-row").length === 3`);
    // The kit has folded the crumbs away; the places are still beside the files.
    expect(await value<string>(`getComputedStyle(document.querySelector(".page-bar .crumbs")).display`)).toBe("none");
    expect(await value<boolean>(`!!document.querySelector(".finder-side")`)).toBe(true);
    expect(await value<boolean>(`!!document.querySelector('.page-bar [aria-label="Forward"]')`)).toBe(false);
    const back = q('.page-bar [aria-label="Back to Bakery"]');
    const at = (await rect(back))!;
    expect(at.width).toBeGreaterThan(0);
    expect(at.left).toBeGreaterThanOrEqual(0);
    await press(back);
    await until(`location.hash === "#/files/projects%2Fbakery" && document.querySelectorAll(".finder-list .list-row").length === 5`, "the folder above");
    expect(await value<boolean>(`!!document.querySelector('.page-bar [aria-label="Back to projects"]')`)).toBe(true);
    expect(await wider()).toBeLessThanOrEqual(0);
  }, 60_000);

  it("at 390, draws the trash as flush rows a finger opens for their two verbs", async () => {
    await open(390, 780, "/files", `document.querySelectorAll(".finder-places .list-row").length >= 4`);
    const inner = await value<number>("innerWidth");
    await press(words("trash"));
    await until(`document.querySelectorAll(".finder-trash .list-row").length === 2`, "the trash");
    const rows = await value<{ h: number; l: number; r: number }[]>(`[...document.querySelectorAll(".finder-trash .list-row")].map((r) => { const b = r.getBoundingClientRect(); return { h: Math.round(b.height), l: Math.round(b.left), r: Math.round(b.right) }; })`);
    expect(rows.every((r) => r.h >= TAP && r.l === 0 && r.r === inner)).toBe(true);
    // A project by its name, never its slug.
    expect(await value<string>(`document.querySelector(".finder-trash .list-row").textContent`)).toContain("From Bakery / menus");
    // No verbs drawn in the row under a finger: a tap opens them.
    expect(await value<number>(`[...document.querySelectorAll(".finder-trash .list-row-acts")].filter((a) => getComputedStyle(a).display !== "none").length`)).toBe(0);
    expect(await wider()).toBeLessThanOrEqual(0);
    expect(await smallBoxes(".finder")).toEqual([]);
    await press(`document.querySelector(".finder-trash .list-row [data-row-main]")`);
    await until(`!!document.querySelector(".kos-menu")`, "the row's menu");
    await risen();
    expect(await value<string[]>(`[...document.querySelectorAll(".kos-menu-row")].map((r) => r.textContent)`)).toEqual(["Restore", "Delete forever"]);
    const menu = (await rect(q(".kos-menu")))!;
    expect(menu.left).toBeGreaterThanOrEqual(0);
    expect(menu.right).toBeLessThanOrEqual(inner);
    await press(`[...document.querySelectorAll(".kos-menu-row")].find((r) => r.textContent === "Delete forever")`);
    await until(`!!document.querySelector('[role="dialog"]')`, "the question");
    expect(await value<string[]>(`window.sent`)).toEqual([]);
    // Cancel takes the question away with nothing gone; Back then shuts the trash, its one layer.
    await press(`[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === "Cancel")`);
    await until(`!document.querySelector('[role="dialog"]') && document.querySelectorAll(".finder-trash .list-row").length === 2`, "the question to go");
    expect(await value<string[]>(`window.sent`)).toEqual([]);
    await value(`history.back(), true`);
    await until(`document.querySelectorAll(".finder-places .list-row").length >= 4`, "the places");
  }, 60_000);

  it("keeps the pane it has as the window crosses 1100, and a name being typed as it crosses 640", async () => {
    const wide = (width: number): Promise<unknown> => raw("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false }).then(() => pause(250));
    await open(1280, 800, "/files/projects%2Fbakery", `document.querySelectorAll(".finder-list .list-row").length === 5`);
    await press(words("README.md"));
    await until(`!!document.querySelector(".finder-body .list-pane--beside")`, "the pane");
    await value(`(window.PANE = document.querySelector(".list-pane"), true)`);
    for (const width of [1000, 1280, 900, 1280]) {
      await wide(width);
      expect(await value(`[window.PANE.isConnected, document.querySelectorAll(".list-pane").length]`), `at ${width}`).toEqual([true, 1]);
    }
    // The pane kept the focus: back to the row, for its keys.
    await press(words("README.md"));
    await key("F2");
    await until(`document.activeElement?.classList.contains("finder-rename")`, "the rename field");
    await raw("Input.insertText", { text: "Opening hours" });
    const typed = await value<string>(`document.activeElement.value`);
    expect(typed).toContain("Opening hours");
    for (const width of [700, 600, 700]) {
      await wide(width);
      expect(await value(`document.querySelector(".finder-rename")?.value`), `at ${width}`).toBe(typed);
    }
  }, 60_000);

  it("says so, with the way back, when the address names nothing", async () => {
    await open(1280, 800, "/files/projects%2Fnope", `document.body.textContent.includes("Back to Files")`);
    expect(await value<boolean>(`!!document.querySelector(".finder-list")`)).toBe(false);
    expect(await wider()).toBeLessThanOrEqual(0);
  }, 60_000);
});
