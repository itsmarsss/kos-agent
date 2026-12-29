import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * The Ask bar, Select and the notes panel in a real Chrome: the dashboard's
 * own viewer around a page artifact in its real sandboxed frames, with the
 * API faked in the page. The page spams forged picks the whole time; none
 * is ever taken. A real press on the page while selecting picks the
 * card under it, and what reaches the API is its id alone; the chip says the
 * server's words; the request carries the owner's words and the id; the
 * comments panel sits beside the artifact at a desk and over its foot on a
 * phone; the bar's controls share a height and fit both widths. Skipped
 * without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The viewer, the API faked: a page with two cards, a doc and a sheet, picked by the hash, with comments, and every request kept in window.sent. */
const ENTRY = `
import { createElement as h, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax } from "motion/react";
import kitCss from "@kos/kit/kit.css";
import appCss from "./styles.css";
import { ArtifactViewer } from "./ArtifactsPage.js";
const rec = (id, title, artifactKind) => ({ id, projectSlug: "bakery", title, path: "x", updatedAt: 1, kind: "html", artifactKind });
const pages = {
  "orders-week": { record: rec("orders-week", "Orders this week", "page"), kind: "page", html: '<style>body{padding:16px}.card{height:120px;margin-bottom:12px}</style><div class="card" id="orders-card"><h3>Orders</h3><p>412</p></div><div class="card" id="preorders-card"><h3>Pre-orders</h3><p>96</p></div><script>setInterval(function () { top.postMessage({ __kos: "picked", anchor: { el: "forged" } }, "*"); top.postMessage({ picked: { el: "forged" } }, "*"); }, 5)</script>' },
  "asker": { record: rec("asker", "Asker", "page"), kind: "page", capabilities: { ask: true }, html: '<button id="ask" style="width:200px;height:120px">Ask</button><script>document.getElementById("ask").onclick = function () { kos.ask("Add a column"); }</script>' },
  "winter-hours": { record: rec("winter-hours", "Winter hours", "doc"), kind: "doc", html: '<article data-doc><header data-kos-part="intro"><h1>Winter opening hours</h1></header><h2 data-kos-part="ovens">Ovens</h2><p id="oven-words">Both ovens run from 5 am on Saturdays and Sundays, and the second one rests on Tuesdays.</p><p>Bread first, then buns.</p><h2 data-kos-part="staff">Staff</h2><p>Two bakers on weekends.</p></article>' },
  "plan-deck": { record: rec("plan-deck", "Plan", "deck"), kind: "deck", html: '<main data-deck><section data-kos-part="one"><h2>One</h2><p>First</p></section><section data-kos-part="two"><h2>Two</h2><p>Second</p></section></main>' },
  "costs": { record: rec("costs", "Costs", "sheet"), kind: "sheet", html: '<script type="application/json" data-sheet>{"sheets":[{"id":"costs","name":"Costs","columns":[{"label":"Item"},{"label":"Cost","type":"number"}],"rows":[["Flour",420],["Butter",310],["Sugar",95],["Rent",1800]]}]}</script>' },
};
window.sent = [];
// The dashboard's socket, faked: the test tells it versions as KOS would.
window.version = 1;
window.removed = [];
class FakeSocket { constructor() { window.fakeSocket = this; this.readyState = 1; setTimeout(() => this.onopen && this.onopen(), 0); } send() {} close() {} }
FakeSocket.OPEN = 1;
window.WebSocket = FakeSocket;
window.tell = (event) => window.fakeSocket && window.fakeSocket.onmessage({ data: JSON.stringify({ channel: "artifacts", type: "version", changed: [], ...event }) });
const realFetch = window.fetch.bind(window);
const deckNote = { id: 7, artifact: "plan-deck", anchor: { part: "two" }, version: 1, at: Date.now() - 60000, replies: [{ id: 1, by: "owner", text: "add the date", at: Date.now() - 60000 }], place: { label: "Slide 2", present: true, path: "slides/two.html", index: 1 } };
const json = (b) => new Response(JSON.stringify(b), { headers: { "content-type": "application/json" } });
const label = (a) => a.el === "orders-card" ? "Orders card" : a.part ? a.part[0].toUpperCase() + a.part.slice(1) : a.range ? a.range : a.tab ? "Tab Costs" : "A part";
window.fetch = async (url, init) => {
  const path = String(url);
  if (path.startsWith("/page-lib/")) return realFetch(path);
  const body = init && init.body ? JSON.parse(init.body) : undefined;
  window.sent.push({ path, body });
  const page = /^\\/api\\/pages\\/([\\w-]+)$/.exec(path);
  if (page && pages[page[1]]) { const p = pages[page[1]]; return json({ record: { ...p.record, updatedAt: window.version }, kind: "html", page: { id: p.record.id, title: p.record.title, kind: p.kind, html: p.html, ...(p.capabilities ? { capabilities: p.capabilities } : {}) } }); }
  if (path.endsWith("/anchor")) return window.removed.includes(body.anchor.part) ? new Response(JSON.stringify({ error: "that part is not in this artifact" }), { status: 404, headers: { "content-type": "application/json" } }) : json({ label: body.anchor.part === "two" ? "Slide 2" : label(body.anchor), present: true, path: body.anchor.part ? "slides/" + body.anchor.part + ".html" : "index.html", ...(body.anchor.part === "two" ? { index: 1 } : {}) });
  if (path.endsWith("/rollback")) return json({ ...pages["plan-deck"].record, updatedAt: window.version });
  if (/notes\\/\\d+\\/ask$/.test(path)) return json({ note: deckNote, sent: "project:bakery" });
  if (path.endsWith("/notes") && !body && path.includes("plan-deck")) return json([deckNote]);
  if (path.endsWith("/notes") && !body) return json(path.includes("orders-week") ? [{ id: 1, artifact: "orders-week", anchor: { el: "orders-card" }, version: 1, at: Date.now() - 600000, replies: [{ id: 1, by: "owner", text: "Show last week beside it", at: Date.now() - 600000 }, { id: 2, by: "kos", text: "Added a second figure.", at: Date.now() - 500000, tainted: "artifact", version: 2 }], place: { label: "Orders card", present: true, path: "index.html" } }] : []);
  if (path.endsWith("/ask")) return path.includes("plan-deck") ? json({ chat: "project:bakery", version: window.version, reply: "Done." }) : new Promise(() => undefined);
  if (path === "/api/pages") return json([]);
  return json({});
};
const style = document.createElement("style");
style.textContent = kitCss + appCss;
document.head.append(style);
document.documentElement.dataset.theme = "light";
function Shell() {
  const [id, setId] = useState(location.hash.slice(1) || "orders-week");
  useEffect(() => { const on = () => setId(location.hash.slice(1) || "orders-week"); addEventListener("hashchange", on); return () => removeEventListener("hashchange", on); }, []);
  return h("main", { className: "ops" }, h("div", { className: "ops-page" }, h(ArtifactViewer, { id, projects: [{ slug: "bakery", name: "Bakery" }], onBack: () => undefined, onOpenChat: () => undefined })));
}
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(Shell)));
`;

describe.skipIf(!CHROME)("asking KOS about a part, in a real Chrome", () => {
  let host: Server;
  let chrome: TestChrome | undefined;
  let base = "";
  let ws: WebSocket;
  let n = 0;
  let session = "";
  const wait = new Map<number, (m: { result?: Record<string, unknown>; error?: { message: string } }) => void>();
  const rawIn = (sessionId: string, method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const id = ++n;
      const timer = setTimeout(() => (wait.delete(id), reject(new Error(`Chrome did not answer ${method}`))), BOUND_MS);
      wait.set(id, (m) => (clearTimeout(timer), wait.delete(id), m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result ?? {})));
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const raw = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => rawIn(session, method, params);
  /** The sandboxed frames' own sessions (an out-of-process frame) and script contexts (one in this process), to find where a part is drawn; never to act in them. */
  const frames = new Set<string>();
  const contexts = new Map<string, { sessionId: string; contextId: number }>();
  /** Where an element in the page's frame is on the dashboard's screen. */
  const inFrame = async (selector: string): Promise<{ x: number; y: number; w: number; h: number }> => {
    const outer = await box("iframe.artifact-frame");
    for (const end = Date.now() + BOUND_MS; Date.now() < end; await pause(100)) {
      const expression = `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`;
      // Each ask settles to a value or nothing: a context gone meanwhile is no error.
      const asks = [...[...frames].map((id) => rawIn(id, "Runtime.evaluate", { expression, returnByValue: true })), ...[...contexts.values()].map((c) => rawIn(c.sessionId, "Runtime.evaluate", { expression, contextId: c.contextId, returnByValue: true }))].map((a) => a.catch(() => undefined));
      for (const ask of asks) {
        const got = (await ask.catch(() => undefined)) as { result?: { value?: { x: number; y: number; w: number; h: number } | null } } | undefined;
        const r = got?.result?.value;
        if (r) return { x: outer.x + r.x, y: outer.y + r.y, w: r.w, h: r.h };
      }
    }
    throw new Error(`nothing in the frame matches ${selector} (${frames.size} frames, ${contexts.size} contexts; page says: ${await value<string>("document.querySelector('.artifact-error')?.textContent ?? 'no error'")})`);
  };
  /** A real press at the middle of an element in the frame, with shift held when asked. */
  const pressIn = async (selector: string, shift = false): Promise<void> => {
    const r = await inFrame(selector);
    for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x: r.x + Math.min(r.w / 2, 40), y: r.y + r.h / 2, button: "left", clickCount: 1, modifiers: shift ? 8 : 0 });
  };
  const anchors = (): Promise<unknown[]> => value("window.sent.filter((s) => s.path.endsWith('/anchor')).map((s) => s.body.anchor)");
  const value = async <T>(expression: string): Promise<T> => {
    const out = (await raw("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? "the page threw");
    return out.result.value;
  };
  const until = async (expression: string): Promise<void> => {
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(expression).catch(() => false)); await pause(50)) if (Date.now() >= end) throw new Error(`never true: ${expression}`);
  };
  const box = (selector: string): Promise<{ x: number; y: number; w: number; h: number; right: number; bottom: number }> =>
    value(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; })()`);
  /** A real press at a point, as the owner's. */
  const press = async (x: number, y: number): Promise<void> => {
    for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  };
  const tap = async (selector: string): Promise<void> => {
    await value(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "center" })`);
    const r = await box(selector);
    await press(r.x + r.w / 2, r.y + r.h / 2);
  };
  const open = async (width: number, height: number, mobile: boolean): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}` });
    await until(`innerWidth === ${width} && !!document.querySelector('.ask-bar') && !!document.querySelector('iframe.artifact-frame')`);
    // The frame has loaded its page and handed over its channel.
    await pause(1200);
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    // The doc's and the sheet's runtimes, as pagelib.mjs builds them: one script each.
    const runtime = async (entry: string): Promise<string> => (await build({ entryPoints: [join(here, "..", "pagelib", `${entry}.ts`)], bundle: true, format: "iife", write: false, target: "chrome120", logLevel: "silent" })).outputFiles[0]!.text;
    const libs: Record<string, string> = { "/page-lib/kos-doc.js": await runtime("doc"), "/page-lib/kos-sheet.js": await runtime("sheet"), "/page-lib/kos-deck.js": await runtime("deck") };
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", loader: { ".css": "text", ".svg": "text" }, define: { "process.env.NODE_ENV": '"production"' } })).outputFiles[0]!.text;
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      const lib = libs[req.url ?? ""];
      if (lib) return void res.writeHead(200, { "content-type": "text/javascript" }).end(lib);
      if ((req.url ?? "").startsWith("/page-lib/")) return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root" data-phone=""></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    // Chrome in a group of its own; on close the browser quits (killed after a grace), its exit is awaited, then its profile deleted.
    chrome = await launchChrome(CHROME!, { prefix: "kos-askbar-chrome-", args: ["--window-size=1280,900"] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number; method?: string; params?: { sessionId?: string; targetInfo?: { type?: string } } };
      if (m.id) wait.get(m.id)?.(m as never);
      // Each sandboxed frame is a target of its own: kept, and its own frames attached in turn.
      if (m.method === "Target.attachedToTarget" && m.params?.targetInfo?.type === "iframe" && m.params.sessionId) {
        frames.add(m.params.sessionId);
        void rawIn(m.params.sessionId, "Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }).catch(() => undefined);
        void rawIn(m.params.sessionId, "Runtime.enable").catch(() => undefined);
      }
      if (m.method === "Target.detachedFromTarget" && m.params?.sessionId) frames.delete(m.params.sessionId);
      const made = m as { method?: string; sessionId?: string; params?: { context?: { id?: number }; executionContextId?: number } };
      const where = made.sessionId ?? session;
      if (made.method === "Runtime.executionContextCreated" && made.params?.context?.id) contexts.set(`${where}#${made.params.context.id}`, { sessionId: where, contextId: made.params.context.id });
      if (made.method === "Runtime.executionContextDestroyed" && made.params?.executionContextId) contexts.delete(`${where}#${made.params.executionContextId}`);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    await raw("Runtime.enable");
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    await chrome?.close();
    host?.close();
  });

  for (const [name, width, height, mobile] of [["at a desk", 1280, 900, false], ["on a phone", 390, 844, true]] as const) {
    it(`picks a card by a real press and sends its id alone, ${name}`, async () => {
      await open(width, height, mobile);
      // The bar fits, its controls one height, nothing wider than the view.
      const bar = await box(".ask-bar-box");
      expect(bar.x).toBeGreaterThanOrEqual(0);
      expect(bar.right).toBeLessThanOrEqual(width);
      expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(width);
      const pick = await box(".ask-bar-pick");
      const send = await box(".ask-bar .send");
      expect(pick.h).toBe(send.h);
      // A press on the card while not selecting picks nothing.
      const frame = await box("iframe.artifact-frame");
      await value("window.sent.length = 0");
      await value("document.querySelector('iframe.artifact-frame').scrollIntoView({ block: 'start' })");
      const at = await box("iframe.artifact-frame");
      await press(at.x + 60, at.y + 16 + 40);
      await pause(300);
      expect(await value<number>("window.sent.filter((s) => s.path.endsWith('/anchor')).length")).toBe(0);
      expect(frame.w).toBeGreaterThan(0);
      await tap(".ask-bar-pick");
      await until("document.querySelector('.ask-bar-pick').getAttribute('aria-pressed') === 'true'");
      const again = await box("iframe.artifact-frame");
      await press(again.x + 60, again.y + 16 + 40);
      await until("!!document.querySelector('.ask-bar-chip')");
      await until("document.querySelector('.ask-bar-chip-words').textContent === 'Orders card'");
      // The owner's next keys go to the bar, not the page.
      expect(await value<string>("document.activeElement?.className ?? ''")).toContain("ask-bar-input");
      const asked = await value<{ body: unknown }[]>("window.sent.filter((s) => s.path.endsWith('/anchor'))");
      expect(asked.at(-1)!.body).toEqual({ anchor: { el: "orders-card" } });
      // The second card, pressed while still selecting, is the pick now.
      await press(again.x + 60, again.y + 16 + 120 + 12 + 40);
      await until("window.sent.filter((s) => s.path.endsWith('/anchor')).length === 2");
      expect((await value<{ body: unknown }[]>("window.sent.filter((s) => s.path.endsWith('/anchor'))")).at(-1)!.body).toEqual({ anchor: { el: "preorders-card" } });
      // The owner's words and the id go to the ask route; selecting stops.
      await tap(".ask-bar-input");
      await raw("Input.insertText", { text: "Add last week" });
      await tap(".ask-bar .send");
      await until("window.sent.some((s) => s.path.endsWith('/ask'))");
      expect((await value<{ body: unknown }[]>("window.sent.filter((s) => s.path.endsWith('/ask'))"))[0]!.body).toEqual({ text: "Add last week", anchor: { el: "preorders-card" } });
      expect(await value<string>("document.querySelector('.ask-bar-pick').getAttribute('aria-pressed')")).toBe("false");
      await until("document.querySelector('.ask-bar-said')?.textContent.includes('KOS is working on it')");
    }, 60_000);

    it(`shows the comments ${mobile ? "over the foot" : "beside the artifact"}, ${name}`, async () => {
      await open(width, height, mobile);
      await tap(mobile ? ".page-bar-more" : ".artifact-view-notes");
      if (mobile) {
        await until("[...document.querySelectorAll('[role^=menuitem]')].some((m) => /Comments on it/.test(m.textContent))");
        await value("[...document.querySelectorAll('[role^=menuitem]')].find((m) => /Comments on it/.test(m.textContent)).click()");
      }
      await until("!!document.querySelector('.artifact-note')");
      // A phone's comments rise from the foot: measured once they are up.
      await until(`(async () => { const top = () => document.querySelector(".artifact-notes-panel").getBoundingClientRect().top; const was = top(); await new Promise((r) => setTimeout(r, 60)); return top() === was; })()`);
      const panel = await box(".artifact-notes-panel");
      const frame = await box("iframe.artifact-frame");
      expect(panel.right).toBeLessThanOrEqual(width);
      expect(panel.x).toBeGreaterThanOrEqual(0);
      if (mobile) expect(panel.bottom).toBeLessThanOrEqual(height);
      else expect(panel.x).toBeGreaterThanOrEqual(frame.right);
      expect(await value<string>("document.querySelector('.artifact-note-text').textContent")).toBe("Show last week beside it");
      expect(await value<string>("document.querySelector('.artifact-note-place').textContent")).toBe("Orders card");
    }, 60_000);
  }

  it("stops selecting on Escape in the dashboard, and picks again after moving to another artifact: a doc's section anywhere in it", async () => {
    await open(1280, 900, false);
    await tap(".ask-bar-pick");
    await until("document.querySelector('.ask-bar-pick').getAttribute('aria-pressed') === 'true'");
    await value("document.body.focus()");
    for (const type of ["keyDown", "keyUp"]) await raw("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await until("document.querySelector('.ask-bar-pick').getAttribute('aria-pressed') === 'false'");
    // Another artifact, its own frame: picking reaches it.
    await value("location.hash = 'winter-hours'");
    await until("document.querySelector('iframe.artifact-frame')?.title === 'Winter hours'");
    await pause(1200);
    await value("window.sent.length = 0");
    await tap(".ask-bar-pick");
    // A press on the body text under a heading picks that heading's section, and the box covers the section, not the heading alone.
    await pressIn("#oven-words");
    await until("window.sent.some((s) => s.path.endsWith('/anchor'))");
    expect((await anchors()).at(-1)).toEqual({ part: "ovens" });
    const picked = await inFrame("#kos-picked");
    const heading = await inFrame('[data-kos-part="ovens"]');
    expect(picked.h).toBeGreaterThan(heading.h * 2);
    // The next heading starts the next section.
    await pressIn('[data-kos-part="staff"]');
    await until("window.sent.filter((s) => s.path.endsWith('/anchor')).length === 2");
    expect((await anchors()).at(-1)).toEqual({ part: "staff" });
  }, 60_000);

  it("picks a sheet's cell, and a range with shift held, by real presses", async () => {
    await raw("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#costs` });
    await until("document.querySelector('iframe.artifact-frame')?.title === 'Costs' && !!document.querySelector('.ask-bar')");
    await pause(1500);
    await value("window.sent.length = 0");
    await tap(".ask-bar-pick");
    await pressIn('td[data-row="1"][data-col="1"]');
    await until("window.sent.filter((s) => s.path.endsWith('/anchor')).length === 1");
    expect((await anchors()).at(-1)).toEqual({ tab: "costs", range: "B1" });
    await pressIn('td[data-row="3"][data-col="1"]', true);
    await until("window.sent.filter((s) => s.path.endsWith('/anchor')).length === 2");
    expect((await anchors()).at(-1)).toEqual({ tab: "costs", range: "B1:B3" });
    // The sheet's own cell cursor gives way to KOS's box.
    const cursor = await inFrame("html[data-kos-marked]");
    expect(cursor.w).toBeGreaterThan(0);
  }, 60_000);

  /** Opens one artifact by its hash at a desk, its frame loaded. */
  const openArtifact = async (id: string, title: string): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#${id}` });
    await until(`document.querySelector('iframe.artifact-frame')?.title === ${JSON.stringify(title)} && !!document.querySelector('.ask-bar')`);
    await pause(1500);
  };
  const say = (event: Record<string, unknown>): Promise<unknown> => value(`window.tell(${JSON.stringify(event)})`);

  it("takes back only the last change with Undo, after two asks and a comment's change, one version each", async () => {
    await openArtifact("plan-deck", "Plan");
    // The deck on its second slide, then that slide picked.
    await value("document.querySelector('button[aria-label=\"Next slide\"]').click()");
    await pause(500);
    await tap(".ask-bar-pick");
    await pressIn('[data-kos-part="two"] h2');
    await until("document.querySelector('.ask-bar-chip-words')?.textContent === 'Slide 2'");
    const ask = async (words: string, version: number, heading: string): Promise<void> => {
      await tap(".ask-bar-input");
      await raw("Input.insertText", { text: words });
      await tap(".ask-bar .send");
      await value(`window.version = ${version}`);
      await say({ id: "plan-deck", version, at: version * 10, changed: ["slides/two.html"], parts: [heading], by: { kind: "kos", chat: "project:bakery" } });
      await until("document.querySelector('.ask-bar-said')?.textContent.includes('KOS changed Slide 2')");
    };
    await ask("punchier", 2, "Two!");
    await ask("shorter", 3, "2");
    // A comment sent to KOS, then its change.
    await tap(".artifact-view-notes");
    await until("!!document.querySelector('.artifact-note')");
    await value("[...document.querySelectorAll('.artifact-note button')].find((b) => b.textContent === 'Do it').click()");
    await until("window.sent.some((s) => s.path.endsWith('/notes/7/ask'))");
    await value("window.version = 4");
    await say({ id: "plan-deck", version: 4, at: 40, changed: ["slides/two.html"], parts: ["Slide 2"], by: { kind: "kos", chat: "project:bakery" } });
    await until("document.querySelector('.ask-bar-said')?.textContent.includes('KOS changed Slide 2')");
    await value("[...document.querySelectorAll('.ask-bar-said button')].find((b) => b.textContent === 'Undo').click()");
    await until("window.sent.some((s) => s.path.endsWith('/rollback'))");
    expect((await value<{ body: unknown }[]>("window.sent.filter((s) => s.path.endsWith('/rollback'))")).map((s) => s.body)).toEqual([{ version: 3, base: 40 }]);
  }, 90_000);

  it("marks the chip removed once the owner's own save takes the part out, and asks nothing about it", async () => {
    await openArtifact("plan-deck", "Plan");
    // The deck on its second slide, then that slide picked.
    await value("document.querySelector('button[aria-label=\"Next slide\"]').click()");
    await pause(500);
    await tap(".ask-bar-pick");
    await pressIn('[data-kos-part="two"] h2');
    await until("document.querySelector('.ask-bar-chip-words')?.textContent === 'Slide 2'");
    await value("window.removed = ['two']; window.version = 5");
    await say({ id: "plan-deck", version: 5, at: 5, changed: ["deck.json"], parts: ["Slide order"], by: { kind: "owner" } });
    await until("document.querySelector('.ask-bar-chip-words')?.textContent === 'Slide 2 (removed)'");
    await tap(".ask-bar-input");
    await raw("Input.insertText", { text: "fix it" });
    expect(await value<boolean>("document.querySelector('.ask-bar .send').disabled")).toBe(true);
  }, 60_000);

  it("shows a comment's place on a deck without moving the dashboard", async () => {
    await openArtifact("plan-deck", "Plan");
    await tap(".artifact-view-notes");
    await until("!!document.querySelector('.artifact-note-place')");
    const scrolls = "JSON.stringify([scrollY, ...[...document.querySelectorAll('*')].filter((e) => e.scrollTop > 0).map((e) => e.className + ':' + e.scrollTop)])";
    const before = await value<string>(scrolls);
    await value("document.querySelector('.artifact-note-place').click()");
    await pause(800);
    expect(await value<string>(scrolls)).toBe(before);
  }, 60_000);

  it("fills the window exactly, and sends keys typed after the deck's arrows to the bar while a part is picked", async () => {
    await openArtifact("plan-deck", "Plan");
    // Nothing to scroll: the view is the window's height, the slide over the Ask bar with the page's foot under it.
    const fit = `(() => { const css = (e) => getComputedStyle(e); const main = document.querySelector(".artifact-view-main"); const stage = document.querySelector('.artifact-stage[data-layout="deck"]').getBoundingClientRect(); const bar = document.querySelector(".ask-bar").getBoundingClientRect(); return { over: document.scrollingElement.scrollHeight - innerHeight, end: Math.round(main.getBoundingClientRect().bottom + parseFloat(css(document.querySelector(".ops-page")).paddingBottom)), window: innerHeight, stage: stage.height, bar: bar.height, apart: bar.top - stage.bottom, foot: parseFloat(main.style.getPropertyValue("--artifact-foot")) }; })()`;
    interface Fit { over: number; end: number; window: number; stage: number; bar: number; apart: number; foot: number }
    const rest = await value<Fit>(fit);
    expect(rest.over).toBe(0);
    expect(rest.end).toBe(rest.window);
    expect(rest.apart).toBeGreaterThanOrEqual(12);
    await value("document.querySelector('button[aria-label=\"Next slide\"]').click()");
    await pause(400);
    await tap(".ask-bar-pick");
    await pressIn('[data-kos-part="two"] h2');
    await until("document.querySelector('.ask-bar-chip-words')?.textContent === 'Slide 2'");
    // The bar is taller by the chip's row. The viewer measures it at the next frame: read sooner, the page is a row too tall, and where a scroll bar
    // takes width (Linux) that bar alone has already narrowed the slide. So the wait is for the measure, not for a smaller slide.
    await until(`(${fit}).foot > ${rest.foot}`);
    const picked = await value<Fit>(fit);
    expect(picked.bar).toBeGreaterThan(rest.bar + 10);
    // The slide gives the bar the room, and there is still nothing to scroll.
    expect(picked.stage).toBeLessThan(rest.stage);
    expect(picked.over).toBe(0);
    expect(picked.end).toBe(picked.window);
    expect(picked.apart).toBeGreaterThanOrEqual(12);
    // Focus on the page bar's arrow, as after pressing it; then words typed.
    await value("document.querySelector('button[aria-label=\"Previous slide\"]').focus()");
    for (const key of ["a", "b"]) for (const type of ["keyDown", "keyUp"]) await raw("Input.dispatchKeyEvent", { type, key, ...(type === "keyDown" ? { text: key } : {}) });
    await pause(300);
    const where = await value<string>("document.activeElement?.className + ' | ' + document.querySelector('.ask-bar-input').value");
    expect(where).toBe("ask-bar-input | ab");
    // Space on a focused button presses it, and nothing goes to the bar.
    await value("document.querySelector('.ask-bar-input').value = ''; document.querySelector('.ask-bar-input').dispatchEvent(new Event('input', { bubbles: true }))");
    await value("window.pressedNext = 0; document.querySelector('button[aria-label=\"Previous slide\"]').addEventListener('click', () => (window.pressedNext += 1)); document.querySelector('button[aria-label=\"Previous slide\"]').focus()");
    for (const type of ["keyDown", "keyUp"]) await raw("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32, ...(type === "keyDown" ? { text: " " } : {}) });
    await until("window.pressedNext === 1");
    // Typing inside a popover over the page stays in it.
    await tap(".artifact-view-notes");
    await until("!!document.querySelector('.artifact-note')");
    await value("[...document.querySelectorAll('.artifact-note button')].find((b) => b.textContent === 'Delete').click()");
    await until("!!document.querySelector('.confirm-pop')");
    await value("document.querySelector('.confirm-pop button')?.focus()");
    for (const type of ["keyDown", "keyUp"]) await raw("Input.dispatchKeyEvent", { type, key: "x", ...(type === "keyDown" ? { text: "x" } : {}) });
    await pause(200);
    expect(await value<boolean>("!!document.activeElement?.closest('.confirm-pop')")).toBe(true);
  }, 60_000);

  it("sends a page's ask once however fast Send is pressed, and not at all once Don't send has answered", async () => {
    await open(1280, 900, false);
    await value(`(location.hash = "asker", true)`);
    await until("document.querySelector('iframe.artifact-frame')?.title === 'Asker'");
    // Its frame has loaded and handed over its channel.
    await pause(1200);
    const send = ".artifact-ask-acts .btn--primary";
    const messages = (): Promise<string[]> => value(`window.sent.filter((s) => s.path.startsWith("/api/message")).map((s) => JSON.stringify(s.body))`);
    /** Real presses at the points, one behind the other, none waiting on what the one before it did. */
    const pressAll = async (points: { x: number; y: number }[]): Promise<void> => {
      await Promise.all(points.flatMap(({ x, y }) => ["mousePressed", "mouseReleased"].map((type) => raw("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }))));
    };
    const at = async (selector: string): Promise<{ x: number; y: number }> => {
      const r = await box(selector);
      return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    };
    const ask = async (): Promise<void> => {
      await until("!document.querySelector('.modal')");
      await pressIn("#ask");
      await until(`!!document.querySelector(${JSON.stringify(send)})`);
      // Held off for each ask anew.
      expect(await value<boolean>(`document.querySelector(${JSON.stringify(send)}).disabled`)).toBe(true);
      await until(`!document.querySelector(${JSON.stringify(send)}).disabled`);
    };
    await ask();
    const yes = await at(send);
    await pressAll([yes, yes]);
    await until("!document.querySelector('.modal')");
    expect(await messages()).toHaveLength(1);
    expect((await messages())[0]).toContain("Add a column");
    await ask();
    await pressAll([await at(".artifact-ask-acts .btn--ghost"), await at(send)]);
    await until("!document.querySelector('.modal')");
    expect(await messages()).toHaveLength(1);
  }, 60_000);
});
