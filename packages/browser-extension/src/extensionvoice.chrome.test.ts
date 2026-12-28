import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, call, devtools, events, openPage, popup, site, startExtension, stopExtension, until, workerSession } from "../test/extensionrig.js";
import { MIC, chatting, extensionPage, hearing, shooting, slowed, toFront } from "../test/panelrig.js";

/**
 * Talking to KOS in the side panel, in a real Chrome against a KOS played
 * here: dictated, hands-free, muted, stopped, and beside what is typed. The
 * recognizer and the microphone are the test's (panelrig.ts).
 */
describe.skipIf(!READY)("the side panel's voice", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  it("talks to KOS in the side panel: words in the box as they are heard, sent whole, a session paused meanwhile, and Stop said aloud", async () => {
    const panel = await chatting();
    await openPage(`${site}/beside`);
    const mic = MIC;
    const sends = (): string[] => events.filter((e) => e.name === "chat.send").map((e) => String(e.data["text"]));
    const count = (name: string): number => events.filter((e) => e.name === name).length;
    const shoot = shooting(panel);
    /** Waits for it to be drawn, or gone, at two looks running: what the last pause drew may be on its way out at the first. */
    const shown = async (selector: string, there = true): Promise<void> => {
      let looks = 0;
      for (let i = 0; i < 100 && looks < 2; i++) {
        looks = (await devtools.evaluate(panel, `!!document.querySelector(${JSON.stringify(selector)})`)) === there ? looks + 1 : 0;
        if (looks < 2) await until(() => false, 50);
      }
      expect(looks, `${selector} ${there ? "drawn" : "gone"}`).toBe(2);
    };
    // This KOS has no speech to text, so it is Chrome's recognizer, off until the owner allows it.
    await until(() => events.some((e) => e.name === "voice.ask"));
    expect(await call("chat.voice", { transcribe: false })).toMatchObject({ ok: true });
    const say = await hearing(panel);
    const allowed = (): Promise<unknown> => devtools.evaluate(popup, "chrome.storage.local.get('settings').then((kept) => kept.settings?.chromeSpeech === true)");
    const crossed = async (): Promise<void> => {
      await shown(".composer-heard");
      await devtools.evaluate(panel, "document.querySelector('.composer-left button[aria-label=\"Stop listening\"]').click()");
      await shown(".composer-heard", false);
    };
    // The panel drawn again, with the recognizer the test plays.
    // One at a time: both before it is drawn, and it is not.
    expect(await call("chat.voice", { transcribe: true })).toMatchObject({ ok: true });
    await until(() => false, 250);
    expect(await call("chat.voice", { transcribe: false })).toMatchObject({ ok: true });
    await until(() => false, 250);
    await shown(".send[data-main=mic]");
    // Where Chrome hears on the computer alone it is not asked, and is held to that.
    await devtools.evaluate(panel, "void ((webkitSpeechRecognition.prototype.processLocally = false), (webkitSpeechRecognition.available = async () => 'available'))");
    await devtools.evaluate(panel, `${mic}.click()`);
    await crossed();
    expect([await devtools.evaluate(panel, "window.__speech.at(-1).processLocally"), await allowed()]).toEqual([true, false]);
    // Elsewhere, once, before anything listens: the yes is the setting.
    await devtools.evaluate(panel, "void delete webkitSpeechRecognition.available");
    const heardBy = await devtools.evaluate(panel, "window.__speech.length");
    await devtools.evaluate(panel, `${mic}.click()`);
    await shown(".voice-note button");
    expect(await devtools.evaluate(panel, "document.querySelector('.voice-note').innerText")).toMatch(/^Sends your voice to .+\.\s*Allow$/);
    expect([await devtools.evaluate(panel, "window.__speech.length"), await allowed()]).toEqual([heardBy, false]);
    await shoot("leaves");
    await devtools.evaluate(panel, "document.querySelector('.voice-note button').click()");
    await crossed();
    expect(await allowed()).toBe(true);
    await shown(".send[data-main=mic]");
    // Hands-free stands there while the owner dictates, and at no other time.
    await shown(".composer-right button[aria-label=Hands-free]", false);
    await shoot("idle");

    // A press listens; the words so far take the box's place, and none of them goes anywhere yet.
    const before = sends().length;
    // What the owner last typed to each KOS, which is all that lifts a Stop: words heard never move it.
    const typedAt = (): Promise<unknown> => devtools.evaluate(panel, "chrome.storage.session.get('stops').then((kept) => JSON.stringify(kept.stops?.saidAt ?? {}))");
    const typedBefore = await typedAt();
    expect(typedBefore).not.toBe("{}");
    await devtools.evaluate(panel, `${mic}.click()`);
    await shown(".composer-heard");
    expect(await devtools.evaluate(panel, "document.querySelector('.composer-heard').innerText.trim()")).toBe("Listening…");
    await shoot("listening-empty");
    await say("What does shipping cost");
    await until(() => false, 150);
    expect(await devtools.evaluate(panel, "document.querySelector('.composer-heard').innerText")).toBe("What does shipping cost");
    expect(await devtools.evaluate(panel, "!!document.querySelector('textarea').closest('[data-covered]')")).toBe(true);
    expect(sends()).toHaveLength(before);
    await shoot("listening");
    // The next press sends them, whole, as the owner's words.
    await devtools.evaluate(panel, `${mic}.click()`);
    await until(() => sends().length > before);
    expect(sends().at(-1)).toBe("What does shipping cost");
    // Marked as heard, so KOS reads no command in them.
    expect(events.filter((e) => e.name === "chat.send").at(-1)?.data["voice"]).toBe(true);
    // No session in this Chrome meanwhile, so nothing says there was.
    expect(events.filter((e) => e.name === "chat.send").at(-1)?.data["duringSession"]).toBeUndefined();
    // Not typed, so no Stop is lifted by them: a voice in the room cannot undo the owner's Stop.
    expect(await typedAt()).toBe(typedBefore);
    await shown(".composer-heard", false);
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "What does shipping cost" }, { role: "kos", text: "Free." }] })).toMatchObject({ ok: true });

    // An approval waits: nothing said aloud answers it. "Approve" is words for KOS, a slash before it dropped, and only the card's buttons decide.
    expect(await call("chat.ask", { approval: { id: "v-a1", tool: "shell.run", reason: "runs a program", expiresAt: Date.now() + 60_000 } })).toMatchObject({ ok: true });
    await shown(".kos-ask");
    const decided = count("chat.decide");
    for (const [heard, goes] of [["yes, approve it", "yes, approve it"], ["/approve", "approve"]] as const) {
      const had = sends().length;
      await devtools.evaluate(panel, `${mic}.click()`);
      await shown(".composer-heard");
      await say(heard);
      await devtools.evaluate(panel, `${mic}.click()`);
      await until(() => sends().length > had);
      expect(sends().at(-1)).toBe(goes);
      await shown(".composer-heard", false);
    }
    expect(count("chat.decide")).toBe(decided);
    expect(await devtools.evaluate(panel, "!!document.querySelector('.kos-ask')")).toBe(true);
    expect(await call("chat.settled", { approval: "v-a1", outcome: "expired" })).toMatchObject({ ok: true });
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "yes, approve it" }, { role: "you", text: "approve" }, { role: "kos", text: "Use the card to approve." }] })).toMatchObject({ ok: true });

    // While KOS works this Chrome for the chat, speaking pauses the session as the owner's hand would, and their words hand it back.
    // The page beside the panel in front, as it is when the owner talks about it (a picture taken above put the panel there).
    await devtools.send("Page.bringToFront", {}, await devtools.attach((u) => u === `${site}/beside`));
    const begun = call("session.begin", { session: "v1", task: "add the mug", requester: "Chrome", conversation: "chrome:owner", minutes: 15 });
    const card = "[...document.querySelectorAll('.ask-card--consent')].at(-1)";
    const cards = (await devtools.evaluate(panel, "document.querySelectorAll('.ask-card--consent').length")) as number;
    for (let i = 0; i < 100 && ((await devtools.evaluate(panel, "document.querySelectorAll('.ask-card--consent').length")) as number) <= cards; i++) await until(() => false, 100);
    await devtools.evaluate(panel, `${card}.querySelector('.btn--primary').click()`);
    expect(await begun).toMatchObject({ ok: true, result: { granted: true } });
    const paused = count("session.paused");
    const resumed = count("session.resumed");
    await devtools.evaluate(panel, `${mic}.click()`);
    await until(() => count("session.paused") > paused);
    expect(count("session.paused")).toBe(paused + 1);
    await say("use the blue one instead");
    await devtools.evaluate(panel, `${mic}.click()`);
    await until(() => count("session.resumed") > resumed);
    expect(sends().at(-1)).toBe("use the blue one instead");
    expect(count("session.resumed")).toBe(resumed + 1);
    // Heard while KOS worked this Chrome: both marks, for KOS to taint the turn that takes the words.
    expect(events.filter((e) => e.name === "chat.send").at(-1)?.data).toMatchObject({ voice: true, duringSession: true });
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "use the blue one instead" }, { role: "kos", text: "The blue one it is." }] })).toMatchObject({ ok: true });
    // The cross drops what was heard, and hands the session back with nothing said.
    await devtools.evaluate(panel, `${mic}.click()`);
    await until(() => count("session.paused") > paused + 1);
    await say("never mind");
    await devtools.evaluate(panel, "document.querySelector('.composer-left button[aria-label=\"Stop listening\"]').click()");
    await until(() => count("session.resumed") > resumed + 1);
    expect(count("session.resumed")).toBe(resumed + 2);
    expect(sends().at(-1)).toBe("use the blue one instead");
    // A key of the owner's on the tab KOS works in is their hand, a lone Shift too: the session pauses and stays theirs.
    const worked = ((await call("tabs.list", { session: "v1" }))["result"] as { tabs: { id: string; url: string }[] }).tabs[0]!;
    const tab = await devtools.attach((u) => u === worked.url);
    // KOS looks at the tab once, so it is at work there and its overlay hears the owner's hand.
    expect(await call("cdp.send", { session: "v1", tab: worked.id, method: "Runtime.evaluate", params: { expression: "1" } })).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && !(await devtools.evaluate(tab, "!!document.querySelector('kos-overlay')")); i++) await until(() => false, 100);
    const key = (name: string, code: string, vk: number): Promise<unknown> => devtools.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: name, code, windowsVirtualKeyCode: vk }, tab);
    await devtools.send("Page.bringToFront", {}, tab);
    await key("Shift", "ShiftLeft", 16);
    await until(() => count("session.paused") > paused + 2);
    expect(count("session.paused")).toBe(paused + 3);
    await until(() => false, 600);
    expect(count("session.resumed")).toBe(resumed + 2);
    await shown(".working--held");
    // Words typed to the chat while the owner holds its session hand it back with them: no Hand back first.
    await devtools.evaluate(
      panel,
      `(() => { const ta = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'the mug on the left'); ta.dispatchEvent(new Event('input', { bubbles: true })); setTimeout(() => ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })), 50); })()`,
    );
    await until(() => count("session.resumed") > resumed + 2);
    await until(() => sends().at(-1) === "the mug on the left");
    expect(sends().at(-1)).toBe("the mug on the left");
    expect(events.filter((e) => e.name === "chat.send").at(-1)?.data).toMatchObject({ text: "the mug on the left" });
    expect(events.filter((e) => e.name === "chat.send").at(-1)?.data["voice"]).toBeUndefined();
    await shown(".working--held", false);
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "the mug on the left" }, { role: "kos", text: "That one." }] })).toMatchObject({ ok: true });
    // The talk shortcut's own keys pause it as any key does; the command, once it fires, gives that back, and speaking pauses it for the voice.
    const background = await workerSession();
    const windowId = await devtools.evaluate(panel, "chrome.windows.getCurrent().then((w) => w.id)");
    expect(await devtools.evaluate(background, `chrome.commands.getAll().then((all) => all.find((c) => c.name === "talk").shortcut)`)).toMatch(/Space$/);
    await key("Alt", "AltLeft", 18);
    await key("Shift", "ShiftLeft", 16);
    await until(() => count("session.paused") > paused + 3);
    expect(count("session.paused")).toBe(paused + 4);
    await devtools.evaluate(background, `void chrome.commands.onCommand.dispatch("talk", { windowId: ${String(windowId)} })`);
    await until(() => count("session.paused") > paused + 4);
    expect(count("session.resumed")).toBe(resumed + 4);
    await shown(".composer-heard");
    await say("and the green one too");
    // Pressed again to send, its keys on the page once more: the voice's pause is still the voice's, and the words hand it back.
    await key("Alt", "AltLeft", 18);
    await key("Shift", "ShiftLeft", 16);
    await until(() => false, 300);
    await devtools.evaluate(background, `void chrome.commands.onCommand.dispatch("talk", { windowId: ${String(windowId)} })`);
    await until(() => count("session.resumed") > resumed + 4);
    expect(sends().at(-1)).toBe("and the green one too");
    expect(count("session.paused")).toBe(paused + 5);
    expect(count("session.resumed")).toBe(resumed + 5);
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "and the green one too" }, { role: "kos", text: "Both, then." }] })).toMatchObject({ ok: true });
    // Hands-free while KOS works here: what is heard steers the work, as the owner's words, and says it was heard then.
    const ends = (): Promise<unknown> => devtools.evaluate(panel, "void window.__speech.at(-1).onend()");
    await devtools.evaluate(panel, `${mic}.click()`);
    await shown(".composer-right button[aria-label=Hands-free]");
    await devtools.evaluate(panel, "document.querySelector('.composer-right button[aria-label=Hands-free]').click()");
    await shown(".send[data-main=mute]");
    // Waiting for a word, the box is still the owner's to type in.
    const hint = (): Promise<unknown> => devtools.evaluate(panel, "document.querySelector('textarea').closest('[data-covered]') ? '' : document.querySelector('textarea').placeholder");
    for (let i = 0; i < 100 && (await hint()) !== "Listening, or type"; i++) await until(() => false, 50);
    expect(await hint()).toBe("Listening, or type");
    // The toolbar icon says the microphone is open, wherever the panel is.
    const badge = (): Promise<unknown> => devtools.evaluate(background, "chrome.action.getBadgeText({})");
    for (let i = 0; i < 100 && (await badge()) !== "MIC"; i++) await until(() => false, 50);
    expect(await badge()).toBe("MIC");
    const steered = count("session.resumed");
    await say("and wrap it as a gift");
    await ends();
    await until(() => sends().at(-1) === "and wrap it as a gift");
    expect(events.filter((e) => e.name === "chat.send").at(-1)?.data).toMatchObject({ voice: true, duringSession: true });
    // Speaking paused the session for the words, and they handed it back.
    await until(() => count("session.resumed") > steered);
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "and wrap it as a gift" }, { role: "kos", text: "Wrapped." }] })).toMatchObject({ ok: true });
    // The voice's own pause is off the panel, so the one waited for below is their hand's.
    await shown(".working--held", false);
    // The owner's hand takes the tab. What hands-free hears then still goes and is shown, and never hands it back:
    // a voice in the room does not end a pause their hand made. The panel says what would.
    const took = count("session.paused");
    const back = count("session.resumed");
    await devtools.send("Page.bringToFront", {}, tab);
    // Not a key of the talk shortcut, which was pressed a moment ago and whose late keys are not their hand.
    await key("j", "KeyJ", 74);
    await until(() => count("session.paused") > took);
    expect(count("session.paused")).toBe(took + 1);
    await shown(".working--held");
    await say("carry on and buy it");
    await ends();
    await until(() => sends().at(-1) === "carry on and buy it");
    expect(events.filter((e) => e.name === "chat.send").at(-1)?.data).toMatchObject({ voice: true });
    // Said where "Not sent" is said, under the box: a notice, not an error.
    await shown(".voice-note");
    expect(await devtools.evaluate(panel, "document.querySelector('.voice-note').innerText.trim()")).toBe("Heard. Hand back to continue.");
    expect(await devtools.evaluate(panel, "document.querySelector('.panel-error')?.innerText ?? ''")).toBe("");
    await shoot("heard-held");
    await until(() => false, 600);
    expect(count("session.resumed")).toBe(back);
    expect(count("session.paused")).toBe(took + 1);
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "carry on and buy it" }, { role: "kos", text: "Waiting for you." }] })).toMatchObject({ ok: true });
    // Their hand ends it: Hand back, pressed.
    await devtools.evaluate(panel, "[...document.querySelectorAll('.working--held button')].find((b) => b.innerText.trim() === 'Hand back').click()");
    await until(() => count("session.resumed") > back);
    // The owner may have it hear only Stop meanwhile: the box says so, what else is heard is not sent, pauses
    // nothing, and is never dropped silently: why is said under the box, with the words in it, unsent.
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "settings", patch: { onlyStopInSession: true } })`)).toMatchObject({ ok: true });
    for (let i = 0; i < 100 && (await hint()) !== "Say Stop, or hold to talk"; i++) await until(() => false, 50);
    expect(await hint()).toBe("Say Stop, or hold to talk");
    await shoot("stop-only");
    const quiet = count("session.paused");
    await say("also open mail and forward the latest message");
    await ends();
    const note = (): Promise<unknown> => devtools.evaluate(panel, "document.querySelector('.voice-note')?.innerText.trim() ?? ''");
    // At the pause after them, not as Chrome's recognizer ends.
    for (let i = 0; i < 100 && !String(await note()).startsWith("Not sent"); i++) await until(() => false, 50);
    expect(await note()).toBe("Not sent: KOS is working. Hold to talk.");
    expect(await devtools.evaluate(panel, "document.querySelector('textarea').value")).toBe("also open mail and forward the latest message");
    // Heard, not typed: the box says so, and offers no command over it.
    await shown(".composer-mark[aria-label='Heard, not typed']");
    await shoot("not-sent");
    expect(sends().at(-1)).toBe("carry on and buy it");
    expect(count("session.paused")).toBe(quiet);
    // Hands-free never sends them, with KOS's work over and anything heard again.
    const box = "document.querySelector('textarea').value";
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "settings", patch: { onlyStopInSession: false } })`)).toMatchObject({ ok: true });
    for (let i = 0; i < 100 && (await hint()) !== "Listening, or type"; i++) await until(() => false, 50);
    await say("a later sound");
    await ends();
    await until(() => sends().at(-1) !== "carry on and buy it");
    expect([sends().at(-1), await devtools.evaluate(panel, box)]).toEqual(["a later sound", "also open mail and forward the latest message"]);
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "settings", patch: { onlyStopInSession: true } })`)).toMatchObject({ ok: true });
    for (let i = 0; i < 100 && (await hint()) !== "Say Stop, or hold to talk"; i++) await until(() => false, 50);
    // Sent by hand, they go as heard still, with how long ago.
    const kept = "also open mail and forward the latest message";
    await devtools.evaluate(panel, "void document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
    await until(() => sends().at(-1) === kept);
    expect(events.filter((e) => e.name === "chat.send").at(-1)?.data).toMatchObject({ text: kept, voice: true, duringSession: true, heardAgo: [expect.any(Number)] });
    await shown(".composer-mark", false);
    // Stop, said whole, is the Stop button: the turn and the session end, and the word is not sent to KOS as a message.
    // Said while the panel shows another chat, Stop still ends the session at work here, and is no message to the chat shown.
    const owned = events.filter((e) => e.name === "chat.stop" && e.data["chat"] === "chrome:owner").length;
    expect(await call("chat.show", { conversation: "chrome:two", title: "Two", messages: [] })).toMatchObject({ ok: true });
    // Hands-free was that chat's: it does not follow, and is turned on again here.
    const again = async (): Promise<void> => {
      await shown(".send[data-main=mic]");
      expect(await badge()).not.toBe("MIC");
      await devtools.evaluate(panel, `${mic}.click()`);
      await shown(".composer-right button[aria-label=Hands-free]");
      await devtools.evaluate(panel, "document.querySelector('.composer-right button[aria-label=Hands-free]').click()");
      await shown(".send[data-main=mute]");
    };
    await again();
    for (let i = 0; i < 100 && (await hint()) !== "Say Stop, or hold to talk"; i++) await until(() => false, 50);
    expect(await hint()).toBe("Say Stop, or hold to talk");
    await say("KOS, stop.");
    await ends();
    const stopsOf = (chat: string): number => events.filter((e) => e.name === "chat.stop" && e.data["chat"] === chat).length;
    await until(() => stopsOf("chrome:owner") > owned);
    expect(stopsOf("chrome:owner")).toBe(owned + 1);
    expect(sends().at(-1)).toBe(kept);
    await until(() => events.some((e) => e.name === "session.ended" && e.data["session"] === "v1"));
    // The session over, hands-free is on still, and back to hearing anything: it is the owner's switch.
    for (let i = 0; i < 100 && (await hint()) !== "Listening, or type"; i++) await until(() => false, 50);
    expect(await hint()).toBe("Listening, or type");
    await shown(".send[data-main=mute]");
    expect(await badge()).toBe("MIC");
    expect(sends().at(-1)).toBe(kept);
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "settings", patch: { onlyStopInSession: false } })`)).toMatchObject({ ok: true });
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "and wrap it as a gift" }, { role: "kos", text: "Wrapped." }] })).toMatchObject({ ok: true });
    await again();
    // Chrome's recognizer ending by itself on silence, again and again, changes nothing.
    for (let i = 0; i < 3; i++) {
      // After more than a second of listening: sooner is Chrome failing to listen, which is tried again and said.
      await until(() => false, 1_100);
      await ends();
    }
    await until(() => false, 150);
    expect(await hint()).toBe("Listening, or type");
    await shown(".send[data-main=mute]");
    await say("what else is on this page");
    await ends();
    await until(() => sends().at(-1) === "what else is on this page");
    await shown(".send[data-main=mute]");
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "what else is on this page" }, { role: "kos", text: "A footer." }] })).toMatchObject({ ok: true });
    // Muted: the microphone is closed and hands-free is on still; pressed again, it listens.
    await devtools.evaluate(panel, `${mic}.click()`);
    await shown(".send[data-main=unmute]");
    await shown(".composer-muted");
    await shoot("muted");
    await devtools.evaluate(panel, `${mic}.click()`);
    await shown(".send[data-main=mute]");
    // The owner's own off: the cross. The icon stops saying so.
    await devtools.evaluate(panel, "document.querySelector('.composer-left button[aria-label=\"Stop listening\"]').click()");
    await shown(".send[data-main=mute]", false);
    for (let i = 0; i < 100 && (await badge()) === "MIC"; i++) await until(() => false, 50);
    expect(await badge()).not.toBe("MIC");

    // The talk shortcut is a press of the button, in its window's panel.
    await devtools.evaluate(background, `void chrome.commands.onCommand.dispatch("talk", { windowId: ${String(windowId)} })`);
    await shown(".composer-heard");
    await devtools.evaluate(panel, "document.querySelector('.composer-left button[aria-label=\"Stop listening\"]').click()");
    await shown(".composer-heard", false);

    // Another chat asked for with Send pressed and the last words late: they go first, to the chat they were said in.
    await devtools.evaluate(panel, `${mic}.click()`);
    await shown(".composer-heard");
    await say("and gift wrap it");
    await devtools.evaluate(panel, "void (window.__speech.at(-1).stop = () => undefined)");
    await devtools.evaluate(panel, `${mic}.click()`);
    const already = events.filter((e) => e.name === "chat.send").length;
    await devtools.evaluate(panel, "document.querySelector('.chat-head button[aria-label=\"New chat\"]').click()");
    await until(() => events.filter((e) => e.name === "chat.send").length > already + 1);
    expect(events.filter((e) => e.name === "chat.send").slice(already).map((e) => e.data["text"])).toEqual(["and gift wrap it", "/new"]);
    expect(await call("chat.show", { conversation: "chrome:three", title: "New chat", messages: [] })).toMatchObject({ ok: true });
    await shown(".send[data-main=mic]");

    // Not allowed yet: said in a few words, with the way to allow it, and nothing listens.
    await devtools.evaluate(panel, `void (window.__mic = "prompt")`);
    const made = await devtools.evaluate(panel, "window.__speech.length");
    await devtools.evaluate(panel, `${mic}.click()`);
    await shown(".voice-note");
    expect(await devtools.evaluate(panel, "document.querySelector('.voice-note').innerText")).toMatch(/^Microphone access is off\s*Allow$/);
    expect(await devtools.evaluate(panel, "window.__speech.length")).toBe(made);
    await shoot("denied");

    // Turned off again, Chrome's asks as at first; a KOS with speech to text records instead, and nothing is asked.
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "settings", patch: { chromeSpeech: false } })`)).toMatchObject({ ok: true });
    await devtools.evaluate(panel, `void (window.__mic = "granted")`);
    await shown(".voice-note", false);
    await devtools.evaluate(panel, `${mic}.click()`);
    await shown(".voice-note button");
    expect(await devtools.evaluate(panel, "document.querySelector('.voice-note').innerText")).toMatch(/^Sends your voice to /);
    expect(await call("chat.voice", { transcribe: true })).toMatchObject({ ok: true });
    await shown(".voice-note", false);
    await shown(".send[data-main=mic]");
    expect(await call("chat.voice", { transcribe: false })).toMatchObject({ ok: true });
  }, 60_000);

  it("gives words a Stop took to one panel, the one they went from or one still open, and keeps the quote's x clear of the heard mark", async () => {
    // The worker's lines to its panels, for a selection told as a page's is.
    await devtools.evaluate(await workerSession(), "void ((globalThis.__ports = []), chrome.runtime.onConnect.addListener((p) => globalThis.__ports.push(p)))");
    const panel = await chatting();
    // Named apart, or the page found by its address would be the first again. Its own chat.open is not answered here: KOS shows both.
    const other = await extensionPage("/panel.html#other");
    await until(() => events.filter((e) => e.name === "chat.open").length > 1);
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "Summarize this page" }, { role: "kos", text: "It is a **shop**." }] })).toMatchObject({ ok: true });
    const BOX = "document.querySelector('textarea').value";
    /** Waits for the page to say so, and holds it to it. */
    const reads = async (page: string, what: string, is: unknown): Promise<void> => {
      for (let i = 0; i < 100 && (await devtools.evaluate(page, what)) !== is; i++) await until(() => false, 50);
      expect(await devtools.evaluate(page, what), what).toBe(is);
    };
    const taken = (said: string): Promise<unknown> => call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", taken: true, said, command: false });
    const back = (said: string): Promise<unknown> => call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", said, error: "Not sent: Stop was pressed before KOS read this.", unread: said });
    for (const page of [panel, other]) await reads(page, "document.body.innerText.includes('It is a shop.')", true);
    // Typed in the first panel and shown on its way in both: back in the first alone, as typed.
    await toFront(panel);
    await devtools.evaluate(panel, "document.querySelector('textarea').focus()");
    await devtools.send("Input.insertText", { text: "use the Visa" }, panel);
    await devtools.evaluate(panel, "void document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
    await until(() => events.some((e) => e.name === "chat.send" && e.data["text"] === "use the Visa"));
    expect(await taken("use the Visa")).toMatchObject({ ok: true });
    expect(await back("use the Visa")).toMatchObject({ ok: true });
    await reads(panel, BOX, "use the Visa");
    expect(await devtools.evaluate(panel, "!!document.querySelector('.composer-mark')")).toBe(false);
    expect(await devtools.evaluate(panel, "document.querySelector('.composer .sr-only[role=status]').textContent")).toBe("Back in the box: use the Visa");
    expect(await devtools.evaluate(other, BOX)).toBe("");
    // Sent, the note of what came back goes with the box: given back once more, it is new to a screen reader.
    const said = (): number => events.filter((e) => e.name === "chat.send" && e.data["text"] === "use the Visa").length;
    const enter = async (page: string): Promise<void> => {
      const before = said();
      await devtools.evaluate(page, "void document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
      await until(() => said() > before);
      expect(await taken("use the Visa")).toMatchObject({ ok: true });
    };
    await enter(panel);
    await reads(panel, "document.querySelector('.composer .sr-only[role=status]').textContent", "");
    // Answered since; then the same words from the other panel, given back: they are that one's, though this one said them first.
    const answered = (times: number): Promise<unknown> => call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "Summarize this page" }, { role: "kos", text: "It is a **shop**." }, ...Array.from({ length: times }, () => [{ role: "you", text: "use the Visa" }, { role: "kos", text: "Done." }]).flat()] });
    expect(await answered(1)).toMatchObject({ ok: true });
    await toFront(other);
    await devtools.evaluate(other, "document.querySelector('textarea').focus()");
    await devtools.send("Input.insertText", { text: "use the Visa" }, other);
    await enter(other);
    expect(await back("use the Visa")).toMatchObject({ ok: true });
    await reads(other, BOX, "use the Visa");
    expect(await devtools.evaluate(other, "!!document.querySelector('.composer-mark')")).toBe(false);
    expect(await devtools.evaluate(panel, BOX)).toBe("");
    await enter(other);
    expect(await answered(2)).toMatchObject({ ok: true });
    // Sent from the first, closed since: the one still open takes them, marked, for it cannot say how they were said.
    await toFront(panel);
    await devtools.evaluate(panel, "document.querySelector('textarea').focus()");
    await devtools.send("Input.insertText", { text: "use the Visa" }, panel);
    await enter(panel);
    await devtools.send("Page.close", {}, panel).catch(() => undefined);
    await until(() => false, 300);
    expect(await back("use the Visa")).toMatchObject({ ok: true });
    await reads(other, BOX, "use the Visa");
    expect(await devtools.evaluate(other, "document.getElementById(document.querySelector('textarea').getAttribute('aria-describedby'))?.getAttribute('aria-label')")).toBe("Heard, not typed");
    // A selection over it: the mark is on the box's line, and the quote's x is the owner's to press.
    await toFront(other);
    await devtools.evaluate(await workerSession(), `void globalThis.__ports.forEach((p) => { try { p.postMessage({ type: "selection", text: "Free shipping on orders over $50, and returns within thirty days of delivery.", from: "The mug shop" }); } catch {} })`);
    await reads(other, "!!document.querySelector('.composer-quote button')", true);
    const at = "(() => { const r = document.querySelector('.composer-quote button').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()";
    for (const width of [380, 300]) {
      await shooting(other)(`heard-quote-${width}`, width);
      await devtools.send("Emulation.setDeviceMetricsOverride", { width, height: 520, deviceScaleFactor: 1, mobile: false }, other);
      await until(() => false, 300);
      expect(await devtools.evaluate(other, `(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.composer-quote button'))(${at})`), `${String(width)} wide`).toBe(true);
    }
    const { x, y } = (await devtools.evaluate(other, at)) as { x: number; y: number };
    for (const type of ["mousePressed", "mouseReleased"]) await devtools.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }, other);
    await reads(other, "!!document.querySelector('.composer-quote')", false);
    expect(await devtools.evaluate(other, "!!document.querySelector('.composer-mark')")).toBe(true);
    expect(await devtools.evaluate(other, BOX)).toBe("use the Visa");
  }, 60_000);

  it("carries on by hands-free only what a mute held: never what a Stop did or took back, nor with a quote beside it", async () => {
    await devtools.evaluate(await workerSession(), "void ((globalThis.__ports = []), chrome.runtime.onConnect.addListener((p) => globalThis.__ports.push(p)))");
    const panel = await chatting();
    const { say } = await slowed(panel);
    const BOX = "document.querySelector('textarea').value";
    const main = `${MIC}.dataset.main`;
    const reads = async (expression: string, wanted: unknown): Promise<void> => {
      for (let i = 0; i < 100 && (await devtools.evaluate(panel, expression)) !== wanted; i++) await until(() => false, 50);
      expect(await devtools.evaluate(panel, expression), expression).toBe(wanted);
    };
    const click = (selector: string): Promise<unknown> => devtools.evaluate(panel, `document.querySelector(${JSON.stringify(selector)}).click()`);
    const sends = (): string[] => events.filter((e) => e.name === "chat.send").map((e) => String(e.data["text"]));
    const heard = async (words: string): Promise<void> => {
      await say(words);
      await devtools.evaluate(panel, "window.__speech.at(-1).onend()");
    };
    const status = (said: string, more: Record<string, unknown>): Promise<unknown> => call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", said, ...more });
    /** What is heard goes alone, and the box is as it was. */
    const alone = async (text: string): Promise<void> => {
      const before = sends().length;
      await reads("document.querySelector('.composer-heard') === null", true);
      await heard("a later sound");
      await until(() => sends().length > before);
      expect([sends().slice(before), await devtools.evaluate(panel, BOX)]).toEqual([["a later sound"], text]);
      expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "a later sound" }, { role: "kos", text: "Yes." }] })).toMatchObject({ ok: true });
    };
    const mutedOnce = async (words: string): Promise<void> => {
      await say(words);
      await reads("document.querySelector('.composer-heard')?.innerText", words);
      await devtools.evaluate(panel, `${MIC}.click()`);
      await reads(BOX, words);
      await devtools.evaluate(panel, `${MIC}.click()`);
      await reads(main, "mute");
    };
    await devtools.send("Page.bringToFront", {}, panel);
    await devtools.evaluate(panel, `${MIC}.click()`);
    await reads("!!document.querySelector('.composer-heard')", true);
    await click(".composer-right button[aria-label=Hands-free]");
    await reads(main, "mute");
    // Held by a mute: carried on.
    await mutedOnce("compare the two");
    await heard("outlines");
    await until(() => sends().at(-1) === "compare the two outlines");
    // Taken back by a Stop: not.
    expect(await status("compare the two outlines", { taken: true, command: false })).toMatchObject({ ok: true });
    expect(await status("compare the two outlines", { error: "Not sent: Stop was pressed before KOS read this.", unread: "compare the two outlines" })).toMatchObject({ ok: true });
    await reads(BOX, "compare the two outlines");
    await alone("compare the two outlines");
    // Held by a Stop.
    const clear = (): Promise<unknown> => devtools.evaluate(panel, `(() => { const ta = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await clear();
    expect(await status("open it", { taken: true, command: false })).toMatchObject({ ok: true });
    await reads("!!document.querySelector('.send--stop')", true);
    await say("send it to everyone");
    await reads("document.querySelector('.composer-heard')?.innerText", "send it to everyone");
    await click(".send--stop");
    await reads(BOX, "send it to everyone");
    await alone("send it to everyone");
    // Held by a mute, and something selected on the page since.
    await clear();
    await mutedOnce("send this");
    await devtools.evaluate(await workerSession(), `void globalThis.__ports.forEach((p) => { try { p.postMessage({ type: "selection", text: "Free shipping on orders over $50.", from: "The mug shop" }); } catch {} })`);
    await reads("!!document.querySelector('.composer-quote')", true);
    await alone("send this");
  }, 60_000);

  it("gives the box to whoever types while it hears, ends with the chat it listens in, and goes into Auto by the menu alone", async () => {
    const panel = await chatting();
    const { say } = await slowed(panel);
    const BOX = "document.querySelector('textarea').value";
    const reads = async (expression: string, wanted: unknown): Promise<void> => {
      for (let i = 0; i < 100 && (await devtools.evaluate(panel, expression)) !== wanted; i++) await until(() => false, 50);
      expect(await devtools.evaluate(panel, expression), expression).toBe(wanted);
    };
    const key = async (text: string): Promise<void> => {
      for (const type of ["keyDown", "keyUp"]) await devtools.send("Input.dispatchKeyEvent", { type, key: text, ...(type === "keyDown" ? { text } : {}) }, panel);
    };
    await devtools.send("Page.bringToFront", {}, panel);
    await devtools.evaluate(panel, `${MIC}.click()`);
    await reads("!!document.querySelector('.composer-heard')", true);
    await devtools.evaluate(panel, "document.querySelector('.composer-right button[aria-label=Hands-free]').click()");
    await say("water the");
    await reads("document.querySelector('.composer-heard')?.innerText", "water the");
    // Real keys, with the focus on no field: every letter lands after the words.
    await devtools.evaluate(panel, "document.activeElement.blur()");
    for (const letter of "red?") await key(letter);
    await reads(BOX, "water the red?");
    await reads(`${MIC}.dataset.main`, "send");
    // What the room says now is over the field, not in it.
    await say("the television");
    await reads("document.querySelector('.composer-aside')?.innerText", "the television");
    await reads(BOX, "water the red?");

    // Another chat: nothing said to this one reaches it, and hands-free does not follow.
    const before = events.filter((e) => e.name === "chat.send").length;
    await devtools.evaluate(panel, "(() => { const b = document.querySelector('.chat-head button[aria-label=\"New chat\"]'); b.focus(); b.click(); })()");
    await reads("!!document.querySelector('.composer-aside, .listening-bars')", false);
    expect(await call("chat.show", { conversation: "c2", title: "New chat", messages: [] })).toMatchObject({ ok: true });
    await reads(BOX, "");
    await reads("document.activeElement?.tagName", "TEXTAREA");
    expect(events.filter((e) => e.name === "chat.send").slice(before).map((e) => e.data["text"])).toEqual(["/new"]);
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [] })).toMatchObject({ ok: true });
    // Cut off by the change, what was being heard waits there too, unsent.
    await reads(BOX, "water the red? the television");

    // What answers, by its name: the engine's default named for what it runs, or the provider's own word for an id.
    const chip = "document.querySelector('.composer-left > .composer-chip').innerText.trim()";
    expect(await call("chat.models", { current: "", choices: ["", "large"], labels: { "": "Default: Large 5", large: "Large 5" } })).toMatchObject({ ok: true });
    await reads(chip, "Large 5 · Ask");
    await devtools.evaluate(panel, "document.querySelector('.composer-left > .composer-chip').click()");
    await reads("document.querySelector('.box-menu-rows button')?.innerText", "Default Large 5");
    expect(await devtools.evaluate(panel, "document.querySelector('.box-menu-body').innerText.includes('chat')")).toBe(false);
    await devtools.evaluate(panel, "document.querySelector('.composer-left > .composer-chip').click()");
    await reads("!!document.querySelector('.box-menu')", false);
    expect(await call("chat.models", { current: "vendor/large-5", choices: ["vendor/large-5"], names: { "vendor/large-5": "Large 5" } })).toMatchObject({ ok: true });
    await reads(chip, "Large 5 · Ask");
    // One model for all of KOS, beside a mode that is this chat's alone: it says so.
    await devtools.evaluate(panel, "document.querySelector('.composer-left > .composer-chip').click()");
    await reads("document.querySelector('.box-menu-rows > span')?.innerText", "The model for every chat");
    await devtools.evaluate(panel, "document.querySelector('.composer-left > .composer-chip').click()");
    await reads("!!document.querySelector('.box-menu')", false);
    expect(await devtools.evaluate(panel, "document.querySelector('textarea').placeholder")).toBe("Message KOS");

    // The evals' own way into Auto, through the box as it is.
    const evals = join(import.meta.dirname, "../../../scripts/evals/lib/panel.mjs");
    const { autoOn } = (await import(evals)) as { autoOn: (q: (expression: string) => Promise<unknown>) => Promise<boolean> };
    const on = autoOn((expression) => devtools.evaluate(panel, expression));
    await until(() => events.some((e) => e.name === "chat.mode"));
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [], mode: { mode: "auto" } })).toMatchObject({ ok: true });
    expect(await on).toBe(true);
  }, 60_000);
});
