import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { removeTree } from "@kos/browser/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, call, clockIn, copyOfBuild, devtools, events, hellos, openPage, popup, site, startExtension, startFrom, stopExtension, until, workerSession } from "../test/extensionrig.js";
import { atWork, begin, fresh, pauses, press, says, sees, sounding } from "../test/workrig.js";
import { GRACE_MS } from "./session.js";

/**
 * KOS at work in the owner's Chrome, a real one against a KOS played here: a
 * session let go of, what pauses it, its pointer's pace, its sounds, and an
 * older build updated to this one.
 */
describe.skipIf(!READY)("a session let go of", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  const live = async (): Promise<unknown> => (await says({ type: "state" })).value.session;
  const asking = async (id: string): Promise<void> => {
    let there: unknown;
    for (let i = 0; i < 100 && !there; i++) {
      there = (await says({ type: "consent.request", id })).value;
      if (!there) await until(() => false, 50);
    }
    expect(there).toMatchObject({ id });
  };
  const start = (session: string): ReturnType<typeof call> => call("session.begin", { session, task: "Compare the three quotes", requester: "Trip plans", minutes: 5 });
  /** The worker's writes to `area` that hold `mark`, kept waiting until let go. */
  const holds = async (area: "local" | "session", mark: string): Promise<{ waited: () => Promise<unknown>; letGo: () => Promise<unknown> }> => {
    const worker = await workerSession();
    await devtools.evaluate(worker, `void (() => { const s = chrome.storage.${area}, real = s.set.bind(s); globalThis.__waits = 0; const gate = new Promise((r) => (globalThis.__go = r)); s.set = (v) => (JSON.stringify(v).includes(${JSON.stringify(mark)}) ? (globalThis.__waits++, gate.then(() => real(v))) : real(v)); })()`);
    return { waited: () => sees("globalThis.__waits > 0", worker), letGo: () => devtools.evaluate(worker, "void globalThis.__go()") };
  };

  it("ends with its KOS's Disconnect, which that KOS still hears, and takes an open ask down", async () => {
    const page = await begin("s1");
    const worker = await workerSession();
    await devtools.evaluate(worker, "void (() => { const d = chrome.debugger, off = d.detach.bind(d); globalThis.__off = 0; d.detach = (t) => (globalThis.__off++, off(t)); })()");
    await says({ type: "disconnect", id: "dev_test" });
    expect(await live()).toBeNull();
    await until(() => events.some((e) => e.name === "session.ended"));
    expect(events.find((e) => e.name === "session.ended")?.data).toMatchObject({ session: "s1", reason: "owner" });
    expect(await devtools.evaluate(worker, "__off")).toBe(1);
    expect(await devtools.evaluate(page, "document.querySelector('kos-overlay')")).toBeNull();

    await says({ type: "connect", id: "dev_test" });
    await until(() => false, 2_000);
    await says({ type: "askFirst", id: "dev_test", on: true });
    void start("s2").catch(() => undefined);
    await asking("s2");
    await says({ type: "disconnect", id: "dev_test" });
    expect((await says({ type: "consent.request", id: "s2" })).value).toBeNull();
    // A yes that comes too late starts nothing.
    await says({ type: "consent.answer", id: "s2", allowed: true, minutes: 5 });
    await until(() => false, 300);
    expect(await live()).toBeNull();
  }, 60_000);

  it("stopped as it starts, takes nothing from the start after it", async () => {
    await begin("s0");
    await says({ type: "stop" });
    const keeping = await holds("session", '"id":"s1"');
    const first = start("s1");
    await keeping.waited();
    await says({ type: "stop" });
    await says({ type: "askFirst", id: "dev_test", on: true });
    const next = start("s2");
    await asking("s2");
    await keeping.letGo();
    expect(await first).toMatchObject({ result: { granted: false } });
    await says({ type: "consent.answer", id: "s2", allowed: true, minutes: 5 });
    expect(await next).toMatchObject({ result: { granted: true } });
    expect(await call("tabs.list", { session: "s2" })).toMatchObject({ ok: true });
  }, 60_000);

  it("tells KOS when a stuck page does not take a press, and presses once", async () => {
    const page = await begin("s1");
    const tab = String((await says({ type: "state" })).value.handed[0]);
    const forward = await clockIn(await workerSession());
    // Busy past the wait, once: the wait is ten seconds by the worker's clock.
    await devtools.evaluate(page, "void addEventListener('mousedown', () => { window.presses = (window.presses ?? 0) + 1; addEventListener('mouseup', () => (window.releases = (window.releases ?? 0) + 1)); for (const t = Date.now(); Date.now() - t < 3_000; ); })");
    const press = (type: string) => ({ method: "Input.dispatchMouseEvent", params: { type, x: 60, y: 300, button: "left", clickCount: 1 } });
    const doing = call("cdp.batch", { session: "s1", tab, calls: [press("mousePressed"), press("mouseReleased")] });
    await until(() => false, 700);
    await forward(10_000);
    expect(await doing).toMatchObject({ result: { results: [{ error: { code: "cdp", message: expect.stringContaining("not responding") } }] } });
    // Answered once the page is free again, and long enough after for a second press to have been heard.
    await devtools.evaluate(page, "window.presses");
    await until(() => false, 1_000);
    expect(await devtools.evaluate(page, "[window.presses, window.releases]")).toEqual([1, 1]);
  }, 60_000);

  it("is over though Chrome never lets go of its tab, and a Stop meanwhile holds for the start that waits on it", async () => {
    await begin("s1");
    const worker = await workerSession();
    await devtools.evaluate(worker, "void (() => { const d = chrome.debugger; globalThis.__off = d.detach.bind(d); d.detach = () => new Promise(() => undefined); })()");
    const stopped = says({ type: "stop" });
    await until(() => events.some((e) => e.name === "session.ended"));
    const next = start("s2");
    await until(() => false, 300);
    await says({ type: "stop" });
    expect(await next).toMatchObject({ result: { granted: false, reason: "withdrawn" } });
    await stopped;
    expect(await live()).toBeNull();
  }, 60_000);

  it("never starts once Stop is pressed in the start's last wait", async () => {
    await begin("s0");
    await says({ type: "stop" });
    await says({ type: "askFirst", id: "dev_test", on: true });
    const saving = await holds("session", "stoppedAt");
    const started = start("s1");
    await asking("s1");
    await says({ type: "consent.answer", id: "s1", allowed: true, minutes: 5 });
    await saving.waited();
    const stopped = says({ type: "stop" });
    await until(() => false, 300);
    await saving.letGo();
    await stopped;
    expect(await started).toMatchObject({ result: { granted: false, reason: "withdrawn" } });
    expect(await live()).toBeNull();
  }, 60_000);

  it("is the one the popup drew: an old popup's buttons do nothing to the next", async () => {
    await begin("s1");
    await fresh();
    await sees("document.querySelector('.card--live')");
    await devtools.evaluate(popup, "void (() => { const real = chrome.runtime.sendMessage.bind(chrome.runtime); window.__live = () => real({ type: 'state' }); chrome.runtime.sendMessage = (m) => (m.type === 'state' ? new Promise(() => undefined) : real(m)); })()");
    await says({ type: "stop" });
    expect(await start("s2")).toMatchObject({ result: { granted: true } });
    const now = (): Promise<unknown> => devtools.evaluate(popup, "window.__live().then((r) => r.value.session)");
    await press(".card--live .btn", "Take over");
    await until(() => false, 300);
    expect(await now()).toMatchObject({ id: "s2", paused: false });
    // Told what is so, it draws the one there is, and its buttons are that one's.
    await press(".card--live .btn", "Take over");
    await sees("document.querySelector('.card--live[data-paused]')");
    expect(await now()).toMatchObject({ id: "s2", paused: true });
    for (const type of ["handback", "stop"]) expect(await says({ type, session: "s1" })).toMatchObject({ ok: true, value: { session: { id: "s2", paused: true } } });
  }, 60_000);
});

describe.skipIf(!READY)("the owner's settings at work", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  const moves = async (page: string, from: number, to: number, y: number): Promise<void> => {
    for (let x = from; x <= to; x += 6) await devtools.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, page);
  };
  const scroll = (page: string): Promise<unknown> => devtools.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 300, y: 300, deltaX: 0, deltaY: 60 }, page);
  const settles = (): Promise<void> => until(() => false, 400);

  it("pauses for the owner's pointer only as far as they chose, never for KOS's own", async () => {
    const page = await begin("s1");
    const forward = await clockIn(await workerSession());
    const tab = String(await devtools.evaluate(popup, `chrome.tabs.query({}).then((ts) => ts.find((t) => t.url.endsWith("/shop")).id)`));
    const kosMoves = async (): Promise<void> => {
      for (let x = 40; x <= 400; x += 60) expect(await call("cdp.send", { session: "s1", tab, method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x, y: 500 } })).toMatchObject({ ok: true });
      await settles();
    };
    const handBack = async (): Promise<void> => {
      await says({ type: "handback" });
      // What the page tells late of the owner's last moves is in before the moment after is over.
      await settles();
      await forward(GRACE_MS + 100);
    };
    await forward(GRACE_MS);
    // Clicks and keys: a move and a scroll are the owner's to make.
    await moves(page, 100, 400, 300);
    await scroll(page);
    await settles();
    expect(pauses()).toBe(0);

    expect(await says({ type: "settings", patch: { takeover: "realMove" } })).toMatchObject({ value: { settings: { takeover: "realMove" } } });
    await settles();
    await kosMoves();
    await scroll(page);
    await moves(page, 100, 118, 200);
    await settles();
    expect(pauses()).toBe(0);
    await until(() => false, 600);
    await moves(page, 100, 400, 260);
    await until(() => pauses() === 1);
    expect(pauses()).toBe(1);

    await handBack();
    await says({ type: "settings", patch: { takeover: "anyInput" } });
    await settles();
    await kosMoves();
    expect(pauses()).toBe(1);
    await scroll(page);
    await until(() => pauses() === 2);
    await handBack();
    await moves(page, 100, 130, 220);
    await until(() => pauses() === 3);
    expect(pauses()).toBe(3);
    // Handed back, and moves count for nothing again.
    await handBack();
    await says({ type: "settings", patch: { takeover: "clicksAndKeys" } });
    await settles();
    await moves(page, 100, 400, 320);
    await settles();
    expect(pauses()).toBe(3);
  }, 60_000);

  it("hears the pointer over frames, one of another process too, and knows KOS's own there and on a page zoomed", async () => {
    const page = await openPage(`${site}/mixed`);
    const tab = Number(await devtools.evaluate(popup, `chrome.tabs.query({}).then((ts) => ts.find((t) => t.url.endsWith("/mixed")).id)`));
    await says({ type: "hand", tab, give: true });
    await says({ type: "askFirst", id: "dev_test", on: false });
    await says({ type: "settings", patch: { takeover: "anyInput" } });
    expect(await call("session.begin", { session: "s2", task: "t", requester: "r", minutes: 5 })).toMatchObject({ result: { granted: true } });
    await atWork("s2", page);
    await until(() => false, 500);
    await (await clockIn(await workerSession()))(GRACE_MS);
    const kosMoves = async (): Promise<void> => {
      for (const y of [120, 420]) for (let x = 80; x <= 360; x += 40) await call("cdp.send", { session: "s2", tab: String(tab), method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x, y } });
      await until(() => false, 1_000);
    };
    await kosMoves();
    expect(pauses()).toBe(0);
    await devtools.evaluate(popup, `chrome.tabs.setZoom(${tab}, 1.5).then(() => true)`);
    await until(() => false, 800);
    await kosMoves();
    expect(pauses()).toBe(0);
    await devtools.evaluate(popup, `chrome.tabs.setZoom(${tab}, 1).then(() => true)`);
    await until(() => false, 800);
    // The owner's, over the frame of another process.
    await moves(page, 100, 160, 400);
    await until(() => pauses() === 1);
    expect(pauses()).toBe(1);
  }, 60_000);

  it("shows each of KOS's moves at a pace to follow when asked to, and is quick when not", async () => {
    await begin("s3");
    const tab = String(await devtools.evaluate(popup, `chrome.tabs.query({}).then((ts) => ts.find((t) => t.url.endsWith("/shop")).id)`));
    const taken = async (): Promise<number> => {
      await call("cdp.send", { session: "s3", tab, method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: 20, y: 20 } });
      await until(() => false, 800);
      const from = Date.now();
      await call("cdp.send", { session: "s3", tab, method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: 620, y: 420 } });
      return Date.now() - from;
    };
    const quick = await taken();
    await says({ type: "settings", patch: { pace: "shown" } });
    await until(() => false, 300);
    const shown = await taken();
    expect(quick).toBeLessThan(350);
    expect(shown).toBeGreaterThan(quick + 100);
    expect(shown).toBeLessThan(1_200);
  }, 60_000);

  it("chimes only once the owner turns sounds on: at an ask, a start without one, and an end", async () => {
    const worker = await workerSession();
    const played = (): Promise<unknown> => devtools.evaluate(worker, "globalThis.__played");
    await devtools.evaluate(worker, "void (globalThis.__played = [], (() => { const make = chrome.offscreen.createDocument.bind(chrome.offscreen), send = chrome.runtime.sendMessage.bind(chrome.runtime); chrome.offscreen.createDocument = (o) => (globalThis.__played.push(o.url.split('?')[1]), make(o)); chrome.runtime.sendMessage = (m) => (m?.type === 'chime' && globalThis.__played.push(m.chime), send(m)); })())");
    await begin("s4");
    await call("session.end", { session: "s4" });
    expect(await played()).toEqual([]);
    expect(await says({ type: "settings", patch: { sounds: true } })).toMatchObject({ value: { settings: { sounds: true } } });
    const next = { task: "t", requester: "r", minutes: 5 };
    await call("session.begin", { session: "s5", ...next });
    await call("session.end", { session: "s5" });
    await says({ type: "askFirst", id: "dev_test", on: true });
    const asked = call("session.begin", { session: "s6", ...next });
    const consent = await devtools.attach((u) => u.includes("/consent.html?id=s6"));
    await sees("document.querySelectorAll('#minutes button').length > 0", consent);
    await devtools.evaluate(consent, "document.getElementById('deny').click()");
    await asked;
    await until(() => false, 300);
    expect(await played()).toEqual(["start", "end", "ask"]);
    expect(await sounding()).toBe("running");
  }, 60_000);

  it("stops KOS from its own key: the session ends as with Stop, and an ask comes down", async () => {
    const worker = await workerSession();
    const all = (await devtools.evaluate(popup, "chrome.commands.getAll()")) as { name: string; description: string; shortcut: string }[];
    expect(all.find((c) => c.name === "stop")).toMatchObject({ description: "Stop KOS", shortcut: "" });
    const key = (): Promise<unknown> => devtools.evaluate(worker, "void chrome.commands.onCommand.dispatch('stop')");
    await begin("s7");
    await key();
    await until(() => events.some((e) => e.name === "session.ended"));
    expect(events.filter((e) => ["chat.stop", "session.ended"].includes(e.name)).map((e) => [e.name, e.data["reason"] ?? e.data["chat"]])).toEqual([["chat.stop", "trips"], ["session.ended", "owner"]]);
    await says({ type: "askFirst", id: "dev_test", on: true });
    const asked = call("session.begin", { session: "s8", task: "t", requester: "r", minutes: 5 });
    await devtools.attach((u) => u.includes("/consent.html?id=s8"));
    await key();
    expect(await asked).not.toMatchObject({ result: { granted: true } });
    expect((await says({ type: "state" })).value.session).toBeNull();
  }, 60_000);
});

describe.skipIf(!READY)("an older build of the extension", () => {
  let folder = "";
  afterEach(async () => {
    await stopExtension();
    if (folder) await removeTree(folder);
  });

  it("updated in its folder and reloaded stays on, asks nothing more of the owner, and has its sounds and its pointer watching", async () => {
    folder = copyOfBuild();
    const at = join(folder, "manifest.json");
    const now = JSON.parse(readFileSync(at, "utf8")) as { permissions: string[]; commands: Record<string, unknown>; version: string };
    const before = structuredClone(now);
    before.permissions = before.permissions.filter((p) => p !== "offscreen");
    delete before.commands["stop"];
    writeFileSync(at, JSON.stringify(before));
    await startFrom(folder);
    const id = String(await devtools.evaluate(popup, "chrome.runtime.id"));
    const chromes = await openPage("chrome://extensions/");
    // Whether it is on, what Chrome says against it, and every warning it would show the owner.
    const standing = (): Promise<unknown> =>
      devtools.evaluate(chromes, `chrome.developerPrivate.getExtensionInfo(${JSON.stringify(id)}).then((e) => ({ state: e.state, against: Object.keys(e.disableReasons).filter((k) => e.disableReasons[k]), warnings: e.permissions.simplePermissions.map((p) => p.message) }))`);
    const granted = (page: string): Promise<unknown> => devtools.evaluate(page, "chrome.permissions.contains({ permissions: ['offscreen'] })");
    expect(await granted(popup)).toBe(false);
    const stood = await standing();
    expect(stood).toMatchObject({ state: "ENABLED", against: [], warnings: expect.arrayContaining([expect.any(String)]) });
    const dials = hellos.length;

    writeFileSync(at, JSON.stringify(now));
    await devtools.evaluate(popup, "setTimeout(() => chrome.runtime.reload(), 100), true");
    await until(() => hellos.length > dials);
    expect(hellos.length).toBeGreaterThan(dials);
    const page = await openPage(`chrome-extension://${id}/popup.html?after`);
    expect(await granted(page)).toBe(true);
    expect(await standing()).toEqual(stood);
    for (let i = 0; i < 100 && (await says({ type: "state" }, page)).value.kos[0]?.link !== "online"; i++) await until(() => false, 50);

    await says({ type: "settings", patch: { sounds: true, takeover: "anyInput" } }, page);
    await says({ type: "askFirst", id: "dev_test", on: false }, page);
    const shop = await openPage(`${site}/shop`);
    await says({ type: "hand", tab: Number(await devtools.evaluate(page, `chrome.tabs.query({}).then((ts) => ts.find((t) => t.url.endsWith("/shop")).id)`)), give: true }, page);
    expect(await call("session.begin", { session: "u1", task: "t", requester: "r", minutes: 5 })).toMatchObject({ result: { granted: true } });
    expect(await sounding()).toBe("running");
    await atWork("u1", shop, page);
    await until(() => false, 300);
    await (await clockIn(await workerSession()))(GRACE_MS);
    for (let x = 100; x <= 200; x += 6) await devtools.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: 300 }, shop);
    await until(() => pauses() === 1);
    expect(pauses()).toBe(1);
  }, 90_000);
});
