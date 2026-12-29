import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { Plugin } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * How the dashboard feels while it loads, in a real Chrome on a slow link:
 * the whole app as main.tsx draws it, every read answered LATENCY late (a
 * host a VPN away), or not at all while `window.HOLD` matches its path.
 * Every frame the page draws is sampled from inside it.
 *
 * For the Overview and for opening a chat, on a desk and on a phone:
 * - a press is answered at once (the pressed look, or the choice itself),
 *   whatever the reads are doing: bounded loosely in time (ACK_MS), since a
 *   shared CI machine draws a frame late, and exactly by what must never be
 *   seen (the rules below);
 * - the pane is never blank: at every frame it holds what was read or a
 *   placeholder in its shape, and a placeholder still waited on is drawn;
 * - what is docked round the content does not move by more than a few
 *   pixels as the data lands;
 * - a second visit draws what the first read, before any read answers.
 *
 * Nothing here leans on hover: a press is a finger's or a button's down and
 * up, and every place is read from the page. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 20_000;
/** How late each read answers. */
const LATENCY = 400;
/** A press is answered, and its page's frame drawn, within this. Far under a round trip of held reads (they never answer), far over a slow machine's frame. */
const ACK_MS = 300;
/** What may move as data lands. */
const SHIFT_PX = 4;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Two chats with enough said in them to fill a pane, beside the fixture's own. */
const CHATS = `(() => {
  const now = Date.now();
  const chat = (id, title, n) => ({ id, userId: "owner", title, channel: null, createdAt: now - 9e6, updatedAt: now - n * 6e4, archived: false, brief: null, toolAllow: null, projectSlug: null, role: null, readAt: now, titledBy: null, kind: "chat", activity: "idle", unread: false });
  const said = (title) => Array.from({ length: 30 }, (_, i) => ({ kind: "message", role: i % 2 ? "kos" : "you", text: title + " line " + i + ". " + "Words enough to wrap onto a second line on a phone. ".repeat(1 + (i % 3)), at: now - (60 - i) * 6e4 }));
  window.EXTRA = { "loadfeel:alpha": "Alpha notes", "loadfeel:beta": "Beta notes" };
  window.PATCH = {
    "/api/conversations": (list) => [...Object.entries(window.EXTRA).map(([id, title], i) => chat(id, title, i + 1)), ...list],
  };
  for (const [id, title] of Object.entries(window.EXTRA)) {
    window.PATCH["/api/conversations/" + encodeURIComponent(id) + "/messages"] = () => ({ id, messages: [], events: said(title), earlier: 0, ownerAbove: 0, pending: [] });
    window.PATCH["/api/context"] = (c) => c;
  }
})();`;

/** The dashboard as main.tsx draws it, its reads late or held. */
const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax } from "motion/react";
import { App } from "./App.js";
import kitCss from "@kos/kit/kit.css";
import barsCss from "@kos/kit/scrollbars.css";
import appCss from "./styles.css";
import touchCss from "./touch.css";
const style = document.createElement("style");
style.textContent = kitCss + barsCss + appCss + touchCss;
document.head.append(style);
try { localStorage.setItem("kos.theme", "light"); } catch {}
document.documentElement.dataset.theme = "light";
const answers = window.ANSWERS;
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
window.HOLD = null;
window.READS = 0;
window.fetch = async (input) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  await new Promise((r) => setTimeout(r, ${LATENCY}));
  while (window.HOLD && new RegExp(window.HOLD).test(url.pathname)) await new Promise((r) => setTimeout(r, 30));
  window.READS++;
  const key = url.pathname + url.search;
  let body = key in answers ? answers[key] : url.pathname in byPath ? byPath[url.pathname] : {};
  if (window.PATCH[url.pathname]) body = window.PATCH[url.pathname](body);
  if (url.pathname === "/api/status") body = { ...body, drawn: "light" };
  if (url.pathname === "/api/settings/theme") body = { theme: "light" };
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(App)));
`;

/**
 * The sampler: from `lfWatch` on, each frame notes whether the pane holds
 * content or a placeholder (and how solid the placeholder is drawn), and
 * where the tracked boxes are. Times are from the press's release. `ack` is
 * the first frame the pressed thing shows it (pressed, or chosen): from the
 * press's start while it is held, as a mouse's shows, and from its release
 * for a finger's tap, which Chrome shows pressed only once it knows the
 * touch was a tap and not the start of a scroll.
 */
const PAGE = `
window.boxOf = (sel) => { const e = [...document.querySelectorAll(sel)].filter((x) => x.getBoundingClientRect().height > 0).at(-1); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
window.centreOf = (sel) => { const b = window.boxOf(sel); return b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : null; };
window.lfWatch = (spec) => {
  const s = (window.lf = { down: null, up: spec.press ? null : performance.now(), ack: null, samples: [] });
  const has = (sel) => [...document.querySelectorAll(sel)].some((x) => x.getBoundingClientRect().height > 0);
  if (spec.press) {
    addEventListener("pointerdown", () => (s.down ??= performance.now()), { capture: true, once: true });
    addEventListener("click", () => (s.up ??= performance.now()), { capture: true, once: true });
  }
  const tick = () => {
    if (window.lf !== s) return;
    const now = performance.now();
    if (spec.press && s.down !== null && s.ack === null) {
      const el = [...document.querySelectorAll(spec.press)].filter((x) => x.getBoundingClientRect().height > 0).at(-1);
      if (el && (el.matches(":active") || el.getAttribute("aria-current") === "page")) s.ack = now - (s.up ?? s.down);
    }
    if (s.up !== null) {
      const mark = [...document.querySelectorAll(spec.placeholder)].find((x) => x.getBoundingClientRect().height > 0);
      const bar = mark ? mark.querySelector(".skeleton") ?? mark : null;
      s.samples.push({ t: now - s.up, frame: has(spec.frame), content: has(spec.content), placeholder: Boolean(mark), solid: bar ? Number(getComputedStyle(bar).opacity) : 0, empty: has(".empty-state"), boxes: spec.track.map(window.boxOf), reads: window.READS });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
`;

/** A stylesheet or SVG imported `?raw` is its text, as Vite gives it. */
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

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Sample {
  t: number;
  frame: boolean;
  content: boolean;
  placeholder: boolean;
  solid: number;
  empty: boolean;
  boxes: (Box | null)[];
  reads: number;
}

interface Watched {
  ack: number | null;
  samples: Sample[];
}

/** What a page is, to the sampler: its frame, its content, its placeholder, and what must not move as the content lands. */
interface Pane {
  frame: string;
  content: string;
  placeholder: string;
  track: string[];
}

const OVERVIEW: Pane = { frame: ".home-grid", content: ".home-grid:not(.home-grid--loading) .home-cell .panel", placeholder: ".home-grid--loading", track: [".home-grid", ".home-grid > .home-cell:first-child"] };
/** A chat's head: a desk's page bar, a phone's own header. */
const HEAD = ":is(.chats-view-head, .chat-head)";
const chatPane = (title: string): Pane => ({
  frame: `${HEAD}[data-lf="${title}"]`,
  content: `${HEAD}[data-lf="${title}"] ~ * .bubble, .chats-view:has(${HEAD}[data-lf="${title}"]) .bubble`,
  placeholder: ".transcript-loading",
  track: [HEAD, ".chats-composer"],
});

const SIZES = [
  { name: "a desk", width: 1280, height: 800 },
  { name: "a phone", width: 390, height: 844 },
] as const;

describe.skipIf(!CHROME)("how the dashboard feels while it loads, in a real Chrome", () => {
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
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(expression).catch(() => false)); await pause(30)) if (Date.now() >= end) throw new Error(`${what} did not happen`);
  };
  const shown = (sel: string): string => `[...document.querySelectorAll(${JSON.stringify(sel)})].some((x) => x.getBoundingClientRect().height > 0)`;
  const size = async (s: { width: number; height: number }): Promise<void> => {
    const phone = s.width < 700;
    await raw("Emulation.setDeviceMetricsOverride", { width: s.width, height: s.height, deviceScaleFactor: 1, mobile: phone });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: phone, ...(phone ? { maxTouchPoints: 5 } : {}) });
    await raw("Emulation.setEmulatedMedia", { features: phone ? [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] : [] });
  };
  /** The app, opened anew at a route: nothing kept from a visit before. */
  const open = async (route: string): Promise<void> => {
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#${route}` });
    await until(`typeof window.lfWatch === "function" && !!document.querySelector("#root > *")`, "the app drawn");
  };
  /** A press where the thing is: a finger's on a phone, a button's on a desk, held as long as a quick tap is. */
  const press = async (sel: string, phone: boolean): Promise<void> => {
    await until(shown(sel), `${sel} shown`);
    const at = await value<{ x: number; y: number }>(`centreOf(${JSON.stringify(sel)})`);
    if (phone) {
      await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
      await pause(50);
      await raw("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      await raw("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", clickCount: 1 });
      await pause(50);
      await raw("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", clickCount: 1 });
    }
  };
  const watch = (pane: Pane, pressed?: string): Promise<void> => value(`void window.lfWatch(${JSON.stringify({ ...pane, press: pressed ?? null })})`);
  const watched = (): Promise<Watched> => value<Watched>(`({ ack: window.lf.ack, samples: window.lf.samples })`);
  /** Each chat's head says whose it is, for the sampler: the head of the chat before is not this one's frame. */
  const nameHeads = (): Promise<void> =>
    value(`void new MutationObserver(() => { for (const head of document.querySelectorAll(${JSON.stringify(HEAD)})) { const t = Object.values(window.EXTRA).find((title) => head.textContent.includes(title)) ?? ""; if (head.dataset.lf !== t) head.dataset.lf = t; } }).observe(document.body, { subtree: true, childList: true, characterData: true })`);

  /** The rules every load keeps, read off its frames. */
  const expectSteady = (got: Watched, what: string): void => {
    const from = got.samples.findIndex((s) => s.frame);
    expect(from, `${what}: its frame drawn`).toBeGreaterThanOrEqual(0);
    expect(got.samples[from]!.t, `${what}: its frame within ${ACK_MS} ms`).toBeLessThanOrEqual(ACK_MS);
    const frames = got.samples.slice(from);
    // Never blank, and never an empty page before the first answer.
    expect(frames.filter((s) => !s.content && !s.placeholder).map((s) => Math.round(s.t)), `${what}: frames with neither content nor a placeholder`).toEqual([]);
    expect(frames.filter((s) => !s.content && s.empty).length, `${what}: an empty page before its answer`).toBe(0);
    // A placeholder still waited on past its delay is drawn, not only there.
    const waited = frames.filter((s) => !s.content && s.t > 400);
    expect(waited.every((s) => s.solid > 0.5), `${what}: the placeholder drawn while waited on`).toBe(true);
    // What is docked round the content stays where the placeholder had it.
    // Read on the last frame before the content, once a phone's page has slid in.
    const before = frames.filter((s) => !s.content && s.boxes.every(Boolean)).at(-1);
    const after = frames.filter((s) => s.content).at(-1);
    expect(after, `${what}: its content drawn`).toBeTruthy();
    if (before && after) {
      before.boxes.forEach((b, i) => {
        const a = after.boxes[i]!;
        expect(Math.abs(a.x - b!.x), `${what}: box ${i} moved across`).toBeLessThanOrEqual(SHIFT_PX);
        expect(Math.abs(a.y - b!.y), `${what}: box ${i} moved down`).toBeLessThanOrEqual(SHIFT_PX);
        expect(Math.abs(a.w - b!.w), `${what}: box ${i} changed width`).toBeLessThanOrEqual(SHIFT_PX);
      });
    }
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", jsx: "automatic", loader: { ".css": "text", ".svg": "text", ".woff2": "empty", ".woff": "empty", ".ttf": "empty" }, define: { "process.env.NODE_ENV": '"production"' }, plugins: [rawText] })).outputFiles[0]!.text;
    const answers = readFileSync(join(here, "phonetaps.fixture.json"), "utf8");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script>window.ANSWERS = ${answers};${CHATS}${PAGE}</script></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-loadfeel-chrome-", args: ["--window-size=1280,900", "--hide-scrollbars"] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Page.enable");
    await raw("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
  }, 90_000);

  afterAll(async () => {
    ws?.close();
    host?.close();
    await chrome?.close();
  });

  for (const at of SIZES) {
    const phone = at.width < 700;
    /** The Overview's link: the sidebar's brand, behind the menu on a phone. */
    const toOverview = async (): Promise<string> => {
      const link = '.side a[href="#/home"]';
      if (phone) {
        await press(".phonebar-menu", true);
        // The menu slid in: its link is inside the window, and still.
        await until(`(() => { const at = centreOf(${JSON.stringify(link)}); return !!at && at.x > 0 && at.x < innerWidth; })()`, "the menu open");
        await pause(500);
      }
      return link;
    };

    it(`the Overview on ${at.name}: a placeholder in its shape, nothing moved as it lands, and at once on a second visit`, async () => {
      await size(at);
      await open("/home");
      await watch(OVERVIEW);
      await until(shown(OVERVIEW.content), "the Overview read");
      await pause(200);
      const first = await watched();
      expectSteady(first, "the Overview, first read");
      // The first read was waited on: the placeholder was what showed.
      expect(first.samples.some((s) => s.placeholder && !s.content)).toBe(true);

      // Away, and back with every read held: what was read is drawn before any answer.
      await value(`void (location.hash = "#/usage")`);
      await until(`!${shown(".home-grid")}`, "the Overview left");
      await pause(LATENCY + 300);
      await value(`void (window.HOLD = ".")`);
      const link = await toOverview();
      await watch(OVERVIEW, link);
      await press(link, phone);
      await until(shown(OVERVIEW.content), "the Overview back");
      await pause(300);
      const again = await watched();
      expect(again.ack, "the press answered").not.toBeNull();
      expect(again.ack!, "the press answered in time").toBeLessThanOrEqual(ACK_MS);
      const drawn = again.samples.find((s) => s.frame)!;
      expect(drawn.content, "content on the first frame of the second visit").toBe(true);
      expect(drawn.t).toBeLessThanOrEqual(ACK_MS);
      expect(again.samples.some((s) => s.frame && !s.content), "no placeholder on a second visit").toBe(false);
      expect(again.samples.at(-1)!.reads, "drawn before any read answered").toBe(again.samples[0]!.reads);
      await value(`void (window.HOLD = null)`);
    }, 60_000);

    it(`opening a chat on ${at.name}: answered at once, a transcript's placeholder while it is read, and at once the second time`, async () => {
      await size(at);
      await open("/chats");
      await nameHeads();
      const row = (id: string): string => `.chats-list :is(a.chats-item, a.list-row-main)[href$="${encodeURIComponent(id)}"]`;
      await until(shown(row("loadfeel:alpha")), "the chats listed");
      await pause(LATENCY + 400);

      // The first opening, its read a round trip away.
      const alpha = chatPane("Alpha notes");
      await watch(alpha, row("loadfeel:alpha"));
      await press(row("loadfeel:alpha"), phone);
      await until(shown(alpha.content), "the chat read");
      await pause(300);
      const first = await watched();
      expect(first.ack, "the press answered").not.toBeNull();
      expect(first.ack!, "the press answered in time").toBeLessThanOrEqual(ACK_MS);
      expectSteady(first, "a chat, first opened");
      expect(first.samples.some((s) => s.placeholder && !s.content && s.solid > 0.5), "the transcript's placeholder showed").toBe(true);

      // Another chat, then back to the first with every read held.
      if (phone) {
        await value(`void history.back()`);
        await until(shown(row("loadfeel:beta")), "the list back");
        await pause(500);
      }
      const beta = chatPane("Beta notes");
      await watch(beta, row("loadfeel:beta"));
      await press(row("loadfeel:beta"), phone);
      await until(shown(beta.content), "the other chat read");
      await pause(LATENCY + 300);
      expectSteady(await watched(), "a chat, switched to");
      if (phone) {
        await value(`void history.back()`);
        await until(shown(row("loadfeel:alpha")), "the list back");
        await pause(500);
      }
      await value(`void (window.HOLD = ".")`);
      await watch(alpha, row("loadfeel:alpha"));
      await press(row("loadfeel:alpha"), phone);
      await until(shown(alpha.content), "the chat back");
      await pause(300);
      const again = await watched();
      expect(again.ack!, "the press answered in time").toBeLessThanOrEqual(ACK_MS);
      const drawn = again.samples.findIndex((s) => s.frame);
      expect(again.samples[drawn]!.t, "its frame at once").toBeLessThanOrEqual(ACK_MS);
      expect(again.samples.slice(drawn).filter((s) => !s.content && s.solid > 0).length, "no placeholder drawn on a second visit").toBe(0);
      expect(again.samples.find((s) => s.frame && s.content)!.t, "what was read, at once").toBeLessThanOrEqual(ACK_MS);
      expect(again.samples.at(-1)!.reads, "drawn before any read answered").toBe(again.samples[0]!.reads);
      await value(`void (window.HOLD = null)`);
    }, 60_000);
  }
});
