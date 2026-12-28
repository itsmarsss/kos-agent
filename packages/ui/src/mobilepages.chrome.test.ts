import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";
import { FREE_FRAMES, pageTime } from "./chrometime.js";

/**
 * The list pages on a phone, in a real Chrome at 375 and 390 with the
 * dashboard's own stylesheets, its history kept as the app keeps it, and a
 * stand-in KOS behind `fetch`; every press is a finger's (touch events), and
 * nothing here leans on hover or on a machine's fonts.
 *
 * - Runs: a run's page shuts by its back, Escape or Back for good, however
 *   often it is opened, and a link to a run still opens it.
 * - A row's page is pushed in over its list from the frame after the tap and
 *   taken off it to the list where it was; a pull from the left edge shuts
 *   it; a fold holds its steps' room while they are read.
 * - Memory: Back leaves a claim's edit before the claim, and leaving typed
 *   words asks first; on a phone the decisions past the first are one row.
 * - Blobs: a long press chooses a row and a tap on a face opens it; Back
 *   from a blob's chat opened from its page comes back to the page.
 *
 * Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** How often a wait looks whether it is over. */
const LOOK_MS = 10;

const ENTRY = `
import { createElement as h, Fragment, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion } from "motion/react";
import { ToastHost } from "@kos/kit";
import { api } from "./api.js";
import { AgentsPage } from "./AgentsPage.js";
import { HistoryPage } from "./HistoryPage.js";
import { MemoryPage } from "./MemoryPage.js";
import { startHistory } from "./navhistory.js";
import { hashParam } from "./hashparams.js";

startHistory(window);
const now = Date.now();
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
window.stepsDelay = 0;

// Runs: thirty of them, so the list scrolls; the first has six steps.
const run = (id) => ({ id, kind: "chat", ref: "c1", status: id === 3 ? "error" : "ok", error: id === 3 ? "The model was busy." : null, startedAt: now - id * 1800000, finishedAt: now - id * 1800000 + 42000, durationMs: 42000, inner: [], steps: id === 1 ? 6 : 2, failedSteps: 0, parentId: null });
const runs = Array.from({ length: 30 }, (_, i) => run(i + 1));
const step = (id, runId) => ({ id, runId, title: "Read a file", detail: "notes/file-" + id + ".md", isError: false, createdAt: now });
// Memory: a few claims and three questions it left.
const fact = (id, key, value) => ({ id, key, value, kind: "fact", scope: "global", trust: "owner", source: "dashboard", tags: ["bakery"], pinned: false, updatedAt: now - id * 3600000, createdAt: now - id * 3600000, useCount: 0 });
const facts = [fact(1, "bakery.rye", "Rye flour is delivered on Mondays."), fact(2, "bakery.flour", "Flour comes from Rogers Mill."), fact(3, "bakery.hours", "Open 8 to 2 on weekends.")];
const question = (id) => ({ id, kind: "contradiction", keys: ["global/a" + id, "global/b" + id], note: "Two answers, number " + id + ".", lean: "both", sure: 0.6, createdAt: now - id * 60000, resolvedAt: null, resolution: null, claims: [{ qualified: "global/a" + id, scope: "global", key: "a" + id, value: "One answer.", trust: "owner", createdAt: now }, { qualified: "global/b" + id, scope: "global", key: "b" + id, value: "The other answer.", trust: "owner", createdAt: now }] });

window.fetch = async (path) => {
  const url = String(path);
  if (url.startsWith("/api/runs/timeline")) return json({ runs, before: null, loose: [], looseFrom: 0 });
  if (url.startsWith("/api/runs/steps")) {
    const id = Number(new URL(url, location.href).searchParams.get("id"));
    if (window.stepsDelay) await wait(window.stepsDelay);
    const r = runs.find((x) => x.id === id);
    const steps = Array.from({ length: r.steps }, (_, i) => step(id * 100 + i, id));
    return json({ run: r, steps, total: steps.length });
  }
  if (url.startsWith("/api/memory/review")) return json({ pending: [question(1), question(2), question(3)], recent: [], pages: [], edited: [] });
  if (url.startsWith("/api/memory/stamp")) return json({ stamp: "1" });
  if (url.startsWith("/api/memory/held")) return json({ held: [] });
  if (url.startsWith("/api/memory/trace")) return json({ key: "k", claim: null, evidence: [], before: [], revisions: [] });
  if (url.startsWith("/api/memory/changes")) return json({ changes: [] });
  if (url.startsWith("/api/memory?")) return json({ facts, tags: ["bakery"] });
  return json({});
};
const blob = (name, schedule) => ({ name, description: "Looks after " + name + " for you, every so often, and says what it found.", brief: "b", memory: "own", path: "blobs/" + name + "/blob.md", folder: "blobs/" + name, updatedAt: now, conversationId: "agent:" + name, thread: { id: "agent:" + name, activity: "idle", unread: false, updatedAt: now - 3600000, lastSaid: "Done." }, ...(schedule ? { job: { id: name.length, schedule, enabled: true, lastRunAt: null, nextRunAt: now + 86400000 } } : {}) });
api.agents = async () => ({ agents: [blob("recap", "0 18 * * *"), blob("price-watch", "0 9 * * 1"), blob("inbox-sorter")], invalid: [] });

const crons = [];
const conversations = [{ id: "c1", title: "Weekend menu", projectSlug: null, kind: "chat" }];
const go = (href) => { location.hash = href; };

function App() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const read = () => setHash(location.hash);
    addEventListener("hashchange", read);
    addEventListener("popstate", read);
    return () => { removeEventListener("hashchange", read); removeEventListener("popstate", read); };
  }, []);
  const page = hash.replace(/^#/, "").split("?")[0];
  if (page === "/history") {
    const openRun = hashParam(hash, "run");
    return h(HistoryPage, { crons, conversations, projects: [], ...(openRun ? { openRun: Number(openRun) } : {}), onOpenStep: () => {}, onOpenChat: () => {}, onOpenSchedule: () => {}, onFix: async () => {}, onRunAgain: async () => {}, onAskAgain: async () => {} });
  }
  if (page === "/memory") return h(MemoryPage, { onChanged: () => {}, projectNames: new Map() });
  if (page === "/blobs") return h(AgentsPage, { onOpen: (name) => go(name ? "#/blobs/" + name : "#/blobs"), onChanged: () => {} });
  if (page.startsWith("/blobs/")) return h("p", { className: "the-chat" }, "The chat of " + page.slice(7));
  return h("p", null, "nowhere");
}
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax }, h(Fragment, null, h(App), h(ToastHost))));
`;

describe.skipIf(!CHROME)("the list pages on a phone, in a real Chrome", () => {
  let host: Server;
  let chrome: TestChrome;
  let ws: WebSocket;
  let base = "";
  let n = 0;
  let session = "";
  const waiting = new Map<number, (m: { result?: Record<string, unknown>; error?: { message: string } }) => void>();
  const raw = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const id = ++n;
      const timer = setTimeout(() => (waiting.delete(id), reject(new Error(`Chrome did not answer ${method}`))), BOUND_MS);
      waiting.set(id, (m) => (clearTimeout(timer), waiting.delete(id), m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result ?? {})));
      ws.send(JSON.stringify({ id, method, params, sessionId: session }));
    });
  const value = async <T>(expression: string): Promise<T> => {
    const out = (await raw("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? "the page threw");
    return out.result.value;
  };
  /** At least `ms` of the page's own time gone by, and the page at rest after it. */
  const pass = (ms: number): Promise<void> => value(`window.__pass(${ms})`);
  const until = async (expression: string, what: string): Promise<void> => {
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(expression).catch(() => false)); await pause(LOOK_MS)) if (Date.now() >= end) throw new Error(`${what} did not happen`);
  };
  /** The middle of what matches, read as drawn, and only once it is what a finger there would press. */
  const pointAt = async (sel: string, nth = 0): Promise<{ x: number; y: number }> => {
    const at = await value<{ x: number; y: number; ok: boolean } | null>(`(() => {
      const e = document.querySelectorAll(${JSON.stringify(sel)})[${nth}];
      if (!e) return null;
      e.scrollIntoView({ block: "nearest" });
      const r = e.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, ok: !!hit && (e.contains(hit) || hit.contains(e)) };
    })()`);
    if (!at) throw new Error(`nothing matches ${sel}`);
    if (!at.ok) throw new Error(`something else is over ${sel}`);
    return at;
  };
  const touch = (type: string, x: number, y: number): Promise<Record<string, unknown>> => raw("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const tap = async (sel: string, nth = 0, hold = 40): Promise<void> => {
    const at = await pointAt(sel, nth);
    await touch("touchStart", at.x, at.y);
    // Real, however long: Chrome's own long press goes by the real clock, and one held past it is no tap as it lifts.
    await pause(hold);
    await touch("touchEnd", at.x, at.y);
  };
  const ROWS = ".list-rows:not(.list-rows--fold) > .list-row [data-row-main]";
  const SETTLED_PAGE = `!!document.querySelector(".list-pane--page") && !document.querySelector(".list-over.is-floating")`;
  const SETTLED_LIST = `!document.querySelector(".list-over") && document.querySelectorAll(${JSON.stringify(ROWS)}).length > 0`;
  /** Until a page is where it goes, its way there run on. */
  const arrives = async (settled: string, what: string): Promise<void> => {
    await pass(0);
    await until(settled, what);
  };
  const open = async (width: number, hash: string, ready: string): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 780, deviceScaleFactor: 1, mobile: true });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await raw("Page.navigate", { url: "about:blank" });
    await raw("Page.navigate", { url: `${base}/?w=${width}${hash}` });
    await until(ready, "the page");
    await pass(150);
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
    chrome = await launchChrome(CHROME!, { prefix: "kos-mobilepages-chrome-", args: ["--hide-scrollbars", ...FREE_FRAMES] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) waiting.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Page.enable");
    await raw("Page.addScriptToEvaluateOnNewDocument", { source: pageTime() });
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    await chrome?.close();
    host?.close();
  }, 60_000);

  for (const width of [375, 390]) {
    describe(`at ${width}`, () => {
      it("shuts a run's page for good by its back, Escape or Back, however often it is opened, and a link to a run still opens it", async () => {
        await open(width, "#/history", `document.querySelectorAll(${JSON.stringify(ROWS)}).length === 30`);
        const shut = async (how: "back" | "escape" | "history"): Promise<void> => {
          await tap(ROWS, 2);
          await arrives(SETTLED_PAGE, "the run's page");
          expect(await value("location.hash")).toBe("#/history?run=3");
          if (how === "back") await tap(".list-pane--page .page-bar button[aria-label='Back to Runs']");
          else if (how === "escape") {
            await raw("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
            await raw("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
          } else await value("history.back()");
          await arrives(SETTLED_LIST, "the list again");
          // Not shut and then opened again by the address under it, which the browser says when it will.
          await pause(100);
          await pass(500);
          expect(await value("location.hash")).toBe("#/history");
          expect(await value("!!document.querySelector('.list-pane')")).toBe(false);
        };
        for (const how of ["back", "back", "escape", "history", "back"] as const) await shut(how);
        // Back, then Forward, then Back: the run comes back on its own entry, not one more made over it.
        await tap(ROWS, 2);
        await arrives(SETTLED_PAGE, "the run's page");
        const entries = await value<number>("history.length");
        await value("history.back()");
        await arrives(SETTLED_LIST, "the list on Back");
        await value("history.forward()");
        await arrives(SETTLED_PAGE, "the run's page on Forward");
        expect(await value("location.hash")).toBe("#/history?run=3");
        expect(await value("history.length")).toBe(entries);
        await value("history.back()");
        await arrives(SETTLED_LIST, "the list on Back again");
        await pass(400);
        expect(await value("location.hash")).toBe("#/history");
        // A link to a run opens it, and Back from it is the plain list.
        await value(`location.hash = "#/history?run=5"`);
        await arrives(SETTLED_PAGE, "the linked run");
        await value("history.back()");
        await arrives(SETTLED_LIST, "the list after the link");
        await pass(400);
        expect(await value("location.hash")).toBe("#/history");
      }, 60_000);

      it("pushes a row's page in over its list from the tap and takes it off to the list where it was, a pull from the edge too", async () => {
        await open(width, "#/history", `document.querySelectorAll(${JSON.stringify(ROWS)}).length === 30`);
        await value("scrollTo(0, 600)");
        await pass(100);
        const listY = await value<number>("scrollY");
        // From the tap, the page is over the list (still drawn under it), coming in from the right on its way to rest.
        const floating = `document.querySelector(".list-over.is-floating")`;
        const coming = value<({ x: number; over: boolean } | null)[]>(`window.__watch(() => { window.WATCHING = true; }, () => { const page = ${floating}; return page && { x: new DOMMatrixReadOnly(getComputedStyle(page).transform).m41, over: !!document.querySelector(".list-under") }; }, () => !!${floating})`);
        await until("window.WATCHING", "the watch");
        await tap(ROWS, 14);
        const way = (await coming).filter((at) => at !== null);
        expect(way.every((at) => at.over), "the list under the page").toBe(true);
        expect(way[0]!.x, "where the page comes from").toBeGreaterThan(width / 2);
        expect(way.length, "the page on its way").toBeGreaterThan(3);
        expect(Math.max(...way.slice(1).map((at, i) => Math.abs(at.x - way[i]!.x))), `its longest step: ${way.map((at) => Math.round(at.x)).join()}`).toBeLessThan(width / 2);
        await arrives(SETTLED_PAGE, "the run's page");
        // At rest it is the window's page, from its top, the list not under it.
        expect(await value("scrollY")).toBe(0);
        expect(await value("!!document.querySelector('.list-under')")).toBe(false);
        await tap(".list-pane--page .page-bar button[aria-label='Back to Runs']");
        await until("!!document.querySelector('.list-over.is-floating') || !document.querySelector('.list-over')", "the page going");
        await arrives(SETTLED_LIST, "the list");
        expect(await value("scrollY")).toBe(listY);
        // A finger from the left edge pulls the page off.
        await tap(ROWS, 15);
        await arrives(SETTLED_PAGE, "the run's page");
        await touch("touchStart", 4, 400);
        for (let i = 1; i <= 10; i += 1) {
          await touch("touchMove", 4 + (width * 0.6 * i) / 10, 402);
          await pause(16);
        }
        expect(await value("!!document.querySelector('.list-over.is-floating') && !!document.querySelector('.list-under')")).toBe(true);
        await touch("touchEnd", 4 + width * 0.6, 402);
        await arrives(SETTLED_LIST, "the list after the pull");
        expect(await value("location.hash")).toBe("#/history");
        expect(await value("scrollY")).toBe(listY);
      }, 60_000);

      it("draws no fold on a row that opens: a run's steps are in its page, and the row ends in one thing", async () => {
        await open(width, "#/history", `document.querySelectorAll(${JSON.stringify(ROWS)}).length === 30`);
        expect(await value(`[...document.querySelectorAll(".list-row-fold-btn")].filter((b) => getComputedStyle(b).display !== "none").length`)).toBe(0);
      }, 60_000);

      it("leaves a claim's edit before the claim on Back, asks before throwing typed words away, and folds the decisions past the first", async () => {
        await open(width, "#/memory", `[...document.querySelectorAll(".list-row")].some((r) => r.textContent.includes("Rye flour"))`);
        await until(`document.querySelectorAll(".mem-rows .mem-decide").length > 0`, "the decisions");
        expect(await value("document.querySelectorAll('.mem-rows .mem-decide').length")).toBe(1);
        expect(await value(`[...document.querySelectorAll(".list-row")].some((r) => r.textContent.includes("2 more to decide"))`)).toBe(true);
        const rye = `[...document.querySelectorAll("[data-row-main]")].findIndex((b) => b.textContent.includes("Rye flour"))`;
        await tap("[data-row-main]", await value<number>(rye));
        await arrives(SETTLED_PAGE, "the claim's page");
        await tap("button[aria-label='Edit the claim, its name, kind and tags']");
        await until(`!!document.querySelector(".mem-pane-form")`, "the edit");
        // The edit's own entry is made as it is drawn: Back is for it once it is there.
        await until(`history.state?.kosLayer === history.state?.kosPos && history.state.kosPos >= 2`, "the edit's entry");
        await value("history.back()");
        await until(`!document.querySelector(".mem-pane-form") && !!document.querySelector(".list-pane--page")`, "the claim again");
        await tap("button[aria-label='Edit the claim, its name, kind and tags']");
        await until(`!!document.querySelector(".mem-pane-form")`, "the edit again");
        await value(`(() => { const t = document.querySelector(".mem-pane-form textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, t.value + " And Thursdays."); t.dispatchEvent(new Event("input", { bubbles: true })); })()`);
        await tap(".list-pane--page .page-bar button[aria-label='Back to the claim']");
        await until(`!!document.querySelector("[role=dialog][aria-label='Leave the edit?']")`, "the question");
        await value(`[...document.querySelectorAll("[role=dialog] button")].find((b) => b.textContent === "Keep editing").click()`);
        await until(`!document.querySelector("[role=dialog][aria-label='Leave the edit?']")`, "the question gone");
        expect(await value(`document.querySelector(".mem-pane-form textarea").value`)).toBe("Rye flour is delivered on Mondays. And Thursdays.");
        await until(`history.state?.kosLayer === history.state?.kosPos && history.state.kosPos >= 2`, "the edit's entry again");
        await value("history.back()");
        await until(`!!document.querySelector("[role=dialog][aria-label='Leave the edit?']")`, "the question on Back");
        // Back again while it is asked: still editing, the words kept, the claim not shut under it.
        await pass(150);
        await value("history.back()");
        await until(`!document.querySelector("[role=dialog][aria-label='Leave the edit?']")`, "the question gone on Back");
        await pass(300);
        expect(await value(`document.querySelector(".mem-pane-form textarea")?.value ?? null`)).toBe("Rye flour is delivered on Mondays. And Thursdays.");
        await until(`history.state?.kosLayer === history.state?.kosPos && history.state.kosPos >= 2`, "the edit's entry once more");
        await value("history.back()");
        await until(`!!document.querySelector("[role=dialog][aria-label='Leave the edit?']")`, "the question on Back once more");
        await value(`[...document.querySelectorAll("[role=dialog] button")].find((b) => b.textContent === "Discard changes").click()`);
        await until(`!document.querySelector(".mem-pane-form") && !!document.querySelector(".list-pane--page")`, "the claim after discarding");
        await value("history.back()");
        await arrives(SETTLED_LIST, "the list");
      }, 60_000);

      it("chooses a blob from its long press menu, opens one from a tap on its face, and comes back to its page from its chat", async () => {
        await open(width, "#/blobs", `document.querySelectorAll(${JSON.stringify(ROWS)}).length === 3`);
        // A phone's row says when it runs, not what it is for.
        expect(await value(`document.querySelector(".list-row[data-row-id='recap'] .list-row-meta").textContent.includes("Looks after")`)).toBe(false);
        await tap(".list-row[data-row-id='price-watch'] [data-row-main]", 0, 700);
        // The long press opens the row's menu; Select there ticks it.
        await until(`[...document.querySelectorAll(".kos-menu [role=menuitem]")].some((e) => e.textContent.trim() === "Select")`, "the long press's menu");
        await pass(200);
        await value(`([...document.querySelectorAll(".kos-menu [role=menuitem]")].find((e) => e.textContent.trim() === "Select").click(), true)`);
        await until(`document.querySelector(".list-bulk-count")?.textContent === "1 blob chosen" && !document.querySelector(".kos-menu")`, "the long press choosing");
        await pass(200);
        expect(await value("!!document.querySelector('.list-pane')")).toBe(false);
        await tap(".list-row[data-row-id='recap'] [data-row-main]");
        await until(`document.querySelector(".list-bulk-count")?.textContent === "2 blobs chosen"`, "a tap choosing while choosing");
        // The row held is tapped again: its long press is over, and holds back no tap.
        await tap(".list-row[data-row-id='price-watch'] [data-row-main]");
        await until(`document.querySelector(".list-bulk-count")?.textContent === "1 blob chosen"`, "a tap on the row held");
        await tap(".list-bulk button[aria-label='Clear the choice']");
        await until(`!document.querySelector(".list-bulk")`, "the choice cleared");
        await tap(".list-row[data-row-id='recap'] .list-row-lead");
        await arrives(SETTLED_PAGE, "the blob's page from its face");
        expect(await value("location.hash")).toBe("#/blobs?open=recap");
        await value(`[...document.querySelectorAll(".list-pane-bottom button, .list-pane--page button")].find((b) => b.textContent === "Open its chat").click()`);
        await until(`!!document.querySelector(".the-chat")`, "the blob's chat");
        await value("history.back()");
        await arrives(SETTLED_PAGE, "the blob's page again");
        expect(await value("location.hash")).toBe("#/blobs?open=recap");
        const entries = await value<number>("history.length");
        await value("history.back()");
        await arrives(SETTLED_LIST, "the list");
        expect(await value("location.hash")).toBe("#/blobs");
        // Forward brings the blob's page back on its own entry, and Back leaves it again.
        await value("history.forward()");
        await arrives(SETTLED_PAGE, "the blob's page on Forward");
        expect(await value("location.hash")).toBe("#/blobs?open=recap");
        expect(await value("history.length")).toBe(entries);
        await value("history.back()");
        await arrives(SETTLED_LIST, "the list again");
        expect(await value("location.hash")).toBe("#/blobs");
      }, 60_000);
    });
  }

  it("shut beside the list after the window widened, a run's or a blob's kept entry steps back onto the list's own", async () => {
    for (const [hash, rows, nth] of [
      ["#/history", 30, 2],
      ["#/blobs", 3, 0],
    ] as const) {
      await open(390, hash, `document.querySelectorAll(${JSON.stringify(ROWS)}).length === ${rows}`);
      await tap(ROWS, nth);
      await arrives(SETTLED_PAGE, "the page");
      await until(`history.state?.kosLayer === history.state?.kosPos`, "its entry");
      const shown = await value<string>("location.hash");
      const at = await value<number>("history.state.kosPos");
      await raw("Emulation.setDeviceMetricsOverride", { width: 1280, height: 780, deviceScaleFactor: 1, mobile: false });
      await until(`!!document.querySelector(".list-pane--beside") && document.querySelector(".list-aside").offsetWidth === 400`, "the pane beside");
      expect(await value("location.hash")).toBe(shown);
      await value(`document.querySelector(".list-pane--beside .pane-head-close").click()`);
      await until(`!document.querySelector(".list-pane") && location.hash === ${JSON.stringify(hash)}`, "the list alone");
      await pass(300);
      // On the list's own entry, not a second one of it over the list's: the next Back leaves the list.
      expect(await value("history.state?.kosLayer ?? null")).toBe(null);
      expect(await value("history.state.kosPos")).toBe(at - 1);
      await value("history.forward()");
      await until(`location.hash === ${JSON.stringify(shown)} && !!document.querySelector(".list-pane--beside") && document.querySelector(".list-aside").offsetWidth === 400`, "the pane on Forward");
      // Back again: the address says the plain list, and so does the page.
      await value("history.back()");
      await until(`location.hash === ${JSON.stringify(hash)} && !document.querySelector(".list-pane")`, "the list alone on Back");
      await pass(300);
      expect(await value("location.hash")).toBe(hash);
      expect(await value("!!document.querySelector('.list-pane')")).toBe(false);
    }
  }, 60_000);

  it("at a desk, opens a fold holding the room of the steps it is reading, so nothing moves when they come", async () => {
    await open(390, "#/history", `document.querySelectorAll(${JSON.stringify(ROWS)}).length === 30`);
    await raw("Emulation.setTouchEmulationEnabled", { enabled: false });
    await raw("Emulation.setDeviceMetricsOverride", { width: 1280, height: 780, deviceScaleFactor: 1, mobile: false });
    await until(`getComputedStyle(document.querySelector(".list-row-fold-btn")).display !== "none"`, "the fold's button at a desk");
    await value("window.stepsDelay = 800");
    await value(`(document.querySelector(".list-row-fold-btn").click(), true)`);
    await until(`!!document.querySelector(".list-row-fold [aria-busy='true']")`, "the fold reading");
    await pass(300);
    const reading = await value<number>(`Math.round(document.querySelector(".list-row-fold").getBoundingClientRect().height)`);
    await until(`!document.querySelector(".list-row-fold [aria-busy='true']")`, "the steps");
    await pass(100);
    expect(await value<number>(`Math.round(document.querySelector(".list-row-fold").getBoundingClientRect().height)`)).toBe(reading);
  }, 60_000);
});
