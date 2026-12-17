import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Plugin } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The composer's control row in a real Chrome with the dashboard's own
 * sheets: attach, voice, the model and thinking chips, the mode, the meter,
 * memory and Send, from the components ChatsPage draws them with and the
 * answers a long model name and a full memory give. At a desk it is one row
 * with Send at its right end, whatever gives way; on a phone too, every
 * target a finger's, and only a box narrower than any phone takes two rows,
 * Send on the first. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { ModeChip, SendIcon } from "@kos/kit";
import { api } from "./api.js";
import { AttachButton } from "./Attachments.js";
import { ContextMeter } from "./ContextMeter.js";
import { ModelPicker } from "./ModelPicker.js";
import { VoiceInput } from "./VoiceInput.js";
const chat = { id: "c1", title: "KOS", modelPick: { effort: undefined } };
api.behaviour = async () => ({ behaviour: { engine: "sdk" }, defaults: {}, limits: {} });
api.chatModels = async () => ({ engine: "sdk", name: "Claude Code", models: [{ value: "opus[1m]", label: "Opus 5 with 1M context", efforts: ["low", "medium", "high"] }], fallback: { model: "opus[1m]" } });
const facts = Array.from({ length: 9 }, (_, i) => ({ id: i, key: "fact_" + i, value: "A made-up fact.", scope: "global", pinned: false, trust: "owner" }));
const events = Array.from({ length: 4 }, (_, i) => ({ id: i, role: "user", text: "A past note", ts: 1 }));
api.context = async () => ({ conversationId: "c1", history: { historyChars: 820, maxChars: 400000, exchanges: 2, maxExchanges: 4096 }, total: { inputTokens: 0, outputTokens: 0, calls: 0 }, recalled: { at: 1, projectSlug: null, facts, events } });
function Bar() {
  return h("div", { className: "composer-box" },
    h("div", { className: "composer-input" }, h("textarea", { rows: 1 })),
    h("div", { className: "sheet-composer-bar" },
      h(AttachButton, { onAdd: () => undefined }),
      h(VoiceInput, { onText: () => undefined }),
      h(ModelPicker, { chat }),
      h(ModeChip, { mode: "ask", onChange: () => undefined }),
      h(ContextMeter, { conversationId: "c1" }),
      h("span", { className: "composer-spacer" }),
      h("button", { type: "button", className: "send", "aria-label": "Send" }, h(SendIcon))));
}
window.mount = (width) => {
  const box = document.getElementById("root");
  box.style.width = width + "px";
  window.bar?.unmount();
  window.bar = createRoot(box);
  window.bar.render(h(Bar));
};
`;

/** A stylesheet imported `?raw` is its text, as Vite gives it (the memory panel reaches the kit's scrollbars sheet). */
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

/** Each control's row, by its top, and where Send sits. */
const MEASURE = `(() => {
  const bar = document.querySelector(".sheet-composer-bar");
  const items = [...bar.children].filter((el) => el.getBoundingClientRect().width > 0);
  const tops = [...new Set(items.map((el) => Math.round(el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2)))];
  const send = bar.querySelector(".send").getBoundingClientRect();
  const box = bar.getBoundingClientRect();
  const shown = (sel) => { const el = bar.querySelector(sel); return !!el && el.getBoundingClientRect().width > 0; };
  return {
    rows: tops.length,
    sendRight: Math.round(box.right - send.right),
    sendFirstRow: Math.abs(send.top - box.top) < 2,
    // What is drawn, not a finger's box round Send that hangs past the end (touch.css).
    overflow: items.some((el) => el.getBoundingClientRect().right > box.right + 1),
    ready: !!bar.querySelector(".recall-chip") && !!bar.querySelector(".composer-model"),
    meterWords: shown(".ctx-words"),
    meterBar: shown(".ctx-track"),
    memoryWords: shown(".recall-words"),
    memoryCount: shown(".recall-count"),
    modelBrief: shown(".composer-model .sel-brief"),
    modeCaret: shown(".mode-chip-more"),
    effortChip: shown(".composer-effort"),
    // A finger's box: the button's own, or the one round it that nothing draws (touch.css).
    smallest: Math.round(Math.min(...[...bar.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().width > 0).map((b) => {
      const r = b.getBoundingClientRect();
      const hit = getComputedStyle(b, "::after");
      const boxed = hit.position === "absolute" && hit.content !== "none";
      return Math.min(Math.max(r.width, boxed ? parseFloat(hit.width) : 0), Math.max(r.height, boxed ? parseFloat(hit.height) : 0));
    }))),
    tallest: Math.round(Math.max(...[...bar.children].map((el) => el.getBoundingClientRect().height))),
  };
})()`;

interface Row {
  rows: number;
  sendRight: number;
  sendFirstRow: boolean;
  overflow: boolean;
  ready: boolean;
  meterWords: boolean;
  meterBar: boolean;
  memoryWords: boolean;
  memoryCount: boolean;
  modelBrief: boolean;
  modeCaret: boolean;
  effortChip: boolean;
  smallest: number;
  tallest: number;
}

describe.skipIf(!CHROME)("the composer's control row in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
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
  const row = async (width: number): Promise<Row> => {
    await value(`mount(${width})`);
    for (const end = Date.now() + BOUND_MS; ; await pause(50)) {
      const m = await value<Row>(MEASURE);
      if (m.ready) return value<Row>(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(${MEASURE}))))`);
      if (Date.now() >= end) throw new Error("the row did not fill");
    }
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "tsx" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" }, plugins: [rawText] })).outputFiles[0]!.text;
    const css = ["../../kit/src/kit.css", "../../kit/src/scrollbars.css", "styles.css", "touch.css"].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-theme="light"><head><style>${css}</style></head><body style="margin:0;padding:16px"><script>window.errors=[];addEventListener("error",(e)=>errors.push(String(e.message)));</script><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-composer-row-chrome-"));
    const port = 9800 + Math.floor(Math.random() * 150);
    chrome = spawn(CHROME!, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--use-mock-keychain", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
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
    await raw("Emulation.setDeviceMetricsOverride", { width: 1800, height: 900, deviceScaleFactor: 1, mobile: false });
    await raw("Page.navigate", { url: base });
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`typeof window.mount === "function"`).catch(() => false)); await pause(50)) if (Date.now() >= end) throw new Error(`the page did not load: ${await value<string[]>("window.errors").catch(() => [])}`);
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

  // The composer's widths in a 1800, 1200 and 800 px window, and one narrower still.
  for (const width of [896, 728, 736, 560]) {
    it(`is one row at ${width} px, Send at its right end, nothing past it`, async () => {
      const m = await row(width);
      expect(m).toMatchObject({ rows: 1, sendRight: 0, overflow: false });
    });
  }

  it("gives way by priority: the meter's words first, then memory's, then the model's full name", async () => {
    expect(await row(1100)).toMatchObject({ meterWords: true, memoryWords: true, modelBrief: false });
    expect(await row(896)).toMatchObject({ meterWords: false, meterBar: true, memoryWords: true, modelBrief: false });
    expect(await row(728)).toMatchObject({ meterWords: false, memoryWords: false, memoryCount: true, modelBrief: false });
    expect(await row(560)).toMatchObject({ memoryWords: false, modelBrief: true });
  });

  it("is one row in a phone's composer, the meter in memory's panel, the mode in Ask its chip alone", async () => {
    const m = await row(326);
    expect(m).toMatchObject({ rows: 1, sendRight: 0, overflow: false, meterBar: false, modeCaret: false, modelBrief: true });
  });

  it("keeps the one row under a finger in a 390 px phone, drawn 32 high, every target 44, thinking in the model's menu", async () => {
    // Not `mobile`: this page has no viewport tag, so a mobile one would lay it out 980 wide.
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] });
    try {
      // 390 less the phone's gutters and the composer's 2 px inside them.
      const m = await row(366);
      expect(m).toMatchObject({ rows: 1, sendRight: 0, overflow: false, effortChip: false });
      expect(m.smallest).toBeGreaterThanOrEqual(44);
      // Drawn compact: a finger's box is not a finger's pill.
      expect(m.tallest).toBeLessThanOrEqual(32);
    } finally {
      await raw("Emulation.setEmulatedMedia", { features: [] });
      await raw("Emulation.setTouchEmulationEnabled", { enabled: false, maxTouchPoints: 1 });
      await raw("Emulation.setDeviceMetricsOverride", { width: 1800, height: 900, deviceScaleFactor: 1, mobile: false });
    }
  });

  it("takes two rows only in a box narrower than a phone's, Send on the first at its right end", async () => {
    const m = await row(250);
    expect(m).toMatchObject({ rows: 2, sendFirstRow: true, sendRight: 0, overflow: false });
  });
});
