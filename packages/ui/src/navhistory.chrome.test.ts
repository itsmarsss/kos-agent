import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Back and Forward in a real Chrome: the tab's history as navhistory.ts keeps
 * it, an artifact's frame that pushes entries of its own, and the keys and
 * side buttons that step, each of which must step once, not twice (the
 * browser answers some of them itself). Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The page: the history kept as main.tsx keeps it, and a way to frame a page as the artifact viewer does. */
const ENTRY = `
import { pageDocument, wrapperDocument } from "@kos/shared";
import { arrivedByStep, position, startHistory, watchStepKeys } from "./navhistory.js";
startHistory();
watchStepKeys();
window.kosNav = { position, arrivedByStep };
/** A page in a frame, as the viewer frames one; guarded, or bare as a frame with no guard would be. */
window.frame = (script, guarded) => new Promise((resolve) => {
  const old = document.querySelector("iframe");
  if (old) old.remove();
  const f = document.createElement("iframe");
  f.sandbox = "allow-scripts";
  const page = "<p>a page</p><script>" + script + "<\\/script>";
  f.srcdoc = guarded ? wrapperDocument(pageDocument({ html: page, tokens: {}, mode: "dark", css: "", libraries: [] }), "dark") : page;
  f.onload = () => setTimeout(resolve, 300);
  document.body.append(f);
});
`;

describe.skipIf(!CHROME)("Back and Forward, in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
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
  const settled = (): Promise<unknown> => value("new Promise((r) => setTimeout(r, 150))");
  const hash = (): Promise<string> => value<string>("location.hash");
  const link = async (to: string): Promise<void> => {
    await value(`location.hash = ${JSON.stringify(to)}`);
    await settled();
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' } })).outputFiles[0]!.text;
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><body><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-history-chrome-"));
    const port = 9800 + Math.floor(Math.random() * 150);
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
  }, 60_000);

  beforeEach(async () => {
    // A fresh tab history each time: a new document at the chat.
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/chats/a` });
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`typeof window.kosNav === "object"`).catch(() => false)); await pause(50)) if (Date.now() >= end) throw new Error("the page did not load");
  });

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

  it("tells Back from a link, and Forward from both", async () => {
    await link("#/artifacts/x");
    expect(await value("kosNav.arrivedByStep()")).toBe(false);
    await value("history.back()");
    await settled();
    expect(await hash()).toBe("#/chats/a");
    expect(await value("kosNav.arrivedByStep()")).toBe(true);
    await value("history.forward()");
    await settled();
    expect(await hash()).toBe("#/artifacts/x");
    expect(await value("kosNav.arrivedByStep()")).toBe(true);
  }, 30_000);

  it("keeps an artifact's pushes in its frame, so Back leaves the artifact", async () => {
    await link("#/artifacts/x");
    // A bare frame's pushes join the tab's history: the next Back would only step the frame.
    const before = await value<number>("history.length");
    await value(`frame("history.pushState({ tab: 2 }, ''); history.pushState({ tab: 3 }, '')", false)`);
    expect(await value<number>("history.length")).toBe(before + 2);
    // A page in the viewer's frame cannot: its push is a replace, and it cannot step the dashboard.
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/chats/a` });
    await value("new Promise((r) => setTimeout(r, 500))");
    await link("#/artifacts/x");
    const start = await value<number>("history.length");
    await value(`frame("history.pushState({ tab: 2 }, ''); history.pushState({ tab: 3 }, ''); history.back(); history.go(-1)", true)`);
    expect(await value<number>("history.length")).toBe(start);
    // navigation.navigate replaces too; a bare frame's pushes.
    await value(`frame("setTimeout(function () { navigation.navigate('#three'); navigation.back() }, 50)", true)`);
    await value("new Promise((r) => setTimeout(r, 300))");
    expect(await value<number>("history.length")).toBe(start);
    expect(await hash()).toBe("#/artifacts/x");
    expect(await hash()).toBe("#/artifacts/x");
    await value("history.back()");
    await settled();
    expect(await hash()).toBe("#/chats/a");
  }, 30_000);

  it("steps once on Cmd+[ and Cmd+], and once on a mouse's side buttons", async () => {
    await link("#/inbox");
    await link("#/files");
    const key = async (k: string, code: string, keyCode: number): Promise<void> => {
      for (const type of ["keyDown", "keyUp"]) await raw("Input.dispatchKeyEvent", { type, key: k, code, modifiers: process.platform === "darwin" ? 4 : 2, windowsVirtualKeyCode: keyCode });
      await settled();
    };
    await key("[", "BracketLeft", 219);
    expect(await hash()).toBe("#/inbox");
    await key("]", "BracketRight", 221);
    expect(await hash()).toBe("#/files");
    const button = async (b: "back" | "forward"): Promise<void> => {
      for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x: 20, y: 20, button: b, clickCount: 1 });
      await settled();
    };
    await button("back");
    expect(await hash()).toBe("#/inbox");
    await button("back");
    expect(await hash()).toBe("#/chats/a");
    await button("forward");
    expect(await hash()).toBe("#/inbox");
  }, 30_000);
});
