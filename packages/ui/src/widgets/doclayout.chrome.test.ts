import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { pageDocument } from "@kos/shared";
import { FRAME_CSS } from "./framecss.js";

/**
 * A doc's layout in a real Chrome, dark, as the dashboard's viewer draws it
 * (no gutter of the doc's own) at 1200, 1440 and 390 px: no list item's text,
 * in the doc or in the contents, is ever squeezed narrower than about eight
 * characters (text that wraps does so at eight or more), whether the
 * contents rail is at rest, hovered or holds the focus; the rail at rest is
 * dashes with no words; opened it keeps clear of the text column, or with no
 * room covers it as an opaque panel with a shadow; a sidebar the author wrote (its list even classed doc-toc) keeps the author's layout; and a wide
 * table or code block stops as far from the right edge as the rail sits from
 * the left. Set KOS_LOOK_SHOTS to a folder to keep the renders. Skipped
 * without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function darkTokens(): Record<string, string> {
  const styles = readFileSync(join(import.meta.dirname, "..", "styles.css"), "utf8");
  const props: Record<string, string> = {};
  for (const rule of styles.matchAll(/(?:^|\n):root \{([^}]*)\}/g)) {
    for (const m of rule[1]!.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) props[m[1]!] = m[2]!.trim();
  }
  return props;
}

const ROWS = Array.from({ length: 8 }, (_, i) => `<tr><td>Claim ${i + 1} about the reading</td><td>What the chapter says instead, in a sentence long enough to run across most of a wide table row.</td></tr>`).join("");
const TABLE = `<table><thead><tr><th>They say</th><th>The truth</th></tr></thead><tbody>${ROWS}</tbody></table>`;
const CODE = `<pre class="long"><code>comparable firm's beta --unlever at its ratio--> asset beta --relever at the division's ratio--> equity beta, then the cost of capital for the project</code></pre>`;
const SECTION = (n: number): string =>
  `<h2>Section ${n} on the reading</h2><p>A paragraph of running text about the section, long enough to wrap across the column.</p>` +
  `<h3>Topics and their weight in the exam</h3><p>More text.</p><h3>Things to drill before the day</h3><ul><li>A list item that reads as a sentence.</li><li>Another one.</li></ul>`;

/** The runtime's contents: three sections, each with sub-heads, a wide table and a long code block. */
const RUNTIME_TOC = `<article data-doc><header><h1>Final review</h1></header>${SECTION(1)}${TABLE}${CODE}${SECTION(2)}${SECTION(3)}<h2>Traps</h2>${TABLE}</article>`;

/** A sidebar the author wrote: a two-column grid, an aside with its own contents list beside the main column. */
const OWN_SIDEBAR = `<style>.layout{display:grid;grid-template-columns:260px minmax(0,1fr);gap:24px}.side{border:1px solid var(--line);border-radius:10px;padding:12px}.side ol{padding-left:18px}@media (max-width:700px){.layout{grid-template-columns:minmax(0,1fr)}}</style>
<article data-doc><header><h1>Final review</h1></header><div class="layout"><aside class="side"><h3>Where the marks are</h3><p>Payout policy: about ten questions</p><nav class="toc doc-toc"><ol><li>Topics in the payout chapter</li><li>The dividend irrelevance theorem</li><li>Repurchases against dividends</li></ol></nav></aside>
<main>${SECTION(1)}${TABLE}${SECTION(2)}${SECTION(3)}${SECTION(4)}</main></div></article>`;

const SAMPLES = { toc: RUNTIME_TOC, sidebar: OWN_SIDEBAR } as const;
const WIDTHS = [1100, 1200, 1440, 390] as const;
const STATES = ["rest", "hover", "focus"] as const;

interface Measure {
  /** List items whose text column is under eight characters wide. */
  squeezed: { text: string; width: number; ch: number }[];
  rail?: { width: number; left: number; right: number; overlay: boolean; opaque: boolean; textLeft: number; open: boolean; buttons: { height: number; size: number; width: number }[] };
  /** Right edges of the doc's breakouts, and the width of the page. */
  breakouts: number[];
  page: number;
  sidebar?: number;
}

const MEASURE = `(() => {
  const ch = (el) => {
    const probe = document.createElement("span");
    probe.textContent = "00000000";
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;font-size:" + getComputedStyle(el).fontSize;
    el.append(probe);
    const w = probe.getBoundingClientRect().width / 8;
    probe.remove();
    return w;
  };
  const inner = (el) => { const s = getComputedStyle(el); return el.getBoundingClientRect().width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth); };
  const squeezed = [];
  for (const li of document.querySelectorAll("li")) {
    const holder = li.querySelector(":scope > button") ?? li;
    if (!holder.textContent.trim() || parseFloat(getComputedStyle(holder).fontSize) === 0 || holder.getBoundingClientRect().height === 0) continue;
    const range = document.createRange();
    range.selectNodeContents(holder);
    const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
    const one = ch(holder), width = inner(holder);
    if (lines > 1 && width < 8 * one) squeezed.push({ text: holder.textContent.trim().slice(0, 30), width: Math.round(width), ch: Math.round(one) });
  }
  const toc = document.querySelector(".doc-frame > .doc-toc");
  const rail = toc && matchMedia("(min-width: 1100px)").matches ? {
    width: Math.round(toc.getBoundingClientRect().width),
    left: Math.round(toc.getBoundingClientRect().left),
    right: Math.round(toc.getBoundingClientRect().right),
    overlay: toc.hasAttribute("data-overlay"),
    opaque: getComputedStyle(toc).backgroundColor.startsWith("rgb(") && getComputedStyle(toc).boxShadow !== "none",
    textLeft: Math.round(document.querySelector("[data-doc] > header").getBoundingClientRect().left),
    open: toc.matches(":hover, :focus-within"),
    buttons: [...toc.querySelectorAll("button")].map((b) => ({ height: Math.round(b.getBoundingClientRect().height), size: parseFloat(getComputedStyle(b).fontSize), width: Math.round(b.getBoundingClientRect().width) })),
  } : undefined;
  const breakouts = [...document.querySelectorAll("[data-doc] > :is(.doc-table, pre)")].map((e) => Math.round(e.getBoundingClientRect().right));
  const side = document.querySelector(".side");
  return { squeezed, rail, breakouts, page: document.documentElement.clientWidth, ...(side ? { sidebar: Math.round(side.getBoundingClientRect().width) } : {}) };
})()`;

describe.skipIf(!CHROME)("a doc's layout in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
  let base = "";
  let ws: WebSocket;
  let n = 0;
  let session = "";
  let runtime = "";
  const docs = new Map<string, string>();
  const shots = process.env.KOS_LOOK_SHOTS;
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

  const draw = async (name: keyof typeof SAMPLES, width: number, state: (typeof STATES)[number]): Promise<Measure> => {
    const key = `${name}-${width}-${state}`;
    docs.set(key, pageDocument({ html: SAMPLES[name], tokens: darkTokens(), mode: "dark", css: FRAME_CSS, libraries: [runtime], kind: "doc" }));
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 500 });
    await raw("Input.dispatchMouseEvent", { type: "mouseMoved", x: width - 2, y: 2 });
    await raw("Page.navigate", { url: `${base}/${key}` });
    await pause(400);
    if (state === "focus") await value(`document.querySelector(".doc-toc button")?.focus({ preventScroll: true })`);
    if (state === "hover") {
      const at = await value<{ x: number; y: number } | null>(`(() => { const b = document.querySelector(".doc-toc button"); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (at) await raw("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
    }
    // Past the rail's 140 ms fade, so its ground is measured as it settles.
    await pause(250);
    await value("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
    if (shots) {
      mkdirSync(shots, { recursive: true });
      const { data } = (await raw("Page.captureScreenshot", { format: "png" })) as { data: string };
      writeFileSync(join(shots, `${key}.png`), Buffer.from(data, "base64"));
    }
    return value<Measure>(MEASURE);
  };

  beforeAll(async () => {
    const out = await build({ entryPoints: [join(import.meta.dirname, "..", "..", "pagelib", "doc.ts")], bundle: true, format: "iife", write: false, target: "chrome120", logLevel: "silent" });
    runtime = out.outputFiles[0]!.text;
    host = createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html" }).end(docs.get((req.url ?? "/").slice(1)) ?? "");
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-doclayout-chrome-"));
    // Chrome picks a free port and writes it into the profile, so a test beside it never takes the same one.
    chrome = spawn(CHROME!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--use-mock-keychain", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
    let port = 0;
    for (let i = 0; i < 300 && !port; i++) {
      port = Number(existsSync(join(profile, "DevToolsActivePort")) ? readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0] : 0);
      if (!port) await pause(100);
    }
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
    await raw("Page.enable");
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    chrome?.kill();
    await new Promise((r) => (chrome?.exitCode !== null ? r(undefined) : chrome.once("exit", r)));
    host?.close();
    if (profile) {
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch {
        // Chrome may still be writing its profile as it exits; the OS clears tmp, and the test's verdict stands.
      }
    }
  });

  for (const name of Object.keys(SAMPLES) as (keyof typeof SAMPLES)[]) {
    for (const width of WIDTHS) {
      for (const state of STATES) {
        it(`draws the ${name} doc at ${width} px, rail ${state}: no list text squeezed, the rail whole, a right gutter`, async () => {
          const m = await draw(name, width, state);
          expect(m.squeezed).toEqual([]);
          expect(m.rail !== undefined).toBe(width >= 1100);
          if (m.rail) {
            if (m.rail.open) {
              // Opened, it keeps clear of the text, or covers it as an opaque panel with a shadow.
              if (m.rail.overlay) expect(m.rail).toMatchObject({ width: 260, opaque: true });
              else expect(m.rail.right).toBeLessThan(m.rail.textLeft);
              expect(m.rail.width).toBeGreaterThanOrEqual(200);
              expect(m.rail.width).toBeLessThanOrEqual(260);
              for (const b of m.rail.buttons) expect(b.width).toBeGreaterThan(160);
            } else {
              // At rest the rail is dashes: no words take room in it.
              for (const b of m.rail.buttons) expect(b).toMatchObject({ height: 2, size: 0 });
            }
            if (state !== "rest") expect(m.rail.open).toBe(true);
            // A breakout stops as far from the right edge as the rail sits from the left.
            for (const right of m.breakouts) expect(right).toBeLessThanOrEqual(m.page - m.rail.left);
          }
          for (const right of m.breakouts) expect(right).toBeLessThanOrEqual(m.page);
          if (m.sidebar !== undefined && width >= 1100) expect(m.sidebar).toBe(260);
        }, 30_000);
      }
    }
  }
});
