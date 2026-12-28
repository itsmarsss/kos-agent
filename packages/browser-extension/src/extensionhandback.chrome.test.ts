import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, call, devtools, openPage, popup, site, startExtension, stopExtension, until } from "../test/extensionrig.js";
import { MIC, chatting, slowed } from "../test/panelrig.js";

/**
 * The owner's words handing back the session KOS works this Chrome in, in a
 * real Chrome that answers its worker only when the test lets it: the words
 * go first, and what the owner does meanwhile counts.
 */
describe.skipIf(!READY)("words that hand the session back", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  it("goes on only once KOS has the owner's words, however slow Chrome is to say which tab they were said beside", async () => {
    const panel = await chatting();
    await openPage(`${site}/beside`);
    const { say, names, sent, tell, type } = await slowed(panel);
    // Nor does the panel's own look at the state, every two seconds, find the session.
    await devtools.evaluate(panel, `(() => { const real = chrome.runtime.sendMessage.bind(chrome.runtime); chrome.runtime.sendMessage = (m) => (m.type === "state" ? new Promise(() => {}) : real(m)); })()`);
    await devtools.send("Page.bringToFront", {}, await devtools.attach((u) => u === `${site}/beside`));
    const begun = call("session.begin", { session: "s1", task: "add the mug", requester: "Chrome", conversation: "chrome:owner", minutes: 15 });
    const allow = "document.querySelector('.ask-card--consent .btn--primary')";
    for (let i = 0; i < 100 && !(await devtools.evaluate(panel, `!!${allow}`)); i++) await until(() => false, 50);
    await tell("__badge.hold");
    await devtools.evaluate(panel, `${allow}.click()`);
    for (let i = 0; i < 100 && (await call("tabs.list", { session: "s1" }))["ok"] !== true; i++) await until(() => false, 50);

    // Spoken: paused for their voice, and held until the words are with KOS.
    let from = names().length;
    await devtools.evaluate(panel, `${MIC}.click()`);
    await until(() => names().length > from);
    await say("use the blue one instead");
    await tell("__tabs.hold");
    await devtools.evaluate(panel, `${MIC}.click()`);
    await until(() => false, 400);
    expect(names().slice(from)).toEqual(["session.paused"]);
    await tell("__tabs.letGo");
    await until(() => names().length >= from + 3);
    expect(names().slice(from)).toEqual(["session.paused", "chat.send", "session.resumed"]);
    // The session was paused for them, so they say they were heard during it, though the panel had not been told of it.
    expect(sent()).toMatchObject({ text: "use the blue one instead", voice: true, duringSession: true });
    await tell("__badge.letGo");
    expect(await begun).toMatchObject({ ok: true, result: { granted: true } });

    // Typed while the owner holds the session: their words hand it back, and go first.
    from = names().length;
    await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "take" })`);
    for (let i = 0; i < 100 && !(await devtools.evaluate(panel, "!!document.querySelector('.working--held')")); i++) await until(() => false, 50);
    await tell("__tabs.hold");
    await type("the mug on the left");
    await until(() => false, 500);
    expect(names().slice(from)).toEqual(["session.paused"]);
    await tell("__tabs.letGo");
    await until(() => names().length >= from + 3);
    expect(names().slice(from)).toEqual(["session.paused", "chat.send", "session.resumed"]);
    expect(sent()).toMatchObject({ text: "the mug on the left" });
  }, 40_000);

  it("keeps the session paused when the owner takes it, or speaks, while the words that hand it back are on their way", async () => {
    const panel = await chatting();
    await openPage(`${site}/beside`);
    const { say, names, tell, type } = await slowed(panel);
    const beside = await devtools.attach((u) => u === `${site}/beside`);
    await devtools.send("Page.bringToFront", {}, beside);
    const begun = call("session.begin", { session: "s1", task: "add the mug", requester: "Chrome", conversation: "chrome:owner", minutes: 15 });
    const seen = async (selector: string, there = true): Promise<void> => {
      for (let i = 0; i < 100 && (await devtools.evaluate(panel, `!!document.querySelector(${JSON.stringify(selector)})`)) !== there; i++) await until(() => false, 50);
      expect(await devtools.evaluate(panel, `!!document.querySelector(${JSON.stringify(selector)})`), selector).toBe(there);
    };
    await seen(".ask-card--consent .btn--primary");
    await devtools.evaluate(panel, "document.querySelector('.ask-card--consent .btn--primary').click()");
    expect(await begun).toMatchObject({ ok: true, result: { granted: true } });
    // KOS looks at the tab once, so its overlay is there to hear the owner's hand.
    const tab = ((await call("tabs.list", { session: "s1" }))["result"] as { tabs: { id: string }[] }).tabs[0]!.id;
    expect(await call("cdp.send", { session: "s1", tab, method: "Runtime.evaluate", params: { expression: "1" } })).toMatchObject({ ok: true });
    for (let i = 0; i < 100 && !(await devtools.evaluate(beside, "!!document.querySelector('kos-overlay')")); i++) await until(() => false, 50);

    let from = 0;
    /** The owner holds the session and types: the words wait on Chrome, and Hand back on the words. */
    const handingBack = async (words: string): Promise<void> => {
      await seen(".working--held", false);
      from = names().length;
      await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "take" })`);
      await seen(".working--held");
      await tell("__tabs.hold");
      await type(words);
      for (let i = 0; i < 100 && !(await devtools.evaluate(panel, `[...document.querySelectorAll(".msg--you[data-pending]")].some((m) => m.innerText.includes(${JSON.stringify(words)}))`)); i++) await until(() => false, 50);
      // The panel says Hand back in the same breath as the words.
      await until(() => false, 200);
      expect(names().slice(from)).toEqual(["session.paused"]);
    };
    /** Chrome answers: the words go. Then long enough for a session handed back after them to have gone on. */
    const answered = async (): Promise<string[]> => {
      await tell("__tabs.letGo");
      await until(() => names().slice(from).includes("chat.send"));
      await until(() => false, 400);
      return names().slice(from);
    };
    const handBack = async (): Promise<void> => {
      await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "handback" })`);
      await until(() => names().at(-1) === "session.resumed");
    };

    // Take over, pressed meanwhile.
    await handingBack("one");
    await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "take" })`);
    expect(await answered()).toEqual(["session.paused", "chat.send"]);
    await handBack();

    // A key on the page, meanwhile.
    await handingBack("two");
    await devtools.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "j", code: "KeyJ", windowsVirtualKeyCode: 74 }, beside);
    await until(() => false, 200);
    expect(await answered()).toEqual(["session.paused", "chat.send"]);
    await handBack();

    // Speaking, begun meanwhile: it stays paused for that, whose own end hands it back.
    await handingBack("three");
    await devtools.evaluate(panel, `${MIC}.click()`);
    await seen(".composer-heard");
    expect(await answered()).toEqual(["session.paused", "chat.send"]);
    await say("and a lid for it");
    await devtools.evaluate(panel, `${MIC}.click()`);
    await until(() => names().at(-1) === "session.resumed");
    expect(names().slice(from)).toEqual(["session.paused", "chat.send", "chat.send", "session.resumed"]);

    // Another chat's panel, spoken to meanwhile: nothing to this session, which goes on after its own words.
    await devtools.evaluate(panel, `(() => { window.__other = chrome.runtime.connect({ name: "panel" }); window.__other.postMessage({ type: "hello", window: chrome.windows.WINDOW_ID_NONE, conversation: "chrome:other" }); })()`);
    await handingBack("four");
    await devtools.evaluate(panel, `window.__other.postMessage({ type: "speaking", on: true })`);
    await until(() => false, 200);
    expect(await answered()).toEqual(["session.paused", "chat.send", "session.resumed"]);
    // And when the words that hand it back were spoken.
    from = names().length;
    await devtools.evaluate(panel, `window.__other.postMessage({ type: "speaking", on: false })`);
    await devtools.evaluate(panel, `${MIC}.click()`);
    await until(() => names().length > from);
    await say("wrap it too");
    await tell("__tabs.hold");
    await devtools.evaluate(panel, `window.__other.postMessage({ type: "speaking", on: true })`);
    await devtools.evaluate(panel, `${MIC}.click()`);
    await until(() => false, 200);
    expect(await answered()).toEqual(["session.paused", "chat.send", "session.resumed"]);
  }, 60_000);

  it("stays paused and says so when the owner's words will not go, and hands back without them when asked again", async () => {
    const panel = await chatting();
    await openPage(`${site}/beside`);
    const { names, tell, type } = await slowed(panel);
    await devtools.send("Page.bringToFront", {}, await devtools.attach((u) => u === `${site}/beside`));
    const begun = call("session.begin", { session: "s1", task: "add the mug", requester: "Chrome", conversation: "chrome:owner", minutes: 15 });
    const allow = "document.querySelector('.ask-card--consent .btn--primary')";
    for (let i = 0; i < 100 && !(await devtools.evaluate(panel, `!!${allow}`)); i++) await until(() => false, 50);
    await devtools.evaluate(panel, `${allow}.click()`);
    expect(await begun).toMatchObject({ ok: true, result: { granted: true } });
    const from = names().length;
    await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "take" })`);
    for (let i = 0; i < 100 && !(await devtools.evaluate(panel, "!!document.querySelector('.working--held')")); i++) await until(() => false, 50);
    await tell("__tabs.hold");
    await type("the mug on the left");
    const said = (): Promise<unknown> => devtools.evaluate(panel, "document.querySelector('.panel-error')?.innerText ?? ''");
    for (let i = 0; i < 100 && !(await said()); i++) await until(() => false, 50);
    expect(await said()).toBe("Your words have not gone yet, so KOS is still paused. Hand back to go on without them.");
    expect(names().slice(from)).toEqual(["session.paused"]);
    await devtools.evaluate(panel, "[...document.querySelectorAll('.working--held button')].find((b) => b.innerText.trim() === 'Hand back').click()");
    await until(() => names().length > from + 1);
    expect(names().slice(from)).toEqual(["session.paused", "session.resumed"]);
    // Let go after all, the words still reach KOS.
    await tell("__tabs.letGo");
    await until(() => names().length > from + 2);
    expect(names().slice(from)).toEqual(["session.paused", "session.resumed", "chat.send"]);
  }, 40_000);
});
