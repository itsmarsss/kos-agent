import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * The Secrets page on the kit's list, in a real Chrome with the dashboard's
 * own stylesheets and a stand-in KOS behind `fetch`: at a desk the rows are
 * one height, j walks them, Enter opens the 380 px pane, keys typed into its
 * fields stay in the field, Escape gives the focus back to the row; locked,
 * the bar's card is open on load inside the window with the passphrase; at
 * 390 the rows are 60 px inside the window with no column of verbs, and a
 * row opens as the page, where a widening waits for Allow and save. No value is ever in the page. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion } from "motion/react";
import { ToastHost } from "@kos/kit";
import { SecretsPage } from "./SecretsPage.js";
const now = Date.now();
const use = (origins, hosts = []) => ({ web: { origins, frames: [] }, apps: [], http: { hosts } });
const secret = (handle, label, kind, hint, places, over) => ({ handle, label, kind, fields: kind === "card" ? ["number", "expiry"] : kind === "note" ? ["text"] : kind === "apikey" ? ["token"] : ["username", "password"], hint, use: places, policy: { ask: "always", unattended: false, chats: null, grants: [] }, createdAt: now - 864e5 * 30, updatedAt: now, source: "vault", ...over });
const secrets = [
  secret("business-visa-k2m1", "Business Visa", "card", "•••• 4242", use(["https://shop.example.com"]), { lastUsedAt: now - 36e5 }),
  secret("rogers-mill-9xq1", "Rogers Mill portal", "login", "••••••••", use(["https://portal.example.com"]), { lastUsedAt: now - 72e5 }),
  secret("school-portal-77aa", "School portal", "login", "••••••••", use(["https://learn.example.edu"])),
  secret("wifi-shop-2b2b", "Wi-Fi at the shop", "note", "1 line", use([])),
  secret("EXAMPLE_KEY", "Example API", "apikey", "••••a1b2", use([], ["api.example.com"]), { source: "env" }),
];
const locked = location.search.includes("locked");
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
window.sent = [];
window.fetch = async (path, init) => {
  const url = String(path);
  if (init && init.method && init.method !== "GET") window.sent.push(url);
  if (url === "/api/secrets/status") return json({ state: locked ? "locked" : "ready", slots: ["passphrase"], scrubbed: 2 });
  if (url === "/api/secrets") return json({ secrets: locked ? secrets.filter((s) => s.source === "env") : secrets });
  if (url.includes("/uses")) return json({ uses: [] });
  return json({});
};
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax }, h(Fragment, null, h(SecretsPage, { conversations: [] }), h(ToastHost))));
`;

describe.skipIf(!CHROME)("the Secrets page, in a real Chrome", () => {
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
  const CODES: Record<string, number> = { Enter: 13, Escape: 27, j: 74, k: 75, x: 88 };
  const key = async (k: string): Promise<void> => {
    const text = k === "Enter" ? "\r" : k.length === 1 ? k : undefined;
    await raw("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: CODES[k] ?? 0, ...(text ? { text } : {}) });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: CODES[k] ?? 0 });
    await pause(80);
  };
  const rect = (sel: string): Promise<{ top: number; bottom: number; left: number; right: number; width: number; height: number } | null> =>
    value(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; })()`);
  const open = async (width: number, height: number, query = ""): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: false });
    await raw("Page.navigate", { url: `${base}/?w=${width}${query}` });
    await until(`document.querySelectorAll(".list-row").length === ${query.includes("locked") ? 1 : 5}`, "the rows");
    await pause(200);
  };
  const rowOf = (words: string): string => `[...document.querySelectorAll(".list-row")].find((r) => r.textContent.includes(${JSON.stringify(words)}))`;
  const focusedRow = (): Promise<string> => value<string>(`document.activeElement?.closest(".list-row")?.dataset.rowId ?? document.activeElement?.tagName ?? ""`);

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
    chrome = await launchChrome(CHROME!, { prefix: "kos-secrets-chrome-", args: ["--hide-scrollbars"] });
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

  it("at a desk, keeps the rows one height, walks them with j, opens the pane with Enter, keeps keys typed into it, and gives the focus back", async () => {
    await open(1280, 800);
    const heights = await value<number[]>(`[...document.querySelectorAll(".list-row")].map((r) => Math.round(r.getBoundingClientRect().height))`);
    expect(new Set(heights)).toEqual(new Set([56]));
    await key("j");
    await key("j");
    expect(await focusedRow()).toBe("rogers-mill-9xq1");
    await key("Enter");
    await until(`!!document.querySelector(".list-pane--beside")`, "the pane");
    expect(Math.round((await rect(".list-pane--beside"))!.width)).toBe(380);
    // Typed into the pane's field, j and x stay there: the list does not move and nothing is chosen.
    await value(`document.querySelector('.list-pane input[aria-label="Add to Sites"]').focus()`);
    for (const k of ["j", "x", "k"]) await key(k);
    expect(await value<string>(`document.activeElement.value`)).toBe("jxk");
    expect(await value<string>(`document.querySelector(".list-row.is-open")?.dataset.rowId ?? ""`)).toBe("rogers-mill-9xq1");
    // Escape in the field is the field's: the pane stays. Out of it, Escape shuts the pane.
    await key("Escape");
    expect(await value<boolean>(`!!document.querySelector(".list-pane")`)).toBe(true);
    await value(`document.activeElement.blur(), true`);
    await key("Escape");
    await until(`!document.querySelector(".list-pane")`, "the pane shut");
    await until(`document.activeElement?.closest(".list-row")?.dataset.rowId === "rogers-mill-9xq1"`, "the focus back on its row");
    expect(await value<string[]>(`window.sent`)).toEqual([]);
  }, 60_000);

  it("at a desk, opens a secret used nowhere on where it may be used", async () => {
    await open(1280, 600);
    const main = `${rowOf("Wi-Fi at the shop")}.querySelector("[data-row-main]")`;
    const at = await value<{ x: number; y: number }>(`(() => { const r = ${main}.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    const there = await value<string>(`(() => { const el = document.elementFromPoint(${at.x}, ${at.y}); return el && ${main}.contains(el) ? "the row" : (el ? el.outerHTML.slice(0, 160) : "nothing"); })()`);
    expect(there, `the press at ${at.x},${at.y} would land on ${there}`).toBe("the row");
    for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
    const before = await value<number>("scrollY");
    await until(`!!document.querySelector(".list-pane--beside .secret-pane-where")`, "the pane");
    await until(`(() => { const b = document.querySelector(".list-pane-body"); const w = document.querySelector(".secret-pane-where").getBoundingClientRect(); return w.top < b.getBoundingClientRect().top + 60; })()`, "the pane scrolled to where it may be used");
    // Inside the pane alone: the list under it stays where it was.
    expect(await value<number>("scrollY")).toBe(before);
  }, 60_000);

  it("locked, opens the bar's card on load inside the window, with the passphrase and the reason", async () => {
    await open(1280, 800, "&locked");
    await until(`!!document.querySelector(".details-card")`, "the card");
    const card = (await rect(".details-card"))!;
    expect(card.right).toBeLessThanOrEqual(1280);
    expect(card.bottom).toBeLessThanOrEqual(800);
    expect(await value<boolean>(`!!document.querySelector('.details-card input[data-secret]')`)).toBe(true);
    expect(await value<string>(`document.querySelector(".empty-title")?.textContent ?? ""`)).toBe("Vault locked");
    expect(await value<boolean>(`[...document.querySelectorAll(".page-bar .btn--primary")].find((b) => b.textContent === "New secret").disabled`)).toBe(true);
  }, 60_000);

  it("on a phone, keeps 60 px rows inside the window with no column of verbs, and opens a secret as the page", async () => {
    await open(390, 844);
    const rows = await value<{ h: number; right: number; acts: number }[]>(`[...document.querySelectorAll(".list-row")].map((r) => ({ h: Math.round(r.getBoundingClientRect().height), right: r.getBoundingClientRect().right, acts: r.querySelectorAll(".list-row-acts").length }))`);
    for (const r of rows) {
      expect(r.h).toBe(60);
      expect(r.right).toBeLessThanOrEqual(390);
      expect(r.acts).toBe(0);
    }
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(390);
    // The label has the row but its time.
    const visa = await value<{ title: number; row: number }>(`(() => { const r = ${rowOf("Business Visa")}; return { title: r.querySelector(".list-row-title").getBoundingClientRect().width, row: r.getBoundingClientRect().width }; })()`);
    expect(visa.title).toBeGreaterThan(visa.row * 0.4);
    await value(`${rowOf("Rogers Mill portal")}.querySelector("[data-row-main]").click()`);
    await until(`!!document.querySelector(".list-pane--page") && !document.querySelector(".list-over.is-floating")`, "the page");
    expect(await value<string>(`document.querySelector(".list-pane--page .page-bar-title-text")?.textContent ?? ""`)).toBe("Rogers Mill portal");
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(390);
    await value(`document.querySelector('.list-pane--page .page-bar button[aria-label="Back to Secrets"]').click()`);
    await until(`document.querySelectorAll(".list-row").length === 5`, "the list again");
  }, 60_000);

  it("at 320, keeps the title and the vault's state whole in the bar, and a secret's switches inside the window", async () => {
    await open(320, 700);
    const title = await value<{ scroll: number; client: number }>(`(() => { const t = document.querySelector(".page-bar-title-text"); return { scroll: t.scrollWidth, client: t.clientWidth }; })()`);
    expect(title.scroll, "the title is cut").toBeLessThanOrEqual(title.client);
    expect(await value<string>(`document.querySelector(".page-bar .status-chip")?.textContent ?? ""`)).toBe("Open");
    expect(await value<string>(`document.querySelector(".page-bar-acts > :last-child")?.getAttribute("aria-label") ?? ""`)).toBe("New secret");
    await value(`${rowOf("Rogers Mill portal")}.querySelector("[data-row-main]").click()`);
    await until(`!!document.querySelector(".list-pane--page .secret-switch") && !document.querySelector(".list-over.is-floating")`, "the page");
    const past = await value<number[]>(`[...document.querySelectorAll(".secret-switch [role=switch]")].map((s) => Math.ceil(s.getBoundingClientRect().right))`);
    for (const right of past) expect(right).toBeLessThanOrEqual(320);
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(320);
    // A widening waits in the form: its save row in sight, Allow and save, nothing sent.
    await value(`document.querySelector('.secret-switch [role=switch]').click()`);
    await until(`!!document.querySelector(".secret-access-save")`, "the save row");
    const row = (await rect(".secret-access-save"))!;
    expect(row.right).toBeLessThanOrEqual(320);
    expect(row.bottom).toBeLessThanOrEqual(await value<number>("innerHeight"));
    expect(await value<string[]>(`[...document.querySelectorAll(".secret-access-save button")].map((b) => b.textContent)`)).toEqual(["Cancel", "Allow and save"]);
    expect(await value<string[]>(`window.sent`)).toEqual([]);
  }, 60_000);

  it("after a press on a row, shows the ring on the row j moves to", async () => {
    await open(1280, 800);
    const main = `${rowOf("Business Visa")}.querySelector("[data-row-main]")`;
    const at = await value<{ x: number; y: number }>(`(() => { const r = ${main}.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    const there = await value<string>(`(() => { const el = document.elementFromPoint(${at.x}, ${at.y}); return el && ${main}.contains(el) ? "the row" : (el ? el.outerHTML.slice(0, 160) : "nothing"); })()`);
    expect(there, `the press would land on ${there}`).toBe("the row");
    for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
    await until(`!!document.querySelector(".list-pane--beside")`, "the pane");
    await value(`document.activeElement.blur(), true`);
    await key("Escape");
    await until(`!document.querySelector(".list-pane")`, "the pane shut");
    await key("j");
    expect(await focusedRow()).toBe("rogers-mill-9xq1");
    expect(await value<string>(`getComputedStyle(${rowOf("Rogers Mill portal")}).boxShadow`)).toContain("inset");
  }, 60_000);
});
