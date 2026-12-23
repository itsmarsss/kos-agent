import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { findChrome } from "@kos/browser";
import { removeTree, stopChromeGroup } from "@kos/browser/testing";

import type { Inference } from "../agent/loop.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { BrowserSessions } from "../kernel/browsersessions.js";
import { Kernel } from "../kernel/kernel.js";
import { createDashboardServer } from "../kernel/server.js";

/**
 * The built dashboard as an app, in a real Chrome at a phone's size, served
 * by KOS's own server: Chrome finds it installable, its service worker
 * keeps nothing of the API, and with KOS out of reach the page is KOS's
 * offline page rather than the browser's error; a remembered browser stays
 * signed in when the app is opened afresh, its tab's storage gone. Skipped without Chrome or
 * a build of the dashboard (pnpm build).
 */

const DIST = join(import.meta.dirname, "..", "..", "..", "ui", "dist");
const CHROME = findChrome(undefined);
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const stub: Inference = {
  async generate() {
    return { content: [{ type: "text", text: "hi" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
  },
};

describe.skipIf(!CHROME || !existsSync(join(DIST, "sw.js")))("the dashboard installed on a phone", () => {
  let root: string;
  let kernel: Kernel;
  let server: Server;
  let base: string;
  let chrome: ChildProcess;
  let ws: WebSocket;
  let session: string;
  let seq = 0;
  const wait = new Map<number, (m: { result?: unknown; error?: { message: string } }) => void>();

  const raw = (method: string, params: Record<string, unknown> = {}, sessionId: string | undefined = session): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      wait.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const value = async <T>(expression: string): Promise<T> => {
    const out = (await raw("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? "the page threw");
    return out.result.value;
  };
  const until = async (expression: string, ms = 20_000): Promise<void> => {
    for (const end = Date.now() + ms; !(await value<boolean>(expression).catch(() => false)); await pause(100)) if (Date.now() >= end) throw new Error(`never: ${expression}`);
  };

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-pwa-chrome-"));
    kernel = await Kernel.boot({ rootDir: join(root, "ws"), secrets: new SecretsRegistry(), inference: stub, chrome: { port: 1, exists: () => false } });
    // KOS as it runs on a VM: a dashboard token, and browsers it remembers.
    server = createDashboardServer(kernel, { staticDir: DIST, token: "owner-token", sessions: new BrowserSessions("owner-token", join(root, "sessions.json")) });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const port = 9960 + Math.floor(Math.random() * 30);
    // The profile is the test's own, inside its folder, and goes with it. Chrome leads a group of its own, so its helpers can be waited for.
    chrome = spawn(CHROME!, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${join(root, "chrome")}`, "--window-size=500,900", "--no-first-run", "--use-mock-keychain", "about:blank"], { stdio: "ignore", detached: true });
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
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" }, undefined)) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true }, undefined)) as { sessionId: string }).sessionId;
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await raw("Page.navigate", { url: `${base}/#/chats` });
    // The worker in charge of the page once loaded: the second load is its.
    await until("navigator.serviceWorker.ready.then(() => true)");
    await raw("Page.reload");
    await until("Boolean(navigator.serviceWorker.controller)");
  }, 90_000);

  afterAll(async () => {
    ws?.close();
    // Every process Chrome started has gone before its profile is deleted: a helper (the worker's storage) writes it after the browser exits, which failed CI with ENOTEMPTY.
    if (chrome) await stopChromeGroup(chrome);
    if (server?.listening) await new Promise((r) => server.close(r));
    kernel?.close();
    if (root) await removeTree(root);
  });

  it("is installable, its manifest read without a fault", async () => {
    const manifest = (await raw("Page.getAppManifest")) as { errors: { message: string }[]; url: string };
    expect(manifest.errors).toEqual([]);
    expect(manifest.url).toBe(`${base}/manifest.webmanifest`);
    const installable = (await raw("Page.getInstallabilityErrors")) as { installabilityErrors: { errorId: string }[] };
    expect(installable.installabilityErrors).toEqual([]);
  }, 30_000);

  it("stays signed in once remembered, with the tab's storage gone, through the worker", async () => {
    expect(await value<number>("fetch('/api/health').then((r) => r.status)")).toBe(401);
    // What Remember this browser sends, with the token typed once.
    const made = await value<number>("fetch('/api/browser-sessions', { method: 'POST', headers: { 'content-type': 'application/json', 'x-kos-token': 'owner-token' }, body: '{}' }).then((r) => r.status)");
    expect(made).toBe(200);
    // iOS may drop the tab's storage when it closes the app; the cookie is all that is left.
    await value("sessionStorage.clear()");
    await raw("Page.reload");
    await until("Boolean(navigator.serviceWorker.controller)");
    expect(await value<number>("fetch('/api/health').then((r) => r.status)")).toBe(200);
  }, 30_000);

  it("keeps the shell and never the API", async () => {
    await value("fetch('/api/chats').then((r) => r.status)");
    const kept = await value<string[]>("caches.keys().then((ks) => Promise.all(ks.map((k) => caches.open(k).then((c) => c.keys())))).then((all) => all.flat().map((r) => new URL(r.url).pathname))");
    expect(kept).toContain("/offline.html");
    expect(kept.some((p) => p.startsWith("/assets/"))).toBe(true);
    expect(kept.filter((p) => p.startsWith("/api") || p === "/" || p === "/index.html")).toEqual([]);
  }, 30_000);

  it("shows KOS's offline page when KOS can't be reached", async () => {
    // KOS gone, as when Tailscale is off: the server stops answering at all.
    await new Promise((r) => (server.close(r), server.closeAllConnections()));
    await raw("Page.reload");
    await until("document.title === \"KOS can't be reached\"");
    expect(await value<string>("document.querySelector('h1').textContent")).toBe("KOS can't be reached");
  }, 30_000);
});
