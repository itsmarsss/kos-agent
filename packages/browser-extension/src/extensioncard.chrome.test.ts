import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { join } from "node:path";

import { removeTree } from "@kos/browser/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, base, boxOf, call, copyOfBuild, devtools, events, hellos, lines, openPage, popup, site, startExtension, startFrom, stopExtension, unpaired, until, workerSession } from "../test/extensionrig.js";
import { GRACE_MS } from "./session.js";
import type { PopupState } from "./worker.js";

/**
 * The popup's card for each KOS and its settings, in a real Chrome against a
 * KOS played here: the menu, what each choice asks first, what pauses KOS,
 * its pointer's pace, its sounds, and an older build updated to this one.
 * Run on the built extension, as extension.chrome.test.ts is. With
 * KOS_SNAPSHOT_DIR, pictures of each state in both themes.
 */
const SHOTS = process.env["KOS_SNAPSHOT_DIR"];
type State = PopupState;

const says = async (message: Record<string, unknown>, page = popup): Promise<{ ok: boolean; error?: string; value: State }> =>
  (await devtools.evaluate(page, `chrome.runtime.sendMessage(${JSON.stringify(message)})`)) as { ok: boolean; error?: string; value: State };
const sees = async (js: string, page = popup): Promise<unknown> => {
  let seen: unknown;
  for (let i = 0; i < 100 && !seen; i++) {
    seen = await devtools.evaluate(page, `!!(${js})`).catch(() => undefined);
    if (!seen) await until(() => false, 50);
  }
  expect(seen, js).toBeTruthy();
  return seen;
};
const press = (selector: string, words: string): Promise<unknown> => sees(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim() === ${JSON.stringify(words)}); b?.click(); return !!b; })()`);
const words = (selector: string): Promise<unknown> => devtools.evaluate(popup, `[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.innerText)`);
/** The popup in front, opened afresh, over a page of the owner's as it would be. */
const fresh = async (): Promise<void> => {
  await devtools.send("Page.bringToFront", {}, popup);
  await devtools.send("Page.reload", {}, popup);
  await devtools.loaded(popup);
  await sees("document.querySelector('.kos-more, .pair-form')");
};
/** What the popup's own tab would hide: the page beside it, as Chrome's popup sits over one. */
const over = (title: string, url: string): Promise<unknown> => devtools.evaluate(popup, `void (chrome.tabs.query = async () => [{ id: 1, title: ${JSON.stringify(title)}, url: ${JSON.stringify(url)} }])`);
/** The popup's own size, twice as sharp, or as tall as its page. Set before a menu is opened: a resize shuts one. */
const sized = async (height = 580): Promise<void> => {
  await devtools.evaluate(popup, `void (document.body.style.height = "${height}px")`);
  await devtools.send("Emulation.setDeviceMetricsOverride", { width: 392, height, deviceScaleFactor: 2, mobile: false }, popup);
};
const shoot = async (name: string, height = 580): Promise<void> => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await devtools.send("Page.bringToFront", {}, popup);
  if (height !== 580) await sized(height);
  for (const theme of ["dark", "light"]) {
    await devtools.evaluate(popup, `void (document.documentElement.dataset.theme = ${JSON.stringify(theme)})`);
    await until(() => false, 700);
    const { data } = (await devtools.send("Page.captureScreenshot", { format: "png" }, popup)) as { data: string };
    writeFileSync(join(SHOTS, `${name}-${theme}.png`), Buffer.from(data, "base64"));
  }
};
const begin = async (session: string): Promise<string> => {
  const page = await openPage(`${site}/shop`);
  await says({ type: "hand", tab: Number(await devtools.evaluate(popup, `chrome.tabs.query({}).then((ts) => ts.find((t) => t.url.endsWith("/shop")).id)`)), give: true });
  await says({ type: "askFirst", id: "dev_test", on: false });
  expect(await call("session.begin", { session, conversation: "trips", task: "Compare the three quotes", requester: "Trip plans", minutes: 5 })).toMatchObject({ result: { granted: true } });
  await atWork(session, page);
  return page;
};
/** KOS's first act on the page, which puts its bar there and hears the owner's hand from then on. */
const atWork = async (session: string, page: string, extension = popup): Promise<void> => {
  const tab = String((await says({ type: "state" }, extension)).value.handed[0]);
  expect(await call("cdp.send", { session, tab, method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: 20, y: 20 } })).toMatchObject({ ok: true });
  for (let i = 0; i < 100 && !(await boxOf(page, "data-act", "stop")); i++) await until(() => false, 50);
  expect(await boxOf(page, "data-act", "stop")).toBeDefined();
};
/** Whether the page kept for the chimes is there, its sound running: a page Chrome shows nowhere, so not one `attach` finds. */
const sounding = async (): Promise<unknown> => {
  let page: { targetId: string } | undefined;
  for (let i = 0; i < 100 && !page; i++) {
    page = ((await devtools.send("Target.getTargets", { filter: [{}] })) as { targetInfos: { targetId: string; url: string }[] }).targetInfos.find((t) => t.url.includes("/sound.html"));
    if (!page) await until(() => false, 50);
  }
  expect(page).toBeDefined();
  return devtools.evaluate(String((await devtools.send("Target.attachToTarget", { targetId: page!.targetId, flatten: true }))["sessionId"]), "new Promise((r) => { const c = new AudioContext(); setTimeout(() => r(c.state), 300); })");
};
const pauses = (): number => events.filter((e) => e.name === "session.paused").length;

describe.skipIf(!READY)("a KOS's card in the popup", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  it("keeps what may be done with it in one menu, and asks before it stops asking or unpairs", async () => {
    await fresh();
    await sees("document.querySelector('.kos-card .pill')?.textContent === 'Connected'");
    expect(await words(".kos-card strong, .kos-card .line-text span, .kos-card .pill")).toEqual([new URL(base).host, "Asks first", "Connected"]);
    // The pill alone with one KOS: nothing beside it.
    await sees("document.querySelector('.head-status').innerText === 'Connected'");
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await sees("document.querySelectorAll('.kos-menu-row').length === 5");
    expect(await words(".kos-menu-row")).toEqual(["Ask before each session", "Dashboard", "Change address", "Disconnect", "Unpair"]);
    expect(await devtools.evaluate(popup, "document.querySelector('.kos-menu').innerText.includes('As Test Chrome')")).toBe(true);
    expect(await devtools.evaluate(popup, "document.querySelector('[role=menuitemcheckbox]').getAttribute('aria-checked')")).toBe("true");
    await press(".kos-menu-row", "Ask before each session");
    await sees("document.querySelector('.confirm')");
    expect((await says({ type: "state" })).value.kos[0]).toMatchObject({ askFirst: true });
    await press(".confirm .btn", "Keep asking");
    await sees("!document.querySelector('.confirm')");
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", "Ask before each session");
    await press(".confirm .btn", "Stop asking");
    await sees("document.querySelector('.kos-card .line-text span').textContent === 'Its approvals decide' && !document.querySelector('.confirm')");

    // Held: one reason, one button, and the same in the menu.
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", "Disconnect");
    await sees("document.querySelector('.kos-reason p')?.textContent === \"KOS can't reach this Chrome.\"");
    await until(() => false, 500);
    expect(await words(".kos-reason .btn")).toEqual(["Connect"]);
    await press(".kos-reason .btn", "Connect");
    await sees("document.querySelector('.kos-card .pill').textContent === 'Connected' && !document.querySelector('.kos-reason')");

    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", "Unpair");
    await sees("document.querySelector('.confirm')");
    expect(unpaired.size).toBe(0);
    await press(".confirm .btn", "Unpair");
    await sees("document.querySelector('.pair-form') && !document.querySelector('.kos-card')");
    await until(() => unpaired.has("dev_test"));
    expect([...unpaired]).toEqual(["dev_test"]);
  }, 60_000);

  it("says why its line is down with the one thing that puts it right, for every reason KOS gives", async () => {
    await fresh();
    lines.get("dev_test")!.close(4009, "replaced");
    await sees("document.querySelector('.kos-reason') && document.querySelectorAll('.kos-card .pill').length === 1");
    expect(await words(".kos-card .pill, .kos-reason p, .kos-reason .btn")).toEqual(["Elsewhere", "Another copy of KOS for Chrome took the line.", "Try now"]);
    // Nobody to give a tab to.
    await over("Trail map and conditions", "https://trails.example.com/map");
    await sees("[...document.querySelectorAll('.btn--wide')].some((b) => b.textContent === 'Give this tab to KOS' && b.disabled)");
    await press(".kos-reason .btn", "Try now");
    await sees("document.querySelector('.kos-card .pill').textContent === 'Connected'");
    await sees("[...document.querySelectorAll('.btn--wide')].some((b) => b.textContent === 'Give this tab to KOS' && !b.disabled)");
    lines.get("dev_test")!.close(4010, "protocol version: KOS speaks protocol 2; update this app");
    await sees("document.querySelector('.kos-card .pill').textContent === 'Update'");
    await until(() => false, 500);
    expect(await words(".kos-reason p, .kos-reason .btn")).toEqual(["KOS speaks a newer protocol. Update KOS for Chrome."]);
  }, 60_000);

  it.runIf(SHOTS)("is drawn as approved", async () => {
    await fresh();
    await over("Trail map and conditions", "https://trails.example.com/map");
    // KOS's name in the pictures, not the test's port.
    const named = (): Promise<unknown> => devtools.evaluate(popup, `void (() => { const swap = (n) => { if (n.nodeType === 3 && n.data.includes("127.0.0.1")) n.data = n.data.replace(/127\\.0\\.0\\.1:\\d+/g, "kos.example.ts.net"); n.childNodes.forEach(swap); }; new MutationObserver(() => swap(document.body)).observe(document.body, { childList: true, subtree: true, characterData: true }); swap(document.body); })()`);
    await named();
    await sized();
    await until(() => false, 2_300);
    await shoot("home");
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await shoot("menu");
    await press(".kos-menu-row", "Ask before each session");
    await shoot("stop-asking");
    await press(".confirm .btn", "Keep asking");
    await until(() => false, 500);
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", "Unpair");
    await shoot("unpair");
    await press(".confirm .btn", "Cancel");
    await until(() => false, 500);
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", "Change address");
    await sees("document.querySelector('.kos-card input')");
    await devtools.evaluate(popup, "(() => { const i = document.querySelector('.kos-card input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'https://kos.example.ts.net'); i.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await shoot("address");
    await press(".kos-card .btn", "Cancel");
    // Every reason, on the one card.
    for (const [name, word, code, reason] of [["elsewhere", "Elsewhere", 4009, "replaced"], ["update", "Update", 4010, "protocol 2"], ["not-paired", "Not paired", 4003, "unknown device: KOS has no device by this id; pair again"]] as const) {
      await says({ type: "connect", id: "dev_test" });
      await until(() => false, 2_500);
      await sees("document.querySelector('.kos-card .pill').textContent === 'Connected'");
      lines.get("dev_test")!.close(code, reason);
      await sees(`document.querySelector('.kos-card .state-pill:last-of-type').textContent === ${JSON.stringify(word)}`);
      await until(() => false, 600);
      await shoot(name);
    }
    await says({ type: "disconnect", id: "dev_test" });
    await sees("document.querySelector('.kos-reason p')?.textContent.startsWith(\"KOS can't\")");
    await shoot("disconnected");
    await says({ type: "connect", id: "dev_test" });
    // Two of them.
    await says({ type: "pair", link: `kos-device://pair?url=${encodeURIComponent(base.replace("127.0.0.1", "localhost"))}&code=test-two`, name: "Test Chrome" });
    await sees("document.querySelectorAll('.kos-card').length === 2");
    await until(() => false, 1_500);
    await shoot("two");
    // Two sites the owner always allows, as the worker would say them.
    await devtools.evaluate(popup, "void (() => { const send = chrome.runtime.sendMessage.bind(chrome.runtime); chrome.runtime.sendMessage = async (m) => { const r = await send(m); if (r?.value?.settings) { r.value.settings.grantedSites = { dev_test: ['https://trails.example.com', 'https://shop.example.com'] }; r.value.kos.length = 1; } return r; }; })()");
    await devtools.evaluate(popup, `document.querySelector("[aria-label=Settings]").click()`);
    await sees("document.querySelector('.page-head')");
    await until(() => false, 1_000);
    await sees("document.querySelector('.page .tags')");
    const height = Number(await devtools.evaluate(popup, "document.querySelector('.popup-page').scrollHeight"));
    await shoot("settings", height);
  }, 120_000);

  /** An address that takes the line and says nothing, typed on the card's form and tried: a trial there lasts until it is let go of. */
  const tryingSilent = async (): Promise<{ trying: Set<Socket>; shut: () => void }> => {
    const trying = new Set<Socket>();
    const silent = createServer((s) => void trying.add(s.on("error", () => undefined).on("close", () => trying.delete(s)).resume()));
    await new Promise<void>((r) => silent.listen(0, "127.0.0.1", r));
    const at = `http://127.0.0.1:${(silent.address() as AddressInfo).port}`;
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", "Change address");
    await sees("document.querySelector('.kos-card input')");
    await typed(".kos-card input", at);
    await sees("!document.querySelector('.kos-card .btn--primary').disabled");
    await devtools.evaluate(popup, "document.querySelector('.kos-card .btn--primary').click()");
    await until(() => trying.size > 0);
    expect(trying.size).toBeGreaterThan(0);
    return { trying, shut: () => (silent.close(), trying.forEach((s) => s.destroy())) };
  };
  const typed = (selector: string, text: string): Promise<unknown> =>
    devtools.evaluate(popup, `(() => { const i = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const asks = async (row: string): Promise<void> => {
    await sees("!document.querySelector('.kos-menu-row')");
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", row);
    await sees("document.querySelector('.confirm')");
  };

  it("tries an address through a question asked meanwhile, and no longer than its form is there", async () => {
    await fresh();
    const { trying, shut } = await tryingSilent();
    try {
      for (const [row, keep] of [["Unpair", "Cancel"], ["Ask before each session", "Keep asking"]] as const) {
        await asks(row);
        await press(".confirm .btn", keep);
        await sees("!document.querySelector('.confirm')");
      }
      expect(trying.size).toBeGreaterThan(0);
      expect(await words(".kos-card .btn")).toEqual(["Cancel", "Change"]);
      await press(".kos-card .btn", "Cancel");
      await sees("!document.querySelector('.kos-card input')");
      // Well before a trial gives up by itself.
      await until(() => trying.size === 0, 2_000);
      expect(trying.size).toBe(0);
      expect((await says({ type: "state" })).value.kos).toEqual([expect.objectContaining({ url: base, link: "online" })]);
    } finally {
      shut();
    }
  }, 60_000);

  it("unpairs a KOS whose address is being tried, and says no more of it", async () => {
    await fresh();
    const { trying, shut } = await tryingSilent();
    try {
      await asks("Unpair");
      await press(".confirm .btn", "Unpair");
      await sees("!document.querySelector('.kos-card')");
      await until(() => trying.size === 0, 2_000);
      expect(trying.size).toBe(0);
      expect(unpaired.has("dev_test")).toBe(true);
      await until(() => false, 300);
      expect(await devtools.evaluate(popup, "document.body.innerText.includes('Unpaired meanwhile')")).toBe(false);
    } finally {
      shut();
    }
  }, 60_000);

  it("pairs again at its own address alone, asking first where another KOS answers there", async () => {
    await says({ type: "askFirst", id: "dev_test", on: false });
    await fresh();
    lines.get("dev_test")!.close(4003, "unknown device: KOS has no device by this id; pair again");
    await press(".kos-reason .btn", "Pair again");
    await sees("document.querySelector('.pair-form input')");
    expect(await devtools.evaluate(popup, "[...document.querySelectorAll('.pair-form input')].map((i) => [i.value, i.disabled])")).toEqual([[base, true], ["", false], ["Test Chrome", false]]);
    // That KOS's link goes in with the code; another's does not.
    const code = ".pair-form .pair-fields input";
    await typed(code, "kos-device://pair?url=https%3A%2F%2Fwork.example.ts.net&code=AAAA-BBBB");
    await sees("document.querySelector('.pair-note.error')?.textContent === 'That link is for work.example.ts.net.'");
    expect(await devtools.evaluate(popup, `[document.querySelector('.pair-form input').value, document.querySelector(${JSON.stringify(code)}).value]`)).toEqual([base, ""]);
    await typed(code, `kos-device://pair?url=${encodeURIComponent(base)}&code=TEST-AGAIN`);
    await sees(`document.querySelector(${JSON.stringify(code)}).value === 'TEST-AGAIN'`);
    await shoot("card-pair-again");
    await press(".pair-form .btn", "Pair");
    await sees("!document.querySelector('.pair-form')");
    expect((await says({ type: "state" })).value.kos).toEqual([expect.objectContaining({ id: "dev_again", askFirst: false })]);
    await says({ type: "pair", url: base, code: "TEST-OTHER", name: "Test Chrome" });
    expect((await says({ type: "state" })).value.kos).toEqual([expect.objectContaining({ id: "dev_other", askFirst: true })]);
  }, 60_000);
});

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
    // Busy past the wait, once.
    await devtools.evaluate(page, "void addEventListener('mousedown', () => { window.presses = (window.presses ?? 0) + 1; addEventListener('mouseup', () => (window.releases = (window.releases ?? 0) + 1)); for (const t = Date.now(); Date.now() - t < 12_000; ); })");
    const press = (type: string) => ({ method: "Input.dispatchMouseEvent", params: { type, x: 60, y: 300, button: "left", clickCount: 1 } });
    const done = await call("cdp.batch", { session: "s1", tab, calls: [press("mousePressed"), press("mouseReleased")] });
    expect(done).toMatchObject({ result: { results: [{ error: { code: "cdp", message: expect.stringContaining("not responding") } }] } });
    await until(() => false, 3_500);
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
    const tab = String(await devtools.evaluate(popup, `chrome.tabs.query({}).then((ts) => ts.find((t) => t.url.endsWith("/shop")).id)`));
    const kosMoves = async (): Promise<void> => {
      for (let x = 40; x <= 400; x += 60) expect(await call("cdp.send", { session: "s1", tab, method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x, y: 500 } })).toMatchObject({ ok: true });
      await settles();
    };
    const handBack = async (): Promise<void> => {
      await says({ type: "handback" });
      await until(() => false, GRACE_MS + 100);
    };
    await until(() => false, GRACE_MS);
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
    await until(() => false, GRACE_MS + 500);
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
    await until(() => false, GRACE_MS + 300);
    for (let x = 100; x <= 200; x += 6) await devtools.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: 300 }, shop);
    await until(() => pauses() === 1);
    expect(pauses()).toBe(1);
  }, 90_000);
});
