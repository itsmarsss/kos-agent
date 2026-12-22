import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The Memory page on the kit's list, in a real Chrome with the dashboard's
 * own stylesheets and a stand-in KOS behind `fetch`: at a desk the claims
 * are one height whatever their meta holds, j walks them, e edits one in
 * its row with the list's keys left out of the field and Escape giving the
 * focus back to the row, Delete forgets one, KOS holding it for the toast's Undo, and
 * Enter opens the 380 px pane; at 390 the rows are 60 px inside the window,
 * no column of icons, the claim across the row and one meta line ending in
 * its key, and a claim's pane is the page, the claim whole, Pin and Forget at the
 * thumb. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion } from "motion/react";
import { ToastHost } from "@kos/kit";
import { MemoryPage } from "./MemoryPage.js";
const now = Date.now();
const fact = (id, key, value, over) => ({ id, key, value, kind: "fact", scope: "global", trust: "owner", source: "dashboard", tags: [], pinned: false, updatedAt: now - id * 3600000, createdAt: now - id * 3600000, useCount: 0, ...over });
let facts = [
  fact(1, "owner.timezone", "Toronto, Eastern time.", { tags: ["profile"], pinned: true, useCount: 3 }),
  fact(2, "bakery.suppliers.dairy", "Butter and milk come from Valley Dairy; order by Thursday noon.", { tags: ["bakery", "suppliers"], useCount: 7 }),
  fact(3, "bakery.hours.weekend", "Open 8 to 3 on weekends in December.", { tags: ["bakery"], scope: "project:bakery", trust: "agent", useCount: 2 }),
  fact(4, "bakery.rye", "Rye flour is delivered on Mondays.", { tags: ["bakery"] }),
  fact(5, "career.target", "Aim the resume at operations roles in food and retail.", { tags: ["career"], trust: "external", source: "caller:resume-ops" }),
];
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
window.sent = [];
const all = [...facts];
window.fetch = async (path, init) => {
  const url = String(path);
  if (init && init.method === "POST") window.sent.push([url, init.body]);
  // KOS holds a forget: out of the list at once, back on restore.
  if (url === "/api/memory/delete") {
    const { key } = JSON.parse(init.body);
    facts = facts.filter((f) => f.key !== key);
    window.held = key;
    return json({ key, removed: true, hold: 1, until: now + 120000 });
  }
  if (url === "/api/memory/restore") {
    facts = all.filter((f) => facts.includes(f) || f.key === window.held);
    return json({ hold: JSON.parse(init.body).hold, restored: 1, kept: [], moved: [] });
  }
  if (url.startsWith("/api/memory/review")) return json({ pending: [], recent: [], pages: [], edited: [] });
  if (url.startsWith("/api/memory/stamp")) return json({ stamp: String(facts.length) });
  if (url.startsWith("/api/memory/held")) return json({ held: [] });
  if (url === "/api/memory/pin") return json(facts[0]);
  if (url.startsWith("/api/memory/trace")) return json({ key: "k", claim: null, evidence: [], before: [], revisions: [] });
  if (url.startsWith("/api/memory?")) return json({ facts, tags: ["bakery", "career", "profile", "suppliers"] });
  return json({});
};
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax }, h(Fragment, null, h(MemoryPage, { onChanged: () => {}, projectNames: new Map([["bakery", "Bakery"]]) }), h(ToastHost))));
`;

describe.skipIf(!CHROME)("the Memory page, in a real Chrome", () => {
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
  const CODES: Record<string, number> = { Enter: 13, Escape: 27, Delete: 46, e: 69, j: 74, k: 75, p: 80, x: 88 };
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
    // No touch emulation: the mouse stays a mouse. Chrome takes hover and pointer from the machine's own input
    // (setEmulatedMedia ignores them), so a machine with no mouse still matches (hover: none).
    await raw("Emulation.setTouchEmulationEnabled", { enabled: false });
    await raw("Emulation.setEmitTouchEventsForMouse", { enabled: false });
    await raw("Page.navigate", { url: `${base}/?w=${width}` });
    await until(`document.querySelectorAll(".list-row").length === 5`, "the rows");
    await pause(200);
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "tsx" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" } })).outputFiles[0]!.text;
    const css = ["../../kit/src/kit.css", "../../kit/src/scrollbars.css", "./styles.css", "./touch.css"].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main class="ops"><div class="ops-page ops-page--list" id="root"></div></main><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-memory-chrome-"));
    chrome = spawn(CHROME!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--use-mock-keychain", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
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

  const rowOf = (words: string): string => `[...document.querySelectorAll(".list-row")].find((r) => r.textContent.includes(${JSON.stringify(words)}))`;

  it("at a desk, draws every claim at one height, edits one in its row with the keys left out of the field, and forgets one held for Undo", async () => {
    await open(1280, 800);
    // Row verbs show on hover only where the pointer hovers (kit.css); CI's headless Chrome has no mouse.
    const hovers = await value<boolean>(`matchMedia("(hover: hover)").matches`);
    const heights = await value<number[]>(`[...document.querySelectorAll(".list-row")].map((r) => Math.round(r.getBoundingClientRect().height))`);
    expect(new Set(heights)).toEqual(new Set([56]));
    await key("j");
    await key("j");
    expect(await value<string>(`document.activeElement.closest(".list-row")?.textContent ?? ""`)).toContain("Butter and milk");
    await key("e");
    await until(`document.activeElement?.getAttribute("aria-label") === "The claim"`, "the field");
    for (const k of ["j", "k", "x", "p"]) await key(k);
    expect(await value<string>(`document.activeElement.value`)).toMatch(/jkxp$/);
    expect(await value<boolean>(`!document.querySelector(".list-bulk") && !document.querySelector(".list-pane")`)).toBe(true);
    await key("Escape");
    await until(`!document.querySelector(".mem-inline")`, "the edit put back");
    expect(await value<string>(`document.activeElement.closest(".list-row")?.textContent ?? ""`)).toContain("Butter and milk");
    expect(await value<string[]>(`window.sent.map((s) => s[0])`)).toEqual([]);
    // Delete forgets it at once, KOS holding it; Undo restores it.
    await key("j");
    await key("Delete");
    await until(`!${rowOf("Open 8 to 3")}`, "the row gone");
    expect(await value<string[]>(`window.sent.map((s) => s[0] + " " + s[1])`)).toEqual(['/api/memory/delete {"key":"bakery.hours.weekend","hold":true,"scope":"project:bakery"}']);
    await until(`[...document.querySelectorAll(".kos-toast button")].some((b) => b.textContent === "Undo")`, "the Undo");
    await value(`[...document.querySelectorAll(".kos-toast button")].find((b) => b.textContent === "Undo").click()`);
    await until(`!!${rowOf("Open 8 to 3")}`, "the row back");
    expect(await value<string[]>(`window.sent.map((s) => s[0])`)).toEqual(["/api/memory/delete", "/api/memory/restore"]);
    // Enter opens the pane beside the list, 380 px, down to the window's foot.
    await value(`${rowOf("Butter and milk")}.querySelector("[data-row-main]").focus()`);
    await key("Enter");
    await until(`!!document.querySelector(".list-pane--beside")`, "the pane");
    const pane = await rect(".list-pane--beside");
    expect(Math.round(pane!.width)).toBe(380);
    // A card of its own, its foot clear of the window's by the gap the kit gives it.
    const foot = await value<number>(`parseFloat(getComputedStyle(document.querySelector(".list-pane--beside")).getPropertyValue("--pane-foot")) || 0`);
    expect(Math.round(pane!.bottom)).toBe(Math.round((await value<number>("innerHeight")) - foot));
    // A toast while the pane is open sits left of it, never over its verbs.
    await value(`[...document.querySelectorAll(".list-pane button")].find((b) => b.textContent.trim() === "Pin").click()`);
    await until(`!!document.querySelector(".kos-toast")`, "the toast");
    const toastBox = await rect(".kos-toasts");
    expect(toastBox!.right).toBeLessThanOrEqual(pane!.left);
    await key("Escape");
    await until(`!document.querySelector(".list-pane")`, "the pane shut");
    expect(await value<string>(`document.activeElement.closest(".list-row")?.textContent ?? ""`)).toContain("Butter and milk");
    // Forgotten by the pointer: whatever slides under the still pointer keeps its verbs back (the rule itself is
    // MemoryPage.test.tsx's, with synthetic pointer events); here, in a real browser, what is under the pointer now.
    // Toasts from the steps above put away, and the row in the middle of the window, so nothing covers it.
    await value(`[...document.querySelectorAll(".kos-toast-close")].forEach((b) => b.click()), ${rowOf("Butter and milk")}.scrollIntoView({ block: "center" }), true`);
    await until(`!document.querySelector(".kos-toast")`, "the toasts put away");
    if (!hovers) {
      // No hover, so no row verbs: the forget goes by the keys, and the pointer's part is MemoryPage.test.tsx's alone.
      expect(await value<string>(`getComputedStyle(${rowOf("Butter and milk")}.querySelector(".list-row-acts")).display`)).toBe("none");
      await key("Delete");
      await until(`!${rowOf("Butter and milk")}`, "the forget");
      return;
    }
    const centre = (sel: string): string => `(() => { const r = ${rowOf("Butter and milk")}${sel}.getBoundingClientRect(); return { x: Math.round(r.left + Math.min(40, r.width / 2)), y: Math.round(r.top + r.height / 2) }; })()`;
    const row = await value<{ x: number; y: number }>(centre(""));
    await raw("Input.dispatchMouseEvent", { type: "mouseMoved", x: row.x, y: row.y, button: "none", buttons: 0 });
    await until(`getComputedStyle(${rowOf("Butter and milk")}.querySelector(".list-row-acts")).visibility === "visible"`, "the row's verbs under the pointer");
    const bin = await value<{ x: number; y: number }>(centre(`.querySelector('button[aria-label^="Forget"]')`));
    // The press lands on the button, or the test says what is there instead.
    const there = await value<string>(`(() => { const el = document.elementFromPoint(${bin.x}, ${bin.y}); const b = ${rowOf("Butter and milk")}.querySelector('button[aria-label^="Forget"]'); return el && b.contains(el) ? "the button" : (el ? el.outerHTML.slice(0, 160) : "nothing"); })()`);
    expect(there, `the press at ${bin.x},${bin.y} would land on ${there}`).toBe("the button");
    for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x: bin.x, y: bin.y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
    await until(`!${rowOf("Butter and milk")}`, "the forget");
    const under = await value<string | null>(`(() => { const r = document.elementFromPoint(${bin.x}, ${bin.y})?.closest(".list-row"); return r ? getComputedStyle(r.querySelector(".list-row-acts")).visibility : null; })()`);
    // A heading or a gap may be there instead, by the fonts the rows were laid out in: then there is nothing to hold back.
    if (under !== null) expect(under).toBe("hidden");
    // Moved onto a row, its verbs show.
    // A row in full view, away from the bar at the top.
    const seen = `[...document.querySelectorAll(".mem-rows .list-row")].find((r) => { const b = r.getBoundingClientRect(); return b.top > 120 && b.bottom < innerHeight - 20; })`;
    const next = await value<{ x: number; y: number }>(`(() => { const r = ${seen}.getBoundingClientRect(); return { x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2) }; })()`);
    await raw("Input.dispatchMouseEvent", { type: "mouseMoved", x: next.x, y: next.y, button: "none", buttons: 0 });
    await until(`getComputedStyle(document.elementFromPoint(${next.x}, ${next.y}).closest(".list-row").querySelector(".list-row-acts")).visibility === "visible"`, "a row's verbs once the pointer moved");
  }, 60_000);

  it("between widths, never lays the subject over a chip, and draws the bulk bar on a solid surface", async () => {
    for (const width of [900, 1000, 1100, 1280]) {
      await open(width, 800);
      const overlap = await value<boolean>(`(() => {
        const sel = document.querySelector(".list-filter-bar .mem-subject").getBoundingClientRect();
        return [...document.querySelectorAll(".list-filter-bar .chips button")].some((b) => { const r = b.getBoundingClientRect(); return r.left < sel.right && r.right > sel.left && r.top < sel.bottom && r.bottom > sel.top; });
      })()`);
      expect([width, overlap]).toEqual([width, false]);
      const clipped = await value<boolean>(`(() => { const c = document.querySelector(".list-filter-bar .chips"); return c.scrollWidth > c.clientWidth + 1; })()`);
      expect([width, clipped]).toEqual([width, false]);
    }
    await key("j");
    await key("x");
    await until(`!!document.querySelector(".list-bulk")`, "the bulk bar");
    expect(await value<string>(`getComputedStyle(document.querySelector(".list-bulk")).backgroundImage`)).toContain("gradient");
    await key("Escape");
  }, 60_000);

  it("on a phone, keeps 60 px rows and the sub-pages inside the window, and opens a claim as the page, whole, Pin and Forget at the thumb", async () => {
    await open(390, 844);
    const rows = await value<{ h: number; right: number }[]>(`[...document.querySelectorAll(".list-row")].map((r) => ({ h: Math.round(r.getBoundingClientRect().height), right: r.getBoundingClientRect().right }))`);
    for (const r of rows) {
      expect(r.h).toBe(60);
      expect(r.right).toBeLessThanOrEqual(390);
    }
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(390);
    // No column of icons: the claim has the row but its time, the meta is one line ending in the key, the time inline.
    const butter = await value<{ title: number; row: number; metaH: number; metaFont: number; meta: string; acts: string; time: number }>(`(() => { const r = ${rowOf("Butter and milk")}; const m = r.querySelector(".list-row-meta"); return { title: r.querySelector(".list-row-title").getBoundingClientRect().width, row: r.getBoundingClientRect().width, metaH: m.getBoundingClientRect().height, metaFont: parseFloat(getComputedStyle(m).fontSize), meta: m.textContent, acts: getComputedStyle(r.querySelector(".list-row-acts")).display, time: r.querySelector(".list-row-time").getBoundingClientRect().width }; })()`);
    // Measured against the row and the meta's own font, whatever fonts the machine has.
    expect(butter.title).toBeGreaterThan(butter.row * 0.55);
    expect(butter.metaH).toBeLessThan(butter.metaFont * 2);
    expect(butter.meta.endsWith("bakery.suppliers.dairy")).toBe(true);
    expect(butter.acts).toBe("none");
    expect(butter.time).toBeGreaterThan(0);
    // Three lines, each one control high: the tabs, the chips (one line that scrolls, not wrapped), the subject; nothing more.
    const lines = await value<{ control: number; gap: number; bar: number; parts: { top: number; bottom: number }[] }>(`(() => {
      const bar = document.querySelector(".list-filter-bar");
      const probe = document.createElement("div");
      probe.style.height = "var(--control-h-sm, 30px)";
      bar.append(probe);
      const control = probe.getBoundingClientRect().height;
      probe.remove();
      const box = (e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
      return { control, gap: parseFloat(getComputedStyle(bar).rowGap), bar: bar.getBoundingClientRect().height, parts: [".list-pages", ".chips", ".mem-subject"].map((s) => box(bar.querySelector(s))) };
    })()`);
    lines.parts.forEach((p, i) => {
      expect(p.bottom - p.top).toBeLessThanOrEqual(lines.control + 1);
      if (i > 0) expect(p.top).toBeGreaterThanOrEqual(lines.parts[i - 1]!.bottom);
    });
    expect(lines.bar).toBeLessThanOrEqual(3 * lines.control + 2 * lines.gap + 1);
    await value(`${rowOf("Butter and milk")}.querySelector("[data-row-main]").click()`);
    await until(`!!document.querySelector(".list-pane--page") && !document.querySelector(".list-over.is-floating")`, "the page");
    expect(await value<string>(`document.querySelector(".list-pane--page .mem-whole")?.textContent ?? ""`)).toBe("Butter and milk come from Valley Dairy; order by Thursday noon.");
    const bottom = await rect(".list-pane-bottom");
    expect(Math.round(bottom!.bottom)).toBe(await value<number>("innerHeight"));
    expect(await value<string[]>(`[...document.querySelectorAll(".list-pane-bottom button")].map((b) => b.textContent.trim())`)).toEqual(["Pin", "Forget"]);
    await value(`document.querySelector('.list-pane--page .page-bar button[aria-label="Back to Memory"]').click()`);
    await until(`document.querySelectorAll(".list-row").length === 5`, "the list again");
  }, 60_000);
});
