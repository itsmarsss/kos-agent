// A fake KOS for Mac, "Bench Mac", whose screen is whatever page it is shown.
//
// It pairs with the real handshake and answers the device protocol, so the model works through
// the real computer.* tools, session and runner: the screen in words with a @ref on each control
// (scripts/lib/domscreen.mjs, as KOS for Mac indexes the window in front) and pictures in,
// actions by ref, clicks, keys, drags and scrolls out. It settles the picture after an action as
// the app does (scripts/lib/settle.mjs). `pictures` makes it a Mac that sends pictures alone, as
// one from before the element index, and `settles: false` one that takes each picture at once
// and leaves the waiting to KOS, as one from before it settled. The page is in a browser window with no address bar, so a task moves between pages by
// their links, over a terminal's worth of coloured text, so a picture weighs nearer what a real
// screen's does. (scripts/evals/lib/desktop.mjs is the same device with a desktop of apps.)

import { generateKeyPairSync } from "node:crypto";
import { join } from "node:path";

import { domScreen } from "../../lib/domscreen.mjs";
import { settledPicture } from "../../lib/settle.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Keys by the names the model uses: the DOM key, its code, and the text a press types. */
const KEYS = {
  return: ["Enter", 13, "\r"], enter: ["Enter", 13, "\r"], tab: ["Tab", 9], escape: ["Escape", 27], esc: ["Escape", 27], backspace: ["Backspace", 8], delete: ["Delete", 46], space: [" ", 32, " "],
  up: ["ArrowUp", 38], down: ["ArrowDown", 40], left: ["ArrowLeft", 37], right: ["ArrowRight", 39], home: ["Home", 36], end: ["End", 35], pageup: ["PageUp", 33], pagedown: ["PageDown", 34],
};
/** What a held Command does in a page, as Chrome's editing commands. */
const COMMANDS = { a: "selectAll", c: "copy", v: "paste", x: "cut", z: "undo" };
const HELD = /^(cmd|command|meta|ctrl|control|shift|alt|option)$/;

/**
 * @param {{ root: string, kos: import("../../evals/lib/kos.mjs").Kos, chrome: Awaited<ReturnType<typeof import("../../evals/lib/chrome.mjs").launchChrome>>, name?: string, pictures?: boolean, settles?: boolean }} o
 */
export async function benchMac({ root, kos, chrome, name = "Bench Mac", pictures = false, settles = true }) {
  const { nonce, rawPublicKey, signText } = await import(join(root, "packages/computer/dist/keys.js"));
  const { PROTOCOL_VERSION, SOCKET_PATH, deviceProof } = await import(join(root, "packages/computer/dist/protocol.js"));
  const key = generateKeyPairSync("ed25519").privateKey;
  const { code } = await kos.api("/api/devices/pairings", {});
  const paired = await kos.api("/api/devices/pair", { code, name, platform: "macos", publicKey: rawPublicKey(key) });
  const id = paired.device ?? paired.id;
  const screen = await chrome.open("about:blank");
  const size = { w: 1280, h: 800 };
  const metrics = () => chrome.send("Emulation.setDeviceMetricsOverride", { width: size.w, height: size.h, deviceScaleFactor: 1, mobile: false }, screen.session);
  await metrics();
  /** Every device call since the last take(): its method, when, how long, and a picture's weight in base64 characters. */
  let calls = [];
  const mouse = (type, x, y, extra = {}) => chrome.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, ...extra }, screen.session);
  const press = async (combo) => {
    const parts = String(combo).toLowerCase().replace(/\s+/g, "").split("+");
    const last = parts.at(-1);
    const held = parts.slice(0, -1).filter((p) => HELD.test(p));
    const command = held.some((h) => /^(cmd|command|meta)$/.test(h)) ? COMMANDS[last] : undefined;
    const k = KEYS[last] ?? (last.length === 1 ? [last, last.toUpperCase().charCodeAt(0), held.length ? undefined : last] : undefined);
    if (!k) return;
    const modifiers = (held.some((h) => /^(alt|option)$/.test(h)) ? 1 : 0) | (held.some((h) => /^(ctrl|control)$/.test(h)) ? 2 : 0) | (held.some((h) => /^(cmd|command|meta)$/.test(h)) ? 4 : 0) | (held.includes("shift") ? 8 : 0);
    for (const type of ["keyDown", "keyUp"]) {
      await chrome.send("Input.dispatchKeyEvent", { type, key: k[0], code: k[0], windowsVirtualKeyCode: k[1], modifiers, ...(type === "keyDown" && k[2] && !command ? { text: k[2] } : {}), ...(type === "keyDown" && command ? { commands: [command] } : {}) }, screen.session);
    }
  };
  const click = async (x, y, n = 1, button = "left") => {
    await mouse("mousePressed", x, y, { clickCount: n, button });
    await mouse("mouseReleased", x, y, { clickCount: n, button });
  };
  // The browser window in words: the desk behind it is not the window in front, and is not read.
  const words = await domScreen({ root, evaluate: (expr) => chrome.evaluate(screen.session, expr), click, insert: (text) => chrome.send("Input.insertText", { text }, screen.session), front: ".win" });
  const handle = async (method, p) => {
    switch (method) {
      case "session.begin":
        size.w = typeof p.maxEdge === "number" ? p.maxEdge : 1280;
        size.h = Math.round(size.w * 0.625);
        await metrics();
        return { granted: true, until: Date.now() + 30 * 60_000, space: { width: size.w, height: size.h }, target: { kind: "screen" } };
      case "screen.capture": {
        const clip = p.region ? { x: p.region.x, y: p.region.y, width: p.region.width, height: p.region.height, scale: 1 } : undefined;
        const take = async () => (await chrome.send("Page.captureScreenshot", { format: "jpeg", quality: 80, ...(clip ? { clip } : {}) }, screen.session)).data;
        // Asked to settle after an action, the picture is the one the screen came to rest on, and the answer says it waited.
        const settling = settles && !clip && typeof p.settle === "number" && p.settle > 0 && p.picture !== "never";
        const shot = settling ? () => settledPicture(p.settle, take) : take;
        const seen = p.index && !clip ? await words.look(p, { width: size.w, height: size.h }, shot) : { image: await shot() };
        return { ...seen, ...(settling ? { settled: true } : {}), mediaType: "image/jpeg", width: clip ? clip.width : size.w, height: clip ? clip.height : size.h, cursor: { x: 0, y: 0 }, app: { name: "Bench Browser", bundle: "dev.kos.bench.browser" } };
      }
      case "element.act":
        return words.act(p);
      case "element.at":
        return words.at(p);
      case "pointer.click": {
        const at = await words.point(p);
        for (let n = 1; n <= (p.count ?? 1); n++) await click(at.x, at.y, n, p.button ?? "left");
        return { cursor: at };
      }
      case "pointer.move":
        await mouse("mouseMoved", p.x, p.y);
        return { cursor: { x: p.x, y: p.y } };
      case "pointer.drag":
        // Each end is held to what KOS judged to be there, as a click is.
        await words.point({ ...p.from, expect: p.expect?.from });
        await words.point({ ...p.to, expect: p.expect?.to });
        // A real drag: pressed, moved across in steps, released. A page that follows the pointer sees every one.
        await mouse("mousePressed", p.from.x, p.from.y);
        for (let i = 1; i <= 8; i++) await mouse("mouseMoved", p.from.x + ((p.to.x - p.from.x) * i) / 8, p.from.y + ((p.to.y - p.from.y) * i) / 8);
        await mouse("mouseReleased", p.to.x, p.to.y);
        return { cursor: p.to };
      case "pointer.scroll": {
        const at = await words.point(p);
        await mouse("mouseWheel", at.x, at.y, { deltaX: (p.dx ?? 0) * 40, deltaY: (p.dy ?? 0) * 40 });
        return { cursor: at };
      }
      case "keys.type":
        await words.keys(p);
        await chrome.send("Input.insertText", { text: p.text }, screen.session);
        return {};
      case "keys.press":
        await words.keys(p);
        for (let i = 0; i < Math.max(1, p.repeat ?? 1); i++) await press(p.keys);
        return {};
      default:
        return {};
    }
  };
  const ws = new WebSocket(`${kos.url.replace(/^http/, "ws")}${SOCKET_PATH}`);
  const mine = nonce();
  ws.onmessage = async (e) => {
    const m = JSON.parse(e.data);
    if (m.t === "challenge") {
      ws.send(JSON.stringify({ t: "hello", protocol: PROTOCOL_VERSION, device: id, nonce: mine, signature: signText(key, deviceProof(m.nonce, id)), app: { version: "0.1.0", platform: "macos", os: "26.4" }, consent: "device", permissions: { screen: true, input: true }, displays: [{ id: 1, width: size.w, height: size.h, scale: 1, main: true }], ...(pictures ? {} : { index: words.version }) }));
    } else if (m.t === "call") {
      const at = Date.now();
      try {
        const result = await handle(m.method, m.params ?? {});
        ws.send(JSON.stringify({ t: "reply", id: m.id, ok: true, result }));
        calls.push({ method: m.method, at, ms: Date.now() - at, ...(typeof result.image === "string" ? { bytes: result.image.length } : {}) });
      } catch (err) {
        ws.send(JSON.stringify({ t: "reply", id: m.id, ok: false, error: { code: err.code ?? "internal", message: String(err.message ?? err) } }));
        calls.push({ method: m.method, at, ms: Date.now() - at, error: true });
      }
    }
  };
  await new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = () => fail(new Error("Bench Mac could not reach KOS"));
  });
  for (let i = 0; i < 50; i++) {
    if ((await kos.api("/api/devices")).devices?.find((d) => d.id === id)?.online) break;
    await sleep(200);
  }
  return {
    name,
    /** Puts a page in the screen's browser window (the site's /desk) and waits for it to draw. */
    show: async (url) => {
      await chrome.send("Page.navigate", { url: `${new URL(url).origin}/desk?open=${encodeURIComponent(url)}` }, screen.session);
      await sleep(900);
    },
    /** The device calls since the last take. */
    take: () => {
      const taken = calls;
      calls = [];
      return taken;
    },
    close: async () => {
      ws.close();
      await kos.api("/api/devices/remove", { id }).catch(() => undefined);
    },
  };
}
