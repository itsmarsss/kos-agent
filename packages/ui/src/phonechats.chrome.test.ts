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
 * - A project's rail scrolls as one: its agents and its schedule both reach.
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
  const body = key in answers ? answers[key] : url.pathname in byPath ? byPath[url.pathname] : {};
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
// As main.tsx does: Back steps through what the dashboard stamps.
startHistory();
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
    const open = async (route: string): Promise<void> => {
      await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#${route}` });
      await until("document.readyState === 'complete' && !!document.querySelector('#root > *')");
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
        res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script>window.ANSWERS = ${said};</script></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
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

    it("a project's rail scrolls as one: its 18 agents and its 35 schedules all reach the window", async () => {
      await open("/project/bakery");
      await until(`!!document.querySelector(".chats-toggle")`);
      await tap(".chats-toggle");
      await until(`document.querySelectorAll(".chats-drawer .chats-job").length === 35 && document.querySelectorAll(".chats-drawer .chats-list--project > ul.chats-flat > li").length === 18`);
      await pause(400);
      const seen = await value<{ agents: number; firstAgent: boolean; lastJob: boolean }>(`(async () => {
        const rail = document.querySelector(".chats-drawer .chats-list--project");
        const shown = (e) => { const r = e.getBoundingClientRect(), b = rail.getBoundingClientRect(); return r.height > 20 && r.top >= b.top - 1 && r.bottom <= b.bottom + 1; };
        const agents = rail.querySelector(":scope > ul.chats-flat").getBoundingClientRect().height;
        const firstAgent = shown(rail.querySelector(":scope > ul.chats-flat > li"));
        rail.scrollTop = rail.scrollHeight;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const jobs = rail.querySelectorAll(".chats-job");
        return { agents, firstAgent, lastJob: shown(jobs[jobs.length - 1]) };
      })()`);
      expect(seen.agents).toBeGreaterThan(18 * 40);
      expect(seen.firstAgent).toBe(true);
      expect(seen.lastJob).toBe(true);
    }, 60_000);

    it("opens a chat as a layer pushed over the list, which stays still, and Back slides it off", async () => {
      await open("/chats");
      await until(`!!document.querySelector('.chats-list--root a.chats-item[href="#/chats/primary%3Aowner"]')`);
      await pause(300);
      const row = `document.querySelector('.chats-list--root a.chats-item[href="#/chats/primary%3Aowner"]').getBoundingClientRect().top`;
      const before = await value<number>(row);
      await tap('.chats-list--root a.chats-item[href="#/chats/primary%3Aowner"]');
      await until(`!!document.querySelector(".chats.has-view .chats-thread .turn")`);
      const pushing = await value<{ moving: boolean; row: number }>(`({ moving: document.querySelector(".chats-view").getAnimations().length > 0, row: ${row} })`);
      expect(pushing.moving).toBe(true);
      expect(pushing.row).toBe(before);
      await pause(600);
      // In, at its newest, with nothing asking to jump there.
      const shown = await value<{ x: number; fromEnd: number; jump: boolean; listHidden: boolean }>(`(() => {
        const v = document.querySelector(".chats-view"), t = document.querySelector(".chats-thread");
        return { x: v.getBoundingClientRect().left, fromEnd: t.scrollHeight - t.scrollTop - t.clientHeight, jump: !!document.querySelector(".chat-jump"), listHidden: getComputedStyle(document.querySelector(".chats > .chats-list")).visibility === "hidden" };
      })()`);
      expect(shown.x).toBe(await value<number>(`document.querySelector(".chats").getBoundingClientRect().left`));
      expect(shown.fromEnd).toBeLessThan(2);
      expect(shown.jump).toBe(false);
      expect(shown.listHidden).toBe(true);
      await value("(history.back(), true)");
      await until(`!document.querySelector(".chats.has-view")`);
      const leaving = await value<{ copy: boolean; row: number }>(`({ copy: !!document.querySelector(".chats-view.is-leaving"), row: ${row} })`);
      expect(leaving.copy).toBe(true);
      expect(leaving.row).toBe(before);
      await until(`!document.querySelector(".chats-view.is-leaving")`);
    }, 60_000);

    it("a reload opens the thread at its newest, with no list first and no Jump to latest on the way", async () => {
      // Every frame from the first, until the thread has its turns and a moment more.
      const { identifier } = (await raw("Page.addScriptToEvaluateOnNewDocument", { source: `
        window.frames_ = [];
        const look = () => {
          const t = document.querySelector(".chats-thread");
          const list = document.querySelector(".chats > .chats-list");
          window.frames_.push({ turns: t ? t.querySelectorAll(".turn").length : 0, fromEnd: t ? t.scrollHeight - t.scrollTop - t.clientHeight : 0, jump: !!document.querySelector(".chat-jump"), list: !!list && getComputedStyle(list).visibility !== "hidden" && list.getBoundingClientRect().height > 0 });
          if (window.frames_.length < 240) requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      ` })) as { identifier: string };
      await open("/chats/primary%3Aowner");
      await until(`(window.frames_ ?? []).filter((f) => f.turns > 0).length > 20`);
      await raw("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      const frames = await value<Array<{ turns: number; fromEnd: number; jump: boolean; list: boolean }>>("window.frames_");
      expect(frames.filter((f) => f.list)).toEqual([]);
      expect(frames.filter((f) => f.jump)).toEqual([]);
      expect(frames.filter((f) => f.turns > 0 && f.fromEnd > 2)).toEqual([]);
    }, 60_000);

    it("typing leaves a reader a little way up where they are, and what streams in is followed from the foot", async () => {
      await open("/chats/primary%3Aowner");
      await until(`document.querySelectorAll(".chats-thread .turn").length > 10`);
      await pause(500);
      const fromEnd = `(() => { const t = document.querySelector(".chats-thread"); return t.scrollHeight - t.scrollTop - t.clientHeight; })()`;
      await value(`(document.querySelector(".composer-input textarea").focus(), true)`);
      await pause(300);
      await value(`(() => { const t = document.querySelector(".chats-thread"); t.scrollTop = t.scrollHeight - t.clientHeight - 30; return true; })()`);
      await pause(200);
      for (const word of ["a", "b", "c"]) await raw("Input.insertText", { text: word });
      await pause(400);
      // Still a little way up, not pulled to the foot by each key.
      expect(await value<number>(fromEnd)).toBeGreaterThan(25);
      // At the foot, a reply growing under it is followed.
      await value(`(() => { const t = document.querySelector(".chats-thread"); t.scrollTop = t.scrollHeight; return true; })()`);
      await pause(200);
      await value(`(() => { const d = document.createElement("div"); d.style.height = "300px"; document.querySelector(".chats-thread").append(d); return true; })()`);
      await pause(300);
      expect(await value<number>(fromEnd)).toBeLessThan(2);
    }, 60_000);

    it("the composer's field ends where its row's boxes begin: a press at a box's top edge is that control's", async () => {
      await open("/chats/primary%3Aowner");
      await until(`!!document.querySelector(".sheet-composer-bar .send")`);
      await pause(500);
      const taken = `(() => {
        const field = document.querySelector(".composer-input textarea").getBoundingClientRect();
        return [...document.querySelectorAll(".sheet-composer-bar :is(.icon-btn, .sel-button, .mode-chip-main, .recall-chip, .send)")].flatMap((e) => {
          const r = e.getBoundingClientRect();
          if (r.width === 0) return [];
          // The finger's box where it is drawn: its top, moved by its transform.
          const box = getComputedStyle(e, "::after");
          const top = r.top + parseFloat(box.top) + new DOMMatrixReadOnly(box.transform === "none" ? "" : box.transform).m42;
          const at = document.elementFromPoint(r.left + r.width / 2, top + 0.5);
          return top < field.bottom - 0.5 || !e.contains(at) ? [e.className.split(" ")[0]] : [];
        });
      })()`;
      expect(await value<string[]>(taken)).toEqual([]);
      await value(`(document.querySelector(".composer-input textarea").focus(), true)`);
      await raw("Input.insertText", { text: "one two three four five six seven eight nine ten eleven twelve thirteen" });
      await pause(300);
      await value(`(document.activeElement.blur(), true)`);
      await pause(300);
      expect(await value<string[]>(taken)).toEqual([]);
    }, 60_000);

    it("under reduced motion a chat opens and closes at once", async () => {
      await media(true);
      try {
        await open("/chats");
        await until(`!!document.querySelector('.chats-list--root a.chats-item[href="#/chats/primary%3Aowner"]')`);
        await tap('.chats-list--root a.chats-item[href="#/chats/primary%3Aowner"]');
        await until(`!!document.querySelector(".chats.has-view")`);
        expect(await value<number>(`document.querySelector(".chats-view").getAnimations().length`)).toBe(0);
        await value("(history.back(), true)");
        await until(`!document.querySelector(".chats.has-view")`);
        expect(await value<boolean>(`!!document.querySelector(".chats-view.is-leaving")`)).toBe(false);
      } finally {
        await media(false);
      }
    }, 60_000);

    it("Back from a file's page in Files, and from the file opened, lands on its folder, where it was, not on Quick Look", async () => {
      const rows = `document.querySelectorAll(".finder-list--phone .list-row").length`;
      const settled = `!document.querySelector(".list-over.is-floating")`;
      await open(`/files/${FOLDER}`);
      await until(`${rows} === 40`);
      // The page scrolls, not a box in it.
      await value(`(scrollTo(0, 600), true)`);
      await pause(300);
      const top = await value<number>(`scrollY`);
      expect(top).toBeGreaterThan(300);
      await value(`(() => { const row = [...document.querySelectorAll(".finder-list--phone .list-row [data-row-main]")].find((r) => r.getBoundingClientRect().top > 200); row.id = "the-file"; return true; })()`);
      // A tap pushes the file's page; Back takes it off, the folder where it was.
      await tap("#the-file");
      await until(`!!document.querySelector(".list-pane--page") && ${settled}`);
      expect(await value<string>("decodeURIComponent(location.hash)")).toBe(`#/files/${FOLDER}`);
      await value("(history.back(), true)");
      await until(`!document.querySelector(".list-pane--page") && ${settled} && ${rows} === 40`);
      await pause(500);
      expect(await value<boolean>(`!!document.querySelector(".preview")`)).toBe(false);
      expect(Math.abs((await value<number>("scrollY")) - top)).toBeLessThan(2);
      // Open, from its page: the file itself, at its own address. Back once the page has had the address, as a finger's is.
      await value(`(() => { const row = [...document.querySelectorAll(".finder-list--phone .list-row [data-row-main]")].find((r) => r.getBoundingClientRect().top > 200); row.id = "the-file"; return true; })()`);
      await tap("#the-file");
      await until(`!!document.querySelector(".list-pane-bottom .btn--primary") && ${settled}`);
      await value(`(window.heard_ = false, addEventListener("hashchange", () => (window.heard_ ||= location.hash.includes("open=1"))), true)`);
      await tap(".list-pane-bottom .btn--primary");
      await until(`window.heard_ && !!document.querySelector(".finder-fileview") && !document.querySelector(".list-pane--page")`);
      await pause(300);
      await value("(history.back(), true)");
      await until(`!location.hash.includes("open=1") && !document.querySelector(".finder-fileview") && ${rows} === 40`);
      await pause(800);
      expect(await value<{ look: boolean; page: boolean }>(`({ look: !!document.querySelector(".preview"), page: !!document.querySelector(".list-pane--page") })`)).toEqual({ look: false, page: false });
      expect(await value<string>("decodeURIComponent(location.hash)")).toBe(`#/files/${FOLDER}`);
    }, 60_000);

    it("Back shuts the list's drawer over a chat, and leaves the chat open", async () => {
      await open("/chats/primary%3Aowner");
      await until(`!!document.querySelector(".chats-toggle")`);
      await tap(".chats-toggle");
      await until(`!!document.querySelector(".chats-drawer")`);
      await pause(300);
      // Under a finger the drawer itself takes the focus, no keyboard raised and no ring drawn.
      expect(await value<boolean>(`document.activeElement === document.querySelector(".chats-drawer")`)).toBe(true);
      expect(await value<string>(`getComputedStyle(document.querySelector(".chats-drawer")).outlineStyle`)).toBe("none");
      await value("(history.back(), true)");
      await until(`!document.querySelector(".chats-drawer")`);
      expect(await value<string>("location.hash")).toBe("#/chats/primary%3Aowner");
      expect(await value<boolean>(`!!document.querySelector(".chats.has-view")`)).toBe(true);
    }, 60_000);

    it("Escape shuts the list's drawer over a chat once, and leaves the chat open", async () => {
      await open("/chats/primary%3Aowner");
      await until(`!!document.querySelector(".chats-toggle")`);
      await tap(".chats-toggle");
      await until(`document.activeElement === document.querySelector(".chats-drawer")`);
      await value(`(window.shuts = 0, new MutationObserver((all) => { for (const m of all) for (const n of m.removedNodes) if (n.classList?.contains("chats-drawer")) window.shuts += 1; }).observe(document.body, { childList: true, subtree: true }), true)`);
      for (const type of ["keyDown", "keyUp"]) await raw("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await until(`!document.querySelector(".chats-drawer")`);
      expect(await value<number>("window.shuts")).toBe(1);
      expect(await value<string>("location.hash")).toBe("#/chats/primary%3Aowner");
      expect(await value<boolean>(`!!document.querySelector(".chats.has-view")`)).toBe(true);
    }, 60_000);

    it("the drawer's copy of the list holds the only New project form and the only row menu", async () => {
      await open("/chats/primary%3Aowner");
      await until(`!!document.querySelector(".chats-toggle")`);
      await tap(".chats-toggle");
      await until(`!!document.querySelector('.chats-drawer [aria-label="New project"]')`);
      await pause(400);
      await tap('.chats-drawer [aria-label="New project"]');
      await until(`!!document.querySelector("#new-project-form input") && !document.querySelector(".chats-drawer")`);
      await pause(400);
      expect(await value<number>(`document.querySelectorAll("#new-project-form").length`)).toBe(1);
      // On top: what a finger on the field lands on is the field.
      expect(await value<boolean>(`(() => { const i = document.querySelector("#new-project-form input"), r = i.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === i; })()`)).toBe(true);
      await tap("#new-project-form input");
      await value(`(() => { const i = document.querySelector("#new-project-form input"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, "Garden"); i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
      await tap('button[form="new-project-form"]');
      await until(`window.posted.some((p) => p.startsWith("/api/projects/create") && p.includes("Garden"))`);
      await value(`(document.querySelector(".modal-wrap .icon-btn, [aria-label='Close']")?.click(), true)`);
      await open("/chats/primary%3Aowner");
      await until(`!!document.querySelector(".chats-toggle")`);
      await tap(".chats-toggle");
      await until(`!!document.querySelector(".chats-drawer .chats-more")`);
      await pause(400);
      await tap(".chats-drawer .chats-flat .chats-more");
      await until(`document.querySelectorAll('[role="menu"]').length > 0`);
      await pause(200);
      expect(await value<number>(`document.querySelectorAll('[role="menu"]').length`)).toBe(1);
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
