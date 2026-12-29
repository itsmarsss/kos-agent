import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { stopChrome } from "./chrometest.js";

/**
 * The Inbox on the kit's list, in a real Chrome with the dashboard's own
 * stylesheets and made-up asks: at a desk every row is one height and inset
 * in its group, j and Enter open the ask in the 380 px pane under a short
 * head, a approves a plain ask only once it has been shown a moment, and an
 * ask that spends money or places a secret takes no key; at 390 the rows
 * are 64 px and the ask is the page, its Approve inside the window.
 * Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion } from "motion/react";
import { InboxPage } from "./InboxPage.js";
const now = Date.now();
// Why each asks, in the host's own words for that tool.
const REASONS = { "python.run": "Python in the container", "browser.act": "clicks, types or fills on the page", "files.write": "outside this project, in the bakery project", "files.rm": "outside this project, in the bakery project", "secrets.fill": "risky tool" };
const ask = (id, over) => ({ id, tool: "shell.run", args: '{"command":"ls menus"}', reason: REASONS[over.tool] ?? "a command that may write", conversationId: "c" + id, requestedAt: now - id * 60000, asker: "B Bakery", barred: null, ...over });
const approvals = [
  // Titles and names as KOS composes them from the arguments, none written by hand.
  location.search.includes("blocks") ? ask(31, { tool: "python.run", args: JSON.stringify({ code: ["import csv, shutil", ...Array.from({ length: 30 }, (_, i) => "total" + i + " = count('till-" + i + ".csv', 'a longer name for the day it was counted on')"), "shutil.rmtree('invoices')"].join("\\n"), why: "x".repeat(900) }) }) : ask(31, {}),
  location.search.includes("delete") ? ask(32, { tool: "files.rm", args: '{"path":"invoices-2026/november-mill-order-final.pdf"}' }) : ask(32, { tool: "files.write", args: '{"path":"projects/bakery/menus/weekend.md"}', asker: "Weekend menu post" }),
  ask(33, { tool: "secrets.fill", args: '{"handle":"mill"}', secret: { handle: "mill", label: "Rogers Mill portal", kind: "login", fields: ["password"], origin: "https://portal.example.com", frameOrigins: [], surface: "kos-browser", warnings: [], remember: [] } }),
  ask(34, { tool: "browser.act", args: '{"intent":"Place the flour order: 20 kg, $34.80","actions":[{"click":"e4"}],"url":"https://portal.example.com/checkout"}', barred: { reason: "acts on a checkout or payment page", category: "money" }, expiresAt: now + 49 * 60000 }),
];
const data = { approvals, decisions: [], failures: [{ key: "cron:4", label: "Invoice check", streak: 2, error: "The portal asked for a sign-in", since: now - 7200000, lastAt: now - 600000 }], suggestions: [], decided: { total: 0, latest: null } };
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
window.fetch = async (path) => (String(path).includes("counts") ? json({ approved: 0, denied: 0, expired: 0 }) : json([]));
window.decided = [];
function Host() {
  const [d, setD] = useState(data);
  return h(InboxPage, {
    data: d,
    deciding: new Set(),
    onDecide: (id, approved) => {
      window.decided.push([id, approved]);
      setD((was) => ({ ...was, approvals: was.approvals.filter((a) => a.id !== id) }));
    },
    onOpenChat: () => {},
    onDismissFailure: () => {},
    onOpenFailure: () => {},
    onFixFailure: () => {},
    onChanged: () => {},
  });
}
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax }, h(Host)));
`;

describe.skipIf(!CHROME)("the Inbox, in a real Chrome", () => {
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
  const CODES: Record<string, number> = { Enter: 13, Escape: 27, a: 65, d: 68, j: 74, k: 75, x: 88 };
  const key = async (k: string): Promise<void> => {
    const text = k === "Enter" ? "\r" : k.length === 1 ? k : undefined;
    await raw("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: CODES[k] ?? 0, ...(text ? { text } : {}) });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: CODES[k] ?? 0 });
    await pause(80);
  };
  const rect = (sel: string): Promise<{ top: number; bottom: number; left: number; right: number; width: number; height: number } | null> =>
    value(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; })()`);
  const open = async (width: number, height: number, what = ""): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await raw("Page.navigate", { url: `${base}/?w=${width}${what}` });
    await until(`document.querySelectorAll(".list-row").length === 5`, "the rows");
    await pause(200);
  };
  /** The keys on a row, by its key, as a press on it would put them. */
  const toRow = async (id: string): Promise<void> => {
    await value(`document.querySelector('[data-row-id="${id}"] [data-row-main]').focus(), true`);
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
    profile = mkdtempSync(join(tmpdir(), "kos-inbox-chrome-"));
    chrome = spawn(CHROME!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--use-mock-keychain", "--hide-scrollbars", "about:blank"], { stdio: "ignore", detached: true });
    let port = 0;
    for (let i = 0; i < 300 && !port; i++) {
      port = Number(existsSync(join(profile, "DevToolsActivePort")) ? readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0] : 0);
      if (!port) await pause(100);
    }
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
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    host?.close();
    // Its whole group gone first, then the profile: a helper writes it until it has gone.
    await stopChrome(chrome, profile);
  });

  it("at a desk, draws every row at one height, inset in its group, the soonest to lapse first", async () => {
    await open(1280, 800);
    expect(await value<string[]>(`[...document.querySelectorAll(".list-row")].map((r) => r.dataset.rowId)`)).toEqual(["ask:34", "failure:cron:4", "ask:33", "ask:32", "ask:31"]);
    const heights = await value<number[]>(`[...document.querySelectorAll(".list-row")].map((r) => Math.round(r.getBoundingClientRect().height))`);
    expect(new Set(heights)).toEqual(new Set([56]));
    const group = (await rect(".list-rows"))!;
    const tile = (await rect('[data-row-id="ask:31"] .list-row-tile'))!;
    expect(tile.left - group.left).toBeGreaterThanOrEqual(10);
    expect(await value<string>(`document.querySelector('[data-row-id="ask:34"] .status-chip').textContent`)).toMatch(/m left$/);
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(1280);
  });

  it("opens an ask in the 380 px pane under a short head, and a approves it only once it has been shown a moment", async () => {
    await open(1280, 800);
    await toRow("ask:31");
    await key("Enter");
    await until(`!!document.querySelector(".list-pane--beside .kos-ask") && document.querySelector(".list-aside").offsetWidth === 400`, "the ask in the pane");
    const pane = (await rect(".list-pane--beside"))!;
    expect(Math.round(pane.width)).toBe(380);
    // A card of its own, a little over the window's foot.
    expect(pane.bottom).toBeLessThanOrEqual(800);
    expect(pane.bottom).toBeGreaterThan(770);
    expect(Math.round((await rect(".list-pane .pane-head"))!.height)).toBeLessThanOrEqual(130);
    // Pressed at once, a is held: the ask has only just been shown.
    await key("a");
    expect(await value<unknown[]>("window.decided")).toEqual([]);
    expect(await value<string>(`document.querySelector(".inbox-keys").textContent`)).toMatch(/Just shown/);
    await pause(650);
    await key("a");
    await until(`window.decided.length === 1`, "the decision");
    expect(await value<unknown[]>("window.decided")).toEqual([[31, true]]);
    // The next ask takes its place, the focus on its row.
    await until(`document.activeElement?.closest(".list-row")?.dataset.rowId === "failure:cron:4" || document.activeElement?.closest(".list-row")?.dataset.rowId === "ask:32"`, "the focus on the next row");
  });

  it("approves no ask that spends money or places a secret from a key, and says so; d denies one", async () => {
    await open(1280, 800);
    for (const id of ["ask:34", "ask:33"]) {
      await toRow(id);
      await key("Enter");
      await until(`document.querySelector('[data-row-id="${id}"]').classList.contains("is-open")`, `${id} open`);
      await pause(650);
      await key("a");
      expect(await value<string>(`document.querySelector(".inbox-keys").textContent`)).toMatch(/only its button approves it/i);
    }
    expect(await value<unknown[]>("window.decided")).toEqual([]);
    // A no is the safe direction: d denies the secret's ask the pane shows.
    await key("d");
    await until(`window.decided.length === 1`, "the denial");
    expect(await value<unknown[]>("window.decided")).toEqual([[33, false]]);
  });

  it("on a phone, keeps 64 px rows inside the window and opens an ask as the page, its buttons inside the window", async () => {
    await open(390, 844);
    const rows = await value<{ h: number; right: number }[]>(`[...document.querySelectorAll(".list-row")].map((r) => ({ h: Math.round(r.getBoundingClientRect().height), right: r.getBoundingClientRect().right }))`);
    for (const r of rows) {
      expect(r.h).toBe(64);
      expect(r.right).toBeLessThanOrEqual(390);
    }
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(390);
    await value(`document.querySelector('[data-row-id="ask:32"] [data-row-main]').click(), true`);
    await until(`!!document.querySelector(".list-pane--page .kos-ask") && !document.querySelector(".list-over.is-floating")`, "the ask as the page");
    // The name once, in the bar.
    expect(await value<string>(`document.querySelector(".list-pane--page .page-bar-title-text")?.textContent ?? ""`)).toBe("Write menus/weekend.md");
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(390);
    await value(`window.scrollTo(0, document.documentElement.scrollHeight)`);
    await pause(100);
    const yes = (await rect(".list-pane--page .kos-ask-yes"))!;
    expect(yes.right).toBeLessThanOrEqual(390);
    expect(yes.bottom).toBeLessThanOrEqual(844);
    await value(`document.querySelector('.list-pane--page .page-bar button[aria-label="Back to Inbox"]').click()`);
    await until(`document.querySelectorAll(".list-row").length === 5`, "the list again");
  });

  it.each([390, 800, 1280])("draws what a yes does on a line of its own, under the ask's name, %i px wide", async (width) => {
    await open(width, 844);
    await value(`document.querySelector('[data-row-id="ask:32"] [data-row-main]').click(), true`);
    await until(`!!document.querySelector(".list-pane .kos-ask-title") && !document.querySelector(".list-over.is-floating")`, "the act");
    await pause(300);
    const line = await value<{ words: string; shown: boolean; left: number; right: number; above: boolean }>(`(() => {
      const el = document.querySelector(".list-pane .kos-ask-title"), box = el.getBoundingClientRect();
      const yes = document.querySelector(".list-pane .kos-ask-yes").getBoundingClientRect();
      const at = document.elementFromPoint(box.left + 4, box.top + box.height / 2);
      return { words: el.textContent, shown: box.height > 0 && (at === el || el.contains(at)), left: box.left, right: box.right, above: box.bottom <= yes.top };
    })()`);
    expect(line.words).toBe("Write file projects/bakery/menus/weekend.md");
    expect(line.shown).toBe(true);
    expect(line.above).toBe(true);
    expect(line.left).toBeGreaterThanOrEqual(0);
    expect(line.right).toBeLessThanOrEqual(width);
  });

  it.each([390, 1280])("shuts a long part of what a yes does at a line, says how much it is, and opens it in place, %i px wide", async (width) => {
    await raw("Emulation.setTouchEmulationEnabled", width < 600 ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
    try {
      await open(width, 844, "&blocks");
      await value(`document.querySelector('[data-row-id="ask:31"] [data-row-main]').click(), true`);
      await until(`document.querySelectorAll(".list-pane .kos-ask-block-more").length === 2 && !document.querySelector(".list-over.is-floating")`, "the shut blocks");
      await pause(300);
      const read = `[...document.querySelectorAll(".list-pane .kos-ask-block")].map((b) => {
        const pre = b.querySelector("pre"), more = b.querySelector("button"), box = pre.getBoundingClientRect();
        return { head: b.querySelector("p").innerText.replace(/\\s+/g, " "), more: more?.textContent, cut: pre.scrollHeight > pre.clientHeight + 1, lines: pre.clientHeight / parseFloat(getComputedStyle(pre).lineHeight), fits: box.left >= 0 && box.right <= innerWidth && pre.scrollWidth <= pre.clientWidth, reach: more ? parseFloat(getComputedStyle(more, "::after").height) || 0 : 0 };
      })`;
      const shut = await value<{ head: string; more: string; cut: boolean; lines: number; fits: boolean; reach: number }[]>(read);
      expect(shut.map((b) => b.head)).toEqual(["Python", "Why"]);
      expect(shut.map((b) => b.more)).toEqual([expect.stringMatching(/^Show all, 32 lines, [\d,]+ characters$/), "Show all, 900 characters"]);
      for (const b of shut) {
        expect(b).toMatchObject({ cut: true, fits: true, lines: 9 });
        if (width < 600) expect(b.reach).toBeGreaterThanOrEqual(44);
      }
      await value(`document.querySelectorAll(".list-pane .kos-ask-block-more").forEach((b) => b.click())`);
      await pause(200);
      for (const b of await value<typeof shut>(read)) expect(b).toMatchObject({ cut: false, fits: true, more: "Show less" });
      expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(width);
    } finally {
      await raw("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });

  it("on a phone, draws the act whole on the card where the bar, in the same words, cuts it", async () => {
    await open(390, 844, "&delete");
    await value(`document.querySelector('[data-row-id="ask:32"] [data-row-main]').click(), true`);
    await until(`!!document.querySelector(".list-pane--page .kos-ask")`, "the ask as the page");
    await pause(300);
    const act = "Delete invoices-2026/november-mill-order-final.pdf";
    // One word more than its box holds is what "cut" means: the bar's line runs past it, the card's never does.
    const seen = await value<{ bar: string; cut: boolean; card: string; whole: boolean }>(`(() => {
      const bar = document.querySelector(".list-pane--page .page-bar-title-text"), card = document.querySelector(".list-pane--page .kos-ask-title");
      const box = card?.getBoundingClientRect();
      return { bar: bar.textContent, cut: bar.scrollWidth > bar.clientWidth, card: card?.textContent ?? "", whole: !!card && card.scrollWidth <= card.clientWidth && box.left >= 0 && box.right <= innerWidth && box.height > 0 && getComputedStyle(card).textOverflow !== "ellipsis" };
    })()`);
    expect(seen).toEqual({ bar: act, cut: true, card: act, whole: true });
  });

  it("on a narrow window, chooses an ask without moving the list, under a finger and a mouse", async () => {
    for (const finger of [false, true]) {
      await raw("Emulation.setTouchEmulationEnabled", finger ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
      try {
        await open(375, 667);
        expect(await value<boolean>(`matchMedia("(pointer: coarse)").matches`)).toBe(finger);
        const top = `document.querySelector(".list-row").getBoundingClientRect().top`;
        const before = await value<number>(top);
        const chips = (await rect(".inbox-filters .list-filter-bar > .chips > button"))!;
        await value(`document.querySelector('[data-row-id="ask:32"] button.list-row-lead').click(), true`);
        await until(`!!document.querySelector(".list-bulk")`, "the bulk bar");
        await pause(100);
        expect(await value<number>(top)).toBe(before);
        // The bar inside the filters' cell, on the chips' line under the tabs.
        const cell = (await rect(".inbox-filters"))!;
        const bulk = (await rect(".list-bulk"))!;
        const tabs = (await rect(".inbox-filters .list-pages"))!;
        expect(bulk.bottom).toBeLessThanOrEqual(cell.bottom);
        expect(bulk.top).toBeGreaterThanOrEqual(tabs.bottom);
        // On the chips' line exactly: its top and its height.
        expect(Math.abs(bulk.top - chips.top)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(bulk.height - chips.height)).toBeLessThanOrEqual(0.5);
        const verbs = `[document.querySelector(".list-bulk-verbs button"), document.querySelector('.list-bulk button[aria-label="Clear the choice"]')]`;
        if (finger) {
          // A finger's box round each verb is 44 tall, and at rest its overhang above the bar is the verb's, not a tab's.
          const boxes = await value<{ h: number; hit: boolean }[]>(`${verbs}.map((b) => {
            const r = b.getBoundingClientRect();
            const bar = document.querySelector(".list-bulk").getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, bar.top - 8);
            return { h: parseFloat(getComputedStyle(b, "::after").height), hit: !!hit && b.contains(hit) };
          })`);
          for (const b of boxes) {
            expect(b.h).toBeGreaterThanOrEqual(44);
            expect(b.hit).toBe(true);
          }
        }
        // Stuck under the page bar with a row passing under it, a press just under the bar is the row's, not a verb's.
        await value(`(() => { const room = document.createElement("div"); room.style.height = "2400px"; document.querySelector(".inbox-filters").parentElement.append(room); return true; })()`);
        await value(`scrollTo(0, document.querySelector('[data-row-id="ask:33"]').getBoundingClientRect().top + scrollY - ${Math.round(bulk.height)} - 60)`);
        await pause(200);
        // Stuck first: scrolled past where it lay, and held at its own sticky top. Probed while it still lay in the flow, the rows under it would pass whatever the bar does.
        const stuck = await value<{ top: number; stick: number; scrolled: number }>(`(() => { const bar = document.querySelector(".list-bulk"); return { top: bar.getBoundingClientRect().top, stick: parseFloat(getComputedStyle(bar).top), scrolled: scrollY }; })()`);
        expect(stuck.scrolled).toBeGreaterThan(bulk.top - stuck.stick);
        expect(Math.abs(stuck.top - stuck.stick)).toBeLessThanOrEqual(0.5);
        const under = await value<{ deny: string; clear: string }>(`(() => {
          const bar = document.querySelector(".list-bulk").getBoundingClientRect();
          const at = (el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, bar.bottom + 3); return hit?.closest(".list-bulk") ? "bar" : hit?.closest(".list-row") ? "row" : String(hit?.className); };
          const [deny, clear] = ${verbs};
          return { deny: at(deny), clear: at(clear) };
        })()`);
        expect(under).toEqual({ deny: "row", clear: "row" });
        await value("scrollTo(0, 0)");
        await pause(100);
        await value(`document.querySelector('.list-bulk button[aria-label="Clear the choice"]').click(), true`);
        await until(`!document.querySelector(".list-bulk")`, "the choice cleared");
        expect(await value<number>(top)).toBe(before);
      } finally {
        await raw("Emulation.setTouchEmulationEnabled", { enabled: false });
      }
    }
  }, 60_000);
});
