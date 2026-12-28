import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { KOS_SEED, drawingOf, lookOf } from "@kos/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isPrivatePath, kosAddress, parsePairing, socketUrl } from "./address.js";
import { CallError, deviceProof, fromBase64, hostProof, readFrame, toBase64 } from "./protocol.js";
import { Link, said, type Hello, type LinkState } from "./link.js";
import { isChallenge } from "@kos/browser/frames";
import { HandFrames } from "./handframes.js";
import { Lines } from "./lines.js";
import { asksWords, cureOf, linkWords, type LineOf } from "./linkwords.js";
import { CURSOR } from "./cursorlook.js";
import { installOverlay } from "./overlay.js";
import { aimOf, middleOf } from "./pointer.js";
import { adding, asksAfter, movedTo, readPairings, removing, replacedBy, shownOf, withWas, type Paired } from "./pairings.js";
import { checkCommand, checkFrameCommand, forwarded, isKosPage, isWebPage, isWebUrl, releaseOf, Worlds } from "./relay.js";
import { GRACE_MS, Session } from "./session.js";
import { DEFAULTS, DEFAULT_HIDDEN, TAKEOVERS, asksFirst, isHidden, readSettings, siteOf, themeOf, travelOf } from "./settings.js";

/**
 * The parts of the extension that keep the owner's Chrome theirs: where it
 * will connect, what it passes on to a tab, and whose hand is on the page.
 */

describe("what lets go of a press", () => {
  it("is the same button or key released, with none of what a key types or does, and nothing for the rest", () => {
    expect(releaseOf("Input.dispatchMouseEvent", { type: "mousePressed", x: 4, y: 5, button: "left", buttons: 1, clickCount: 1 })).toEqual({ type: "mouseReleased", x: 4, y: 5, button: "left", buttons: 0, clickCount: 1 });
    expect(releaseOf("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", modifiers: 4, text: "a", unmodifiedText: "a", commands: ["selectAll"], autoRepeat: true })).toEqual({ type: "keyUp", key: "a", code: "KeyA", modifiers: 4 });
    for (const [method, type] of [["Input.dispatchMouseEvent", "mouseMoved"], ["Input.dispatchMouseEvent", "mouseReleased"], ["Input.dispatchMouseEvent", "mouseWheel"], ["Input.dispatchKeyEvent", "keyUp"], ["Input.dispatchKeyEvent", "char"], ["Input.insertText", undefined]] as const) expect(releaseOf(method, { type })).toBeUndefined();
  });
});

describe("where the extension connects", () => {
  it("goes to KOS encrypted: https anywhere, plain http only to this computer or a tailnet", () => {
    expect(kosAddress("https://kos.example.com/settings")).toBe("https://kos.example.com");
    expect(kosAddress("127.0.0.1:4317")).toBe("http://127.0.0.1:4317");
    expect(kosAddress("kos.tail1234.ts.net")).toBe("http://kos.tail1234.ts.net");
    expect(kosAddress("kos.example.com")).toBe("https://kos.example.com");
    expect(() => kosAddress("http://kos.example.com")).toThrow(/Plain http only works/);
    expect(() => kosAddress("https://me:pw@kos.example.com")).toThrow(/name and password/);
    expect(isPrivatePath("100.101.2.3")).toBe(true);
    expect(isPrivatePath("100.200.2.3")).toBe(false);
    expect(isPrivatePath("[::1]")).toBe(true);
    expect(socketUrl("https://kos.example.com")).toBe("wss://kos.example.com/api/devices/socket");
    expect(socketUrl("http://127.0.0.1:4317")).toBe("ws://127.0.0.1:4317/api/devices/socket");
  });

  it("reads the dashboard's pairing link, and refuses anything else", () => {
    expect(parsePairing("kos-device://pair?url=http%3A%2F%2F127.0.0.1%3A4317&code=k7qx-m2pa")).toEqual({ url: "http://127.0.0.1:4317", code: "K7QX-M2PA" });
    expect(() => parsePairing("https://kos.example.com/pair?code=X")).toThrow(/not a KOS pairing link/);
    expect(() => parsePairing("K7QX-M2PA")).toThrow(/Paste the link/);
    expect(() => parsePairing("kos-device://pair?url=http%3A%2F%2Fkos.example.com&code=X")).toThrow(/Plain http/);
  });
});

describe("the protocol", () => {
  it("signs what KOS for Mac signs, and reads only KOS's frames", () => {
    expect(deviceProof("bm9uY2U=", "dev_1")).toBe("kos-device/1|device|bm9uY2U=|dev_1");
    expect(hostProof("bm9uY2U=", "dev_1")).toBe("kos-device/1|host|bm9uY2U=|dev_1");
    expect(toBase64(fromBase64("AAEC/w=="))).toBe("AAEC/w==");
    expect(readFrame('{"t":"call","id":3,"method":"tabs.list","params":{"session":"s"}}')).toEqual({ t: "call", id: 3, method: "tabs.list", params: { session: "s" } });
    expect(readFrame('{"t":"call","id":"3","method":"x"}')).toBeUndefined();
    expect(readFrame('{"t":"pong"}')).toEqual({ t: "pong" });
    // KOS's face, decided there: read whole, or not at all.
    const face = drawingOf(lookOf(KOS_SEED, { shape: "mochi", eyes: "sparkle" }));
    expect(readFrame(JSON.stringify({ t: "face", face }))).toEqual({ t: "face", face });
    expect(readFrame(JSON.stringify({ t: "face", face: { ...face, fill: "blue" } }))).toBeUndefined();
    expect(readFrame(JSON.stringify({ t: "face", face: { ...face, shape: { ...face.shape, lobes: [{ k: 2.5, amp: 0.1, phase: 0 }] } } }))).toBeUndefined();
    expect(readFrame("not json")).toBeUndefined();
    // The dashboard's theme: one of its three modes, or a frame to ignore.
    for (const mode of ["light", "dark", "system"]) expect(readFrame(JSON.stringify({ t: "theme", mode }))).toEqual({ t: "theme", theme: { mode } });
    expect(readFrame('{"t":"theme","mode":"dashboard"}')).toBeUndefined();
    expect(readFrame('{"t":"theme"}')).toBeUndefined();
    // With the palette a dashboard draws it in, when KOS has one; a palette that is not one is dropped, the mode kept.
    expect(readFrame('{"t":"theme","mode":"system","drawn":"dark"}')).toEqual({ t: "theme", theme: { mode: "system", drawn: "dark" } });
    expect(readFrame('{"t":"theme","mode":"system","drawn":"system"}')).toEqual({ t: "theme", theme: { mode: "system" } });
    expect(readFrame('{"t":"theme","drawn":"dark"}')).toBeUndefined();
  });
});

describe("what reaches a tab", () => {
  it("passes on the commands KOS's hands use, and refuses the rest", () => {
    expect(() => checkCommand("Runtime.evaluate", { expression: "1" })).not.toThrow();
    expect(() => checkCommand("Input.dispatchMouseEvent", {})).not.toThrow();
    for (const method of ["Network.getAllCookies", "Storage.getCookies", "Target.createTarget", "Browser.close", "Page.setDownloadBehavior", "Network.setCookie", "Debugger.enable"]) {
      expect(() => checkCommand(method, {})).toThrow(CallError);
    }
  });

  it("sends a frame of another process only its readings and its hands' scripts: going places, input and pictures are the tab's", () => {
    for (const method of ["DOM.getDocument", "DOM.resolveNode", "Runtime.callFunctionOn", "Page.createIsolatedWorld", "Accessibility.getFullAXTree"]) expect(() => checkFrameCommand(method)).not.toThrow();
    for (const method of ["Page.navigate", "Page.reload", "Input.insertText", "Input.dispatchKeyEvent", "Page.captureScreenshot", "Page.handleJavaScriptDialog", "Network.enable"]) {
      expect(() => checkFrameCommand(method)).toThrow(CallError);
    }
  });

  it("navigates only to the web", () => {
    expect(() => checkCommand("Page.navigate", { url: "https://example.com" })).not.toThrow();
    for (const url of ["file:///etc/passwd", "chrome://settings", "chrome-extension://abc/popup.html", "javascript:alert(1)", "data:text/html,hi"]) {
      expect(() => checkCommand("Page.navigate", { url })).toThrow(/only web pages/);
    }
    expect(isWebUrl("about:blank")).toBe(true);
  });

  it("refuses a paste on every tab, by its command or its key: it would hand KOS the owner's clipboard", () => {
    for (const key of [
      { key: "v", modifiers: 4, commands: ["paste"] },
      { key: "v", modifiers: 2, commands: ["pasteAndMatchStyle"] },
      { key: "v", code: "KeyV", modifiers: 2 },
      { windowsVirtualKeyCode: 86, modifiers: 4 },
      { key: "Insert", modifiers: 8 },
      { key: "Enter", commands: ["Paste"] },
    ]) {
      expect(() => checkCommand("Input.dispatchKeyEvent", { type: "keyDown", ...key })).toThrow(/paste/);
    }
    for (const key of [{ key: "v" }, { key: "V", modifiers: 8 }, { key: "z", modifiers: 4, commands: ["undo"] }, { key: "Insert" }]) {
      expect(() => checkCommand("Input.dispatchKeyEvent", { type: "keyDown", ...key })).not.toThrow();
    }
  });

  it("drives a tab only while it is on a web page, a web page's blob or Chrome's page for one that would not load", () => {
    for (const url of ["https://example.com/", "about:blank", "blob:https://example.com/0f1e", "chrome-error://chromewebdata/"]) expect(isWebPage(url)).toBe(true);
    for (const url of ["chrome://settings/", "chrome-extension://abc/popup.html", "file:///etc/passwd", "devtools://devtools/x", "view-source:https://example.com", "blob:chrome-extension://abc/1"]) expect(isWebPage(url)).toBe(false);
  });

  it("knows a paired KOS's own pages, its dashboard and its sites, and nothing else", () => {
    const kos = ["https://kos.example.ts.net", "http://127.0.0.1:4317"];
    for (const url of ["https://kos.example.ts.net/#/inbox", "https://KOS.example.ts.net.:8443/apps/x", "http://kos.example.ts.net/", "blob:https://kos.example.ts.net/0f1e", "http://127.0.0.1:4317/", "http://127.0.0.1:4318/site/", "http://localhost:4317/", "http://kos.localhost:4318/", "http://127.0.0.2:4317/", "http://[::1]:4317/"]) {
      expect(isKosPage(url, kos), url).toBe(true);
    }
    for (const url of ["https://example.ts.net/", "https://evil.kos.example.ts.net/", "http://127.0.0.1:5173/", "http://127.0.0.1:4315/", "http://127.0.0.1:4319/", "http://localhost:4319/", "http://192.168.1.5:4317/", "about:blank", "chrome://settings/", "not a url"]) {
      expect(isKosPage(url, kos), url).toBe(false);
    }
    expect(isKosPage("https://kos.example.ts.net/", [])).toBe(false);
  });

  it("never finds a node inside the browser's own shadow roots, which hold each field's text", () => {
    for (const asked of [{ x: 1, y: 1 }, { x: 1, y: 1, includeUserAgentShadowDOM: true }]) {
      const params: Record<string, unknown> = { ...asked };
      checkCommand("DOM.getNodeForLocation", params);
      expect(params["includeUserAgentShadowDOM"]).toBe(false);
    }
  });

  it("lets KOS make only its hands' own world, with no more reach than the page", () => {
    expect(() => checkCommand("Page.createIsolatedWorld", { frameId: "f", worldName: "kos-hands" })).not.toThrow();
    expect(() => checkCommand("Page.createIsolatedWorld", { frameId: "f", worldName: "kos-hands", grantUniveralAccess: false })).not.toThrow();
    // The overlay's world, whose binding says Take over, Hand back and Stop for the owner.
    expect(() => checkCommand("Page.createIsolatedWorld", { frameId: "f", worldName: "kos" })).toThrow(CallError);
    expect(() => checkCommand("Page.createIsolatedWorld", { frameId: "f" })).toThrow(CallError);
    expect(() => checkCommand("Page.createIsolatedWorld", { frameId: "f", worldName: "kos-hands", grantUniveralAccess: true })).toThrow(CallError);
  });

  /** A tab's worlds as Chrome told of them: the page's (3, u3), KOS's hands' (5), the overlay's (7, u7) and another extension's (8). */
  const tabWorlds = (): Worlds => {
    const worlds = new Worlds();
    worlds.made({ id: 3, uniqueId: "u3", name: "", auxData: { isDefault: true } });
    worlds.made({ id: 5, uniqueId: "u5", name: "kos-hands", auxData: { isDefault: false } });
    worlds.made({ id: 7, uniqueId: "u7", name: "kos", auxData: { isDefault: false } });
    worlds.made({ id: 8, uniqueId: "u8", name: "Some Extension", auxData: { isDefault: false } });
    return worlds;
  };

  it("runs KOS's script only in the page's world and its hands', never the overlay's", () => {
    const worlds = tabWorlds();
    expect(() => worlds.check({ expression: "1", contextId: 3 })).not.toThrow();
    expect(() => worlds.check({ expression: "1", contextId: 5 })).not.toThrow();
    expect(() => worlds.check({ expression: "1" })).not.toThrow();
    expect(() => worlds.check({ expression: "kosOverlay('{\"kind\":\"handback\"}')", contextId: 7 })).toThrow(/overlay/);
    expect(() => worlds.check({ expression: "1", uniqueContextId: "u7" })).toThrow(/overlay/);
    expect(() => worlds.check({ functionDeclaration: "() => 1", executionContextId: 7 })).toThrow(/overlay/);
    expect(() => worlds.check({ expression: "1", contextId: 8 })).toThrow(/neither the page's nor KOS's own/);
    expect(worlds.isOverlay(7)).toBe(true);
    expect(worlds.isOverlay(3)).toBe(false);
  });

  it("refuses a world it has not heard Chrome make, and says one gone is gone", () => {
    const worlds = tabWorlds();
    // An overlay made a moment before the worker heard of it is refused, not let through as not known to be the overlay's.
    expect(worlds.heard({ contextId: 9 })).toBe(false);
    expect(() => worlds.check({ expression: "1", contextId: 9 })).toThrow(/not one Chrome has said this tab holds/);
    expect(() => worlds.check({ objectId: "4087261833316862514.9.1" })).toThrow(/not one Chrome has said this tab holds/);
    expect(() => worlds.check({ expression: "1", uniqueContextId: "u9" })).toThrow(/not one Chrome has said this tab holds/);
    worlds.made({ id: 9, name: "kos-hands" });
    expect(worlds.heard({ contextId: 9 })).toBe(true);
    expect(() => worlds.check({ expression: "1", contextId: 9 })).not.toThrow();
    // Gone with its document: heard of, and refused at once as Chrome would.
    worlds.destroyed(9);
    expect(worlds.heard({ contextId: 9 })).toBe(true);
    expect(() => worlds.check({ contextId: 9 })).toThrow(expect.objectContaining({ code: "cdp", message: expect.stringMatching(/gone/) }));
    worlds.cleared();
    expect(() => worlds.check({ contextId: 3 })).toThrow(/gone/);
    expect(() => worlds.check({ uniqueContextId: "u3" })).toThrow(/not one Chrome has said/);
  });

  it("reads each name a command may give a world by alone, so one cannot hide another", () => {
    const worlds = tabWorlds();
    // callFunctionOn reads executionContextId and ignores contextId: a string there once let the overlay's id through.
    expect(() => worlds.check({ functionDeclaration: "() => 1", contextId: "x", executionContextId: 7 })).toThrow(CallError);
    expect(() => worlds.check({ functionDeclaration: "() => 1", contextId: 3, executionContextId: 7 })).toThrow(/overlay/);
    expect(() => worlds.check({ expression: "1", contextId: 3, uniqueContextId: "u7" })).toThrow(/overlay/);
    expect(() => worlds.check({ functionDeclaration: "() => 1", uniqueContextId: "u7" })).toThrow(/overlay/);
    // A name of the wrong type is refused rather than passed on to be read some other way.
    expect(() => worlds.check({ expression: "1", contextId: "7" })).toThrow(CallError);
    expect(() => worlds.check({ expression: "1", uniqueContextId: 7 })).toThrow(CallError);
    expect(() => worlds.check({ expression: "1", contextId: 3, uniqueContextId: "u3" })).not.toThrow();
  });

  it("makes and reaches no object outside the page's world and its hands'", () => {
    const worlds = tabWorlds();
    // A node resolved into the overlay's world is an object there, which a function called on it would run in.
    expect(() => worlds.check({ backendNodeId: 5, executionContextId: 7 })).toThrow(/overlay/);
    expect(() => worlds.check({ backendNodeId: 5, executionContextId: 3, objectGroup: "kos" })).not.toThrow();
    expect(() => worlds.check({ backendNodeId: 5 })).not.toThrow();
    // An object's id names its world (isolate.world.object): one of the overlay's is refused, whatever command takes it.
    expect(() => worlds.check({ objectId: "-4087261833316862514.7.12", functionDeclaration: "function () { kosOverlay('{\"kind\":\"handback\"}') }" })).toThrow(/overlay/);
    expect(() => worlds.check({ objectId: "4087261833316862514.3.12", functionDeclaration: "function () {}" })).not.toThrow();
    expect(() => worlds.check({ objectId: "4087261833316862514.5.12" })).not.toThrow();
    expect(() => worlds.check({ objectId: 7, functionDeclaration: "function () {}" })).toThrow(CallError);
    expect(() => worlds.check({ objectId: "not-an-id" })).toThrow(/names no world/);
  });

  it("tells KOS only what its hands listen for", () => {
    const open = new Set<string>();
    expect(forwarded("Page.lifecycleEvent", { name: "load" }, open)).toEqual({ name: "load" });
    expect(forwarded("Page.navigatedWithinDocument", { frameId: "F", url: "https://shop.example/cart" }, open)).toEqual({ frameId: "F", url: "https://shop.example/cart" });
    expect(forwarded("Network.responseReceivedExtraInfo", {}, open)).toBeUndefined();
    expect(forwarded("Runtime.consoleAPICalled", {}, open)).toBeUndefined();
    // Of the network, only the requests a page's answer waits on, without their headers, and the end of only those.
    // Dated by both the browser's clocks: the one that stands still while the computer sleeps, and the wall's.
    const sent = { requestId: "1", type: "Fetch", timestamp: 812.5, wallTime: 1_762_600_000.25, request: { url: "https://shop.example/api", headers: { cookie: "x" } }, initiator: { type: "script" } };
    expect(forwarded("Network.requestWillBeSent", sent, open)).toStrictEqual({ requestId: "1", type: "Fetch", timestamp: 812.5, wallTime: 1_762_600_000.25, request: { url: "https://shop.example/api" } });
    expect(forwarded("Network.requestWillBeSent", { requestId: "2", type: "Image", request: { url: "https://shop.example/a.png" } }, open)).toBeUndefined();
    expect(forwarded("Network.loadingFinished", { requestId: "2" }, open)).toBeUndefined();
    // That a response began and that more of it came, by its id alone: no status, no header, no size.
    expect(forwarded("Network.responseReceived", { requestId: "1", response: { status: 200, headers: { "set-cookie": "x" } } }, open)).toStrictEqual({ requestId: "1" });
    expect(forwarded("Network.dataReceived", { requestId: "1", dataLength: 11 }, open)).toStrictEqual({ requestId: "1" });
    expect(forwarded("Network.responseReceived", { requestId: "2", response: { status: 200 } }, open)).toBeUndefined();
    expect(forwarded("Network.loadingFinished", { requestId: "1", encodedDataLength: 9 }, open)).toEqual({ requestId: "1" });
    expect(forwarded("Network.loadingFailed", { requestId: "1" }, open)).toBeUndefined();
  });
});

describe("a session", () => {
  const info = { id: "s1", task: "book a table", requester: "Dinner", until: 10_000 };

  it("ends at its time, or when nothing has asked of it for a while", () => {
    const session = new Session(info, 0);
    expect(session.over(1_000, 5_000)).toBeUndefined();
    expect(session.over(6_000, 5_000)).toBe("idle");
    session.touch(6_000);
    expect(session.over(7_000, 5_000)).toBeUndefined();
    expect(session.over(10_000, 5_000)).toBe("expired");
  });

  it("never idles while the owner has it, and starts its idle clock again when they hand it back", () => {
    const session = new Session(info, 0);
    session.pause();
    expect(session.over(9_000, 5_000)).toBeUndefined();
    session.resume(9_000);
    expect(session.over(9_500, 5_000)).toBeUndefined();
    expect(session.over(10_000, 5_000)).toBe("expired");
  });

  it("starts no wait on the owner's scroll when their voice handed it back: there was no press for a hand to be leaving", () => {
    const session = new Session(info, 0);
    const wheel = { type: "wheel" as const, x: 10, y: 10 };
    session.pause();
    session.resume(10_000);
    expect(session.takesOver(wheel, 10_001)).toBe(false);
    session.pause();
    session.resume(20_000, true);
    expect(session.takesOver(wheel, 20_001)).toBe(true);
  });

  it("lets the owner's scroll pass in the moment after they allow it or hand it back, but never a click or a key", () => {
    const session = new Session(info, 0);
    const wheel = { type: "wheel" as const, x: 10, y: 10 };
    expect(session.takesOver(wheel, GRACE_MS - 1)).toBe(false);
    expect(session.takesOver(wheel, GRACE_MS)).toBe(true);
    expect(session.takesOver({ type: "pointerdown", x: 10, y: 10 }, 1)).toBe(true);
    expect(session.takesOver({ type: "keydown", key: "a" }, 1)).toBe(true);
    session.pause();
    session.resume(5_000);
    expect(session.takesOver(wheel, 5_000 + GRACE_MS - 1)).toBe(false);
    expect(session.takesOver({ type: "pointerdown", x: 10, y: 10 }, 5_001)).toBe(true);
    expect(session.takesOver(wheel, 5_000 + GRACE_MS)).toBe(true);
    // KOS's own click, reported back by the page, is never the owner's.
    session.dispatching("Input.dispatchMouseEvent", { type: "mousePressed", x: 40, y: 40 }, 9_000);
    expect(session.takesOver({ type: "pointerdown", x: 40, y: 40 }, 9_001)).toBe(false);
  });

  it("knows KOS's own clicks and keys when the page reports them, and the owner's when it did not send them", () => {
    const session = new Session(info, 0);
    session.dispatching("Input.dispatchMouseEvent", { type: "mousePressed", x: 100.5, y: 40 }, 0);
    session.dispatching("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter" }, 0);
    expect(session.isOwners({ type: "pointerdown", x: 101, y: 40 }, 50)).toBe(false);
    expect(session.isOwners({ type: "keydown", key: "Enter" }, 60)).toBe(false);
    // The same click again is not KOS's: each of its own is matched once.
    expect(session.isOwners({ type: "pointerdown", x: 101, y: 40 }, 70)).toBe(true);
    expect(session.isOwners({ type: "keydown", key: "a" }, 80)).toBe(true);
    // KOS's input is remembered only for a moment.
    session.dispatching("Input.dispatchMouseEvent", { type: "mousePressed", x: 5, y: 5 }, 100);
    expect(session.isOwners({ type: "pointerdown", x: 5, y: 5 }, 5_000)).toBe(true);
  });

  it("takes a click from a frame it could not place for KOS's when KOS just clicked, and for the owner's when it did not", () => {
    const session = new Session(info, 0);
    session.dispatching("Input.dispatchMouseEvent", { type: "mousePressed", x: 300, y: 400 }, 0);
    expect(session.isOwners({ type: "pointerdown" }, 50)).toBe(false);
    expect(session.isOwners({ type: "pointerdown" }, 60)).toBe(true);
  });

  const line = (from: number, to: number, step = 4): { x: number; y: number }[] => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => ({ x: from + i * step, y: 100 }));

  it("takes a movement of the owner's pointer for theirs once it has gone far enough, and a rest or a jitter for nothing", () => {
    const at = GRACE_MS + 1;
    expect(new Session(info, 0).moved(line(0, 36), at, 40)).toBe(false);
    expect(new Session(info, 0).moved(line(0, 40), at, 40)).toBe(true);
    expect(new Session(info, 0).moved(line(0, 8), at, 6)).toBe(true);
    // A nudge now and then is not one movement, and the first sight of the pointer, wherever it is, is none.
    const nudged = new Session(info, 0);
    for (let i = 0; i < 20; i++) expect(nudged.moved([{ x: i * 30, y: 0 }], at + i * 600, 40)).toBe(false);
    // Slow all the way: 20 px a second never comes to 40 in half of one.
    const slow = new Session(info, 0);
    for (let i = 0; i < 60; i++) expect(slow.moved([{ x: i * 2, y: 0 }], at + i * 100, 40)).toBe(false);
  });

  it("counts no move in the moment after they allowed it, nor KOS's own pointer, seen again when the page changes under it", () => {
    const session = new Session(info, 0);
    expect(session.moved(line(0, 400), GRACE_MS - 1, 6)).toBe(false);
    const own = new Session(info, 0);
    const at = GRACE_MS + 1;
    for (const p of line(0, 400, 40)) own.dispatching("Input.dispatchMouseEvent", { type: "mouseMoved", ...p }, at);
    expect(own.moved(line(0, 400, 40), at + 200, 6)).toBe(false);
    expect(own.moved([{ x: 400, y: 100 }], at + 60_000, 6)).toBe(false);
    // Theirs, over where KOS's went, is still theirs.
    expect(own.moved(line(0, 400).map((p) => ({ ...p, y: p.y + 60 })), at + 60_100, 40)).toBe(true);
  });
});

describe("a frame KOS's overlay is put in", () => {
  it("is never a challenge's, whose page looks for the debugger", () => {
    for (const url of ["https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2/av0/rcv/x", "https://www.google.com/recaptcha/api2/anchor?k=x", "https://www.recaptcha.net/recaptcha/api2/bframe", "https://newassets.hcaptcha.com/captcha/v1/x/static/hcaptcha.html", "https://client-api.arkoselabs.com/fc/gc/", "https://geo.captcha-delivery.com/captcha/"]) {
      expect(isChallenge(url), url).toBe(true);
    }
    for (const url of ["https://js.stripe.com/v3/elements-inner-card.html", "https://accounts.google.com/gsi/iframe/select", "https://www.google.com/maps/embed", "about:blank", "not a url"]) expect(isChallenge(url), url).toBe(false);
  });
});

describe("the look", () => {
  it("draws KOS's face over a page in the colours the dashboard and the app give it", () => {
    const kos = lookOf(KOS_SEED);
    const source = installOverlay.toString();
    expect(source).toContain(kos.fill);
    expect(source).toContain(kos.ink);
    // Told no theme, the bar is the page's own appearance, as the pages are before KOS sends one.
    expect(source).toMatch(/state\.theme \?\? "system"/);
  });
});

describe("KOS's cursor", () => {
  it("goes to each point KOS's hands act at: gliding for a move, a press or a wheel, following a drag", () => {
    const mouse = (type: string, extra: Record<string, unknown> = {}) => aimOf("Input.dispatchMouseEvent", { type, x: 10, y: 20, ...extra });
    expect(mouse("mouseMoved")).toEqual({ at: { x: 10, y: 20 }, how: "move" });
    expect(mouse("mouseWheel", { deltaY: 300 })).toEqual({ at: { x: 10, y: 20 }, how: "move" });
    expect(mouse("mousePressed", { button: "left" })).toEqual({ at: { x: 10, y: 20 }, how: "press" });
    expect(mouse("mouseMoved", { buttons: 1 })).toEqual({ at: { x: 10, y: 20 }, how: "drag" });
    expect(mouse("mouseReleased")).toEqual({ at: { x: 10, y: 20 }, how: "drag" });
    expect(aimOf("Input.dispatchDragEvent", { type: "drop", x: 10, y: 20 })).toEqual({ at: { x: 10, y: 20 }, how: "drag" });
    expect(aimOf("Input.dispatchMouseEvent", { type: "mouseMoved" })).toBeUndefined();
  });

  it("goes to an element focused or scrolled to, and says KOS is typing for keys and text", () => {
    expect(aimOf("DOM.focus", { backendNodeId: 7 })).toEqual({ node: { backendNodeId: 7 }, how: "move" });
    // Scrolled to on the way to a press elsewhere (a drag's far end): rested there, not glided to and back.
    expect(aimOf("DOM.scrollIntoViewIfNeeded", { backendNodeId: 7 })).toEqual({ node: { backendNodeId: 7 }, how: "rest" });
    expect(aimOf("DOM.focus", { nodeId: 7 })).toBeUndefined();
    expect(aimOf("Input.insertText", { text: "a" })).toEqual({ typing: true });
    expect(aimOf("Input.dispatchKeyEvent", { type: "keyDown", key: "a" })).toEqual({ typing: true });
    expect(aimOf("Input.dispatchKeyEvent", { type: "keyUp", key: "a" })).toBeUndefined();
    expect(aimOf("Runtime.evaluate", { expression: "1" })).toBeUndefined();
  });

  it("takes an element's middle from its first box with any area", () => {
    expect(middleOf([[0, 0, 0, 0, 0, 0, 0, 0], [10, 20, 30, 20, 30, 40, 10, 40]])).toEqual({ x: 20, y: 30 });
    expect(middleOf([])).toBeUndefined();
    expect(middleOf(undefined)).toBeUndefined();
  });

  it("is KOS for Mac's cursor: the numbers it is drawn and moved by, read from the Mac's own code", () => {
    const swift = (path: string): string => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");
    const mac = swift("device-macos/Sources/KOSDevice/Overlay/KOSCursor.swift");
    const palette = swift("device-macos/Sources/KOSDevice/Overlay/Palette.swift");
    const glide = swift("device-shared/Sources/DeviceCore/Glide.swift");
    /** The number a pattern's first group finds in the Swift. */
    const num = (text: string, pattern: RegExp, radix = 10): number => {
      const m = pattern.exec(text);
      if (!m?.[1]) throw new Error(`not in the Swift: ${pattern}`);
      return radix === 10 ? Number(m[1]) : parseInt(m[1], radix);
    };
    const outline = /outline: \[CGPoint\] = \[([^\]]+)\]/.exec(mac)![1]!;
    expect([...outline.matchAll(/CGPoint\(x: ([\d.]+), y: ([\d.]+)\)/g)].map((m) => [Number(m[1]), Number(m[2])])).toEqual(CURSOR.outline);
    expect(num(mac, /static let scale: CGFloat = ([\d.]+)/)).toBe(CURSOR.scale);
    expect(num(mac, /haloRadius: CGFloat = ([\d.]+)/)).toBe(CURSOR.halo.radius);
    expect(num(mac, /halo\.fillColor = Palette\.accent\.withAlphaComponent\(([\d.]+)\)/)).toBe(CURSOR.halo.fill);
    expect(num(mac, /halo\.strokeColor = Palette\.accent\.withAlphaComponent\(([\d.]+)\)/)).toBe(CURSOR.halo.edge);
    expect(num(mac, /halo\.lineWidth = ([\d.]+)/)).toBe(CURSOR.halo.line);
    expect(num(mac, /arrow\.lineWidth = ([\d.]+)/)).toBe(CURSOR.stroke);
    expect(num(mac, /arrow\.shadowOpacity = ([\d.]+)/)).toBe(CURSOR.glow.opacity);
    expect(num(mac, /arrow\.shadowRadius = ([\d.]+)/)).toBe(CURSOR.glow.radius);
    expect(num(mac, /label\.fontSize = ([\d.]+)/)).toBe(CURSOR.tag.font);
    expect(mac).toMatch(/systemFont\(ofSize: 10, weight: \.semibold\)/);
    expect(CURSOR.tag.weight).toBe(600);
    expect(num(mac, /tag\.cornerRadius = ([\d.]+)/)).toBe(CURSOR.tag.radius);
    expect(num(mac, /tag\.shadowOpacity = ([\d.]+)/)).toBe(CURSOR.tag.shadow);
    expect(num(mac, /\.width\) \+ (\d+)/) / 2).toBe(CURSOR.tag.padding);
    // The tag's frame, in the arrow's bottom-left layer space: from its top-left, as the page draws it.
    const frame = (part: "x" | "y" | "height"): number => num(mac, new RegExp(`tag\\.frame = CGRect\\(.*\\b${part}: (-?[\\d.]+)`));
    const tall = num(mac, /size = CGSize\(width: 13 \* scale, height: (\d+) \* scale\)/) * CURSOR.scale;
    expect({ left: frame("x"), top: tall - (frame("y") + frame("height")), height: frame("height") }).toEqual({ left: CURSOR.tag.left, top: CURSOR.tag.top, height: CURSOR.tag.height });
    expect(num(mac, /let radius: CGFloat = ([\d.]+)/)).toBe(CURSOR.ripple.radius);
    expect(num(mac, /ring\.fillColor = Palette\.accent\.withAlphaComponent\(([\d.]+)\)/)).toBe(CURSOR.ripple.fill);
    expect(num(mac, /ring\.lineWidth = ([\d.]+)/)).toBe(CURSOR.ripple.line);
    expect(num(mac, /grow\.fromValue = ([\d.]+)/)).toBe(CURSOR.ripple.from);
    expect(num(mac, /grow\.toValue = ([\d.]+)/)).toBe(CURSOR.ripple.to);
    expect(num(mac, /group\.duration = ([\d.]+)/) * 1000).toBe(CURSOR.ripple.ms);
    /** A colour's channels: from the Swift's hex, and from the CSS's. */
    const swiftRgb = (name: string): number[] => ["srgbRed", "green", "blue"].map((c) => num(palette, new RegExp(`static let ${name} = NSColor\\(.*\\b${c}: 0x([0-9A-Fa-f]{2}) / 255`), 16));
    const cssRgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    expect(swiftRgb("accent")).toEqual(cssRgb(CURSOR.blue));
    expect(swiftRgb("ink")).toEqual(cssRgb(CURSOR.ink));
    // The glide: KOS for Chrome's hands always take the quick one, which on the Mac is the owner's choice.
    expect({
      rate: num(glide, /static let rate = ([\d.]+)/),
      shortest: num(glide, /shortest = ([\d.]+)/),
      longest: num(glide, /longest = ([\d.]+)/),
      far: num(glide, /farDistance = ([\d.]+)/),
      quickShare: num(glide, /quickShare = ([\d.]+)/),
      bendMost: num(glide, /let bend = min\(([\d.]+), distance \* [\d.]+\)/),
      bendShare: num(glide, /let bend = min\([\d.]+, distance \* ([\d.]+)\)/),
    }).toEqual(CURSOR.glide);
    expect(glide).toContain("t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2");
    const source = installOverlay.toString();
    expect(source).toContain("t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2");
    expect(source).toMatch(/\.cursor \{ --kos-blue: [^\n]*position: fixed;[^\n]*pointer-events: none; \}/);
  });
});

describe("the owner's settings", () => {
  it("reads what was stored, and is the default for anything missing or not a choice", () => {
    expect(readSettings(undefined)).toEqual(DEFAULTS);
    // Clicks and keys take a tab over; scrolling does not, unless the owner says so.
    expect(DEFAULTS.takeover).toBe("clicksAndKeys");
    expect(readSettings({ takeover: "anyInput" }).takeover).toBe("anyInput");
    expect(readSettings({ takeover: "realMove" }).takeover).toBe("realMove");
    expect(readSettings({ takeover: "wheel" }).takeover).toBe("clicksAndKeys");
    // As far as the Mac's go (Takeover.travel).
    expect(TAKEOVERS.map(travelOf)).toEqual([6, 40, undefined]);
    // Quick, and silent, until the owner says otherwise.
    expect([DEFAULTS.pace, readSettings({ pace: "shown" }).pace, readSettings({ pace: "slow" }).pace]).toEqual(["quick", "shown", "quick"]);
    expect([DEFAULTS.sounds, readSettings({ sounds: true }).sounds, readSettings({ sounds: "yes" }).sounds]).toEqual([false, true, false]);
    const s = readSettings({ longestMinutes: 240, promptWaitSeconds: 7, idleMinutes: 3, takeover: "clicksAndKeys", timeOnIcon: false, askFirst: { dev_a: false, dev_b: "no" } });
    expect(s).toMatchObject({ longestMinutes: 240, promptWaitSeconds: 60, idleMinutes: 3, takeover: "clicksAndKeys", connectOnStart: true, timeOnIcon: false, fullBar: true, askFirst: { dev_a: false } });
    // KOS's bar on the page shows unless the owner put it away.
    expect(readSettings({ fullBar: false }).fullBar).toBe(false);
    expect(readSettings({ fullBar: "no" }).fullBar).toBe(true);
    expect(asksFirst(s, "dev_a")).toBe(false);
    expect(asksFirst(s, "dev_new")).toBe(true);
  });

  it("draws the dashboard's theme unless the owner chose this Chrome's own", () => {
    expect(DEFAULTS.theme).toBe("dashboard");
    expect(readSettings({ theme: "light" }).theme).toBe("light");
    expect(readSettings({ theme: "sepia" }).theme).toBe("dashboard");
    // Following the dashboard: what KOS last sent, the system's before anything was.
    expect(themeOf("dashboard", "light")).toBe("light");
    expect(themeOf("dashboard", undefined)).toBe("system");
    expect(themeOf("dashboard", "sepia")).toBe("system");
    expect(themeOf("dashboard", { mode: "system" })).toBe("system");
    // The dashboard as it is drawn: set to System in a browser forced dark, dark here whatever this computer's appearance.
    expect(themeOf("dashboard", { mode: "system", drawn: "dark" })).toBe("dark");
    expect(themeOf("dashboard", { mode: "light", drawn: "light" })).toBe("light");
    // Its own choice: what KOS sends does not change it.
    expect(themeOf("dark", "light")).toBe("dark");
    expect(themeOf("system", "light")).toBe("system");
    expect(themeOf("system", { mode: "system", drawn: "dark" })).toBe("system");
  });

  it("hides a site with every subdomain, however the owner typed it", () => {
    expect(siteOf("https://www.Chase.com/login?x=1")).toBe("chase.com");
    expect(siteOf("*.bank.example")).toBe("bank.example");
    expect(siteOf("my.1password.com")).toBe("my.1password.com");
    expect(siteOf("not a site")).toBeUndefined();
    const sites = readSettings({ hiddenSites: ["chase.com", "Chase.com", "junk value", 4] }).hiddenSites;
    expect(sites).toEqual(["chase.com"]);
    expect(isHidden("https://secure.chase.com/x", sites)).toBe(true);
    expect(isHidden("https://chase.com", sites)).toBe(true);
    expect(isHidden("https://notchase.com", sites)).toBe(false);
    expect(isHidden("about:blank", sites)).toBe(false);
    expect(isHidden("https://my.1password.com/vault", DEFAULT_HIDDEN)).toBe(true);
    // As Chrome resolves the host: a trailing dot, another case, a blob or a filesystem address of the site.
    for (const url of ["https://1password.com./login", "https://MY.1Password.COM/", "blob:https://my.1password.com/5f0c", "filesystem:https://my.1password.com/temporary/x"]) {
      expect(isHidden(url, DEFAULT_HIDDEN)).toBe(true);
    }
    expect(isHidden("https://xn--bcher-kva.example/", [siteOf("bücher.example")!])).toBe(true);
    expect(isHidden("blob:null/5f0c", DEFAULT_HIDDEN)).toBe(false);
  });
});

describe("the KOS this Chrome is paired with", () => {
  const home = { url: "http://127.0.0.1:4317", device: "d1", hostKey: "k", name: "Chrome" };
  const work = { url: "https://kos.work.ts.net", device: "d2", hostKey: "k", name: "Chrome" };

  it("reads the list, or the one pairing an older version kept", () => {
    expect(readPairings([home, { url: 1 }], undefined)).toEqual([home]);
    expect(readPairings(undefined, home)).toEqual([home]);
    expect(readPairings(undefined, undefined)).toEqual([]);
    // The face a KOS last sent is kept with it; one that does not read is dropped, the pairing kept.
    const face = drawingOf(lookOf(KOS_SEED, { shape: "cloud" }));
    expect(readPairings([{ ...home, face }], undefined)).toEqual([{ ...home, face }]);
    expect(readPairings([{ ...home, face: { fill: 1 } }], undefined)).toEqual([home]);
    // So is its dashboard's theme, each KOS its own.
    expect(readPairings([{ ...home, theme: { mode: "system", drawn: "dark" } }, { ...work, theme: { mode: "sepia" } }], undefined)).toEqual([{ ...home, theme: { mode: "system", drawn: "dark" } }, work]);
    // A bare mode, as an older version kept it, is that mode without a palette.
    expect(readPairings([{ ...home, theme: "light" }], undefined)).toEqual([{ ...home, theme: { mode: "light" } }]);
  });

  it("speaks of the KOS at work, else the first that is on, else the first paired, whichever spoke last", () => {
    const list = [{ ...home, theme: { mode: "light" as const } }, { ...work, theme: { mode: "dark" as const } }];
    expect(shownOf(list, "d2", () => true)?.theme?.mode).toBe("dark");
    expect(shownOf(list, undefined, (id) => id === "d2")?.theme?.mode).toBe("dark");
    expect(shownOf(list, undefined, () => true)?.theme?.mode).toBe("light");
    expect(shownOf(list, undefined, () => false)?.theme?.mode).toBe("light");
    expect(shownOf(list, "gone", () => true)).toBeUndefined();
    expect(shownOf([], undefined, () => true)).toBeUndefined();
  });

  it("adds another KOS after the rest, and pairing one again replaces it in place", () => {
    expect(adding(work, [home])).toEqual([home, work]);
    const again = { ...home, url: "http://127.0.0.1:4317/", device: "d3" };
    expect(replacedBy(again, [home, work])).toEqual([home]);
    expect(adding(again, [home, work])).toEqual([again, work]);
    expect(adding({ ...work, url: home.url }, [home, work])).toEqual([{ ...work, url: home.url }]);
    expect(removing("d1", [home, work])).toEqual([work]);
  });

  it("keeps sessions unasked only for a KOS with the same key", () => {
    const again = { ...home, device: "d3" };
    const other = { ...again, hostKey: "another" };
    expect(asksAfter(again, [], () => false)).toBe(true);
    expect(asksAfter(again, [home], () => false)).toBe(false);
    expect(asksAfter(again, [home], () => true)).toBe(true);
    expect(asksAfter(other, [home], () => false)).toBe(true);
    // The same device id is no proof either, nor is a key that is not known.
    expect(asksAfter({ ...home, hostKey: "another" }, [home], () => false)).toBe(true);
    expect(asksAfter({ ...again, hostKey: "" }, [{ ...home, hostKey: "" }], () => false)).toBe(true);
    // Two in one: any that asks, asks.
    expect(asksAfter(again, [home, { ...home, device: "d2" }], (id) => id === "d2")).toBe(true);
    // The cloud browser has nobody at its screen: a KOS new to it leaves sessions to KOS's approvals.
    expect(asksAfter(other, [home], () => true, false)).toBe(false);
    expect(asksAfter(again, [home], () => true, false)).toBe(true);
  });
});

describe("what was written for a KOS paired again", () => {
  const home: Paired = { url: "https://kos.example.ts.net", device: "d1", hostKey: "k", name: "Chrome" };

  it("is still its own under the same key, through every pairing, and no other's at its address", () => {
    const again = withWas({ ...home, device: "d2" }, [home]);
    expect(again.was).toEqual(["d1"]);
    expect(withWas({ ...home, device: "d3" }, [again]).was).toEqual(["d1", "d2"]);
    expect(readPairings([again], undefined)).toEqual([again]);
    expect(withWas({ ...home, device: "d2", hostKey: "another" }, [home]).was).toBeUndefined();
    expect(withWas({ ...home, device: "d2", hostKey: "" }, [{ ...home, hostKey: "" }]).was).toBeUndefined();
  });
});

describe("a KOS at another address", () => {
  const home: Paired = { url: "https://kos.example.ts.net", device: "d1", hostKey: "k", name: "Chrome" };
  const work: Paired = { url: "https://kos.work.ts.net", device: "d2", hostKey: "w", name: "Chrome" };

  it("is the same pairing, at the address typed", () => {
    expect(movedTo("d1", "kos.example.ts.net:4317", [home, work])).toEqual({ ...home, url: "http://kos.example.ts.net:4317" });
  });

  it("is refused where it is no move, or not an address", () => {
    for (const text of ["https://KOS.example.ts.net/", work.url, "http://example.com", "kos-device://pair?url=https://a.example&code=K7QX-M2PA"]) expect(() => movedTo("d1", text, [home, work]), text).toThrow();
    expect(() => movedTo("d9", "https://a.example", [home, work])).toThrow();
  });
});

describe("a KOS's line in words", () => {
  const line = (over: Partial<LineOf>): LineOf => ({ host: "127.0.0.1:4317", name: "Chrome on macOS", link: "online", held: false, askFirst: true, ...over });

  it("says KOS's own reason for turning this Chrome away, as a sentence, and a fallback when it gave none", () => {
    expect(said("unknown device: KOS has no device by this id; pair again", "x")).toBe("Unknown device: KOS has no device by this id; pair again.");
    expect(said("removed from KOS", "x")).toBe("Removed from KOS.");
    expect(said("Already a sentence.", "x")).toBe("Already a sentence.");
    expect(said("  ", "KOS gave no reason.")).toBe("KOS gave no reason.");
  });

  it("names each state precisely, says why where the word does not, and offers the one thing that puts it right", () => {
    const said = (over: Partial<LineOf>): unknown[] => {
      const k = line(over);
      const { word, tone, detail } = linkWords(k);
      return [word, tone, detail, cureOf(k)?.words];
    };
    expect(said({})).toEqual(["Connected", "ok", undefined, undefined]);
    expect(said({ link: "connecting" })).toEqual(["Connecting", "accent", undefined, undefined]);
    expect(said({ link: "offline" })).toEqual(["Can't reach KOS", "warn", "No answer. Trying again.", "Try now"]);
    expect(said({ link: "offline", detail: "KOS is stopping. Trying again." })[2]).toBe("KOS is stopping. Trying again.");
    expect(said({ link: "not-there" })).toEqual(["Wrong address", "warn", "127.0.0.1:4317 answers, but KOS is not there.", "Change address"]);
    expect(said({ link: "not-kos" })).toEqual(["Not KOS", "danger", "Not the KOS you paired with. Nothing it says is acted on.", "Pair again"]);
    expect(said({ link: "unpaired", detail: "Unknown device: KOS has no device by this id; pair again." })).toEqual(["Not paired", "danger", "KOS removed this Chrome.", "Pair again"]);
    // Turned away for its key, not because it was removed: not said to have been.
    expect(said({ link: "unpaired", detail: "Bad signature: not signed by the key this device paired with; pair again." })[2]).toBe("KOS does not take this pairing.");
    expect(said({ link: "replaced" })).toEqual(["Elsewhere", "warn", "Another copy of KOS for Chrome took the line.", "Try now"]);
    expect(said({ link: "version" })).toEqual(["Update", "warn", "KOS speaks a newer protocol. Update KOS for Chrome.", undefined]);
    // Held by the owner, whatever its line last was: disconnected, and only to connect.
    for (const link of ["unpaired", "online", "not-there"] as const) expect(said({ link, held: true })).toEqual(["Disconnected", "muted", "KOS can't reach this Chrome.", "Connect"]);
    expect([asksWords(line({})), asksWords(line({ askFirst: false }))]).toEqual(["Asks first", "Its approvals decide"]);
  });
});

describe("each KOS's line, opened once", () => {
  const paired = (device: string): Paired => ({ url: "http://127.0.0.1:4317", device, hostKey: "k", name: "Chrome" });
  const key = {} as CryptoKeyPair;
  function setup(over: { keysFor?: (id: string) => Promise<CryptoKeyPair | undefined>; distrusted?: () => boolean } = {}) {
    const held = new Set<string>();
    const states = new Map<string, { state: LinkState; detail?: string }>();
    const made: string[] = [];
    const dials: string[] = [];
    let reading: (() => void) | undefined;
    const lines = new Lines({
      keysFor: over.keysFor ?? (() => new Promise<CryptoKeyPair>((r) => (reading = () => r(key)))),
      link: (p) => {
        made.push(p.device);
        return { start: () => void dials.push(p.device), get distrusted() { return over.distrusted?.() ?? false; } };
      },
      wanted: (id) => !held.has(id),
      stateOf: (id) => states.get(id)?.state,
      setState: (p, state, detail) => void states.set(p.device, { state, ...(detail ? { detail } : {}) }),
    });
    return { lines, held, states, made, dials, read: () => reading?.() };
  }

  it("dials once when the worker's start and its alarm both ask while the key is read", async () => {
    const { lines, made, dials, read } = setup();
    const first = lines.connect(paired("dev_a"));
    const second = lines.connect(paired("dev_a"));
    read();
    await Promise.all([first, second]);
    expect(made).toEqual(["dev_a"]);
    expect(dials).toEqual(["dev_a"]);
    // Asked again, the same link dials again; no second is made.
    await lines.connect(paired("dev_a"));
    expect(made).toEqual(["dev_a"]);
    expect(dials).toEqual(["dev_a", "dev_a"]);
  });

  it("does not open a line held while its key was read: Chrome opening with 'wait for Connect', or Disconnect pressed", async () => {
    const { lines, held, made, read } = setup();
    const opening = lines.connect(paired("dev_a"));
    held.add("dev_a");
    read();
    await opening;
    expect(made).toEqual([]);
    expect(lines.links.size).toBe(0);
  });

  it("says a missing key or one it cannot read, and goes on to the other KOS", async () => {
    const { lines, states, made } = setup({ keysFor: async (id) => (id === "dev_gone" ? undefined : id === "dev_broken" ? Promise.reject(new Error("the key store did not open")) : key) });
    await lines.connectAll([paired("dev_broken"), paired("dev_gone"), paired("dev_ok")]);
    expect(states.get("dev_broken")).toEqual({ state: "error", detail: "This Chrome could not read its key: the key store did not open" });
    expect(states.get("dev_gone")).toEqual({ state: "unpaired", detail: "This Chrome no longer has the key it paired with. Pair again." });
    expect(made).toEqual(["dev_ok"]);
  });

  it("leaves a host that could not prove it is KOS to the owner: the minute's round does not dial it", async () => {
    let distrusted = false;
    const { lines, dials } = setup({ keysFor: async () => key, distrusted: () => distrusted });
    await lines.connect(paired("dev_a"));
    distrusted = true;
    await lines.connectAll([paired("dev_a")]);
    expect(dials).toEqual(["dev_a"]);
    await lines.connectAll([paired("dev_a")], true);
    expect(dials).toEqual(["dev_a", "dev_a"]);
  });

  it("leaves a line KOS no longer takes to the owner: the minute's round skips it, Try now or a changed setting dials it", async () => {
    const { lines, states, dials } = setup({ keysFor: async () => key });
    await lines.connect(paired("dev_a"));
    states.set("dev_a", { state: "unpaired" });
    await lines.connectAll([paired("dev_a")]);
    expect(dials).toEqual(["dev_a"]);
    await lines.connectAll([paired("dev_a")], true);
    await lines.connect(paired("dev_a"));
    expect(dials).toEqual(["dev_a", "dev_a", "dev_a"]);
  });
});

describe("a line KOS closes", () => {
  class FakeSocket {
    static made: FakeSocket[] = [];
    static readonly OPEN = 1;
    readyState = 0;
    onmessage: ((e: MessageEvent<string>) => void) | null = null;
    onclose: ((e: { code: number; reason: string }) => void) | null = null;
    constructor(readonly url: string) {
      FakeSocket.made.push(this);
    }
    send(): void {}
    close(): void {}
  }
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    FakeSocket.made = [];
  });

  const closed = (code: number, reason: string) => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeSocket);
    FakeSocket.made = [];
    const states: [LinkState, string | undefined][] = [];
    const link = new Link({ url: "http://127.0.0.1:4317", device: "dev_a", onUpdate: () => undefined, hostKey: "k", keys: {} as CryptoKeyPair, hello: () => ({}) as Hello, onCall: async () => ({}), onFace: () => undefined, onTheme: () => undefined, onState: (s, d) => void states.push([s, d]) });
    link.start();
    FakeSocket.made[0]!.onclose!({ code, reason });
    vi.advanceTimersByTime(1_000);
    return { states, dials: FakeSocket.made.length };
  };

  it("dials again, later each time, after any close but a refusal for good, and says KOS's reason meanwhile", () => {
    expect(closed(4001, "unreadable frame")).toEqual({ states: [["connecting", undefined], ["offline", "Unreadable frame. Trying again."], ["connecting", undefined]], dials: 2 });
    expect(closed(1006, "").dials).toBe(2);
  });

  it("waits for the owner after KOS does not take its pairing, or speaks another protocol", () => {
    expect(closed(4003, "unknown device: KOS has no device by this id; pair again")).toEqual({ states: [["connecting", undefined], ["unpaired", "Unknown device: KOS has no device by this id; pair again."]], dials: 1 });
    expect(closed(4010, "protocol version: KOS speaks protocol 2; update this app")).toMatchObject({ states: [["connecting", undefined], ["version", "Protocol version: KOS speaks protocol 2; update this app."]], dials: 1 });
  });
});

describe("the frames of another process KOS watches for the owner's hand", () => {
  /** A tab's frames over a fake debugger: what each session is sent, and where each frame says it is. */
  function frames(at: Record<string, string>) {
    const sent: { session?: string; method: string }[] = [];
    const hands = new HandFrames(async (target, method) => {
      sent.push({ ...(target.sessionId ? { session: target.sessionId } : {}), method });
      return method === "Page.getFrameTree" ? { frameTree: { frame: { id: target.sessionId, url: at[target.sessionId ?? ""] ?? "" } } } : {};
    }, { source: "", world: "kos", binding: "kosOverlay" });
    const attach = (session: string) => hands.heard(1, undefined, "Target.attachedToTarget", { sessionId: session, targetInfo: { type: "iframe", targetId: session } });
    const to = (session: string) => sent.filter((s) => s.session === session).map((s) => s.method);
    return { hands, attach, to };
  }

  it("turns the Runtime domain and the overlay on only in a frame that is not a challenge's", async () => {
    const { attach, to } = frames({ pay: "https://js.stripe.com/v3/inner.html", gate: "https://challenges.cloudflare.com/turnstile/if/x" });
    await attach("pay");
    await attach("gate");
    expect(to("pay")).toEqual(["Page.enable", "Page.getFrameTree", "Runtime.enable", "Runtime.addBinding", "Page.addScriptToEvaluateOnNewDocument", "Target.setAutoAttach"]);
    expect(to("gate")).toEqual(["Page.enable", "Page.getFrameTree", "Target.setAutoAttach"]);
  });

  it("lets KOS's hands reach a frame by the id its own frame tree gives it, on its tab, and never a challenge's", async () => {
    const { hands, attach } = frames({ pay: "https://js.stripe.com/v3/inner.html", gate: "https://challenges.cloudflare.com/turnstile/if/x" });
    await attach("pay");
    await attach("gate");
    expect(hands.sessionOf(1, "pay")).toBe("pay");
    expect(hands.sessionOf(1, "gate")).toBeUndefined();
    expect(hands.sessionOf(2, "pay")).toBeUndefined();
    await hands.heard(1, "pay", "Page.frameNavigated", { frame: { id: "pay", url: "https://www.google.com/recaptcha/api2/anchor" } });
    expect(hands.sessionOf(1, "pay")).toBeUndefined();
  });

  it("waits for a blank frame's page, and turns the Runtime domain off in a frame that goes to a challenge", async () => {
    const { hands, attach, to } = frames({ f: "about:blank" });
    await attach("f");
    expect(to("f")).not.toContain("Runtime.enable");
    await hands.heard(1, "f", "Page.frameNavigated", { frame: { id: "f", url: "https://shop.example/pay" } });
    expect(to("f")).toContain("Runtime.enable");
    await hands.heard(1, "f", "Page.frameNavigated", { frame: { id: "f", url: "https://www.google.com/recaptcha/api2/anchor" } });
    expect(to("f").at(-1)).toBe("Runtime.disable");
  });
});
