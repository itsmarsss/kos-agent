import { spawn, type ChildProcess } from "node:child_process";
import { createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { removeTree, stopChromeGroup } from "@kos/browser/testing";
import { expect } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";

import { deviceProof, hostProof } from "../src/protocol.js";

/**
 * What the extension's Chrome suites share: a Chrome with the built
 * extension in it, paired to a KOS played here, and what each tells the
 * other. Every test starts one of its own (startExtension) and stops it
 * (stopExtension), so nothing one leaves, passing or failing (a draft, a
 * session, a hidden site, a stored key), is there for the next to see.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const DIST = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
/** Whether there is a Chrome and a build to run. */
export const READY = CHROME !== undefined && existsSync(join(DIST, "worker.js"));

/**
 * The same answers as `kos`, on a port of their own that is not KOS's sites
 * port beside it: the pages a tab opens. KOS for Chrome never works on a
 * paired KOS's own pages, its dashboard's port or its sites'.
 */
async function pagesBeside(kos: Server): Promise<Server> {
  const kosPort = (kos.address() as AddressInfo).port;
  for (;;) {
    const pages = createServer((req, res) => kos.emit("request", req, res));
    await new Promise<void>((r) => pages.listen(0, "127.0.0.1", r));
    if ((pages.address() as AddressInfo).port !== kosPort + 1) return pages;
    await new Promise((r) => pages.close(r));
  }
}

/** Ed25519 public keys as the protocol sends them, 32 raw bytes, made into Node's kind. */
export function rawKey(raw: Buffer): KeyObject {
  return createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]), format: "der", type: "spki" });
}

/** A page's own report of each press it hears. */
export const PRESSES = "addEventListener('pointerdown', () => navigator.sendBeacon('/pressed'), true)";

/** A JPEG's size, from its frame header. */
export function jpegSize(base64: string): { width: number; height: number } {
  const b = Buffer.from(base64, "base64");
  for (let i = 2; i < b.length - 9; ) {
    if (b[i] !== 0xff) return { width: 0, height: 0 };
    const marker = b[i + 1]!;
    if (marker >= 0xc0 && marker <= 0xc3) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return { width: 0, height: 0 };
}

/** A DevTools connection to the test's Chrome, for playing the owner and finding the extension's windows. */
class Devtools {
  private id = 0;
  private readonly waiting = new Map<number, (m: Record<string, unknown>) => void>();
  /** Events heard, in order, each with the session it came on. */
  readonly heard: { method: string; params: Record<string, unknown>; sessionId?: string }[] = [];
  private constructor(private readonly ws: globalThis.WebSocket) {
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as Record<string, unknown>;
      if (typeof m["id"] === "number") this.waiting.get(m["id"])?.(m);
      else if (typeof m["method"] === "string") this.heard.push(m as { method: string; params: Record<string, unknown>; sessionId?: string });
    };
  }
  static async open(url: string): Promise<Devtools> {
    const ws = new globalThis.WebSocket(url);
    await new Promise((r) => (ws.onopen = r));
    return new Devtools(ws);
  }
  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, (m) => (m["error"] ? reject(new Error(JSON.stringify(m["error"]))) : resolve((m["result"] as Record<string, unknown>) ?? {})));
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  async evaluate(sessionId: string, expression: string): Promise<unknown> {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r["exceptionDetails"]) throw new Error(JSON.stringify(r["exceptionDetails"]));
    return (r["result"] as { value?: unknown }).value;
  }
  /** Until the page has loaded, so its scripts and the extension's APIs are there: not the blank one a new tab has before it, which is whole too. */
  async loaded(sessionId: string): Promise<void> {
    for (const end = Date.now() + 10_000; Date.now() < end; await pause(LOOK_MS)) if (await this.evaluate(sessionId, "document.readyState === 'complete' && location.href !== 'about:blank'").catch(() => false)) return;
    throw new Error("the page did not load");
  }
  async attach(match: (url: string) => boolean): Promise<string> {
    for (const end = Date.now() + 10_000; Date.now() < end; await pause(LOOK_MS)) {
      const { targetInfos } = (await this.send("Target.getTargets")) as { targetInfos: { targetId: string; url: string; type: string }[] };
      const found = targetInfos.find((t) => t.type === "page" && match(t.url));
      if (found) return String((await this.send("Target.attachToTarget", { targetId: found.targetId, flatten: true }))["sessionId"]);
    }
    throw new Error("no such page");
  }
  close(): void {
    this.ws.close();
  }
}

const host = generateKeyPairSync("ed25519");
export const hostRaw = host.publicKey.export({ format: "der", type: "spki" }).subarray(12);
let server: Server;
let sockets: WebSocketServer;
/** The KOS this Chrome pairs to. */
export let base = "";
/** Where the test's pages are: the same answers on a port of their own, since KOS for Chrome never works on a paired KOS's own pages. */
export let site = "";
let pages: Server | undefined;
let chrome: ChildProcess;
let profile = "";
export let devtools: Devtools;
/** Each paired device's key and line, by the device id this KOS gave it. */
export const keys = new Map<string, KeyObject>();
export const lines = new Map<string, WebSocket>();
export let deviceKey: KeyObject | undefined;
export let device: WebSocket | undefined;
export let popup = "";
/** KOS out of reach: its lines cut, and every new one with them, until it is set back. */
let gone = false;
export function outOfReach(on: boolean): void {
  gone = on;
  if (on) for (const ws of lines.values()) ws.terminate();
}
export const unpaired = new Set<string>();
export const forgotten = new Set<string>();
export const events: { name: string; data: Record<string, unknown> }[] = [];
/** Each hello the extension sent, in order. */
export const hellos: Record<string, unknown>[] = [];
const replies = new Map<number, (r: Record<string, unknown>) => void>();
let nextCall = 1;
/** The host of the page each press was heard on, as pages with PRESSES tell it. */
export const pressed: string[] = [];

/** A call to the extension, as KOS would make it; one with no answer fails, rather than hanging the test. */
export const call = (method: string, params: Record<string, unknown>, on: WebSocket = device!): Promise<Record<string, unknown>> => {
  const id = nextCall++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer to ${method}`)), 15_000);
    replies.set(id, (r) => {
      clearTimeout(timer);
      resolve(r);
    });
    on.send(JSON.stringify({ t: "call", id, method, params }));
  });
};
/** How often a wait looks whether it is over. */
const LOOK_MS = 10;
/** A wait of `ms` itself: `until` may be over a look late. */
export const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export const until = async (check: () => boolean, ms = 10_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await pause(Math.min(LOOK_MS, end - Date.now()));
};

/**
 * A clock the test moves on, put in a page or the extension's worker: what
 * Date.now says there, and the timeouts set since it was put in. Run in the
 * page, so it is whole in itself.
 */
function standInClock(): void {
  if ("__forward" in globalThis) return;
  const real = { set: globalThis.setTimeout.bind(globalThis), clear: globalThis.clearTimeout.bind(globalThis), now: Date.now.bind(Date) };
  const waiting = new Map<number, { due: number; run: () => void; timer: number }>();
  let ahead = 0;
  Date.now = () => real.now() + ahead;
  const timed = (id: number, run: () => void, ms: number): number => Number(real.set(() => (waiting.delete(id), run()), ms));
  let ids = 1_000_000_000;
  const set = (run: (...a: unknown[]) => void, ms = 0, ...args: unknown[]): number => {
    const id = ids++;
    const go = (): void => run(...args);
    waiting.set(id, { due: Date.now() + ms, run: go, timer: timed(id, go, ms) });
    return id;
  };
  const clear = (id?: number): void => {
    real.clear(waiting.get(Number(id))?.timer ?? id);
    waiting.delete(Number(id));
  };
  /** On by `ms`: each timeout due by then goes off at its own time, in order, what it leads to done before the next. */
  const forward = async (ms: number): Promise<void> => {
    const to = Date.now() + ms;
    for (;;) {
      const [next] = [...waiting].filter(([, w]) => w.due <= to).sort(([, a], [, b]) => a.due - b.due);
      if (!next) break;
      const [id, { due, run }] = next;
      clear(id);
      ahead += Math.max(0, due - Date.now());
      run();
      await new Promise((r) => real.set(() => r(undefined), 0));
    }
    ahead += Math.max(0, to - Date.now());
    for (const [id, w] of waiting) {
      real.clear(w.timer);
      w.timer = timed(id, w.run, Math.max(0, w.due - Date.now()));
    }
  };
  Object.assign(globalThis, { setTimeout: set, clearTimeout: clear, __forward: forward });
}
const CLOCK = `(${standInClock.toString()})()`;
export type Clock = (ms: number) => Promise<void>;
const clockOf = (session: string): Clock => async (ms) => void (await devtools.evaluate(session, `globalThis.__forward(${ms})`));

/** The stand-in clock, put in a page or worker as it is now: what it set before runs by the real one. What is returned moves it on. */
export async function clockIn(session: string): Promise<Clock> {
  await devtools.evaluate(session, CLOCK);
  return clockOf(session);
}

/** Another page, as openPage opens one, with the stand-in clock in it from its start. */
export async function openWithClock(url: string): Promise<{ page: string; forward: Clock }> {
  const { targetId } = await devtools.send("Target.createTarget", { url: "about:blank" });
  const page = String((await devtools.send("Target.attachToTarget", { targetId, flatten: true }))["sessionId"]);
  await devtools.send("Page.enable", {}, page);
  await devtools.send("Page.addScriptToEvaluateOnNewDocument", { source: CLOCK }, page);
  await devtools.send("Page.navigate", { url }, page);
  await devtools.loaded(page);
  return { page, forward: clockOf(page) };
}

export const startExtension = (): Promise<void> => startFrom(DIST);

/** The built extension in a folder of the test's own, for one that rebuilds it under Chrome. */
export function copyOfBuild(): string {
  const copy = mkdtempSync(join(tmpdir(), "kos-extension-build-"));
  cpSync(DIST, copy, { recursive: true });
  return copy;
}

/** Started as startExtension does, loaded from `dist`. */
export async function startFrom(dist: string): Promise<void> {
  for (const kept of [keys, lines, unpaired, forgotten, replies]) kept.clear();
  events.length = hellos.length = pressed.length = 0;
  device = deviceKey = undefined;
  gone = false;
  server = createServer((req, res) => {
    // KOS's pairing, as the real one answers it (readable from any origin, no preflight); the page KOS's tab opens.
    if (req.url === "/api/devices/pair" && req.method === "POST") {
      res.setHeader("access-control-allow-origin", "*");
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const pair = JSON.parse(body) as { code: string; publicKey: string; platform: string };
        // One code per pairing this server plays: the first KOS, the second it is by another name, and two for pairing again.
        const codes: Record<string, string> = { "TEST-CODE": "dev_test", "TEST-TWO": "dev_two", "TEST-THREE": "dev_three", "TEST-AGAIN": "dev_again", "TEST-OTHER": "dev_other" };
        const id = codes[pair.code];
        // Another KOS that answers at the address: a key of its own.
        const hostKey = pair.code === "TEST-OTHER" ? Buffer.alloc(32, 7) : hostRaw;
        // No code in it: refused before any is counted, as the real one answers what asks only who is there.
        if (!pair.code) return void res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "code, name, platform and publicKey are required" }));
        // A KOS that already holds this key, as the real one answers it.
        if (pair.code === "TEST-TAKEN") return void res.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ error: "this device is already paired" }));
        if (!id || pair.platform !== "chrome") return void res.writeHead(403).end("{}");
        keys.set(id, rawKey(Buffer.from(pair.publicKey, "base64")));
        if (id === "dev_test") deviceKey = keys.get(id);
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ device: id, hostKey: hostKey.toString("base64"), protocol: 1 }));
      });
      return;
    }
    // A page made of frames, as SmartBook is: the overlay must leave every one of them when the session ends.
    // A link that goes on to another site, one the owner may hide.
    // Every press a page here heard, told by the page itself: one on a hidden site counts too.
    if (req.url === "/pressed") return void (pressed.push(req.headers.host ?? ""), res.writeHead(204).end());
    if (req.url === "/elsewhere") return void res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Elsewhere</title><script>${PRESSES}</script><p>Elsewhere`);
    if (req.url === "/away") return void res.writeHead(302, { location: `${site.replace("127.0.0.1", "localhost")}/secret` }).end();
    if (req.url === "/link") return void res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Link</title><a href='/away' style='display:block;margin:80px;padding:20px'>Away</a>");
    // A frame of this site and one of another, which runs in a process of its own.
    if (req.url === "/mixed") {
      const other = site.replace("127.0.0.1", "localhost");
      const frame = "position:absolute;width:400px;height:200px;border:3px solid;padding:5px";
      return void res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Mixed</title><iframe id='same' src='/inner' style='${frame};left:40px;top:40px'></iframe><iframe id='cross' src='${other}/inner' style='${frame};left:40px;top:320px'></iframe>`);
    }
    // A page that hooks what scripts see and sets a getter where KOS keeps its probe's nonce, to catch what the model looks for.
    if (req.url === "/hooked") {
      return void res.writeHead(200, { "content-type": "text/html" }).end(
        "<!doctype html><title>Hooked</title><p id='words'>Some words</p><script>window.seen=[];const keep=(v)=>{try{window.seen.push(String(v))}catch{}};" +
          "for(const p of [Document.prototype,Element.prototype]){const one=p.querySelector,all=p.querySelectorAll;p.querySelector=function(s){keep(s);return one.call(this,s)};p.querySelectorAll=function(s){keep(s);return all.call(this,s)}}" +
          "const inc=String.prototype.includes;String.prototype.includes=function(s,i){keep(s);return inc.call(this,s,i)};" +
          "Object.defineProperty(window,'__kosProbe',{configurable:true,get(){try{keep(arguments.callee.caller)}catch{}return 'guess'}});</script>",
      );
    }
    if (req.url === "/framed") return void res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Framed</title><iframe src='/inner' style='width:400px;height:200px'></iframe>");
    res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Shop</title><button id='buy' style='margin:80px;padding:20px'>Buy</button>");
  });
  sockets = new WebSocketServer({ server, path: "/api/devices/socket" });
  sockets.on("connection", (ws) => {
    if (gone) return ws.terminate();
    const challenge = randomBytes(32).toString("base64");
    ws.send(JSON.stringify({ t: "challenge", protocol: 1, nonce: challenge }));
    ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString()) as Record<string, unknown>;
      if (m["t"] === "hello") {
        hellos.push(m);
        const id = String(m["device"]);
        // A device this KOS has forgotten, turned away as the real one does, its reason in the close.
        if (forgotten.has(id)) return ws.close(4003, "unknown device: KOS has no device by this id; pair again");
        const key = keys.get(id);
        const ok = key && verify(null, Buffer.from(deviceProof(challenge, id)), key, Buffer.from(String(m["signature"]), "base64"));
        if (!ok) return ws.close(4003, "not a paired device");
        ws.send(JSON.stringify({ t: "welcome", name: "Test Chrome", signature: sign(null, Buffer.from(hostProof(String(m["nonce"]), id)), host.privateKey).toString("base64") }));
        // The device's line before this one is put out, as the real one does it, and it may hear so only later.
        const before = lines.get(id);
        if (before && before !== ws) setTimeout(() => before.close(4009, "replaced"), 200);
        lines.set(id, ws);
        if (id === "dev_test") device = ws;
      } else if (m["t"] === "ping") ws.send(JSON.stringify({ t: "pong" }));
      else if (m["t"] === "reply") replies.get(Number(m["id"]))?.(m);
      else if (m["t"] === "event") events.push({ name: String(m["name"]), data: m["data"] as Record<string, unknown> });
      else if (m["t"] === "unpair") for (const [id, line] of lines) if (line === ws) unpaired.add(id);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  pages = await pagesBeside(server);
  site = `http://127.0.0.1:${(pages.address() as AddressInfo).port}`;

  await startChrome(dist);
  await pairWith(base, "test-code");
  await until(() => device !== undefined);
}

/** A Chrome of its own with the extension of `dist` in it, its popup open (`popup`), paired with nothing yet. */
export async function startChrome(dist = DIST): Promise<void> {
  profile = mkdtempSync(join(tmpdir(), "kos-extension-"));
  // Chrome takes a port itself and writes it in its profile: one picked here can be another test's, and this one would then drive that test's Chrome.
  const portFile = join(profile, "DevToolsActivePort");
  chrome = spawn(CHROME!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--enable-unsafe-extension-debugging", "--no-first-run", "--use-mock-keychain", "--mute-audio", "about:blank"], { stdio: "ignore", detached: true });
  let version: { webSocketDebuggerUrl: string } | undefined;
  // A CI machine can take a while to bring Chrome up; ten seconds once was not enough.
  for (const end = Date.now() + 30_000; Date.now() < end && !version; ) {
    const port = existsSync(portFile) ? readFileSync(portFile, "utf8").split("\n")[0] : "0";
    version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json() as Promise<{ webSocketDebuggerUrl: string }>).catch(() => undefined);
    if (!version) await pause(LOOK_MS);
  }
  devtools = await Devtools.open(version!.webSocketDebuggerUrl);
  // Developer mode is on, as wherever it is loaded unpacked: without it Chrome disables such an extension as it reloads itself.
  const { targetId } = (await devtools.send("Target.createTarget", { url: "chrome://extensions/" })) as { targetId: string };
  const chromes = await devtools.attach((u) => u.startsWith("chrome://extensions"));
  // The blank page before it is complete too, so its own API is what is waited for.
  for (const end = Date.now() + 15_000; Date.now() < end && !(await devtools.evaluate(chromes, "!!globalThis.chrome?.developerPrivate").catch(() => false)); ) await pause(LOOK_MS);
  await devtools.evaluate(chromes, "chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })");
  await devtools.send("Target.closeTarget", { targetId });
  const { id } = (await devtools.send("Extensions.loadUnpacked", { path: dist })) as { id: string };
  await devtools.send("Target.createTarget", { url: `chrome-extension://${id}/popup.html` });
  popup = await devtools.attach((u) => u.endsWith("/popup.html"));
  await devtools.loaded(popup);
  // A page opened the moment Chrome says the extension is in can come up before the extension is ready, without its APIs: reloaded until it has them.
  for (let i = 0; i < 50 && !(await devtools.evaluate(popup, "!!globalThis.chrome?.runtime?.id")); i++) {
    await devtools.send("Page.reload", {}, popup).catch(() => undefined);
    await until(() => false, 200);
    await devtools.loaded(popup);
  }
}

/** Paired with the KOS at `url` by its one-time code, from the popup's own message, as its Pair button sends it. */
export async function pairWith(url: string, code: string): Promise<void> {
  const link = `kos-device://pair?url=${encodeURIComponent(url)}&code=${code}`;
  const paired = (await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "pair", link: ${JSON.stringify(link)}, name: "Test Chrome" })`)) as { ok: boolean; error?: string };
  expect(paired).toMatchObject({ ok: true });
}

/** Another page of the extension's or the site's, in a tab of its own: its DevTools session, once it has loaded. */
export async function openPage(url: string): Promise<string> {
  await devtools.send("Target.createTarget", { url });
  const page = await devtools.attach((u) => u === url);
  await devtools.loaded(page);
  return page;
}

/** The DevTools session of the extension's own worker: Chrome runs workers of its own beside it, with no extension's APIs of ours. */
export async function workerSession(): Promise<string> {
  return String((await devtools.send("Target.attachToTarget", { targetId: await workerTarget(), flatten: true }))["sessionId"]);
}
export async function workerTarget(): Promise<string> {
  const { targetInfos } = (await devtools.send("Target.getTargets")) as { targetInfos: { targetId: string; type: string; url: string }[] };
  const ours = targetInfos.find((t) => t.type === "service_worker" && t.url.endsWith("/worker.js"));
  if (!ours) throw new Error("the extension's worker is not running");
  return ours.targetId;
}

export async function stopExtension(): Promise<void> {
  devtools?.close();
  // Its whole group, helpers and all, and none left when this resolves: nothing is still writing the profile when it is deleted.
  if (chrome) await stopChromeGroup(chrome);
  sockets?.close();
  server?.closeAllConnections();
  server?.close();
  pages?.closeAllConnections();
  pages?.close();
  if (profile) await removeTree(profile);
}

/** Whether the overlay's button for an act is drawn on the page: found through its closed shadow root, and given a box. */
export const boxOf = async (page: string, attr: string, value: string): Promise<{ left: number; right: number; top: number; bottom: number } | undefined> => {
  type Node = { nodeId: number; attributes?: string[]; children?: Node[]; shadowRoots?: Node[] };
  const { root } = (await devtools.send("DOM.getDocument", { depth: -1, pierce: true }, page)) as { root: Node };
  const find = (n: Node): Node | undefined => {
    const a = n.attributes ?? [];
    if (a.includes(attr) && a[a.indexOf(attr) + 1] === value) return n;
    for (const c of [...(n.shadowRoots ?? []), ...(n.children ?? [])]) {
      const hit = find(c);
      if (hit) return hit;
    }
    return undefined;
  };
  const node = find(root);
  if (!node) return undefined;
  const model = (await devtools.send("DOM.getBoxModel", { nodeId: node.nodeId }, page).catch(() => undefined)) as { model?: { border: number[] } } | undefined;
  const q = model?.model?.border;
  return q ? { left: q[0]!, top: q[1]!, right: q[2]!, bottom: q[5]! } : undefined;
};
/** Whether the overlay's button for an act is drawn on the page. */
export const drawn = async (page: string, act: string): Promise<boolean> => (await boxOf(page, "data-act", act)) !== undefined;
