import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { Plugin } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * The chats, Files and an artifact's head on a phone, in a real Chrome under
 * a finger (touch, no hover), at 375 and 390 px, the dashboard drawn as
 * main.tsx draws it with phonetaps' made-up answers and a few of its own: a
 * project with 35 schedules and 18 agents, a long chat, a folder of 40 files.
 *
 * - A project's page scrolls as one: its chats and its schedules all reach.
 * - A chat opens as a layer pushed over the list, which does not move; Back
 *   slides it off; a reload opens the thread at its newest with no Jump to
 *   latest on the way; reduced motion does both at once.
 * - Back from a file opened in Files lands on its folder where it was, not
 *   on Quick Look.
 * - A deck's head keeps its title readable: Present goes into ⋯.
 *
 * Nothing here reads a font's widths or a hover. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 20_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax, MotionConfig } from "motion/react";
import { PageBarShell } from "@kos/kit";
import { App } from "./App.js";
import { ArtifactHead } from "./ArtifactHead.js";
import { startHistory } from "./navhistory.js";
import { keepScroll } from "./scrollmemory.js";
import kitCss from "@kos/kit/kit.css";
import barsCss from "@kos/kit/scrollbars.css";
import appCss from "./styles.css";
import touchCss from "./touch.css";
const style = document.createElement("style");
style.textContent = kitCss + barsCss + appCss + touchCss;
document.head.append(style);
document.documentElement.dataset.theme = "light";
const answers = window.ANSWERS;
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
window.posted = [];
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  if (init?.method === "POST") window.posted.push(url.pathname + " " + init.body);
  const key = url.pathname + url.search;
  while (window.HOLD && key.includes(window.HOLD)) await new Promise((r) => setTimeout(r, 30));
  // A read of a path the fixture does not hold is answered as the host answers one it does not serve: 404, which each reader handles; never an empty 200 a page would take for its data.
  const known = key in answers || url.pathname in byPath;
  if (!known && (init?.method ?? "GET") === "GET" && !(input instanceof Request && input.method !== "GET")) return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
  const body = key in answers ? answers[key] : url.pathname in byPath ? byPath[url.pathname] : {};
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
// As main.tsx does: Back steps through what the dashboard stamps, to where each page was.
startHistory();
keepScroll();
const root = document.getElementById("root");
if (location.hash === "#/deck-head") {
  // A deck's head alone, as the artifact's page draws it on a phone: the shell's menu at its start.
  const noop = () => {};
  const record = { id: "review", projectSlug: "bakery", title: "December review", path: "projects/bakery/pages/review/index.html", updatedAt: Date.now(), kind: "html", artifactKind: "deck" };
  const deck = { index: 0, count: 4, grid: false, notes: false, reading: false, said: [], went: 0 };
  root.style.cssText = "padding: 0 var(--page-gutter, 10px)";
  createRoot(root).render(h(MotionConfig, { reducedMotion: "always" }, h(PageBarShell.Provider, { value: { menu: h("button", { type: "button", className: "icon-btn page-bar-menu", "aria-label": "Menu" }, "=") } },
    h(ArtifactHead, { record, ownerName: "Bakery", kind: "Deck", onHistory: noop, history: false, onNotes: noop, notes: false, onPresent: () => (window.presented = true), onEdit: noop, deck, onDeck: noop }))));
} else {
  createRoot(root).render(h(LazyMotion, { features: domMax, strict: true }, h(App)));
}
`;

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

const FOLDER = "projects/bakery/photos";
const FILE = (i: number): string => `${FOLDER}/IMG_${String(1000 + i)}.md`;

/** Phonetaps' answers, and what these checks need on top: many schedules and agents, a long chat, a long folder. */
function answers(): Record<string, unknown> {
  const base = JSON.parse(readFileSync(join(import.meta.dirname, "phonetaps.fixture.json"), "utf8")) as Record<string, unknown>;
  const at = Date.parse("2026-12-16T12:00:00Z");
  const chats = base["/api/conversations"] as Array<Record<string, unknown>>;
  const main = chats.find((c) => c.id === "primary:owner")!;
  const agents = Array.from({ length: 18 }, (_, i) => ({ ...main, id: `agent${i}:owner`, title: `Agent ${i + 1}`, projectSlug: "bakery", kind: "chat", updatedAt: at - i * 60_000 }));
  const crons = base["/api/crons"] as Array<Record<string, unknown>>;
  const schedules = Array.from({ length: 35 }, (_, i) => ({ ...crons[0], id: 100 + i, name: `Schedule ${i + 1}`, projectSlug: "bakery", schedule: `${i % 60} ${i % 24} * * *` }));
  const long = "Weekend pre-orders are up on last week. The sourdough is the one to watch: we sold out by eleven on both days, and three regulars asked for a hold. ".repeat(3);
  const events = Array.from({ length: 24 }, (_, i) => ({ kind: "message", role: i % 2 ? "kos" : "you", text: i % 2 ? long : `Question ${i}`, at: at - (24 - i) * 60_000 }));
  const entries = Array.from({ length: 40 }, (_, i) => ({ name: FILE(i).split("/").pop(), path: FILE(i), kind: "file", size: 20, modifiedAt: at }));
  const enc = encodeURIComponent;
  return {
    ...base,
    "/api/conversations": [...chats, ...agents],
    "/api/crons": [...crons, ...schedules],
    "/api/projects/create": { slug: "garden", name: "Garden" },
    "/api/conversations/primary%3Aowner/messages?last=200": { id: "primary:owner", messages: [], events, earlier: 0, ownerAbove: 0, pending: [] },
    [`/api/files?path=${enc(FOLDER)}`]: { path: FOLDER, entries },
    [`/api/files/info?path=${enc(FOLDER)}`]: { name: "photos", path: FOLDER, kind: "dir", size: 0, modifiedAt: at, createdAt: at, items: 40 },
    ...Object.fromEntries(entries.flatMap((e) => [
      [`/api/files/info?path=${enc(e.path)}`, { ...e, createdAt: at }],
      [`/api/file?path=${enc(e.path)}`, { path: e.path, size: 20, modifiedAt: at, text: "# A made-up file\n\nmade up", language: "markdown" }],
    ])),
  };
}

for (const width of [375, 390]) {
  describe.skipIf(!CHROME)(`the chats on a ${width} px phone, in a real Chrome`, () => {
    let host: Server;
    let chrome: TestChrome;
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
      for (const end = Date.now() + BOUND_MS; Date.now() < end; await pause(100)) if (await value<boolean>(expression).catch(() => false)) return;
      const at = await value<string>(`location.hash + " " + document.querySelector("#root")?.innerText.slice(0, 300).replace(/\\s+/g, " ")`).catch(() => "");
      throw new Error(`never: ${expression} (at ${at})`);
    };
    /** A fresh load, and no earlier page still there: a step in its history as it is left (an overlay shutting) calls the load off. */
    const open = async (route: string): Promise<void> => {
      const load = `?n=${Math.random()}`;
      await raw("Page.navigate", { url: `${base}/${load}#${route}` });
      await until(`location.search === "${load}" && document.readyState === "complete" && !!document.querySelector("#root > *")`);
    };
    /** A finger's tap on the middle of what the selector finds. */
    const tap = async (selector: string): Promise<void> => {
      const at = await value<{ x: number; y: number } | null>(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
      if (!at) throw new Error(`nothing to tap: ${selector}`);
      await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
      await raw("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    const media = (reduced: boolean): Promise<Record<string, unknown>> =>
      raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }, { name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" }] });

    beforeAll(async () => {
      const { build } = await import("esbuild");
      const here = import.meta.dirname;
      const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", jsx: "automatic", loader: { ".css": "text", ".svg": "text", ".woff2": "empty", ".woff": "empty", ".ttf": "empty" }, define: { "process.env.NODE_ENV": '"production"' }, plugins: [rawText] })).outputFiles[0]!.text;
      const said = JSON.stringify(answers());
      host = createServer((req, res) => {
        if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
        res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script>window.ANSWERS = ${said};</script></head><body><div id="root" data-phone=""></div><script type="module" src="/app.js"></script></body></html>`);
      });
      await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
      base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
      chrome = await launchChrome(CHROME!, { prefix: "kos-phonechats-chrome-", args: ["--window-size=500,900", "--hide-scrollbars"] });
      ws = new WebSocket(chrome.wsUrl);
      await new Promise((r) => (ws.onopen = r));
      ws.onmessage = (e) => {
        const m = JSON.parse(String(e.data)) as { id?: number };
        if (m.id) wait.get(m.id)?.(m as never);
      };
      const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
      session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
      await raw("Page.enable");
      await raw("Emulation.setDeviceMetricsOverride", { width, height: 667, deviceScaleFactor: 1, mobile: true });
      await raw("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      await raw("Emulation.setFocusEmulationEnabled", { enabled: true });
      await raw("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
      await media(false);
    }, 90_000);

    afterAll(async () => {
      ws?.close();
      host?.close();
      await chrome?.close();
    });

    it("a project's page scrolls as one: its 18 chats and its 35 schedules all reach the window", async () => {
      await open("/project/bakery");
      await until(`document.querySelectorAll(".project-ov .list-rows-section").length >= 2`);
      // Each group shows its first few; All shows the rest in place.
      await value(`(() => { for (const b of document.querySelectorAll(".project-ov .group-head button")) if (b.textContent === "All") b.click(); return true; })()`);
      await until(`document.querySelectorAll('.project-ov [data-row-id^="job:"]').length >= 35 && document.querySelectorAll('.project-ov [data-row-id^="chat:"]').length >= 18`);
      const seen = await value<{ first: boolean; last: boolean; wide: number; window: number }>(`(async () => {
        const shown = (e) => { const r = e.getBoundingClientRect(); return r.height > 20 && r.top >= 0 && r.bottom <= innerHeight; };
        const first = shown(document.querySelector('.project-ov [data-row-id^="chat:"]'));
        const jobs = document.querySelectorAll('.project-ov [data-row-id^="job:"]');
        // Brought to the window's middle, not to its edge: a scroll stops on a whole pixel and a row ends on a fraction of one, so a row
        // laid along the foot is over it or under it by that fraction, as the font's line heights have it.
        jobs[jobs.length - 1].scrollIntoView({ block: "center" });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return { first, last: shown(jobs[jobs.length - 1]), wide: document.documentElement.scrollWidth, window: innerWidth };
      })()`);
      expect(seen.first).toBe(true);
      expect(seen.last).toBe(true);
      expect(seen.wide).toBeLessThanOrEqual(seen.window);
    }, 60_000);

    it("Back to a project puts it on the row it was on, however often, its last words read late, with scroll anchoring or without", async () => {
      for (const anchors of [true, false]) {
        await open("/project/bakery");
        // Safari's page: it keeps no anchor, and says so.
        if (!anchors) await value(`(() => { const s = document.createElement("style"); s.textContent = "* { overflow-anchor: none !important; }"; document.head.append(s); const real = CSS.supports.bind(CSS); CSS.supports = (...a) => a[0] !== "overflow-anchor" && real(...a); return true; })()`);
        const drawn = `document.querySelectorAll('.project-ov [data-row-id^="job:"]').length > 0 && document.querySelectorAll(".project-ov .list-rows-section").length >= 4`;
        await until(`${drawn} && !!document.querySelector(".project-ov-last")`);
        await pause(300);
        const at = (): Promise<{ row: number; y: number; past: boolean }> => value(`({ row: document.querySelector('.project-ov [data-row-id^="job:"]').getBoundingClientRect().top, y: scrollY, past: document.querySelector(".project-ov-top").getBoundingClientRect().bottom < 0 })`);
        await value(`(document.querySelector('.project-ov [data-row-id^="job:"]').scrollIntoView({ block: "center" }), true)`);
        await pause(200);
        const was = await at();
        expect(was.past).toBe(true);
        for (const time of ["once", "twice"]) {
          await value(`(window.HOLD = "/api/conversations/project%3Abakery/messages", location.hash = "#/chats/primary%3Aowner", true)`);
          await until(`!!document.querySelector(".chats-thread .turn") && !document.querySelector(".project-ov")`);
          await pause(300);
          await value(`(history.back(), true)`);
          await until(`location.hash === "#/project/bakery" && ${drawn} && scrollY > 0`);
          await pause(400);
          await value(`(window.HOLD = null, true)`);
          await until(`!!document.querySelector(".project-ov-last")`);
          await pause(400);
          const now = await at();
          expect({ row: Math.round(now.row), y: Math.round(now.y) }, `back ${time}, ${anchors ? "anchored" : "not anchored"}`).toEqual({ row: Math.round(was.row), y: Math.round(was.y) });
        }
      }
    }, 60_000);

    it("the chats rise as a sheet from the name, and its copy of the list holds the only New project form and the only row menu", async () => {
      await open("/chats/primary%3Aowner");
      await until(`!!document.querySelector(".chat-head-open")`);
      await tap(".chat-head-open");
      await until(`!!document.querySelector('.chats-sheet [aria-label="New project"]')`);
      await pause(600);
      const sheet = await value<{ left: number; width: number; foot: number; head: number; seen: number }>(`(() => { const r = document.querySelector(".chats-sheet").getBoundingClientRect(); return { left: r.left, width: r.width, foot: Math.round(r.bottom) - innerHeight, head: r.top, seen: document.querySelector(".chat-head").getBoundingClientRect().bottom }; })()`);
      expect(sheet).toMatchObject({ left: 0, width, foot: 0 });
      expect(sheet.head).toBeGreaterThanOrEqual(sheet.seen);
      await tap('.chats-sheet [aria-label="New project"]');
      await until(`!!document.querySelector("#new-project-form input") && !document.querySelector(".chats-sheet")`);
      await pause(400);
      expect(await value<number>(`document.querySelectorAll("#new-project-form").length`)).toBe(1);
      // On top: what a finger on the field lands on is the field.
      expect(await value<boolean>(`(() => { const i = document.querySelector("#new-project-form input"), r = i.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === i; })()`)).toBe(true);
      await tap("#new-project-form input");
      await value(`(() => { const i = document.querySelector("#new-project-form input"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, "Garden"); i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
      await tap('button[form="new-project-form"]');
      await until(`window.posted.some((p) => p.startsWith("/api/projects/create") && p.includes("Garden"))`);
      // Made, it opens, and its form has shut.
      await until(`location.hash === "#/project/garden" && !document.querySelector("#new-project-form")`);
      await open("/chats/primary%3Aowner");
      await until(`!!document.querySelector(".chat-head-open")`);
      await tap(".chat-head-open");
      await until(`!!document.querySelector(".chats-sheet .list-row[data-row-hold]")`);
      await pause(400);
      // A phone's row draws no ⋯: a long press holds its menu.
      const row = await value<{ x: number; y: number }>(`(() => { const r = document.querySelector(".chats-sheet .list-row[data-row-hold]").getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 }; })()`);
      await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [row] });
      await pause(700);
      await raw("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await until(`document.querySelectorAll('[role="menu"]').length > 0`);
      await pause(200);
      expect(await value<number>(`document.querySelectorAll('[role="menu"]').length`)).toBe(1);
    }, 60_000);

    it("a question asked in a page over its list gives the focus back to its button, its Back entry gone", async () => {
      await open("/blobs");
      await until(`!!document.querySelector("main [data-row-id] .list-row-main")`);
      await value(`(document.querySelector("main [data-row-id] .list-row-main").click(), true)`);
      const ask = `document.querySelector(".list-over:not(.is-floating) .list-pane-danger button")`;
      await until(`!!${ask}`);
      await value(`(window.steps = 0, addEventListener("popstate", () => window.steps++), ${ask}.focus(), ${ask}.click(), true)`);
      const cancel = `[...document.querySelectorAll(".confirm-pop button")].find((b) => b.textContent.trim() === "Cancel")`;
      await until(`!!${cancel}`);
      await pause(300);
      await value(`(${cancel}.click(), true)`);
      await until(`window.steps > 0 && !document.querySelector(".confirm-pop")`);
      await pause(200);
      expect(await value(`document.activeElement === ${ask} && !!document.querySelector(".list-pane--page")`)).toBe(true);
    }, 60_000);

    it("a file a search chose, then opened, shuts by Back and by its own back", async () => {
      const chosen = `#/files/${encodeURIComponent(FILE(3))}`;
      for (const close of [false, true]) {
        await open(chosen.slice(1));
        await until(`!!document.querySelector(".preview")`);
        // Return, as the search's Enter does: the same file, opened.
        await value(`(location.hash = ${JSON.stringify(`${chosen}?open=1`)}, true)`);
        await until(`!!document.querySelector(".finder-fileview") && !document.querySelector(".preview")`);
        await pause(300);
        if (!close) {
          // Back steps to the file as the search chose it.
          await value("(history.back(), true)");
          await until(`!location.hash.includes("open=1") && !!document.querySelector(".preview")`);
          // And stays on it: the step past the first preview's entry lands under the new one, not on it.
          await pause(500);
          expect(await value<boolean>(`!!document.querySelector(".preview")`)).toBe(true);
          continue;
        }
        // Its own Back lands on the folder, the file chosen in it, and opens nothing over it.
        await tap(".finder [aria-label^='Back to ']");
        await until(`!location.hash.includes("open=1") && !document.querySelector(".finder-fileview") && !!document.querySelector(".finder-main")`);
        await pause(500);
        expect(await value<string>("decodeURIComponent(location.hash)")).toBe(`#/files/${FOLDER}`);
        expect(await value<boolean>(`!!document.querySelector(".preview")`)).toBe(false);
        expect(await value<string | null>(`document.querySelector(".finder .list-row.is-open")?.dataset.rowId ?? null`)).toBe(FILE(3));
      }
    }, 60_000);

    it("a deck's head keeps its title: Present is in ⋯, the pager compact, the title at least 40% of the bar", async () => {
      await open("/deck-head");
      await until(`!!document.querySelector(".artifact-view-head[data-narrow]")`);
      const head = await value<{ share: number; present: boolean; steps: number }>(`(() => {
        const bar = document.querySelector(".artifact-view-head").getBoundingClientRect();
        const where = document.querySelector(".artifact-view-head .page-bar-where").getBoundingClientRect();
        const present = [...document.querySelectorAll(".artifact-view-head button")].some((b) => b.textContent.trim() === "Present" && b.getBoundingClientRect().width > 0);
        return { share: where.width / bar.width, present, steps: document.querySelectorAll(".artifact-view-deck .icon-btn").length };
      })()`);
      expect(head.present).toBe(false);
      expect(head.steps).toBe(2);
      expect(head.share).toBeGreaterThanOrEqual(0.4);
      await tap(".artifact-view-head .page-bar-more");
      await until(`[...document.querySelectorAll('[role="menuitem"]')].some((b) => b.textContent.trim() === "Present")`);
      await value(`([...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent.trim() === "Present").click(), true)`);
      await until("window.presented === true");
    }, 60_000);
  });
}
