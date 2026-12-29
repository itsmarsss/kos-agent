import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, call, device, devtools, events, hellos, openPage, popup, site, startExtension, stopExtension, until, workerSession, workerTarget } from "../test/extensionrig.js";

/**
 * KOS paused in this Chrome by its owner, in a real Chrome against a KOS
 * played here: what ends, what is refused, what still works, and who can end
 * it. Run on the built extension, as extension.chrome.test.ts is; skipped
 * without a Chrome or a build.
 */
describe.skipIf(!READY)("KOS paused in this Chrome", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  const REFUSED = { code: "paused_here", message: "KOS is paused in this Chrome. The owner turns it back on in KOS for Chrome." };
  const says = (message: Record<string, unknown>): Promise<{ ok: boolean; value?: { pausedHere: boolean; session: unknown; handed: number[] }; error?: string }> =>
    devtools.evaluate(popup, `chrome.runtime.sendMessage(${JSON.stringify(message)})`) as Promise<{ ok: boolean; value?: { pausedHere: boolean; session: unknown; handed: number[] }; error?: string }>;
  const paused = async (on: boolean): Promise<void> => expect(await says({ type: "pauseHere", on })).toMatchObject({ ok: true, value: { pausedHere: on } });
  const begin = (session: string, more: Record<string, unknown> = {}): Promise<Record<string, unknown>> => call("session.begin", { session, task: "check the trail", requester: "Trips", minutes: 5, ...more });
  const kept = (): Promise<unknown> => devtools.evaluate(popup, "chrome.storage.local.get('pausedHere').then((s) => s.pausedHere ?? 'none')");
  const badge = (): Promise<unknown> => devtools.evaluate(popup, "chrome.action.getBadgeText({})");
  const tabId = async (path: string): Promise<number> => Number(await devtools.evaluate(popup, `chrome.tabs.query({}).then((ts) => ts.find((t) => t.url.endsWith(${JSON.stringify(path)})).id)`));
  const sees = async (page: string, js: string): Promise<void> => {
    let seen: unknown = false;
    for (let i = 0; i < 100 && !seen; i++) {
      seen = await devtools.evaluate(page, js).catch(() => false);
      if (!seen) await until(() => false, 50);
    }
    expect(seen, js).toBeTruthy();
  };
  const front = async (page: string): Promise<unknown> =>
    devtools.send("Target.activateTarget", { targetId: ((await devtools.send("Target.getTargetInfo", {}, page)) as { targetInfo: { targetId: string } }).targetInfo.targetId });
  const panelPage = async (): Promise<string> => openPage(String(await devtools.evaluate(popup, "location.href")).replace("popup.html", "panel.html"));
  const chatting = async (): Promise<string> => {
    const panel = await panelPage();
    await until(() => events.some((e) => e.name === "chat.open"));
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Trip plans", messages: [{ role: "you", text: "When is the trail open?" }, { role: "kos", text: "Monday to Friday, 8:00 to 16:00." }] })).toMatchObject({ ok: true });
    await sees(panel, "document.body.innerText.includes('Monday to Friday')");
    return panel;
  };
  /** The worker's answer from one of Chrome's own calls, held until the test lets it go, and whether anything waits on it. */
  const holding = async (what: string): Promise<{ waited: () => Promise<void>; letGo: () => Promise<unknown> }> => {
    const worker = await workerSession();
    const at = what.lastIndexOf(".");
    await devtools.evaluate(worker, `void (() => { const on = ${what.slice(0, at)}, name = ${JSON.stringify(what.slice(at + 1))}, real = on[name].bind(on); globalThis.__held = { waiting: 0 }; const gate = new Promise((r) => (globalThis.__held.letGo = r)); on[name] = (...a) => (globalThis.__held.waiting++, gate.then(() => real(...a))); })()`);
    return { waited: () => sees(worker, "globalThis.__held.waiting > 0"), letGo: () => devtools.evaluate(worker, "void globalThis.__held.letGo()") };
  };
  /** The page as it is, in both themes, when pictures are asked for (KOS_SNAPSHOT_DIR). */
  const shoot = async (page: string, name: string, width: number, height: number): Promise<void> => {
    const shots = process.env["KOS_SNAPSHOT_DIR"];
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await front(page);
    await devtools.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false }, page);
    for (const theme of ["dark", "light"]) {
      await devtools.evaluate(page, `void (document.documentElement.dataset.theme = ${JSON.stringify(theme)})`);
      await until(() => false, 900);
      const { data } = (await devtools.send("Page.captureScreenshot", { format: "png" }, page)) as { data: string };
      writeFileSync(join(shots, `${name}-${theme}.png`), Buffer.from(data, "base64"));
    }
    await devtools.send("Emulation.clearDeviceMetricsOverride", {}, page);
  };

  it("is off where it was never set, ends a live session as Stop does, and refuses every start until it is ended", async () => {
    expect(await kept()).toBe("none");
    expect(await says({ type: "state" })).toMatchObject({ value: { pausedHere: false } });
    await says({ type: "askFirst", id: "dev_test", on: false });
    expect(await begin("s1", { conversation: "trips" })).toMatchObject({ result: { granted: true } });
    await paused(true);
    expect(await kept()).toBe(true);
    expect(await says({ type: "state" })).toMatchObject({ value: { session: null } });
    await until(() => events.some((e) => e.name === "session.ended"));
    expect(events.filter((e) => ["chat.stop", "session.ended"].includes(e.name)).map((e) => [e.name, e.data["reason"] ?? e.data["chat"]])).toEqual([["chat.stop", "trips"], ["session.ended", "owner"]]);
    expect(await badge()).toBe("II");
    // With this KOS's own approvals deciding, and with an ask here first.
    expect((await begin("s2"))["error"]).toEqual(REFUSED);
    await says({ type: "askFirst", id: "dev_test", on: true });
    expect((await begin("s3"))["error"]).toEqual(REFUSED);
    expect((await call("tabs.list", { session: "s1" }))["error"]).toMatchObject({ code: "no_session" });
    // Ended: nothing starts by it, and the next ask is an ask.
    await paused(false);
    await until(() => false, 500);
    expect(await says({ type: "state" })).toMatchObject({ value: { session: null } });
    expect(await badge()).toBe("");
    const next = begin("s4");
    const consent = await devtools.attach((u) => u.includes("/consent.html?id=s4"));
    await sees(consent, "document.querySelectorAll('#minutes button').length > 0");
    await devtools.evaluate(consent, "document.getElementById('allow').click()");
    expect(await next).toMatchObject({ result: { granted: true } });
  }, 40_000);

  it("takes an open ask down, and a yes given as it is pressed starts nothing", async () => {
    const asked = begin("a1");
    const consent = await devtools.attach((u) => u.includes("/consent.html?id=a1"));
    await sees(consent, "document.querySelectorAll('#minutes button').length > 0");
    await paused(true);
    expect((await asked)["error"]).toEqual(REFUSED);
    await says({ type: "consent.answer", id: "a1", allowed: true, minutes: 5 });
    expect(await says({ type: "state" })).toMatchObject({ value: { session: null } });
    await paused(false);

    // The owner says yes, and pauses while the session is being made.
    await chatting();
    await openPage(`${site}/beside`);
    const begun = begin("a2", { conversation: "chrome:owner" });
    await sees(await devtools.attach((u) => u.endsWith("/panel.html")), "!!document.querySelector('.ask-card--consent')");
    const tabs = await holding("chrome.tabs.query");
    void devtools.evaluate(await devtools.attach((u) => u.endsWith("/panel.html")), "document.querySelector('.ask-card--consent .btn--primary').click()");
    await tabs.waited();
    await paused(true);
    await tabs.letGo();
    expect((await begun)["error"]).toEqual(REFUSED);
    expect(await says({ type: "state" })).toMatchObject({ value: { session: null } });
  }, 40_000);

  it("wins over a site always allowed, before the start and during it", async () => {
    await chatting();
    await openPage(`${site}/beside`);
    const first = begin("g0", { conversation: "chrome:owner" });
    const panel = await devtools.attach((u) => u.endsWith("/panel.html"));
    await sees(panel, "!!document.querySelector('.ask-card--consent')");
    await devtools.evaluate(panel, "[...document.querySelectorAll('.ask-card--consent .btn')].find((b) => b.textContent.trim() === 'Always allow').click()");
    expect(await first).toMatchObject({ result: { granted: true } });
    await call("session.end", { session: "g0" });
    const again = await begin("g1", { conversation: "chrome:owner" });
    expect(again).toMatchObject({ result: { granted: true, auto: { site: new URL(site).origin } } });
    await call("session.end", { session: "g1" });
    const tabs = await holding("chrome.tabs.query");
    const during = begin("g2", { conversation: "chrome:owner" });
    await tabs.waited();
    await paused(true);
    await tabs.letGo();
    expect((await during)["error"]).toEqual(REFUSED);
    expect((await begin("g3", { conversation: "chrome:owner" }))["error"]).toEqual(REFUSED);
  }, 40_000);

  it("reads no page for KOS and takes no tab, a read already asked for or under way with them", async () => {
    const panel = await chatting();
    const page = await openPage(`${site}/beside`);
    const tab = await tabId("/beside");
    const read = (): Promise<Record<string, unknown>> => call("page.read", { conversation: "chrome:owner" });
    const asked = read();
    await sees(panel, "!!document.querySelector('.ask-card--read')");
    await paused(true);
    expect((await asked)["error"]).toEqual(REFUSED);
    expect((await read())["error"]).toEqual(REFUSED);
    expect(await says({ type: "hand", tab, give: true })).toEqual({ ok: false, error: "KOS is paused in this Chrome." });
    expect(events.some((e) => e.name === "tab.handed")).toBe(false);
    await paused(false);
    // Allowed to read, and paused while the page is being read: what was read stays here.
    const worker = await workerSession();
    await devtools.evaluate(worker, "void ((chrome.permissions.contains = async () => true), (chrome.scripting.executeScript = async () => [{ result: { text: 'the page' } }]))");
    await front(page);
    expect(await read()).toMatchObject({ ok: true, result: { text: "the page" } });
    const reading = await holding("chrome.scripting.executeScript");
    const late = read();
    await reading.waited();
    await paused(true);
    await reading.letGo();
    expect((await late)["error"]).toEqual(REFUSED);
    // A tab given before can still be taken back.
    await paused(false);
    expect(await says({ type: "hand", tab, give: true })).toMatchObject({ value: { handed: [tab] } });
    await paused(true);
    expect(await says({ type: "hand", tab, give: false })).toMatchObject({ value: { handed: [] } });
  }, 40_000);

  it("sends what the owner types and a Stop, and nothing the microphone hears", async () => {
    await chatting();
    await paused(true);
    // A panel of the test's own, saying what the real one says.
    await devtools.evaluate(popup, "void ((window.said = []), (window.port = chrome.runtime.connect({ name: 'panel' })), port.onMessage.addListener((m) => said.push(m)), chrome.windows.getCurrent().then((w) => port.postMessage({ type: 'hello', window: w.id, kos: 'dev_test', conversation: 'chrome:owner' })))");
    await sees(popup, "said.some((m) => m.type === 'kos')");
    const post = (message: Record<string, unknown>): Promise<unknown> => devtools.evaluate(popup, `void port.postMessage(${JSON.stringify(message)})`);
    await post({ type: "send", text: "hands-free words", chat: "chrome:owner", voice: true });
    await post({ type: "send", text: "words under a press", chat: "chrome:owner", voice: true, hand: true });
    await post({ type: "transcribe", call: 1, audio: "AAAA", media: "audio/webm" });
    await post({ type: "send", text: "waited in the box", chat: "chrome:owner", voice: true, hand: true, heardAt: [1] });
    await post({ type: "send", text: "typed words", chat: "chrome:owner", typed: true });
    await until(() => events.some((e) => e.data["text"] === "typed words"));
    await post({ type: "stop", at: Date.now() });
    await until(() => events.some((e) => e.name === "chat.stop"));
    expect(events.filter((e) => e.name.startsWith("chat.send") || e.name === "voice.transcribe").map((e) => e.data["text"])).toEqual(["waited in the box", "typed words"]);
    expect(events.find((e) => e.name === "chat.stop")?.data).toMatchObject({ chat: "chrome:owner" });
    const why = "KOS is paused in this Chrome, so that was not sent.";
    expect(await devtools.evaluate(popup, "said.filter((m) => m.type === 'error' || m.type === 'chat.heard').map((m) => [m.type, m.message ?? m.error, m.said ?? m.call])")).toEqual([
      ["error", why, "hands-free words"],
      ["error", why, "words under a press"],
      ["chat.heard", why, 1],
    ]);
    // None of it ended the pause, nor can KOS or a changed setting.
    expect((await call("pauseHere", { on: false }))["error"]).toMatchObject({ code: "bad_request" });
    await says({ type: "settings", patch: { pausedHere: false } });
    await post({ type: "pauseHere", on: false });
    expect(await says({ type: "state" })).toMatchObject({ value: { pausedHere: true } });
  }, 40_000);

  it("closes a microphone that was open, what it was hearing dropped", async () => {
    await says({ type: "settings", patch: { chromeSpeech: true } });
    const panel = await chatting();
    // A recognizer and a microphone played in the panel, so the test needs no real one.
    await devtools.evaluate(
      panel,
      `void ((window.__speech = []), (window.webkitSpeechRecognition = class { constructor() { __speech.push(this); } start() {} stop() { this.onend?.(); } abort() {} }), (navigator.permissions.query = async () => ({ state: "granted" })))`,
    );
    for (const transcribe of [true, false]) {
      expect(await call("chat.voice", { transcribe })).toMatchObject({ ok: true });
      await until(() => false, 250);
    }
    await sees(panel, "!!document.querySelector('.composer-right > .send[data-main]')");
    await devtools.evaluate(panel, "document.querySelector('.composer-right > .send[data-main]').click()");
    await sees(popup, "chrome.action.getBadgeText({}).then((t) => t === 'MIC')");
    await devtools.evaluate(panel, `void __speech.at(-1)?.onresult?.({ results: [[{ transcript: "book the hut" }]] })`);
    await paused(true);
    await sees(popup, "chrome.action.getBadgeText({}).then((t) => t === 'II')");
    expect(events.some((e) => e.name === "chat.send")).toBe(false);
  }, 40_000);

  it("sends what the owner types with no word of the page beside it, neither its address nor what is selected there", async () => {
    const panel = await chatting();
    const page = await openPage(`${site}/beside`);
    await front(page);
    // Allowed to read pages, and words selected on this one: as the page's own script tells the worker.
    const worker = await workerSession();
    await devtools.evaluate(worker, "void ((chrome.permissions.contains = async () => true), chrome.permissions.onAdded.dispatch({}))");
    const tab = await tabId("/beside");
    const select = async (at = "/beside", text = "Trail closed"): Promise<void> => {
      await devtools.evaluate(worker, `void chrome.runtime.onMessage.dispatch({ type: "selection", text: ${JSON.stringify(text)} }, { id: chrome.runtime.id, frameId: 0, url: ${JSON.stringify(`${site}${at}`)}, tab: { id: ${tab}, url: ${JSON.stringify(`${site}${at}`)}, active: true, windowId: (${JSON.stringify(await devtools.evaluate(popup, "chrome.windows.getCurrent().then((w) => w.id)"))}) } }, () => undefined)`);
    };
    const typed = async (words: string): Promise<Record<string, unknown>> => {
      await devtools.evaluate(panel, `(() => { const box = document.querySelector('.composer textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, ${JSON.stringify(words)}); box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await until(() => false, 150);
      await devtools.evaluate(panel, "document.querySelector('.composer textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
      await until(() => events.some((e) => e.name === "chat.send" && e.data["text"] === words));
      return events.find((e) => e.name === "chat.send" && e.data["text"] === words)!.data;
    };
    await select();
    await sees(panel, "!!document.querySelector('.composer-quote')");
    await paused(true);
    // What will go is what the panel shows: no selection over the box.
    await sees(panel, "!document.querySelector('.composer-quote')");
    const quiet = await typed("is it open?");
    expect(quiet["beside"]).toEqual({ kind: "paused" });
    expect(quiet["quote"]).toBeUndefined();
    await paused(false);
    await sees(panel, "!!document.querySelector('.composer-quote')");
    const now = await typed("and now?");
    expect(now).toMatchObject({ beside: { kind: "page", url: `${site}/beside` }, quote: { text: "Trail closed", from: `${site}/beside` } });

    // Given back, its quote is its own, and goes as it was: with the same words selected, on another page, or paused here.
    const back = async (sent: Record<string, unknown>, id: string): Promise<void> => {
      await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", held: false, said: sent["text"], mid: sent["mid"], unread: sent["text"], error: "Not sent: Stop was pressed before KOS read this.", back: id });
      await sees(panel, `document.querySelector('.composer textarea').value === ${JSON.stringify(sent["text"])}`);
    };
    await back(now, "b1");
    await select("/other");
    const again = await typed("and now, then?");
    expect(again["quote"]).toEqual({ text: "Trail closed", from: "127.0.0.1" });
    await back(again, "b2");
    await paused(true);
    await sees(panel, "!!document.querySelector('.composer-quote')");
    const still = await typed("and still?");
    expect(still).toMatchObject({ beside: { kind: "paused" }, quote: { text: "Trail closed", from: "127.0.0.1" } });
    await paused(false);

    // The page went from under the selection as it was sent: the message is about nothing, now and when it is given back.
    await select("/beside", "Hut full");
    await sees(panel, "document.querySelector('.composer-quote')?.innerText.includes('Hut full') === true");
    await devtools.evaluate(worker, "void ((self.__query = chrome.tabs.query), (chrome.tabs.query = async () => [{ id: 1, url: 'about:blank', title: '' }]))");
    const alone = await typed("which hut?");
    await devtools.evaluate(worker, "void (chrome.tabs.query = self.__query)");
    expect(alone["quote"]).toBeUndefined();
    await back(alone, "b3");
    expect(await devtools.evaluate(panel, "document.querySelector('.composer-quote')?.innerText ?? ''")).toBe("");
    expect((await typed("which hut, then?"))["quote"]).toBeUndefined();
  }, 60_000);

  it("never opens the microphone at a press, and says why", async () => {
    await says({ type: "settings", patch: { chromeSpeech: true } });
    const panel = await chatting();
    await devtools.evaluate(panel, `void ((window.__started = 0), (window.webkitSpeechRecognition = class { start() { __started++; } stop() { this.onend?.(); } abort() {} }), (navigator.permissions.query = async () => ({ state: "granted" })))`);
    for (const transcribe of [true, false]) {
      expect(await call("chat.voice", { transcribe })).toMatchObject({ ok: true });
      await until(() => false, 250);
    }
    await paused(true);
    await sees(panel, "!!document.querySelector('.panel-paused') && !!document.querySelector('.composer-right > .send[data-main]')");
    await until(() => false, 300);
    await devtools.evaluate(panel, "document.querySelector('.composer-right > .send[data-main]').click()");
    await until(() => false, 500);
    expect(await devtools.evaluate(panel, "__started")).toBe(0);
    expect(await badge()).toBe("II");
    await sees(panel, "document.querySelector('.composer').innerText.includes('Paused in this Chrome') || document.querySelector('.composer textarea').placeholder.includes('Paused in this Chrome')");
    await paused(false);
    await until(() => false, 300);
    await devtools.evaluate(panel, "document.querySelector('.composer-right > .send[data-main]').click()");
    await sees(panel, "__started > 0");
  }, 40_000);

  /** Chrome's own call done, its answer held back from the worker until the test lets it go. */
  const answered = async (what: string, when = "true"): Promise<{ waited: () => Promise<void>; letGo: () => Promise<unknown> }> => {
    const worker = await workerSession();
    const at = what.lastIndexOf(".");
    await devtools.evaluate(worker, `void (() => { const on = ${what.slice(0, at)}, name = ${JSON.stringify(what.slice(at + 1))}, real = on[name].bind(on); globalThis.__held = { waiting: 0 }; const gate = new Promise((r) => (globalThis.__held.letGo = r)); on[name] = async (...a) => { const r = await real(...a); if (${when}) { globalThis.__held.waiting++; await gate; } return r; }; })()`);
    return { waited: () => sees(worker, "globalThis.__held.waiting > 0"), letGo: () => devtools.evaluate(worker, "void globalThis.__held.letGo()") };
  };
  const given = async (): Promise<number> => {
    await openPage(`${site}/beside`);
    const tab = await tabId("/beside");
    await says({ type: "askFirst", id: "dev_test", on: false });
    await says({ type: "hand", tab, give: true });
    return tab;
  };

  it("gives KOS nothing a command brought back after it, a picture or the page's words, and leaves no debugger on the tab", async () => {
    const tab = await given();
    expect(await begin("r1")).toMatchObject({ result: { granted: true } });
    const send = (session: string, method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => call("cdp.send", { session, tab: String(tab), method, params });
    expect(await send("r1", "Page.getLayoutMetrics")).toMatchObject({ ok: true });
    const held = await answered("chrome.debugger.sendCommand", "a[1] === 'Accessibility.getFullAXTree'");
    const late = send("r1", "Accessibility.getFullAXTree", { depth: 1 });
    await held.waited();
    await paused(true);
    await held.letGo();
    expect((await late)["error"]).toMatchObject({ code: "no_session" });
    await paused(false);

    // A tab whose debugger was still going on as the session went.
    expect(await begin("r2")).toMatchObject({ result: { granted: true } });
    // Only the tab taken back, the session going on: said as that, and not as the session's end.
    const once = await answered("chrome.debugger.attach");
    const taken = call("tab.origins", { session: "r2", tab: String(tab) });
    await once.waited();
    await says({ type: "hand", tab, give: false });
    await once.letGo();
    expect((await taken)["error"]).toMatchObject({ code: "tab" });
    expect(await says({ type: "state" })).toMatchObject({ value: { session: { task: "check the trail" } } });
    await says({ type: "hand", tab, give: true });
    const going = await answered("chrome.debugger.attach");
    // Counted by the extension's own calls: Chrome's word for the tab is true while this test's DevTools is on it.
    const worker = await workerSession();
    await devtools.evaluate(worker, "void ((globalThis.__off = []), (() => { const real = chrome.debugger.detach.bind(chrome.debugger); chrome.debugger.detach = (t) => (globalThis.__off.push(t.tabId), real(t)); })())");
    const origins = call("tab.origins", { session: "r2", tab: String(tab) });
    await going.waited();
    await paused(true);
    await going.letGo();
    expect((await origins)["error"]).toMatchObject({ code: "no_session" });
    expect(await devtools.evaluate(worker, "globalThis.__off")).toEqual([tab]);
  }, 40_000);

  it("gives KOS no picture held until after it, and tells it of the end before a held command's no", async () => {
    const tab = await given();
    expect(await begin("p1")).toMatchObject({ result: { granted: true } });
    expect(await call("cdp.send", { session: "p1", tab: String(tab), method: "Page.getLayoutMetrics", params: {} })).toMatchObject({ ok: true });
    const held = await answered("chrome.debugger.sendCommand", "a[1] === 'Page.captureScreenshot'");
    const shot = call("secret.picture", { session: "p1", tab: String(tab), format: "jpeg", quality: 60, masks: {} });
    await held.waited();
    // The tab slow to be let go of, as the session ends.
    await devtools.evaluate(await workerSession(), "void (() => { const real = chrome.debugger.detach.bind(chrome.debugger); chrome.debugger.detach = (t) => new Promise((r) => setTimeout(r, 900)).then(() => real(t)); })()");
    const pressed = says({ type: "pauseHere", on: true });
    await sees(popup, "chrome.runtime.sendMessage({ type: 'state' }).then((s) => s.value.session === null)");
    await held.letGo();
    const late = await shot;
    expect(late["error"]).toMatchObject({ code: "no_session" });
    expect(JSON.stringify(late)).not.toContain("data");
    expect(events.filter((e) => e.name === "session.ended").map((e) => e.data)).toEqual([{ session: "p1", reason: "owner" }]);
    await pressed;
    // A start asked for as the last one is still letting go waits for it.
    await paused(false);
    expect(await begin("p2")).toMatchObject({ result: { granted: true } });
    const stopped = says({ type: "stop" });
    await until(() => events.filter((e) => e.name === "session.ended").length === 2);
    expect(await begin("p3")).toMatchObject({ result: { granted: true } });
    await stopped;
  }, 40_000);

  it("lets the next start go on where the last session's ending threw on the way", async () => {
    const tab = await given();
    const worker = await workerSession();
    const start = async (id: string): Promise<void> => {
      expect(await begin(id)).toMatchObject({ result: { granted: true } });
      expect(await call("cdp.send", { session: id, tab: String(tab), method: "Page.getLayoutMetrics", params: {} })).toMatchObject({ ok: true });
    };
    await start("t1");
    // The overlay's own frame throws as it is taken down: the debugger still comes off, and KOS is still told.
    await devtools.evaluate(worker, "void (() => { const d = chrome.debugger, real = d.sendCommand.bind(d), off = d.detach.bind(d); globalThis.__off = []; d.detach = (t) => (__off.push(t.tabId), off(t)); d.sendCommand = (t, m, p) => { if (String(p?.expression).includes('.remove()')) { d.sendCommand = real; throw new Error('frame gone'); } return real(t, m, p); }; })()");
    await says({ type: "stop" });
    expect(events.filter((e) => e.name === "session.ended").map((e) => e.data["session"])).toEqual(["t1"]);
    expect(await devtools.evaluate(worker, "__off")).toEqual([tab]);
    await start("t2");
    // Anything else that throws on the way: the start after it is not left waiting.
    await devtools.evaluate(worker, "void (() => { const real = globalThis.clearInterval; globalThis.clearInterval = () => { globalThis.clearInterval = real; throw new Error('no'); }; })()");
    await says({ type: "stop" });
    expect(await devtools.evaluate(worker, "__off")).toEqual([tab, tab]);
    await start("t3");
  }, 40_000);

  it("offers nothing about the page in an empty chat", async () => {
    const panel = await panelPage();
    await until(() => events.some((e) => e.name === "chat.open"));
    await call("chat.show", { conversation: null, title: "", messages: [] });
    await sees(panel, "document.querySelector('.thread')?.innerText.includes('Summarize this page')");
    await paused(true);
    await sees(panel, "document.querySelector('.thread .chat-empty') && !document.querySelector('.thread .chat-empty-ask') && !document.querySelector('.thread').innerText.includes('this page')");
    await paused(false);
    await sees(panel, "document.querySelector('.thread')?.innerText.includes('Summarize this page')");
  }, 40_000);

  it("ends a session whose start it catches, and is said to KOS as that", async () => {
    await given();
    const worker = await workerSession();
    await devtools.evaluate(worker, "void (() => { const s = chrome.storage.session, real = s.set.bind(s); globalThis.__waits = 0; const gate = new Promise((r) => (globalThis.__go = r)); s.set = (v) => ('session' in v || Object.values(v).some((x) => x?.id === 'b1') ? (globalThis.__waits++, gate.then(() => real(v))) : real(v)); })()");
    const started = begin("b1");
    await sees(worker, "globalThis.__waits > 0");
    const pressed = says({ type: "pauseHere", on: true });
    await until(() => false, 300);
    await devtools.evaluate(worker, "void globalThis.__go()");
    expect(await pressed).toMatchObject({ ok: true, value: { pausedHere: true, session: null } });
    expect((await started)["error"]).toEqual(REFUSED);
  }, 40_000);

  it("ends the session, says so on the icon and lets the next start, where Chrome keeps nothing for the session", async () => {
    await given();
    expect(await begin("k1", { conversation: "trips" })).toMatchObject({ result: { granted: true } });
    const worker = await workerSession();
    await devtools.evaluate(worker, "void ['set', 'remove'].forEach((k) => (chrome.storage.session[k] = async () => { throw new Error('no room'); }))");
    // The pause itself is kept in the profile, so it is no failure to say.
    expect(await says({ type: "pauseHere", on: true })).toMatchObject({ ok: true, value: { pausedHere: true, session: null } });
    expect(await badge()).toBe("II");
    await until(() => events.some((e) => e.name === "session.ended"));
    await paused(false);
    expect(await begin("k2")).toMatchObject({ result: { granted: true } });
    expect(await says({ type: "stop" })).toMatchObject({ ok: true, value: { session: null } });
    expect(await badge()).toBe("");
  }, 40_000);

  it("outlasts the worker, reads what it cannot read as on, and stays on when ending it cannot be kept", async () => {
    await says({ type: "askFirst", id: "dev_test", on: false });
    await paused(true);
    const anew = async (): Promise<void> => {
      const before = hellos.length;
      await devtools.send("Target.closeTarget", { targetId: await workerTarget() });
      for (let i = 0; i < 100 && hellos.length === before; i++) {
        await says({ type: "state" }).catch(() => undefined);
        await until(() => false, 100);
      }
      await until(() => hellos.length > before && device?.readyState === 1);
    };
    await anew();
    expect((await begin("w1"))["error"]).toEqual(REFUSED);
    await devtools.evaluate(popup, "chrome.storage.local.set({ pausedHere: 'maybe' })");
    await anew();
    expect((await begin("w2"))["error"]).toEqual(REFUSED);

    const worker = await workerSession();
    await devtools.evaluate(worker, "void ((globalThis.__set = chrome.storage.local.set.bind(chrome.storage.local)), (chrome.storage.local.set = async () => { throw new Error('the disk is full'); }))");
    expect(await says({ type: "pauseHere", on: false })).toMatchObject({ ok: false, error: "the disk is full" });
    expect((await begin("w3"))["error"]).toEqual(REFUSED);
    await devtools.evaluate(worker, "void (chrome.storage.local.set = globalThis.__set)");
    await paused(false);
    // Pausing holds at once even where it cannot be kept, and says so.
    await devtools.evaluate(worker, "void (chrome.storage.local.set = async () => { throw new Error('the disk is full'); })");
    expect(await says({ type: "pauseHere", on: true })).toEqual({ ok: false, error: "Paused, but Chrome could not save it. It may not last." });
    expect((await begin("w4"))["error"]).toEqual(REFUSED);
  }, 60_000);

  it("is a switch in the popup, said in its head and in the side panel, each with End pause", async () => {
    const panel = await chatting();
    await openPage(`${site}/beside`);
    const SWITCH = `document.querySelector('[role=switch][aria-label="Pause KOS in this Chrome"]')`;
    const END = "[...document.querySelectorAll('button')].find((b) => b.textContent === 'End pause')";
    const HEAD = "document.querySelector('.head-status').innerText";
    // Opened as the toolbar opens it: over a web page, told of the pairing from its first look.
    await front(popup);
    const url = JSON.stringify(`${site}/beside`);
    const { identifier } = (await devtools.send("Page.addScriptToEvaluateOnNewDocument", { source: `chrome.tabs.query = async () => [{ id: 1, url: ${url}, title: "Trail map and conditions" }]` }, popup)) as { identifier: string };
    await devtools.send("Page.enable", {}, popup);
    await devtools.send("Page.reload", {}, popup);
    await sees(popup, `!!${SWITCH} && document.body.innerText.includes('Connected')`);
    await shoot(popup, "popup-on", 392, 580);
    await devtools.evaluate(popup, `${SWITCH}.click()`);
    await sees(popup, `${SWITCH}.getAttribute('aria-checked') === 'true' && ${HEAD}.includes('Paused') && !!${END}`);
    const GIVE = "[...document.querySelectorAll('button')].find((b) => b.textContent === 'Give this tab to KOS')";
    expect(await devtools.evaluate(popup, `${GIVE}.disabled`)).toBe(true);
    await shoot(popup, "popup-paused", 392, 580);
    await devtools.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }, popup);
    await front(panel);
    await sees(panel, `document.querySelector('.chat-head-kos')?.textContent === 'Paused in this Chrome' && document.querySelector('.panel-paused p').textContent === 'KOS is paused in this Chrome.'`);
    await shoot(panel, "panel-paused", 400, 640);
    await shoot(panel, "panel-paused-narrow", 320, 640);
    await devtools.evaluate(panel, `${END}.click()`);
    await sees(panel, `!document.querySelector('.panel-paused') && document.querySelector('.chat-head-kos')?.textContent === 'KOS'`);
    expect(await kept()).toBe(false);
    await front(popup);
    await sees(popup, `${SWITCH}.getAttribute('aria-checked') === 'false' && !${END}`);
    await devtools.evaluate(popup, `${SWITCH}.click()`);
    await sees(popup, `!!${END}`);
    await devtools.evaluate(popup, `${END}.click()`);
    await sees(popup, `!${END} && ${SWITCH}.getAttribute('aria-checked') === 'false'`);
  }, 60_000);
});
