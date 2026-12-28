import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { Plugin } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * Stop on the dashboard's chat, in a real Chrome, the dashboard drawn as
 * main.tsx draws it against a KOS played by the page: a turn whose model
 * says a word every 50 ms for as long as it is let, a Stop that KOS takes
 * 400 ms to answer, and one whose turn KOS never ends.
 *
 * - The press is said within two frames, before KOS has answered it: the
 *   button is down and named Stopping, the foot says Stopping with no dots
 *   and no clock, and the box still takes words.
 * - The turn's end, pushed over the socket, puts Send back at once.
 * - A press KOS has not ended in two seconds says so, and can be made again.
 * - Words queued behind the turn come back to the box at Stop, ahead of what
 *   is half typed there, and nothing runs.
 *
 * Presses are the elements' own clicks: nothing here hovers. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 20_000;
const CHAT = "primary:owner";
/** How long the played KOS takes to answer a Stop, and to end the turn it stopped. */
const STOP_ANSWER_MS = 400;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax, MotionConfig } from "motion/react";
import { App } from "./App.js";
import { startHistory } from "./navhistory.js";
import kitCss from "@kos/kit/kit.css";
import barsCss from "@kos/kit/scrollbars.css";
import appCss from "./styles.css";
const style = document.createElement("style");
style.textContent = kitCss + barsCss + appCss;
document.head.append(style);
document.documentElement.dataset.theme = "light";
const answers = window.ANSWERS;
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const CHAT = ${JSON.stringify(CHAT)};

// KOS's socket, played: the events channel is the only one told anything.
const sockets = [];
window.WebSocket = class {
  static OPEN = 1;
  readyState = 1;
  constructor() { sockets.push(this); setTimeout(() => this.onopen?.(), 0); }
  send() {}
  close() {}
  addEventListener() {}
};
const push = (event) => { for (const s of sockets) s.onmessage?.({ data: JSON.stringify({ channel: "events", event: { conversationId: CHAT, ...event } }) }); };

// A turn: it starts when the words arrive, says a word every 50 ms, and ends only when KOS is told to end it.
const turn = { timer: undefined, answer: undefined, queued: [] };
window.kos = { endsOnStop: true, stopAnswered: false, stopAsked: 0, words: 0, turns: 0, queued: 0 };
window.endTurn = () => {
  clearInterval(turn.timer);
  push({ kind: "turn-end" });
  turn.answer?.(json({ reply: "Stopped." }));
  turn.answer = undefined;
};
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  if (init?.method === "POST" && url.pathname === "/api/message") {
    const said = JSON.parse(init.body).text;
    // Said while a turn runs: it waits behind it, and is answered when its turn comes or a Stop takes it.
    if (turn.answer) {
      window.kos.queued += 1;
      return new Promise((answer) => turn.queued.push({ said, answer }));
    }
    window.kos.turns += 1;
    push({ kind: "turn-start", said, from: "dashboard", at: Date.now() });
    turn.timer = setInterval(() => { window.kos.words += 1; push({ kind: "delta", of: "text", text: "word " }); }, 50);
    return new Promise((answer) => (turn.answer = answer));
  }
  if (init?.method === "POST" && url.pathname === "/api/conversations/stop") {
    window.kos.stopAsked += 1;
    await new Promise((r) => setTimeout(r, ${STOP_ANSWER_MS}));
    window.kos.stopAnswered = true;
    // What waited is handed back, as KOS does, and starts no turn.
    for (const q of turn.queued.splice(0)) q.answer(json({ error: "Not sent: Stop was pressed before KOS read this.", unread: q.said }, 400));
    if (window.kos.endsOnStop) window.endTurn();
    return json({ stopping: true });
  }
  const key = url.pathname + url.search;
  return json(key in answers ? answers[key] : url.pathname in byPath ? byPath[url.pathname] : {});
};
window.EventSource = class { close() {} addEventListener() {} };
startHistory();
createRoot(document.getElementById("root")).render(h(MotionConfig, { reducedMotion: "always" }, h(LazyMotion, { features: domMax, strict: true }, h(App))));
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

/** What the composer and the running turn's foot show. */
const SEEN = `(() => {
  const stop = document.querySelector("button.send--stop");
  const foot = document.querySelector(".bubble.live .live-head");
  const box = document.querySelector(".composer-box textarea");
  return {
    button: stop ? (stop.getAttribute("aria-disabled") === "true" ? "down" : "up") : document.querySelector("button.send[data-main]") ? "none" : "no box",
    label: stop?.getAttribute("aria-label") ?? null,
    foot: foot ? foot.textContent.trim() : null,
    dots: foot ? foot.children.length > 1 : false,
    boxUsable: !!box && !box.disabled && !box.readOnly,
    stopAnswered: window.kos.stopAnswered,
    stopAsked: window.kos.stopAsked,
  };
})()`;

interface Seen {
  button: "down" | "up" | "no box" | "none";
  label: string | null;
  foot: string | null;
  dots: boolean;
  boxUsable: boolean;
  stopAnswered: boolean;
  stopAsked: number;
}

describe.skipIf(!CHROME)("Stop on the dashboard's chat, in a real Chrome", () => {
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
    const at = await value<string>(`location.hash + " " + JSON.stringify(${SEEN})`).catch(() => "");
    throw new Error(`never: ${expression} (at ${at})`);
  };

  /** A turn begun from the box, running: the Stop button is up and words are arriving. */
  const running = async (endsOnStop: boolean): Promise<void> => {
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/chats/${encodeURIComponent(CHAT)}` });
    await until(`document.readyState === "complete" && !!document.querySelector("button.send[data-main]")`);
    await value(`window.kos.endsOnStop = ${endsOnStop}`);
    await value(`document.querySelector(".composer-box textarea").focus()`);
    await raw("Input.insertText", { text: "write me a long essay" });
    await until(`!!document.querySelector("button.send[data-main=send]:not([aria-disabled])")`);
    await value(`document.querySelector("button.send[data-main=send]").click()`);
    await until(`!!document.querySelector("button.send--stop") && window.kos.words > 3 && !!document.querySelector(".bubble.live .live-head")`);
  };

  /** Press Stop, and what the page shows `frames` animation frames later, with how long that was. */
  const pressed = (frames: number): Promise<Seen & { ms: number }> =>
    value(`(async () => {
      const at = performance.now();
      document.querySelector("button.send--stop").click();
      for (let i = 0; i < ${frames}; i += 1) await new Promise((r) => requestAnimationFrame(r));
      return { ...${SEEN}, ms: performance.now() - at };
    })()`);

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", jsx: "automatic", loader: { ".css": "text", ".svg": "text", ".woff2": "empty", ".woff": "empty", ".ttf": "empty" }, define: { "process.env.NODE_ENV": '"production"' }, plugins: [rawText] })).outputFiles[0]!.text;
    const answers = JSON.parse(readFileSync(join(here, "phonetaps.fixture.json"), "utf8")) as Record<string, unknown>;
    const said = JSON.stringify(answers);
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><script>window.ANSWERS = ${said};</script></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-stop-chrome-", args: ["--window-size=1280,900"] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Page.enable");
    await raw("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await raw("Emulation.setFocusEmulationEnabled", { enabled: true });
    await raw("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    host?.close();
    await chrome?.close();
  });

  it("says the press within two frames, before KOS answers, and takes Stop away when the turn's end is pushed", async () => {
    await running(true);
    const before = await value<Seen>(SEEN);
    expect(before).toMatchObject({ button: "up", label: "Stop", dots: true });
    const after = await pressed(2);
    // Said by the page itself: KOS has been asked, and has not answered yet.
    expect(after).toMatchObject({ button: "down", label: "Stopping", foot: "Stopping", dots: false, boxUsable: true, stopAnswered: false, stopAsked: 1 });
    expect(after.ms).toBeLessThan(STOP_ANSWER_MS);
    // The turn's end arrives over the socket as KOS answers: Stop is gone within the answer's time and a moment.
    const pressedAt = Date.now() - after.ms;
    await until(`(${SEEN}).button === "none" && !document.querySelector(".bubble.live .live-head")`);
    const ended = Date.now() - pressedAt;
    if (process.env["STOP_TIMES"]) console.log(`[stop] dashboard: said ${after.ms.toFixed(0)} ms after the press (two frames), Stop gone ${ended.toFixed(0)} ms after it, KOS answering in ${STOP_ANSWER_MS} ms`);
    expect(ended).toBeLessThan(STOP_ANSWER_MS + 1_500);
    expect(await value<Seen>(SEEN)).toMatchObject({ foot: null, stopAnswered: true });
  }, 60_000);

  it("says so when KOS has not ended the turn in two seconds, and lets Stop be pressed again", async () => {
    await running(false);
    const after = await pressed(2);
    expect(after).toMatchObject({ button: "down", foot: "Stopping" });
    await until(`(${SEEN}).foot === "Stopping, no answer from KOS yet"`);
    const late = await value<Seen>(SEEN);
    expect(late).toMatchObject({ button: "up", label: "Stop", dots: false, stopAnswered: true });
    // Pressed again, it is asked again, and the end clears it all.
    const again = await pressed(2);
    expect(again).toMatchObject({ button: "down", foot: "Stopping", stopAsked: 2 });
    await value(`window.endTurn()`);
    await until(`(${SEEN}).button === "none"`);
  }, 60_000);

  it("gives words queued behind the turn back to the box at Stop, ahead of what is half typed, and runs nothing", async () => {
    await running(true);
    const box = `document.querySelector(".composer-box textarea")`;
    await value(`${box}.focus()`);
    await raw("Input.insertText", { text: "use the Visa" });
    await until(`${box}.value === "use the Visa"`);
    // Enter sends while the turn runs: the words wait behind it.
    await raw("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await until(`window.kos.queued === 1 && ${box}.value === ""`);
    // The working line keeps its place under what waits, as CHAT_END has it.
    expect(await value<boolean>(`document.querySelector(".bubble.live").getBoundingClientRect().top >= document.querySelector(".chats-thread .queued").getBoundingClientRect().bottom`)).toBe(true);
    // A third message, half typed when Stop is pressed.
    await value(`${box}.focus()`);
    await raw("Input.insertText", { text: "and a window" });
    await until(`${box}.value === "and a window"`);
    const after = await pressed(2);
    expect(after).toMatchObject({ foot: "Stopping", boxUsable: true });
    await until(`${box}.value === "use the Visa\\nand a window"`);
    await until(`!document.querySelector(".bubble.live .live-head")`);
    await pause(300);
    // One turn, the stopped one: the queued words began none, and nothing was sent for them again.
    expect(await value<{ turns: number; queued: number }>(`({ turns: window.kos.turns, queued: window.kos.queued })`)).toEqual({ turns: 1, queued: 1 });
    expect(await value<string>(`${box}.value`)).toBe("use the Visa\nand a window");
    expect(await value<string[]>(`[...document.querySelectorAll(".box-line")].map((e) => e.textContent)`)).toEqual(["Not sent"]);
  }, 60_000);
});
