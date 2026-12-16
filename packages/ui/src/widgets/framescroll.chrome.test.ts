import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { pageDocument, tokenRule, wrapperDocument } from "@kos/shared";
import { FRAME_CSS } from "./framecss.js";

/**
 * An artifact's scrollbar in a real Chrome: the page's document as the shell
 * builds it (the wrapper, the sandboxed srcdoc frame, the kit's sheets),
 * held shorter than its content so it scrolls. The lane is the kit's 6px,
 * not Chrome's own; under the pointer its thumb is the theme's --line-strong,
 * in either theme and after the shell tells the wrapper and the page the
 * theme changed; its track is the dashboard's ground (the wrapper takes the
 * page's scheme, artifactdoc.ts); and a page that styles its own scrollbar
 * keeps it, even against the kit's more specific hover rule. Colours are
 * read off a screenshot, since no API reports a scrollbar's paint. Skipped
 * without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The dashboard's tokens in a theme, as pagelib.mjs reads them for tokens.json. */
function tokens(mode: "dark" | "light"): Record<string, string> {
  const styles = readFileSync(join(import.meta.dirname, "..", "styles.css"), "utf8");
  const block = (selector: string): Record<string, string> => {
    const props: Record<string, string> = {};
    const escaped = selector.replace(/[[\]"]/g, "\\$&");
    for (const rule of styles.matchAll(new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`, "g"))) {
      for (const m of rule[1]!.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) props[m[1]!] = m[2]!.trim();
    }
    return props;
  };
  const dark = block(":root");
  return mode === "dark" ? dark : { ...dark, ...block(':root[data-theme="light"]') };
}

const hex = (value: string): [number, number, number] => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value)!;
  return [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
};

/**
 * A page taller than its frame, which tells the top window its lane's width each frame for a while: the bridge
 * holds the page's overflow hidden until it has measured it against a laid-out frame, and the lane is 0 till then.
 */
const TALL = (own = ""): string =>
  `<head><style>${own}</style></head><body><div style="height:3000px">tall</div><script>(function tell(n) { top.postMessage({ lane: innerWidth - document.documentElement.clientWidth }, "*"); if (n) requestAnimationFrame(() => tell(n - 1)); })(120)</script></body>`;

const FRAME_W = 480;
const FRAME_H = 320;

describe.skipIf(!CHROME)("an artifact frame's scrollbar in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
  let base = "";
  let ws: WebSocket;
  let n = 0;
  let session = "";
  const docs = new Map<string, { ground: string; mode: "dark" | "light"; doc: string }>();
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

  /** Loads a page's frame as the shell draws it, on the dashboard's ground, and waits for the page to report its lane. */
  const load = async (name: string, html: string, mode: "dark" | "light"): Promise<number> => {
    docs.set(name, { ground: tokens(mode)["--bg"]!, mode, doc: wrapperDocument(pageDocument({ html, tokens: tokens(mode), mode, css: FRAME_CSS, libraries: [] }), mode) });
    await raw("Page.navigate", { url: `${base}/${name}` });
    for (const end = Date.now() + BOUND_MS; ; await pause(50)) {
      const lane = await value<number>("window.lane ?? 0").catch(() => 0);
      if (lane > 0) return lane;
      if (Date.now() >= end) throw new Error("the page did not report its lane");
    }
  };

  /** The colour in the middle of the lane at a height, with the pointer over the frame: the thumb near the top, the track below it. */
  const lane = async (y = 20): Promise<[number, number, number]> => {
    // A move away and back, so Chrome repaints the bar for the hover.
    await raw("Input.dispatchMouseEvent", { type: "mouseMoved", x: FRAME_W + 100, y: FRAME_H + 100 });
    await raw("Input.dispatchMouseEvent", { type: "mouseMoved", x: FRAME_W / 2, y: FRAME_H / 2 });
    await value("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
    await pause(100);
    const { data } = (await raw("Page.captureScreenshot", { format: "png" })) as { data: string };
    return value<[number, number, number]>(`new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = img.width; c.height = img.height;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        const p = g.getImageData(${FRAME_W - 3}, ${y}, 1, 1).data;
        resolve([p[0], p[1], p[2]]);
      };
      img.src = "data:image/png;base64,${data}";
    })`);
  };

  /** The lane's colour at a height once the hover's transition has run its course: read again until it is the one expected. */
  const settles = (y: number | undefined, expected: [number, number, number]): Promise<void> => vi.waitFor(async () => expect(await lane(y)).toEqual(expected), { timeout: 5_000, interval: 100 });

  beforeAll(async () => {
    host = createServer((req, res) => {
      const { ground, mode, doc } = docs.get((req.url ?? "/").slice(1)) ?? { ground: "#000", mode: "dark", doc: "" };
      // The dashboard's ground and scheme, and the frame as .artifact-frame draws it (styles.css): transparent, in the dashboard's scheme.
      res.writeHead(200, { "content-type": "text/html" }).end(
        `<!doctype html><html style="color-scheme:${mode}"><head><style>html,body{margin:0;background:${ground}}iframe{display:block;border:0;width:${FRAME_W}px;height:${FRAME_H}px;background:transparent}</style></head><body>` +
          `<iframe sandbox="allow-scripts" title="frame" srcdoc="${doc.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></iframe>` +
          `<script>addEventListener("message", (e) => { if (e.data && typeof e.data.lane === "number") window.lane = e.data.lane || window.lane; })</script></body></html>`,
      );
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-framescroll-chrome-"));
    const port = 9800 + Math.floor(Math.random() * 150);
    // No --hide-scrollbars: the bar Chrome draws is what this is about.
    chrome = spawn(CHROME!, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--use-mock-keychain", "about:blank"], { stdio: "ignore" });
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
    await raw("Emulation.setDeviceMetricsOverride", { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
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

  for (const mode of ["dark", "light"] as const) {
    it(`draws the kit's lane, its thumb in --line-strong under the pointer and its track the dashboard's ground (${mode})`, async () => {
      expect(await load(`plain-${mode}`, TALL(), mode)).toBe(6);
      await settles(undefined, hex(tokens(mode)["--line-strong"]!));
      await settles(FRAME_H - 20, hex(tokens(mode)["--bg"]!));
    }, 60_000);
  }

  it("follows the shell's word that the theme changed", async () => {
    await load("switch", TALL(), "dark");
    const light = tokens("light");
    // As ArtifactPage tells it: the wrapper, for its frame's scheme, and the page, for its tokens; the dashboard turns light under it.
    await value(`(() => {
      const message = { __kos: "theme", mode: "light", rule: ${JSON.stringify(tokenRule(light, "light"))} };
      const wrapper = document.querySelector("iframe").contentWindow;
      wrapper.postMessage(message, "*");
      wrapper.frames[0].postMessage(message, "*");
      document.documentElement.style.cssText = "color-scheme:light";
      document.body.style.background = document.documentElement.style.background = "${light["--bg"]}";
    })()`);
    await pause(100);
    await settles(undefined, hex(light["--line-strong"]!));
    await settles(FRAME_H - 20, hex(light["--bg"]!));
  }, 60_000);

  it("leaves a page that styles its own scrollbar with its own, over the kit's hover rule", async () => {
    expect(await load("own", TALL("::-webkit-scrollbar{width:14px}::-webkit-scrollbar-thumb{background:#00c800}"), "dark")).toBe(14);
    await settles(undefined, [0, 200, 0]);
  }, 60_000);
});
