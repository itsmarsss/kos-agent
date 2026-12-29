import type { ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devtoolsOf, startChrome } from "@kos/shared/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { stopChrome } from "./chrometest.js";

/**
 * The Blobs page on the kit's list, in a real Chrome with the dashboard's
 * own stylesheets and a stand-in KOS behind `fetch`: at a desk the rows are
 * one height, the actions take the time's place without moving anything,
 * j and k walk the rows with the focus, Enter opens the 380 px pane down to
 * the window's foot and Escape shuts it; between 640 and 1100 the pane is a
 * sheet over the list; at 390 the rows are 64 px and the pane is the page,
 * its primary pair in a bar inside the window, back returning to the list.
 * Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion } from "motion/react";
import { AgentsPage } from "./AgentsPage.js";
const now = Date.now();
const thread = (name, activity) => ({ id: "agent:" + name, activity, unread: false, updatedAt: now - 60000, lastSaid: null });
const blob = (name, description, activity, job) => ({ name, description, brief: "", memory: "own", path: "blobs/" + name + "/blob.md", folder: "blobs/" + name, updatedAt: now, conversationId: "agent:" + name, thread: thread(name, activity), ...(job ? { job } : {}) });
const agents = [
  blob("recap", "Writes a short recap of the day", "working", { id: 7, schedule: "0 18 * * *", enabled: true, lastRunAt: now - 86400000, nextRunAt: null }),
  blob("price-watch", "Flags a supplier price jump over 5%", "needs-you", { id: 8, schedule: "0 9 * * 1", enabled: true, lastRunAt: now - 7200000, nextRunAt: null }),
  blob("inbox-sorter", "Sorts new mail into Orders, Suppliers, Other", "idle"),
  blob("study-buddy", "Quizzes you on the week's reading", "idle", { id: 9, schedule: "0 7 * * 1-5", enabled: false, lastRunAt: now - 14 * 86400000, nextRunAt: null }),
];
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
window.fetch = async (path) => (String(path).startsWith("/api/agents") ? json({ agents: agents.filter((a) => a.name !== window.gone), invalid: [] }) : json({}));
window.opened = [];
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax }, h(AgentsPage, { onOpen: (n) => window.opened.push(n ?? null), onChanged: () => {} })));
`;

describe.skipIf(!CHROME)("the Blobs page, in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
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
  const CODES: Record<string, number> = { Enter: 13, Escape: 27, j: 74, k: 75, x: 88 };
  const key = async (k: string): Promise<void> => {
    const text = k === "Enter" ? "\r" : k.length === 1 ? k : undefined;
    await raw("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: CODES[k] ?? 0, ...(text ? { text } : {}) });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: CODES[k] ?? 0 });
    await pause(80);
  };
  const rect = (sel: string): Promise<{ top: number; bottom: number; left: number; right: number; width: number; height: number } | null> =>
    value(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; })()`);
  const open = async (width: number, height: number): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await raw("Page.navigate", { url: `${base}/?w=${width}` });
    await until(`document.querySelectorAll(".list-row").length === 4`, "the rows");
    await pause(200);
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "tsx" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" } })).outputFiles[0]!.text;
    const css = ["../../kit/src/kit.css", "../../kit/src/scrollbars.css", "./styles.css", "./touch.css"].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-phone="" data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main class="ops"><div class="ops-page ops-page--list" id="root"></div></main><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-blobs-chrome-"));
    chrome = startChrome(CHROME!, profile, ["--hide-scrollbars"]);
    ws = new WebSocket(await devtoolsOf(chrome, profile));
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
    host?.close();
    // Its whole group gone first, then the profile: a helper writes it until it has gone.
    await stopChrome(chrome, profile);
  });

  it("at a desk, draws every row at one height and lets the actions take the time's place without moving it", async () => {
    await open(1280, 800);
    const heights = await value<number[]>(`[...document.querySelectorAll(".list-row")].map((r) => Math.round(r.getBoundingClientRect().height))`);
    expect(new Set(heights)).toEqual(new Set([56]));
    const end = '[data-row-id="recap"] .list-row-end';
    const before = await rect(end);
    const acts = `getComputedStyle(document.querySelector('[data-row-id="recap"] .list-row-acts'))`;
    const time = `getComputedStyle(document.querySelector('[data-row-id="recap"] .list-row-time')).visibility`;
    // The swap is only where the pointer hovers (kit.css); CI's headless Chrome has no mouse, so there the time stays and the row's pane holds its verbs.
    const hovers = await value<boolean>(`matchMedia("(hover: hover)").matches`);
    expect(await value<string>(hovers ? `${acts}.visibility` : `${acts}.display`)).toBe(hovers ? "hidden" : "none");
    const main = await rect('[data-row-id="recap"] .list-row-main');
    await raw("Input.dispatchMouseEvent", { type: "mouseMoved", x: main!.left + 20, y: main!.top + main!.height / 2, button: "none", buttons: 0 });
    await pause(200);
    expect(await value<string>(hovers ? `${acts}.visibility` : `${acts}.display`)).toBe(hovers ? "visible" : "none");
    expect(await value<string>(time)).toBe(hovers ? "hidden" : "visible");
    expect(await rect(end)).toEqual(before);
    // A press on the row's words opens it.
    await raw("Input.dispatchMouseEvent", { type: "mousePressed", x: main!.left + 20, y: main!.top + 10, button: "left", buttons: 1, clickCount: 1 });
    await raw("Input.dispatchMouseEvent", { type: "mouseReleased", x: main!.left + 20, y: main!.top + 10, button: "left", buttons: 0, clickCount: 1 });
    await until(`!!document.querySelector(".list-pane--beside") && document.querySelector(".list-aside").offsetWidth === 400`, "the pane");
    await key("Escape");
    await until(`!document.querySelector(".list-pane")`, "the pane shutting");
  });

  it("walks the rows with j and k, the focus on the row, and opens the 380 px pane down to the window's foot", async () => {
    await open(1280, 800);
    await key("j");
    await key("j");
    expect(await value<string>(`document.activeElement.closest(".list-row")?.dataset.rowId`)).toBe("price-watch");
    await key("k");
    expect(await value<string>(`document.activeElement.closest(".list-row")?.dataset.rowId`)).toBe("recap");
    await key("Enter");
    await until(`!!document.querySelector(".list-pane--beside") && document.querySelector(".list-aside").offsetWidth === 400`, "the pane");
    const pane = await rect(".list-pane--beside");
    expect(Math.round(pane!.width)).toBe(380);
    expect(Math.round(pane!.right)).toBeLessThanOrEqual(1280);
    // A card of its own: 8 px under the bar, 12 px over the window's foot, its whole border and radius, its head padded evenly.
    expect(Math.round(pane!.bottom)).toBe(788);
    const card = await value<{ gap: number; border: string; radius: string; pad: string[] }>(`(() => { const p = document.querySelector(".list-pane--beside"); const cs = getComputedStyle(p); const bar = document.querySelector(".page-bar").getBoundingClientRect(); const h = getComputedStyle(p.querySelector(".pane-head")); return { gap: Math.round(p.getBoundingClientRect().top - bar.bottom), border: cs.borderTopWidth, radius: cs.borderTopLeftRadius, pad: [h.paddingTop, h.paddingLeft, h.paddingRight] }; })()`);
    expect(card.gap).toBeGreaterThanOrEqual(8);
    expect(card.border).toBe("1px");
    expect(card.radius).not.toBe("0px");
    expect(new Set(card.pad).size).toBe(1);
    // Edit is in the head's row, beside the state and ×.
    expect(await value<boolean>(`!!document.querySelector('.list-pane--beside .pane-head-top .pane-head-tools button[aria-label="Edit Recap"]')`)).toBe(true);
    const danger = await rect(".list-pane-danger");
    expect(danger!.bottom).toBeLessThanOrEqual(800);
    expect(await value<boolean>(`document.querySelector('[data-row-id="recap"]').classList.contains("is-open")`)).toBe(true);
    // The keys still walk the list with the pane open, and the next row's pane takes its place.
    await key("j");
    await key("Enter");
    await until(`document.querySelector(".list-pane .pane-head h2")?.textContent === "Price watch"`, "the next pane");
    await key("x");
    await until(`!!document.querySelector(".list-bulk")`, "the bulk bar");
    expect(Math.round((await rect(".list-bulk"))!.height)).toBe(40);
    await key("Escape");
    await key("Escape");
    await until(`!document.querySelector(".list-bulk") && !!document.querySelector(".list-filter-bar")`, "the filters back");
    // From the page's body, j steps back into the list.
    await value(`document.activeElement.blur(), true`);
    expect(await value<string>(`document.activeElement.tagName`)).toBe("BODY");
    await key("j");
    expect(await value<string | null>(`document.activeElement.closest(".list-row")?.dataset.rowId ?? null`)).not.toBeNull();
    // A Cmd press chooses a row and puts the keys on it, so Shift+J goes on from there.
    const inbox = (await rect('[data-row-id="inbox-sorter"] [data-row-main]'))!;
    for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x: inbox.left + 20, y: inbox.top + 10, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1, modifiers: 4 });
    await until(`!!document.querySelector(".list-bulk")`, "the bulk bar from a Cmd press");
    expect(await value<boolean>(`!document.querySelector(".list-pane")`)).toBe(true);
    for (const type of ["keyDown", "keyUp"]) await raw("Input.dispatchKeyEvent", { type, key: "J", code: "KeyJ", windowsVirtualKeyCode: 74, modifiers: 8, ...(type === "keyDown" ? { text: "J" } : {}) });
    await until(`document.querySelector(".list-bulk")?.getAttribute("aria-label") === "2 blobs chosen"`, "two chosen by Shift+J");
    expect(await value<string[]>(`[...document.querySelectorAll(".list-row.is-chosen")].map((r) => r.dataset.rowId)`)).toEqual(["inbox-sorter", "study-buddy"]);
    await key("Escape");
  });

  it("between 640 and 1100, opens the pane as a sheet over the list that Escape shuts", async () => {
    await open(900, 800);
    await key("j");
    await key("Enter");
    await until(`!!document.querySelector('.list-pane--sheet[role="dialog"]')`, "the sheet");
    expect(await value<boolean>(`document.querySelector(".list-pane--sheet").contains(document.activeElement)`)).toBe(true);
    await until(`Math.round(document.querySelector(".list-pane--sheet").getBoundingClientRect().right) === innerWidth`, "the sheet all the way in");
    const sheet = await rect(".list-pane--sheet");
    expect(Math.round(sheet!.right)).toBe(900);
    expect(Math.round(sheet!.height)).toBe(800);
    await key("Escape");
    await until(`!document.querySelector(".list-pane")`, "the sheet shutting");
    expect(await value<number>(`document.querySelectorAll(".list-row").length`)).toBe(4);
  });

  it("on a phone, keeps 64 px rows inside the window and opens the pane as the page with its primary pair at the thumb", async () => {
    await open(390, 844);
    expect(await value<number>("innerWidth")).toBe(390);
    const rows = await value<{ h: number; right: number }[]>(`[...document.querySelectorAll(".list-row")].map((r) => ({ h: Math.round(r.getBoundingClientRect().height), right: r.getBoundingClientRect().right }))`);
    for (const r of rows) {
      expect(r.h).toBe(64);
      expect(r.right).toBeLessThanOrEqual(390);
    }
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(390);
    // A row with a state still says when, under the state at its end, whole. Its title keeps room to read.
    const recap = await value<{ time: number; title: number; chip: string }>(`(() => { const r = document.querySelector('[data-row-id="recap"]'); return { time: r.querySelector(".list-row-time").getBoundingClientRect().width, title: r.querySelector(".list-row-title").getBoundingClientRect().width, chip: r.querySelector(".status-chip").textContent }; })()`);
    expect(recap.chip).toBe("Working");
    expect(recap.time).toBeGreaterThan(0);
    expect(recap.title).toBeGreaterThan(90);
    await key("j");
    await key("Enter");
    await until(`!!document.querySelector(".list-pane--page") && !document.querySelector(".list-over.is-floating")`, "the page");
    expect(await value<number>(`document.querySelectorAll(".list-rows:not(.list-rows--bare) .list-row").length`)).toBe(0);
    const bottom = await rect(".list-pane-bottom");
    expect(Math.round(bottom!.bottom)).toBe(844);
    expect(await value<string[]>(`[...document.querySelectorAll(".list-pane-bottom button")].map((b) => b.textContent)`)).toEqual(["Run now", "Open its chat"]);
    const danger = await rect(".list-pane-danger");
    await value(`window.scrollTo(0, document.documentElement.scrollHeight)`);
    await pause(100);
    expect((await rect(".list-pane-danger"))!.bottom).toBeLessThanOrEqual(bottom!.top);
    expect(danger).not.toBeNull();
    // The bar says the title and the state in a word; the head does not repeat the title.
    expect(await value<string>(`document.querySelector(".list-pane--page .page-bar .status-chip-word")?.textContent ?? ""`)).toBe("Working");
    expect(await value<boolean>(`!document.querySelector(".list-pane--page .pane-head h2")`)).toBe(true);
    expect(await value<number>(`document.querySelectorAll(".list-pane--page .status-chip").length`)).toBe(1);
    await key("Escape");
    await until(`document.querySelectorAll(".list-row").length === 4`, "the list again, by Escape");
    await key("Enter");
    await until(`!!document.querySelector(".list-pane--page") && !document.querySelector(".list-over.is-floating")`, "the page again");
    await value(`document.querySelector('.list-pane--page .page-bar button[aria-label="Back to Blobs"]').click()`);
    await until(`document.querySelectorAll(".list-row").length === 4`, "the list again");
  });

  it("goes Back twice and Forward again between two linked rows, the row open the address's each time", async () => {
    await open(1280, 800);
    const at = async (name: string | null): Promise<void> => {
      await until(`location.hash === ${JSON.stringify(name ? `#/blobs?open=${name}` : "#/blobs")} && (document.querySelector(".list-row.is-open")?.dataset.rowId ?? null) === ${JSON.stringify(name)}`, `${name ?? "no row"} open`);
      await pause(150);
      expect(await value(`({ address: location.hash, open: document.querySelector(".list-row.is-open")?.dataset.rowId ?? null })`)).toEqual({ address: name ? `#/blobs?open=${name}` : "#/blobs", open: name });
    };
    const length = await value<number>("history.length");
    await value(`(location.hash = "#/blobs?open=recap", true)`);
    await at("recap");
    await value(`(location.hash = "#/blobs?open=study-buddy", true)`);
    await at("study-buddy");
    await value("(history.back(), true)");
    await at("recap");
    await value("(history.back(), true)");
    await at(null);
    await value("(history.forward(), true)");
    await at("recap");
    await value("(history.forward(), true)");
    await at("study-buddy");
    expect(await value<number>("history.length")).toBe(length + 2);
  }, 30_000);

  it("opens the row pressed as the open blob is deleted elsewhere, whichever moment the press falls in", async () => {
    // The page's poll finds it gone; the press comes that turn, or so many tasks after, between any two of the page's own steps.
    for (const tasks of [0, 1, 2, 3, 4, 6]) {
      await open(1280, 800);
      await value(`(document.querySelector('[data-row-id="recap"] [data-row-main]').click(), true)`);
      await until(`location.hash === "#/blobs?open=recap"`, "its address");
      await value(`(() => {
        let left = ${tasks}, begun = false;
        window.writes = 0;
        addEventListener("hashchange", () => window.writes++);
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          if (left-- > 0) return port2.postMessage(0);
          document.querySelector('[data-row-id="study-buddy"] [data-row-main]').click();
          window.pressed = true;
        };
        new MutationObserver(() => {
          if (begun || document.querySelector('[data-row-id="recap"]')) return;
          begun = true;
          port1.onmessage();
        }).observe(document.body, { subtree: true, childList: true });
        window.gone = "recap";
        return true;
      })()`);
      await until(`window.pressed === true`, "the press");
      await pause(300);
      expect(await value(`({ address: location.hash, open: document.querySelector(".list-row.is-open")?.dataset.rowId, few: window.writes <= 3 })`), `${tasks} tasks after`).toEqual({ address: "#/blobs?open=study-buddy", open: "study-buddy", few: true });
    }
  }, 60_000);
});
