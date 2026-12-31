import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { Plugin } from "esbuild";
import { CHAT_ASKS, CHAT_EMPTY_LOOK, CHAT_ROW_LOOK } from "@kos/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";
import { FREE_FRAMES, pageTime } from "./chrometime.js";

/**
 * A chat's header on the dashboard, in a real Chrome: the phone's own (kit
 * ChatHead) at 380 and 320 px under a finger, a desk's page bar at 1280, in
 * each state chatpieces.json has, over made-up chats.
 *
 * - Line one and the chat's name both stay inside the header, uncut where
 *   there is room, and what a finger presses is 44 px and not under another.
 * - Out of reach it says so in place of KOS, with the name kept, and the
 *   away pill is heard but not drawn over it.
 * - An empty chat is the face and the things to ask, and a chat's row its
 *   name and its age, at the sizes chatpieces.json has.
 * - The amber marks open their card, and the held name its verbs.
 *
 * KOS_SNAPSHOT_DIR writes each as a PNG. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const SHOTS = process.env["KOS_SNAPSHOT_DIR"];
const BOUND_MS = 20_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** How often a wait looks whether it is over. */
const LOOK_MS = 10;

const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax } from "motion/react";
import { App } from "./App.js";
import { startHistory } from "./navhistory.js";
import kitCss from "@kos/kit/kit.css";
import barsCss from "@kos/kit/scrollbars.css";
import appCss from "./styles.css";
import touchCss from "./touch.css";
const style = document.createElement("style");
style.textContent = kitCss + barsCss + appCss + touchCss;
document.head.append(style);
document.documentElement.dataset.theme = window.THEME;
const answers = window.ANSWERS;
window.posted = [];
window.fetch = async (input, init) => {
  if (window.DOWN) throw new TypeError("Failed to fetch");
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const get = (init?.method ?? "GET") === "GET";
  if (!get) window.posted.push(url.pathname + " " + init.body);
  const key = url.pathname + url.search;
  const body = answers[key] ?? answers[url.pathname];
  if (body === undefined && get) return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
  return new Response(JSON.stringify(body ?? {}), { headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
startHistory();
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(App)));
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

type Scene = { chat?: Record<string, unknown>; asks?: number; down?: boolean; empty?: boolean; route?: string };
const NAME = "Friday launch checklist";
const LONG = "Friday launch checklist for the Northwind release";
const SCENES = {
  rest: {},
  working: { chat: { activity: "working" } },
  needs: { chat: { activity: "needs-you" }, asks: 1 },
  outside: { chat: { tainted: "After reading: a page on flights.example" } },
  both: { chat: { activity: "needs-you", tainted: "After reading: a page on flights.example" }, asks: 2 },
  away: { down: true },
  new: { route: "/chats/new" },
  long: { chat: { title: LONG, tainted: "After reading: a page on flights.example" }, asks: 2 },
} satisfies Record<string, Scene>;

function answers({ chat, asks = 0, empty = false }: Scene): Record<string, unknown> {
  const base = JSON.parse(readFileSync(join(import.meta.dirname, "phonetaps.fixture.json"), "utf8")) as Record<string, unknown>;
  const now = Date.now();
  const of = (id: string, title: string, ago: number, more: Record<string, unknown> = {}): Record<string, unknown> => ({
    id, userId: "owner", title, channel: "dashboard", createdAt: now - 5 * 86_400_000, updatedAt: now - ago * 60_000, archived: false, brief: null, toolAllow: null, projectSlug: null, role: null, readAt: now, titledBy: "owner", kind: "chat", activity: "idle", unread: false, face: {}, ...more,
  });
  const ask = (i: number): Record<string, unknown> => ({
    id: 40 + i, tool: "exec", riskTier: "risky", reason: "runs a command", status: "pending", userId: null, conversationId: "c1", requestedAt: now, args: JSON.stringify({ command: "./rollback.sh --box spare --release v2.3" }), rule: null, picture: false, why: "Run the rollback test", owner: true, attended: true, guest: null, waits: true, yours: true, reached: false, beyondAuto: false, secret: null, asker: "KOS", label: "Run the rollback test", summary: "./rollback.sh --box spare --release v2.3", expiresAt: now + 30 * 60_000,
  });
  const said = [
    { kind: "message", role: "you", text: "What is still open for Friday?", at: now - 9 * 60_000 },
    { kind: "message", role: "kos", text: "Two things are open:\n\n1. **Release notes**: Ana has the draft\n2. **Rollback test**: not run since `v2.3`\n\nWant me to run the rollback test?", at: now - 8 * 60_000 },
    { kind: "message", role: "you", text: "Yes, run it", at: now - 7 * 60_000 },
    { kind: "message", role: "kos", text: "I left the rollback test alone.", at: now - 6 * 60_000 },
  ];
  return {
    ...base,
    "/api/approvals": Array.from({ length: asks }, (_, i) => ask(i)),
    "/api/conversations": [of("primary:owner", "Main", 2, { kind: "orchestrator" }), of("c1", NAME, 6, chat), of("c2", "Watering schedule", 60, { unread: true }), of("c3", "Reading list", 200), of("c4", "Groceries", 2900)],
    "/api/conversations/c1/messages": { id: "c1", messages: [], events: empty ? [] : said, earlier: 0, ownerAbove: 0, pending: [] },
    "/api/undo/turns": { turns: [] },
    // Eight days ago whatever the day: the fixture's own dates are fixed.
    "/api/projects": (base["/api/projects"] as Record<string, unknown>[]).map((p) => ({ ...p, lastTouchedAt: now - 8 * 86_400_000 })),
  };
}

describe.skipIf(!CHROME)("a chat's header on the dashboard, in a real Chrome", () => {
  let host: Server;
  let chrome: TestChrome;
  let base = "";
  let ws: WebSocket;
  let n = 0;
  let session = "";
  let scene: Scene = {};
  let theme = "dark";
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
  /** At least `ms` of the page's own time gone by, and the page at rest after it. */
  const pass = (ms: number): Promise<void> => value(`window.__pass(${ms})`);
  const until = async (expression: string): Promise<void> => {
    for (const end = Date.now() + BOUND_MS; Date.now() < end; await pause(LOOK_MS)) if (await value<boolean>(expression).catch(() => false)) return;
    throw new Error(`never: ${expression} (at ${await value<string>(`location.hash + " " + document.querySelector("#root")?.innerText.slice(0, 300).replace(/\\s+/g, " ")`).catch(() => "")})`);
  };
  const show = async (name: keyof typeof SCENES | Scene, width: number, as = "dark"): Promise<void> => {
    scene = typeof name === "string" ? SCENES[name] : name;
    theme = as;
    const phone = width < 700;
    await raw("Emulation.setDeviceMetricsOverride", { width, height: phone ? 720 : 760, deviceScaleFactor: 2, mobile: phone });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: phone, ...(phone ? { maxTouchPoints: 5 } : {}) });
    await raw("Emulation.setEmulatedMedia", { features: phone ? [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] : [] });
    await raw("Page.navigate", { url: `${base}/?n=${n}#${scene.route ?? "/chats/c1"}` });
    await until(`!!document.querySelector("${phone ? ".chat-head" : ".chats-view-head"}")${scene.route || scene.empty ? "" : ` && document.querySelectorAll(".chats-thread .bubble").length > 3`}`);
    if (scene.down) {
      await value(`(window.DOWN = true)`);
      // Two of the dashboard's own polls that do not reach KOS: one is a blip.
      for (let polls = 0; polls < 2; polls++) await pass(5_000);
      await until(`!!document.querySelector(".host-banner--away")`);
    }
    await pass(600);
  };
  const shoot = async (name: string): Promise<void> => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    writeFileSync(join(SHOTS, `${name}.png`), Buffer.from((await raw("Page.captureScreenshot", { format: "png" }))["data"] as string, "base64"));
  };
  /** A finger held or tapped on the middle of what the selector finds. */
  const press = async (selector: string, ms = 40): Promise<void> => {
    const at = await value<{ x: number; y: number }>(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    await pause(ms);
    await raw("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await pass(600);
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: import.meta.dirname, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", jsx: "automatic", loader: { ".css": "text", ".svg": "text", ".woff2": "empty", ".woff": "empty", ".ttf": "empty" }, define: { "process.env.NODE_ENV": '"production"' }, plugins: [rawText] })).outputFiles[0]!.text;
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script>window.THEME = "${theme}"; window.ANSWERS = ${JSON.stringify(answers(scene))};</script></head><body><div id="root" data-phone=""></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-chathead-chrome-", args: ["--window-size=1300,900", "--hide-scrollbars", ...FREE_FRAMES] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Page.enable");
    await raw("Page.addScriptToEvaluateOnNewDocument", { source: pageTime() });
    await raw("Emulation.setFocusEmulationEnabled", { enabled: true });
  }, 90_000);

  afterAll(async () => {
    ws?.close();
    host?.close();
    await chrome?.close();
  });

  const EXPECTED: Record<keyof typeof SCENES, { line: string; name: string; marks: string | null }> = {
    rest: { line: "KOS", name: NAME, marks: null },
    working: { line: "KOS", name: NAME, marks: null },
    needs: { line: "KOS1", name: NAME, marks: "1 waiting on you" },
    outside: { line: "KOS", name: NAME, marks: "Read outside text" },
    both: { line: "KOS2", name: NAME, marks: "2 waiting on you, Read outside text" },
    away: { line: "Can't reach KOS", name: NAME, marks: null },
    new: { line: "KOS", name: "New chat", marks: null },
    long: { line: "KOS2", name: LONG, marks: "2 waiting on you, Read outside text" },
  };

  for (const width of [380, 320])
    it(`says each state at ${width}, whole, each press a finger's`, async () => {
      for (const name of Object.keys(SCENES) as (keyof typeof SCENES)[]) {
        await show(name, width);
        const got = await value<{ line: string; name: string; marks: string | null; height: number; over: number; cut: boolean; nameCut: boolean; small: string[]; lost: string[]; pill: number }>(`(() => {
          const head = document.querySelector(".chat-head"), q = (s) => head.querySelector(s);
          const cut = (e) => e.scrollWidth > e.clientWidth + 1;
          const presses = [...head.querySelectorAll("button:not(:disabled)")].filter((b) => getComputedStyle(b).opacity !== "0" && b.getBoundingClientRect().width > 8);
          const box = (b) => { const r = b.getBoundingClientRect(), a = b.classList.contains("chat-head-marks") ? getComputedStyle(b, "::after") : null; return a ? { w: parseFloat(a.width), h: parseFloat(a.height) } : { w: r.width, h: r.height }; };
          const name = q(".chat-head-name > span").getBoundingClientRect();
          const under = document.elementFromPoint(name.left + Math.min(20, name.width / 2), name.top + name.height / 2);
          return {
            line: q(".chat-head-line").textContent, name: q(".chat-head-name").textContent, marks: q(".chat-head-marks")?.getAttribute("aria-label") ?? null,
            height: head.getBoundingClientRect().height, over: document.documentElement.scrollWidth - innerWidth, cut: cut(q(".chat-head-kos")), nameCut: cut(q(".chat-head-name > span")),
            small: presses.filter((b) => box(b).w < 44 || box(b).h < 44).map((b) => b.getAttribute("aria-label") + " " + JSON.stringify(box(b))),
            lost: q(".chat-head-open") && under !== q(".chat-head-open") ? [under?.className ?? "nothing"] : [],
            pill: document.querySelector(".host-banner--away")?.getBoundingClientRect().width ?? 0,
          };
        })()`);
        expect(got, `${name} at ${width}`).toMatchObject({ ...EXPECTED[name], height: 56, over: 0, cut: false, small: [], lost: [] });
        if (name !== "long") expect(got.nameCut, `${name} at ${width}, its name`).toBe(false);
        expect(got.pill).toBeLessThanOrEqual(1);
        for (const as of SHOTS ? ["dark", "light"] : []) {
          if (as !== "dark") await show(name, width, as);
          await shoot(`dash-${width}-${name}-${as}`);
        }
      }
    }, 120_000);

  it("opens the marks' menu, the held name's verbs and the chats from the foot", async () => {
    for (const as of ["dark", "light"]) {
      await show("both", 380, as);
      await press(".chat-head-marks");
      expect(await value<string[]>(`[...document.querySelectorAll(".kos-menu-about p, .kos-menu-row")].map((e) => e.textContent + " " + (e.matches("button") ? Math.round(e.getBoundingClientRect().height) : ""))`)).toEqual(["Read outside text ", "Trust this chat again 44", "2 waiting on you 44"]);
      await shoot(`dash-380-card-${as}`);
      await show("outside", 380, as);
      await press(".chat-head-open", 700);
      expect(await value<string[]>(`[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((b) => b.textContent.trim())`)).toEqual(["Rename", "Artifacts", "Configure…", "Duplicate", "Hand off…", "Archive", "Delete"]);
      expect(await value<string>(`document.querySelector(".kos-menu-facts").textContent`)).toMatch(/Started.*Last active/);
      await shoot(`dash-380-held-${as}`);
      await show("rest", 380, as);
      await press(".chat-head-open");
      expect(await value<number>(`document.querySelectorAll(".chats-sheet .list-row").length`)).toBeGreaterThan(3);
      await shoot(`dash-380-chats-${as}`);
      await show("rest", 320, as);
      await press(".chat-head-open");
      await shoot(`dash-320-chats-${as}`);
    }
  }, 120_000);

  it("shows an empty chat as the face and the things to ask, each a finger's, and out of reach the face asleep, why said in the header alone", async () => {
    const look = CHAT_EMPTY_LOOK;
    const read = `(() => {
      const chat = document.querySelector(".chat-empty"), asks = [...chat.querySelectorAll(".chat-empty-ask")], face = chat.querySelector(".blob").getBoundingClientRect();
      const press = (b) => parseFloat(getComputedStyle(b, "::after").height);
      const hits = (b) => { const r = b.getBoundingClientRect(), x = r.left + r.width / 2; return [r.top - 5, r.bottom + 5].every((y) => document.elementFromPoint(x, y) === b); };
      return { words: [...chat.querySelectorAll(".chat-empty-line, .chat-empty-ask")].map((e) => e.textContent), sizes: asks.map((b) => [b.getBoundingClientRect().height, parseFloat(getComputedStyle(b).fontSize), press(b), hits(b)]), face: Math.round(face.width), asleep: !!chat.querySelector(".blob--asleep"), over: document.documentElement.scrollWidth - innerWidth, tops: new Set(asks.map((b) => b.getBoundingClientRect().top)).size };
    })()`;
    for (const width of [1280, 380, 320])
      for (const as of SHOTS ? ["dark", "light"] : ["dark"])
        for (const [name, route] of [["empty", undefined], ["landing", "/chats/new"]] as const) {
          const at: Scene = { empty: true, chat: { title: "New chat" }, ...(route ? { route } : {}) };
          await show(at, width, as);
          const type = width < 700 ? look.ask.finger : look.ask.size;
          expect(await value(read), `${name} at ${width}`).toEqual({ words: [...CHAT_ASKS.dashboard], sizes: CHAT_ASKS.dashboard.map(() => [look.ask.height, type, look.ask.tap, true]), face: look.face, asleep: false, over: 0, tops: width < 700 ? 3 : 1 });
          if (route && width >= 700) {
            // Start keeps the field's right edge, on the choices' line or under it; and no chat is open, so none is drawn so.
            expect(await value(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return Math.round(r(".chats-welcome-field").right - r(".chats-welcome-actions > .btn").right); })()`), `Start at ${width}`).toBe(9);
          }
          if (route) expect(await value(`document.querySelectorAll(":is(.chats-item.is-active, .chats-list .list-row.is-open)").length`)).toBe(0);
          await shoot(`dash-${width}-${name}-${as}`);
          await show({ ...at, down: true }, width, as);
          expect(await value(read), `${name} at ${width}, out of reach`).toMatchObject({ words: [], sizes: [], face: look.face, asleep: true, over: 0 });
          expect(await value(`[document.querySelector(${width < 700 ? '".chat-head"' : '".chats-view-head"'}).innerText.includes("Can't reach KOS"), ...((box) => [box.placeholder, document.getElementById(box.getAttribute("aria-describedby")).textContent])(document.querySelector(".chats-view textarea, .chats-composer textarea"))]`)).toEqual([true, route && width >= 700 ? "Start a chat…" : "Message KOS", "Can't reach KOS"]);
          await shoot(`dash-${width}-${name}-away-${as}`);
        }
    // In a narrow pane they wrap in it, whole: the smallest desk, and one a little wider, the list as it is and as wide as it goes.
    for (const width of [861, 1000])
      for (const rail of [240, 420])
        for (const as of SHOTS ? ["dark", "light"] : ["dark"]) {
          await value(`(localStorage.setItem("kos.chats.rail", "${rail}"), true)`);
          await show({ route: "/chats/new" }, width, as);
          expect(await value(`(() => {
            const pane = document.querySelector(".chats-placeholder").getBoundingClientRect(), asks = [...document.querySelectorAll(".chat-empty-ask")];
            const list = document.querySelector(".chats-list").getBoundingClientRect().width;
            return [Math.round(list), asks.length, asks.every((b) => { const r = b.getBoundingClientRect(), words = document.createRange(); words.selectNodeContents(b); const w = words.getBoundingClientRect(); return r.left >= pane.left && r.right <= pane.right && w.left > r.left && w.right < r.right; }), pane.right <= innerWidth];
          })()`), `${width}, the list ${rail}`).toEqual([rail, 3, true, true]);
          await shoot(`dash-${width}-landing-rail${rail}-${as}`);
        }
    await value(`(localStorage.removeItem("kos.chats.rail"), true)`);
    // Pressed, it is the owner's own words, and the empty chat makes room for them.
    await show({ empty: true }, 380);
    await press(".chat-empty-ask");
    expect(await value(`window.posted.filter((p) => p.includes(${JSON.stringify(CHAT_ASKS.dashboard[0])})).length`)).toBe(1);
  }, 180_000);

  it("draws a chat's row as its name and its age, at the contract's sizes, edge to edge on a phone", async () => {
    const rowsAs = (row: string, name: string, when: string): string => `[...document.querySelectorAll("${row}")].map((r) => [r.querySelector("${when}").textContent, r.getBoundingClientRect().height, parseFloat(getComputedStyle(r.querySelector("${name}")).fontSize), parseFloat(getComputedStyle(r.querySelector("${when}")).fontSize)])`;
    const desk = rowsAs(".chats-list .chats-flat .chats-item", ".chats-item-title", ".chats-item-when");
    // A phone's are the kit's own rows, those a long press holds the menu of.
    const phone = rowsAs(".chats-sheet .list-row[data-row-hold]", ".list-row-title", ".list-row-time");
    const ages = ["6m", "1h", "3h", "2d"];
    // One list there: KOS over the chats, the project at its own chat's time.
    const all = ["2m", ...ages, "1w"];
    await show("rest", 1280);
    expect(await value(desk)).toEqual(ages.map((a) => [a, CHAT_ROW_LOOK.side.height, CHAT_ROW_LOOK.side.name, CHAT_ROW_LOOK.age.size]));
    for (const width of [380, 320])
      for (const as of SHOTS ? ["dark", "light"] : ["dark"]) {
        await show({ route: "/chats" }, width, as);
        await shoot(`dash-${width}-list-${as}`);
        await show("rest", width, as);
        await press(".chat-head-open");
        expect(await value(phone)).toEqual(all.map((a) => [a, CHAT_ROW_LOOK.finger.height, CHAT_ROW_LOOK.finger.name, CHAT_ROW_LOOK.age.finger]));
        // The page's own rows: one hairline between two, drawn from the words, and no box round them.
        expect(await value(`[...document.querySelectorAll(".chats-sheet .list-row[data-row-hold]")].map((r) => getComputedStyle(r).borderTopWidth + " " + /gradient/.test(getComputedStyle(r).backgroundImage))`)).toEqual(all.map((_, i) => `0px ${i > 0}`));
        expect(await value(`getComputedStyle(document.querySelector(".chats-sheet .list-rows")).borderLeftWidth`)).toBe("0px");
      }
  }, 120_000);

  it("says KOS cannot be reached wherever it is so: the sidebar folded to its rail, and typing on a phone on its side", async () => {
    await show("away", 1280);
    await value(`(document.documentElement.dataset.sidebar = "rail", true)`);
    await pass(400);
    // In the bar, beside the name and never over it; the pill is heard alone.
    expect(await value(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return [document.querySelector(".chats-view-head .status-chip").textContent, r(".chats-view-head h1").right <= r(".chats-view-head .status-chip").left, r(".host-banner--away").width]; })()`)).toEqual(["Can't reach KOS", true, 1]);
    await shoot("dash-1280-rail-dark");
    await value(`(delete document.documentElement.dataset.sidebar, true)`);
    for (const [name, drawn] of [["away", true], ["rest", false]] as const) {
      await show(name, 380);
      await raw("Emulation.setDeviceMetricsOverride", { width: 720, height: 360, deviceScaleFactor: 2, mobile: true, screenOrientation: { type: "landscapePrimary", angle: 90 } });
      await value(`(document.querySelector(".chats-composer textarea").focus(), true)`);
      await pass(300);
      expect(await value(`document.querySelector(".chat-head").getBoundingClientRect().height > 0`), name).toBe(drawn);
    }
  }, 60_000);

  it("keeps a desk's bar, with a chip only for what wants the owner, one never hiding the other, and the facts under the ⋯", async () => {
    const chips: Partial<Record<keyof typeof SCENES, string>> = { needs: "Needs you", away: "Can't reach KOS", both: "Needs you, Read outside text", outside: "Read outside text", long: "Needs you, Read outside text" };
    for (const name of Object.keys(SCENES) as (keyof typeof SCENES)[]) {
      for (const as of SHOTS ? ["dark", "light"] : ["dark"]) {
        await show(name, 1280, as);
        const got = await value<{ title: string; chip: string; pill: number }>(`({ title: document.querySelector(".chats-view-head h1").textContent, chip: [...document.querySelectorAll(".chats-view-head .status-chip")].map((c) => c.textContent).join(", "), pill: document.querySelector(".host-banner--away")?.getBoundingClientRect().width ?? 0 })`);
        expect(got.title).toContain(EXPECTED[name].name);
        expect(got.chip, name).toBe(chips[name] ?? "");
        expect(got.pill).toBeLessThanOrEqual(1);
        await shoot(`dash-1280-${name}-${as}`);
      }
    }
    // Trust, beside an ask that waits.
    await show("both", 1280);
    await value(`(document.querySelector(".chats-view-head button.status-chip--warn").click(), true)`);
    await until(`document.querySelector(".details-card")?.innerText.includes("Trust this chat again")`);
    await pass(400);
    await shoot("dash-1280-trust-dark");
    await show("rest", 1280);
    await value(`(document.querySelector(".page-bar-more").click(), true)`);
    await until(`!!document.querySelector(".kos-menu-facts")`);
    await pass(400);
    await shoot("dash-1280-menu-dark");
  }, 120_000);
});
