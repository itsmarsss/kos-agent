import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { Plugin } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * The message box where the owner uses it: the dashboard's own page in a
 * real Chrome, with made-up answers and a recognizer played in the page. Real
 * keys, a real mouse and a finger: where the focus is after each control,
 * what the field says at each width, what is drawn on the way from one line
 * to two, where the menus stand, and the thread behind it. Skipped without
 * Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 20_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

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
document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") ?? "light";
const answers = window.ANSWERS;
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
window.posted = [];
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const key = url.pathname + url.search;
  if (init?.method === "POST") window.posted.push([url.pathname, JSON.parse(init.body ?? "{}")]);
  while (window.HOLD && url.pathname === window.HOLD) await new Promise((r) => setTimeout(r, 30));
  // A chat of its own, whose replies come: it is working for as long as they take.
  if (window.CHAT && url.pathname === "/api/message") {
    const { events, chat } = window.CHAT;
    const said = (role, text) => (events.push({ kind: "message", role, text, at: Date.now() }), (chat.updatedAt = Date.now()));
    said("you", JSON.parse(init.body).text);
    chat.activity = "working";
    await new Promise((r) => setTimeout(r, 600));
    said("kos", "The first outline opens with the question and then answers it, so a reader knows where they are going. ".repeat(2));
    chat.activity = "idle";
  }
  const body = key in answers ? answers[key] : url.pathname === "/api/message" ? { reply: "Yes." } : url.pathname === "/api/conversations/stop" ? { stopping: true } : byPath[url.pathname];
  if (body === undefined && (init?.method ?? "GET") === "GET") return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
  return new Response(JSON.stringify(body ?? {}), { headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
// A recognizer and a microphone played here: the test says what it hears.
window.speech = [];
window.webkitSpeechRecognition = class { constructor() { window.speech.push(this); } start() {} stop() { this.onend?.(); } abort() {} };
window.hears = (words) => window.speech.at(-1).onresult({ results: [[{ transcript: words }]] });
navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [] });
const query = navigator.permissions.query.bind(navigator.permissions);
navigator.permissions.query = (d) => (d.name === "microphone" ? Promise.resolve({ state: "granted" }) : query(d));
if (!new URLSearchParams(location.search).has("asks")) localStorage.setItem("kos.voice.leaves", "yes");
else localStorage.removeItem("kos.voice.leaves");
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

const HOUR = 3_600_000;
const { speech } = (JSON.parse(readFileSync(join(import.meta.dirname, "../../shared/fixtures/composer.json"), "utf8")) as { bars: { speech: { sizes: number[]; loud: Record<string, number> } } }).bars;

/** Phonetaps' answers with one long chat, in Auto for as long as asked. */
function answers(auto: string | null): Record<string, unknown> {
  const base = JSON.parse(readFileSync(join(import.meta.dirname, "phonetaps.fixture.json"), "utf8")) as Record<string, unknown>;
  const chats = base["/api/conversations"] as Array<Record<string, unknown>>;
  const at = Date.now();
  const events = Array.from({ length: 24 }, (_, i) => ({ kind: "message", role: i % 2 ? "kos" : "you", text: i % 2 ? "The two outlines agree on the order and differ in the third part. ".repeat(4) : `Question ${i}`, at: at - (24 - i) * 60_000 }));
  const mode = auto === null ? {} : { mode: { mode: "auto", ...(auto === "task" ? { until: "task" } : auto ? { until: at + Number(auto) * HOUR } : {}) } };
  return {
    ...base,
    "/api/conversations": chats.map((c) => (c["id"] === "primary:owner" ? { ...c, title: "Outlines", ...mode } : c)),
    "/api/conversations/primary%3Aowner/messages?last=200": { id: "primary:owner", messages: [], events, earlier: 0, ownerAbove: 0, pending: [] },
  };
}

const FIELD = "document.querySelector('.chats-composer textarea')";
const MAIN = ".composer-right > .send[data-main]";
const CHIP = ".composer-left > .composer-chip";
const SHELL = "document.querySelector('.composer-shell').getBoundingClientRect()";

describe.skipIf(!CHROME)("the message box in the dashboard's page, in a real Chrome", () => {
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
    for (const end = Date.now() + BOUND_MS; Date.now() < end; await pause(50)) if (await value<boolean>(expression).catch(() => false)) return;
    throw new Error(`never: ${expression} (box: ${await value<string>("document.querySelector('.composer-shell')?.innerText + ' | ' + document.activeElement?.outerHTML.slice(0, 160)").catch(() => "")})`);
  };
  let finger = false;
  const open = async (width: number, { auto, height = 720, text = 100, touch = width <= 640, also = "" }: { auto?: string; height?: number; text?: number; touch?: boolean; also?: string } = {}): Promise<void> => {
    finger = touch;
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: touch });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: touch ? "coarse" : "fine" }, { name: "hover", value: touch ? "none" : "hover" }] });
    await raw("Page.navigate", { url: `${base}/?n=${++n}${auto === undefined ? "" : `&auto=${auto}`}&text=${text}${also}#/chats/primary%3Aowner` });
    await until(`(!!window.CHAT || !!document.querySelector('.chats-thread .turn')) && !!${FIELD} && !!document.querySelector('${MAIN}')`);
    // A control that has just come takes no press for half a second.
    await pause(700);
  };
  /** A press on the middle of what the selector finds, by the mouse or the finger. */
  const press = async (selector: string): Promise<void> => {
    const at = await value<{ x: number; y: number } | null>(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
    if (!at) throw new Error(`nothing to press: ${selector}`);
    if (finger) {
      await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
      await raw("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, ...at, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
  };
  const named = (label: string): string => `.composer-shell button[aria-label="${label}"]`;
  const key = async (k: string, { code = k, vk = 0, meta = false }: { code?: string; vk?: number; meta?: boolean } = {}): Promise<void> => {
    const text = k.length === 1 && !meta ? { text: k } : {};
    await raw("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers: meta ? (process.platform === "darwin" ? 4 : 2) : 0, ...text });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
  };
  const types = async (words: string): Promise<void> => {
    for (const letter of words) await key(letter);
  };
  const focused = (): Promise<string> => value(`document.activeElement === ${FIELD} ? "field" : document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName`);
  const text = (): Promise<string> => value(`${FIELD}.value`);
  const main = (): Promise<string> => value(`document.querySelector('${MAIN}').dataset.main`);
  const hears = (words: string): Promise<unknown> => value(`(hears(${JSON.stringify(words)}), true)`);

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: import.meta.dirname, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", jsx: "automatic", loader: { ".css": "text", ".svg": "text", ".woff2": "empty", ".woff": "empty", ".ttf": "empty" }, define: { "process.env.NODE_ENV": '"production"' }, plugins: [rawText] })).outputFiles[0]!.text;
    host = createServer((req, res) => {
      const at = new URL(req.url ?? "/", "http://box");
      if (at.pathname === "/app.js") return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html style="font-size:${at.searchParams.get("text") ?? "100"}%"><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script>window.ANSWERS = ${JSON.stringify(answers(at.searchParams.get("auto")))};${at.searchParams.has("empty") ? `(() => { const key = "/api/conversations/primary%3Aowner/messages?last=200", events = []; window.ANSWERS[key] = { ...window.ANSWERS[key], events }; window.CHAT = { events, chat: window.ANSWERS["/api/conversations"].find((c) => c.id === "primary:owner") }; })()` : ""}</script></head><body><div id="root" data-phone=""></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-messagebox-chrome-", args: ["--hide-scrollbars"] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Page.enable");
    await raw("Emulation.setFocusEmulationEnabled", { enabled: true });
  }, 90_000);

  afterAll(async () => {
    ws?.close();
    host?.close();
    await chrome?.close();
  });

  it("gives the keyboard back to the field once any control has done its work", async () => {
    await open(1280);
    const after = async (what: string, act: () => Promise<unknown>): Promise<void> => {
      await act();
      await pause(550);
      expect(await focused(), what).toBe("field");
    };
    await press(".chats-composer textarea");
    await types("one");
    await pause(550);
    await after("Send", () => press(MAIN));
    expect(await main()).toBe("mic");
    // Typed on at once, a Space is a space: it starts no microphone.
    await types(" two");
    expect([await text(), await main()]).toEqual([" two", "send"]);
    await value(`(${FIELD}.select(), document.execCommand("delete"), true)`);
    await pause(550);
    await after("the microphone", () => press(MAIN));
    await after("Hands-free", () => press(named("Hands-free")));
    await after("Mute", () => press(MAIN));
    await after("Unmute", () => press(MAIN));
    await after("the cross", () => press(named("Stop listening")));
    await after("the plus, shut", async () => (await press(named("Add")), await pause(250), await key("Escape")));
    await after("the chip, shut", async () => (await press(CHIP), await pause(250), await key("Escape")));
    await after("a mode picked", async () => (await press(CHIP), await pause(250), await press(".box-menu [role=menuitemradio]")));
    await value("(document.activeElement.blur(), true)");
    await after("the keyboard's own press", () => value(`(document.querySelector('${MAIN}').focus(), document.activeElement.click(), true)`));
    await key("Escape");
  }, 60_000);

  it("dictates from an empty box with its keys, keeps the words on Escape, and adds to them by the wave", async () => {
    await open(1280);
    await press(".chats-composer textarea");
    await key("d", { code: "KeyD", vk: 68, meta: true });
    await until("window.speech.length === 1");
    await hears("water the plants");
    await until("document.querySelector('.composer-heard')?.innerText === 'water the plants'");
    await key("Escape");
    expect([await text(), await focused()]).toEqual(["water the plants", "field"]);
    expect(await value("window.posted.some(([path]) => path === '/api/message')")).toBe(false);
    await pause(550);
    await press("#composer-mark");
    await until("!!document.querySelector('.composer-heard')");
    expect(await focused()).toBe("field");
    await hears("in the hall");
    await types("!");
    expect(await text()).toBe("water the plants in the hall !");
    // Hands-free is on no longer than Escape, either.
    await value(`(${FIELD}.select(), document.execCommand("delete"), true)`);
    await pause(550);
    await press(MAIN);
    await until("!!document.querySelector('.composer-heard')");
    await pause(550);
    await press(named("Hands-free"));
    await until(`document.querySelector('${MAIN}').dataset.main === "mute"`);
    await hears("and the ferns");
    await key("Escape");
    expect([await text(), await main()]).toEqual(["and the ferns", "send"]);
  }, 60_000);

  it("draws the voice the browser hears, syllable by syllable, and lets the microphone go with the last words", async () => {
    await open(1280);
    await value(`(() => {
      window.__loud = 0;
      navigator.mediaDevices.getUserMedia = async () => {
        const c = new AudioContext(), tone = new OscillatorNode(c, { frequency: 220 }), gain = new GainNode(c, { gain: 0 }), out = c.createMediaStreamDestination();
        tone.connect(gain).connect(out);
        tone.start();
        // Four and a half syllables a second, as loud at the loudest as the test says.
        const sizes = ${JSON.stringify(speech.sizes)};
        setInterval(() => {
          const at = (performance.now() / 1000) * 4.5;
          gain.gain.value = window.__loud * Math.SQRT2 * sizes[Math.floor(at) % sizes.length] * Math.sin(Math.PI * (at % 1)) ** 1.5;
        }, 10);
        return (window.beside = out.stream);
      };
      return true;
    })()`);
    await press(MAIN);
    await until("window.speech.length === 1");
    await value("(window.speech[0].onaudiostart(), true)");
    await until("!!window.beside");
    for (const [name, loud] of [["silence", 0], ...Object.entries(speech.loud)] as const) {
      await value(`(window.__loud = ${loud}, true)`);
      await pause(3_000);
      const row = await value<number[]>("[...document.querySelectorAll('.listening-bars i')].map((b) => b.getBoundingClientRect().height)");
      const said = `${name}: ${row.map(Math.round).join(" ")}`;
      if (loud) {
        expect(Math.max(...row), said).toBeGreaterThan(12);
        expect(Math.min(...row), said).toBeLessThan(10);
        expect(row.filter((h) => h > 16).length, said).toBeLessThan(12);
      } else expect(Math.max(...row), said).toBeLessThan(3.5);
      const dir = process.env["KOS_SNAPSHOT_DIR"];
      if (!dir) continue;
      mkdirSync(dir, { recursive: true });
      const { data } = (await raw("Page.captureScreenshot", { format: "png" })) as { data: string };
      writeFileSync(join(dir, `dashboard-bars-${name}.png`), Buffer.from(data, "base64"));
    }
    // The browser never says it has ended: its last words are asked for, and the stream beside it is closed there and then.
    await value("(window.speech[0].stop = () => undefined, true)");
    await hears("water the plants");
    await until(`document.querySelector('${MAIN}').dataset.main === "send"`);
    await pause(550);
    await press(MAIN);
    await until("window.beside.getTracks().every((t) => t.readyState === 'ended')");
    await until("window.posted.some(([path]) => path === '/api/message')");
  }, 60_000);

  it("stays muted, and the button the microphone's, over words it heard and through a Stop, until the owner types", async () => {
    await open(1280);
    await value("(window.HOLD = '/api/message', true)");
    await press(".chats-composer textarea");
    await types("compare them");
    await key("Enter", { vk: 13 });
    await until("!!document.querySelector('.send--stop')");
    await pause(550);
    await press(MAIN);
    await until("!!document.querySelector('.composer-heard')");
    await pause(550);
    await press(named("Hands-free"));
    await until(`document.querySelector('${MAIN}').dataset.main === "mute"`);
    await hears("and the legend");
    await pause(550);
    await press(MAIN);
    await until("document.querySelector('.voice-note')?.innerText === 'Not sent: muted.'");
    expect([await text(), await main()]).toEqual(["and the legend", "unmute"]);
    // The words have their own Send, beside a microphone that stays one.
    expect(await value(`[...document.querySelectorAll(".composer-right button")].map((b) => b.getAttribute("aria-label")).join()`)).toBe("Send,Stop,Unmute");
    // One red, the Stop's.
    const colours = await value<string[]>(`[...document.querySelectorAll('.composer-right > :is(.send--stop, [data-main])')].map((b) => getComputedStyle(b).color)`);
    expect(new Set(colours).size).toBe(2);
    expect(await value(`getComputedStyle(document.querySelector('${MAIN}')).color === getComputedStyle(${FIELD}.closest('.hl').querySelector('.hl-mirror')).color`)).toBe(true);
    await press(".send--stop");
    await pause(300);
    expect(await main()).toBe("unmute");
    // Emptied, what was said of the words goes with them.
    await value(`(${FIELD}.select(), document.execCommand("delete"), true)`);
    await until("!document.querySelector('.voice-note')");
    expect(await main()).toBe("unmute");
    await types("a");
    expect(await main()).toBe("send");
  }, 60_000);

  it("on a phone is one line while it is empty and says only what fits, whole, at every width and in Auto", async () => {
    for (const [width, auto, zoom] of [[320, undefined, 100], [320, "task", 100], [320, "8", 100], [320, "", 100], [380, "task", 100], [380, "8", 100], [380, undefined, 100], [380, "8", 150], [320, "8", 200], [320, undefined, 200]] as const) {
      const what = `${width}, Auto ${auto}, ${zoom}%`;
      await open(width, { ...(auto !== undefined ? { auto } : {}), text: zoom });
      const box = await value<{ lines: string; hint: string; wide: number; least: number; room: number; chip: string | null }>(`(() => {
        const own = ${FIELD}, look = getComputedStyle(own), pen = document.createElement("canvas").getContext("2d");
        pen.font = look.font;
        return { lines: document.querySelector(".composer-in").dataset.lines, hint: own.placeholder, wide: pen.measureText(own.placeholder).width, least: pen.measureText("Message").width, room: own.clientWidth - parseFloat(look.paddingLeft) - parseFloat(look.paddingRight), chip: document.querySelector('${CHIP}')?.innerText ?? null };
      })()`);
      expect(box.lines, what).toBe("1");
      expect(["Message KOS", "Message", ""], what).toContain(box.hint);
      expect(box.wide, what).toBeLessThanOrEqual(box.room + 1);
      if (auto === undefined) expect(box.chip, what).toBeNull();
      // The time just set, as it was set, wherever the field keeps a finger's width beside it; the bolt alone past that. What the field says gives way first.
      else expect(box.chip, what).toBe(zoom === 200 ? "" : auto === "8" ? "8h" : auto === "task" ? "this task" : "Auto");
      if (box.least < box.room) expect(box.hint, what).not.toBe("");
      // Nothing beside it but its ends, or a wider phone: room for the word, in any font at the usual size.
      if (zoom === 100 && (auto === undefined || width === 380)) expect(box.hint, what).not.toBe("");
    }
  }, 90_000);

  it("on a phone goes from one line to two and back with the letter, the button and the corners in sight in every frame", async () => {
    await open(380);
    await press(".chats-composer textarea");
    await pause(400);
    /** Every frame of a change, as it was painted: the box's height and corners, the field's place in it, and the button's strength. */
    const frames = (change: string): Promise<{ height: number; radius: number; above: number; below: number; plus: number; button: number; foot: number }[]> =>
      value(`(async () => {
        const seen = [];
        const look = () => { const box = document.querySelector(".composer-shell"), r = box.getBoundingClientRect(), f = ${FIELD}.getBoundingClientRect(), b = document.querySelector('${MAIN}');
          seen.push({ height: r.height, radius: Math.min(parseFloat(getComputedStyle(box).borderTopLeftRadius), r.height / 2), above: f.top - r.top, below: r.bottom - f.top - 30, plus: Number(getComputedStyle(document.querySelector(".composer-plus")).opacity), button: Number(getComputedStyle(b).opacity) * Number(getComputedStyle(b.firstElementChild).opacity), foot: r.bottom }); };
        look();
        ${change};
        for (const end = performance.now() + 420; performance.now() < end;) { await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); look(); }
        return seen;
      })()`);
    for (const [what, change] of [["the first letter", `document.execCommand("insertText", false, "S")`], ["Send", `document.querySelector('${MAIN}').click()`]] as const) {
      const seen = await frames(change);
      const moved = seen.map((f) => f.height);
      expect(new Set(moved.map(Math.round)).size, `${what}: ${moved.map(Math.round).join()}`).toBeGreaterThan(3);
      for (const f of seen) {
        expect(f.above, `${what}: the words' line under the box's top`).toBeGreaterThanOrEqual(0);
        expect(f.below, `${what}: and over its foot`).toBeGreaterThanOrEqual(0);
        expect([f.button, f.plus], `${what}: the button and the plus`).toEqual([1, 1]);
        expect(f.foot, `${what}: the box's foot`).toBeCloseTo(seen[0]!.foot, 0);
        // As round as the line's capsule at most, never an oval on the way.
        expect(f.radius, `${what}: ${f.height} tall`).toBeLessThanOrEqual(25.5);
      }
      const turns = seen.map((f) => f.radius).filter((r, i, all) => i === 0 || Math.abs(r - all[i - 1]!) > 0.01);
      expect(turns.length, `${what}: its corners go with it`).toBeGreaterThan(3);
      await pause(550);
    }
  }, 60_000);

  it("on a phone stands where it stood when it is tapped, until a keyboard is really up", async () => {
    await open(380);
    const was = await value<number>(`${SHELL}.bottom`);
    await press(".chats-composer textarea");
    await pause(400);
    expect(await focused()).toBe("field");
    expect(await value<number>(`${SHELL}.bottom`)).toBeCloseTo(was, 0);
  }, 30_000);

  it("stands its menus over the whole box, as far off as the / list, inside the window however large the text", async () => {
    for (const [width, zoom] of [[1280, 100], [380, 100], [320, 100], [380, 200]] as const) {
      const what = `${width} at ${zoom}%`;
      await open(width, { text: zoom, auto: "8" });
      await press(".chats-composer textarea");
      await types("/");
      await until("!!document.querySelector('.ac')");
      await pause(300);
      const gap = await value<number>(`${SHELL}.top - document.querySelector(".ac").getBoundingClientRect().bottom`);
      expect(gap, what).toBeCloseTo(6, 0);
      await key("Escape");
      await until("!document.querySelector('.ac')");
      for (const [button, menu] of [[named("Add"), ".kos-menu"], [CHIP, ".box-menu"]] as const) {
        await pause(550);
        await press(button);
        await until(`!!document.querySelector("${menu}")`);
        await pause(300);
        const at = await value<{ gap: number; left: number; right: number; top: number }>(`(() => { const r = document.querySelector("${menu}").getBoundingClientRect(); return { gap: ${SHELL}.top - r.bottom, left: r.left, right: innerWidth - r.right, top: r.top }; })()`);
        expect(at.gap, `${what}: ${menu}`).toBeCloseTo(gap, 0);
        expect(Math.min(at.left, at.right, at.top), `${what}: ${menu} inside`).toBeGreaterThanOrEqual(0);
        await key("Escape");
        await until(`!document.querySelector("${menu}")`);
      }
    }
  }, 90_000);

  it("shuts the / and @ lists on Escape, and they stay shut until more is typed", async () => {
    await open(1280);
    await press(".chats-composer textarea");
    for (const letter of ["/", "@"]) {
      await types(letter);
      await until("!!document.querySelector('.ac')");
      await key("Escape", { vk: 27 });
      await pause(400);
      expect(await value("!!document.querySelector('.ac')"), letter).toBe(false);
      await key("ArrowLeft", { vk: 37 });
      await pause(200);
      expect(await value("!!document.querySelector('.ac')"), `${letter}, the caret moved`).toBe(false);
      await value(`(${FIELD}.select(), document.execCommand("delete"), true)`);
    }
    await types("/n");
    await until("!!document.querySelector('.ac')");
  }, 30_000);

  it("keeps the thread at its end while the box grows a line at a time", async () => {
    await open(1280, { height: 620 });
    const below = (): Promise<number> => value(`(() => { const t = document.querySelector(".chats-thread"); return Math.round(t.scrollHeight - t.scrollTop - t.clientHeight); })()`);
    await until("(() => { const t = document.querySelector('.chats-thread'); return t.scrollHeight > t.clientHeight + 200; })()");
    expect(await below()).toBeLessThanOrEqual(1);
    await press(".chats-composer textarea");
    for (let i = 0; i < 6; i++) {
      await value(`(document.execCommand("insertText", false, "line\\n"), true)`);
      await pause(300);
      expect(await below(), `line ${i + 1}`).toBeLessThanOrEqual(1);
    }
  }, 30_000);

  it("follows to the very end as a line comes, and leaves a reader who went a little way up", async () => {
    await open(380, { height: 620 });
    const below = (): Promise<number> => value(`(() => { const t = document.querySelector(".chats-thread"); return Math.round(t.scrollHeight - t.scrollTop - t.clientHeight); })()`);
    const line = (): Promise<unknown> => value(`(document.querySelector(".chats-thread").append(Object.assign(document.createElement("div"), { style: "flex: none; height: 23px" })), true)`);
    await until("(() => { const t = document.querySelector('.chats-thread'); return t.scrollHeight > t.clientHeight + 200; })()");
    await line();
    await pause(200);
    expect(await below()).toBeLessThanOrEqual(1);
    await value(`(() => { const t = document.querySelector(".chats-thread"); t.dispatchEvent(new WheelEvent("wheel", { deltaY: -30 })); t.scrollTop -= 30; return true; })()`);
    await pause(100);
    await line();
    await pause(200);
    expect(await below()).toBeGreaterThan(40);
  }, 30_000);

  it("answers a tap on the chip as soon as the box is emptied", async () => {
    await open(380, { auto: "8" });
    await press(".chats-composer textarea");
    await types("a");
    await pause(600);
    await key("Backspace", { vk: 8 });
    await until("document.querySelector('.composer-in').dataset.lines === '1'");
    await pause(200);
    await press(CHIP);
    await until("!!document.querySelector('.box-menu')");
  }, 30_000);

  it("keeps a short chat at its end while a long draft is typed right after a reply, at every row it has grown to", async () => {
    for (const width of [1280, 768]) {
      await open(width, { height: 800, also: "&empty=1" });
      await press(".chats-composer textarea");
      for (const [i, words] of ["Hello", "Again", "More"].entries()) {
        await types(words);
        await key("Enter", { vk: 13 });
        await until(`window.CHAT.events.length === ${2 * i + 2} && document.querySelectorAll(".chats-thread .bubble").length >= ${2 * i + 2}`);
      }
      // Past its twelve rows, where the box grows no more, too.
      for (let i = 0; i < 16; i++) {
        await raw("Input.insertText", { text: `Line ${i}\n` });
        await pause(120);
      }
      await pause(300);
      const at = await value<{ below: number; over: number }>(`(() => { const t = document.querySelector(".chats-thread"); return { below: Math.round(t.scrollHeight - t.scrollTop - t.clientHeight), over: t.scrollHeight - t.clientHeight }; })()`);
      expect(at.over, "the thread has something to scroll").toBeGreaterThan(48);
      expect(at.below, String(width)).toBeLessThanOrEqual(1);
    }
  }, 60_000);

  it("goes on after a mute from the words in the box, in the same text, and sends all of it at the pause", async () => {
    await open(1280);
    await press(MAIN);
    await until("!!document.querySelector('.composer-heard')");
    await pause(550);
    await press(named("Hands-free"));
    await until(`document.querySelector('${MAIN}').dataset.main === "mute"`);
    await hears("compare the two");
    await pause(550);
    await press(MAIN);
    await until(`${FIELD}.value === "compare the two"`);
    await pause(550);
    await press(MAIN);
    await until("window.speech.length === 2");
    await hears("outlines please");
    await until("document.querySelector('.composer-heard')?.innerText === 'compare the two outlines please'");
    expect(await value("!!document.querySelector('.composer-aside')")).toBe(false);
    await until("window.posted.some(([path]) => path === '/api/message')");
    expect(await value("window.posted.filter(([path]) => path === '/api/message').map(([, body]) => [body.text, body.voice])")).toEqual([["compare the two outlines please", true]]);
    expect(await main()).toBe("mute");
  }, 30_000);

  it("asks where the voice may go once a press, over a line with the taller box's corners, and is put away by Escape, a letter or the microphone", async () => {
    const note = "document.querySelector('.voice-note')";
    for (const zoom of [100, 200]) {
      await open(380, { text: zoom, also: "&asks=1" });
      await press(MAIN);
      await until(`!!${note}`);
      await pause(400);
      const at = await value<{ radius: number; inside: boolean; words: number[] }>(`(() => {
        const box = document.querySelector(".composer-shell"), b = box.getBoundingClientRect(), radius = Math.min(parseFloat(getComputedStyle(box).borderTopLeftRadius), b.height / 2);
        // Nothing drawn through the curve: each thing's corners against the circle the box's own corner is on.
        const inside = [...box.querySelectorAll(".voice-note > *, .composer-plus svg, .send svg")].every((el) => { const r = el.getBoundingClientRect(); return [[r.left, r.top], [r.right, r.top], [r.left, r.bottom], [r.right, r.bottom]].every(([x, y]) => { const dx = Math.max(0, b.left + radius - x, x - (b.right - radius)), dy = Math.max(0, b.top + radius - y, y - (b.bottom - radius)); return Math.hypot(dx, dy) <= radius; }); });
        return { radius, inside, words: [${FIELD}.getBoundingClientRect().height, box.scrollHeight - box.clientHeight] };
      })()`);
      expect(at.radius, `${zoom}%`).toBeCloseTo(24, 0);
      expect(at.inside, `${zoom}%`).toBe(true);
      expect(at.words[1], `${zoom}%`).toBeLessThanOrEqual(1);
      await pause(550);
      await press(MAIN);
      await until(`!${note}`);
      await pause(550);
      await press(MAIN);
      await until(`!!${note}`);
      await pause(400);
      await press(".chats-composer textarea");
      await pause(300);
      expect(await focused()).toBe("field");
      await key("Escape");
      await until(`!${note}`);
      await pause(550);
      await press(MAIN);
      await until(`!!${note}`);
      await types("a");
      await until(`!${note}`);
    }
    expect(await value("window.speech.length")).toBe(0);
  }, 60_000);

  it("keeps the focus through a double press on Stop, and walks the whole menu by Home and End", async () => {
    await open(1280, { auto: "8" });
    await value("(window.HOLD = '/api/message', true)");
    await press(".chats-composer textarea");
    await types("compare them");
    await key("Enter", { vk: 13 });
    await until("!!document.querySelector('.send--stop')");
    await pause(550);
    const stop = await value<{ x: number; y: number }>(`(() => { const r = document.querySelector(".send--stop").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const clickCount of [1, 2]) {
      for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, ...stop, button: "left", clickCount });
      await pause(120);
    }
    expect(await value("document.querySelector('.send--stop').getAttribute('aria-label')")).toBe("Stopping");
    expect(await focused()).toBe("field");
    await value("(window.HOLD = undefined, true)");
    await pause(700);
    await press(CHIP);
    await until("!!document.querySelector('.box-menu')");
    await pause(250);
    const on = (): Promise<string> => value("document.activeElement.innerText || document.activeElement.getAttribute('aria-label')");
    await key("End");
    expect(await on()).toBe("All model settings…");
    await key("Home");
    expect(await on()).toBe("Ask");
  }, 30_000);

  it("says a file's name whole where there is room, and cuts a long one in its middle with its ending kept", async () => {
    const names = ["outline.pdf", "notes.md", "Early careers reading list for the spring term.pdf"];
    for (const [width, zoom] of [[1280, 100], [380, 100], [320, 200]] as const) {
      const what = `${width} at ${zoom}%`;
      await open(width, { text: zoom });
      await value(`(() => { const into = document.querySelector('.chats-composer input[type="file"]'), held = new DataTransfer(); for (const name of ${JSON.stringify(names)}) held.items.add(new File(["words"], name, { type: "text/plain" })); into.files = held.files; into.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
      await until("document.querySelectorAll('.composer-over .strip-item').length === 3");
      await pause(300);
      const files = await value<{ said: string; cut: boolean; inside: boolean; square: number; cross: number }[]>(`(() => {
        const box = ${SHELL};
        return [...document.querySelectorAll(".composer-over .strip-item")].map((el) => {
          const name = el.querySelector(".strip-name"), r = el.getBoundingClientRect(), tile = el.querySelector(".strip-tile").getBoundingClientRect(), x = el.querySelector(".strip-x").getBoundingClientRect();
          return { said: (name.querySelector("[aria-hidden]") ?? name).textContent, cut: name.scrollWidth > name.clientWidth, inside: r.left >= box.left && r.right <= box.right, square: Math.round(tile.width - tile.height), cross: Math.abs(x.left + x.width / 2 - tile.right) };
        });
      })()`);
      expect(files.slice(0, 2).map((f) => [f.said, f.cut]), what).toEqual([["outline.pdf", false], ["notes.md", false]]);
      // Read by its whole name, never by the kind drawn on its tile.
      expect(await value("[...document.querySelectorAll('.composer-over .strip-tile')].map((b) => b.getAttribute('aria-label'))"), what).toEqual(names);
      expect(files[2]!.said, what).toMatch(/^Ear.*….*\.pdf$/);
      for (const f of files) {
        expect([f.cut, f.inside, f.square], `${what}: ${f.said}`).toEqual([false, true, 0]);
        // The cross stays on the corner of its picture, however long the name under it.
        expect(f.cross, `${what}: ${f.said}`).toBeLessThan(12 * (zoom / 100));
      }
    }
  }, 60_000);
});
