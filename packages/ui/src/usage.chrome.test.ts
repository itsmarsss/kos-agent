import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * The Usage page in a real Chrome with the dashboard's own stylesheets and a
 * stand-in KOS behind `fetch`: at a desk four figures in a row, the chart
 * drawn by chartdraw with the days in a table a screen reader reads, every
 * model's row, and the rates in the 380 px pane, saved once as typed (keys
 * typed into a field doing nothing else) and the page read again; at 390
 * the figures two by two, the chart's last two weeks, the tables without
 * their token columns, nothing wider than the window, and the rates as the
 * page. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h, Fragment, useState } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion } from "motion/react";
import { ToastHost } from "@kos/kit";
import { UsagePage } from "./UsagePage.js";
const iso = (d) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
const day = (back) => { const d = new Date(); d.setDate(d.getDate() - back); return iso(d); };
const model = (provider, model, calls, cost, reported = 0) => ({ provider, model, inputTokens: calls * 6000, outputTokens: calls * 600, cacheReadTokens: calls * 1000, cacheCreationTokens: 0, reportedCostUSD: reported, reportedCalls: reported ? calls : 0, calls, unpricedCalls: cost === undefined ? calls : 0, ...(cost === undefined ? {} : { cost }) });
const byModelDay = [];
for (let back = 0; back < 30; back++) {
  byModelDay.push({ provider: "anthropic", model: "atlas-large", day: day(back), inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, reportedCostUSD: 0.3, calls: 10, unpricedCalls: 0, cost: 0.3 });
  byModelDay.push({ provider: "openai", model: "swift-mini", day: day(back), inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, reportedCostUSD: 0, calls: 20, unpricedCalls: 0, cost: 0.01 });
}
let rates = { "openai:swift-mini": { inputPerMillion: 0.15, outputPerMillion: 0.6 } };
const dates = Array.from({ length: 30 }, (_, i) => day(29 - i));
const spend = () => ({ days: 30, dates, zoneUnknown: false, models: [model("anthropic", "atlas-large", 300, 9, 9), model("openai", "swift-mini", 600, 0.3), model("custom", "local-8b", 120, rates["custom:local-8b"] ? 0.5 : undefined)], byModelDay, rates, spent: rates["custom:local-8b"] ? 9.8 : 9.3, before: { cost: 8.6, calls: 900, complete: true }, byJob: [{ id: 6, name: "blob.recap", blob: true, runs: 30, calls: 30, inputTokens: 9000, outputTokens: 900, unpricedCalls: 0, cost: 0.31 }, { id: 9, name: "Invoice check", blob: false, runs: 4, calls: 4, inputTokens: 900, outputTokens: 90, unpricedCalls: 4 }, { id: 2, name: "kos.memory", blob: false, runs: 30, calls: 0, inputTokens: 0, outputTokens: 0, unpricedCalls: 0 }] });
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
window.sent = [];
window.reads = 0;
window.fetch = async (path, init) => {
  const url = String(path);
  if (url === "/api/spend/rates") {
    window.sent.push(JSON.parse(init.body));
    rates = JSON.parse(init.body).rates;
    return json({ rates });
  }
  if (url.startsWith("/api/spend")) return (window.reads++, json(spend()));
  return json({});
};
// The pane open as the address says, as the app holds it.
function Routed() {
  const [open, setOpen] = useState(false);
  return h(UsagePage, { ratesOpen: open, onRates: setOpen });
}
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax }, h(Fragment, null, h(Routed), h(ToastHost))));
`;

describe.skipIf(!CHROME)("the Usage page, in a real Chrome", () => {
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
  /** Press what the selector finds, once the point at its middle is it: nothing over it takes the press. */
  const press = async (selector: string): Promise<void> => {
    const hit = await value<boolean>(`(() => { const e = ${selector}; if (!e) return false; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!at && (e === at || e.contains(at)); })()`);
    expect(hit, selector).toBe(true);
    await value(`(${selector}).click()`);
  };
  const open = async (width: number, height: number): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await raw("Page.navigate", { url: `${base}/?w=${width}` });
    await until(`!!document.querySelector(".usage-chart svg.kos-chart")`, "the chart");
    await pause(200);
  };
  const button = (words: string, within = "document"): string => `[...${within}.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(words)})`;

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
    chrome = await launchChrome(CHROME!, { prefix: "kos-usage-chrome-", args: ["--hide-scrollbars"] });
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
    host?.close();
    await chrome?.close();
  });

  it("at a desk, draws the figures in a row, the chart with its days in words, and saves a rate typed in the pane once", async () => {
    await open(1280, 800);
    // Few words: the figures say it, labels and numbers, Spent with its one short change.
    expect(await value<string>(`document.querySelector(".usage-figures .stat").textContent`)).toBe("Spent$9.30+8% on the 30 days before");
    const tops = await value<number[]>(`[...document.querySelectorAll(".usage-figures > .stat")].map((s) => Math.round(s.getBoundingClientRect().top))`);
    expect(tops).toHaveLength(4);
    expect(new Set(tops).size).toBe(1);
    // Thirty columns of two parts each, the picture hidden and its days a table.
    expect(await value<number>(`document.querySelectorAll(".usage-chart .mark").length`)).toBe(60);
    expect(await value<string | null>(`document.querySelector(".usage-chart").getAttribute("aria-hidden")`)).toBe("true");
    expect(await value<number>(`document.querySelectorAll(".usage-card .sr-only table tbody tr").length`)).toBe(30);
    expect(await value<string[]>(`[...document.querySelectorAll(".usage-table")[0].querySelectorAll("thead th")].map((t) => t.textContent)`)).toEqual(["Model", "Calls", "In", "Out", "Cost", "Share"]);
    expect(await value<string>(`document.querySelector(".usage-warn").textContent`)).toBe("120 calls unpriced·Set a rate");
    expect(await value<string>(`document.querySelectorAll(".usage-table")[1].textContent`)).toContain("price unknown");
    // A job that called no model is not a row of zeros.
    expect(await value<string>(`document.querySelectorAll(".usage-table")[1].textContent`)).not.toContain("Memory");
    // The shares add up to 100.
    expect(await value<number>(`[...document.querySelectorAll(".usage-share-words")].reduce((n, e) => n + (parseInt(e.textContent) || 0), 0)`)).toBe(100);
    // A column says its day under the pointer, where there is one.
    if (await value<boolean>(`matchMedia("(hover: hover)").matches`)) {
      const box = await value<{ x: number; y: number }>(`(() => { const r = document.querySelectorAll(".usage-chart .hit")[29].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await raw("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
      await until(`!!document.querySelector(".chart-card")`, "the column's card");
      expect(await value<string>(`document.querySelector(".chart-card").textContent`)).toContain("atlas-large");
      await raw("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
    }

    const readsBefore = await value<number>("window.reads");
    // "Set a rate" opens the pane at the model's first field.
    await press(button("Set a rate"));
    await until(`!!document.querySelector(".list-pane--beside") && document.querySelector(".list-aside").offsetWidth === 400`, "the pane");
    await until(`document.activeElement?.getAttribute("aria-label") === "In, $/M for local-8b"`, "the model's field");
    const order = await value<string[]>(`[...document.querySelectorAll(".usage-rate-name strong")].map((e) => e.textContent)`);
    expect(order).toEqual([...order].sort((a, b) => a.localeCompare(b)));
    expect(await value<number>(`Math.round(document.querySelector(".list-pane--beside").getBoundingClientRect().width)`)).toBe(380);
    const field = (which: "In" | "Out"): string => `document.querySelector('[aria-label="${which}, $/M for local-8b"]')`;
    await raw("Input.insertText", { text: "1.5" });
    // Half typed: nothing kept, and only the missing field is marked.
    await pause(900);
    expect(await value<unknown[]>("window.sent")).toEqual([]);
    expect(await value<string[]>(`[...document.querySelectorAll('.list-pane [aria-invalid="true"]')].map((e) => e.getAttribute("aria-label"))`)).toEqual(["Out, $/M for local-8b"]);
    await value(`${field("Out")}.focus()`);
    await raw("Input.insertText", { text: "2" });
    await until(`window.sent.length === 1`, "the save");
    expect(await value<unknown>("window.sent[0].rates")).toEqual({ "openai:swift-mini": { inputPerMillion: 0.15, outputPerMillion: 0.6 }, "custom:local-8b": { inputPerMillion: 1.5, outputPerMillion: 2 } });
    await until(`window.reads > ${readsBefore} && !document.querySelector(".usage-warn")`, "the page read again");
    expect(await value<string>(`document.querySelector(".list-pane [aria-live]").textContent`)).toContain("Saved");
    // Its row stays where it was; one save for the pair, none again on closing.
    expect(await value<string[]>(`[...document.querySelectorAll(".usage-rate-name strong")].map((e) => e.textContent)`)).toEqual(order);
    await press(`document.querySelector('.list-pane [aria-label="Close"]')`);
    await pause(800);
    expect(await value<number>("window.sent.length")).toBe(1);
  }, 60_000);

  /** The page as tall and as wide as what it draws: nothing hidden (a table for a screen reader) props it open. */
  const fits = async (): Promise<void> => {
    expect(await value<number>(`document.documentElement.scrollWidth - innerWidth`)).toBe(0);
    const spare = await value<number>(`document.documentElement.scrollHeight - Math.max(innerHeight, document.querySelector(".usage-report").getBoundingClientRect().bottom + scrollY)`);
    expect(spare).toBeLessThan(80);
  };

  it("at 390, draws the figures two by two, two weeks of chart, the tables without their token columns, and the rates as the page", async () => {
    await open(390, 844);
    await fits();
    // A tap on a column says its day; a tap away puts it away.
    await value(`(() => { const hit = document.querySelectorAll(".usage-chart .hit")[13]; hit.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" })); })()`);
    await until(`!!document.querySelector(".chart-card")`, "the column's card");
    await value(`document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }))`);
    await until(`!document.querySelector(".chart-card")`, "the card put away");
    const tops = await value<number[]>(`[...document.querySelectorAll(".usage-figures > .stat")].map((s) => Math.round(s.getBoundingClientRect().top))`);
    expect(new Set(tops).size).toBe(tops.length === 4 ? 2 : 1);
    expect(await value<number>(`document.querySelectorAll(".usage-chart .mark").length`)).toBe(28);
    expect(await value<string[]>(`[...document.querySelectorAll(".usage-table")[0].querySelectorAll("thead th")].map((t) => t.textContent)`)).toEqual(["Model", "Cost"]);
    // Narrow, Rates is in the bar's menu.
    await press(`document.querySelector('.page-bar [aria-label="More"]')`);
    await until(`!!${button("Rates", 'document.querySelector(".kos-menu")')} || [...document.querySelectorAll(".kos-menu-row")].some((r) => r.textContent.includes("Rates"))`, "the menu");
    await value(`[...document.querySelectorAll(".kos-menu-row")].find((r) => r.textContent.includes("Rates")).click()`);
    await until(`!!document.querySelector(".list-pane--page") && !document.querySelector(".list-over.is-floating")`, "the rates page");
    expect(await value<boolean>(`!document.querySelector(".usage-report")`)).toBe(true);
    expect(await value<number>(`document.documentElement.scrollWidth - innerWidth`)).toBe(0);
    await press(`document.querySelector('.page-bar [aria-label="Back to Usage"]')`);
    await until(`!!document.querySelector(".usage-report")`, "back to the report");
  }, 60_000);

  it("at 320, keeps the bar's title and nothing wider than the window", async () => {
    await open(320, 640);
    await fits();
    const title = await value<{ width: number; text: string }>(`(() => { const t = document.querySelector(".page-bar-title"); return { width: t.getBoundingClientRect().width, text: t.textContent }; })()`);
    expect(title.text).toBe("Usage");
    expect(title.width).toBeGreaterThan(30);
    expect(await value<boolean>(`(() => { const t = document.querySelector(".page-bar-title"); return t.scrollWidth <= t.clientWidth + 1; })()`)).toBe(true);
  }, 60_000);
});
