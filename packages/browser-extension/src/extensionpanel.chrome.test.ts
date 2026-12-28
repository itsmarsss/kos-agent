import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MESSAGE_LOOK, QUEUED_STORY } from "@kos/shared";
import { READY, base, call, devtools, events, forgotten, hostRaw, keys, lines, openPage, popup, rawKey, site, startExtension, stopExtension, unpaired, until, workerSession, workerTarget } from "../test/extensionrig.js";

/**
 * The extension's own pages in a real Chrome, against a KOS played here: the
 * side panel's chat and its voice, a KOS that never answers there, unpairing,
 * pairing again and the keys kept, and the popup's size. Run on the built
 * extension, as extension.chrome.test.ts is; skipped without a Chrome or a
 * build.
 */

describe.skipIf(!READY)("the extension in a real Chrome", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  const extensionPage = async (path: string): Promise<string> => openPage(`chrome-extension://${new URL((await devtools.evaluate(popup, "location.href")) as string).host}${path}`);
  /** The side panel, its empty chat started by the press of a suggestion and answered by KOS. */
  const chatting = async (): Promise<string> => {
    const panel = await extensionPage("/panel.html");
    await until(() => events.some((e) => e.name === "chat.open"));
    // An empty chat offers a start; pressing one says it to KOS.
    for (let i = 0; i < 100 && !(await devtools.evaluate(panel, "!!document.querySelector('.suggest button')")); i++) await until(() => false, 100);
    await devtools.evaluate(panel, "document.querySelector('.suggest button').click()");
    await until(() => events.some((e) => e.name === "chat.send"));
    expect(events.find((e) => e.name === "chat.send")?.data).toMatchObject({ text: "Summarize this page", beside: { kind: expect.stringMatching(/page|other/) } });
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "Summarize this page" }, { role: "kos", text: "It is a **shop**." }] })).toMatchObject({ ok: true });
    return panel;
  };
  const MIC = "document.querySelector('.composer-right > .send[data-main]')";
  /** A recognizer and a microphone played in the panel, so no test needs a real one: what Chrome's would say, said by the test through what this returns. */
  const hearing = async (panel: string): Promise<(words: string) => Promise<unknown>> => {
    await devtools.evaluate(
      panel,
      `(() => {
        window.__speech = [];
        window.__mic = "granted";
        window.webkitSpeechRecognition = class { constructor() { window.__speech.push(this); } start() {} stop() { this.onend?.(); } abort() {} };
        const real = navigator.permissions.query.bind(navigator.permissions);
        navigator.permissions.query = (d) => (d.name === "microphone" ? Promise.resolve({ state: window.__mic }) : real(d));
      })()`,
    );
    return (words) => devtools.evaluate(panel, `void window.__speech.at(-1).onresult({ results: [[{ transcript: ${JSON.stringify(words)} }]] })`);
  };
  /** Every state the composer draws, kept when asked for (KOS_SNAPSHOT_DIR), in both themes, at a side panel's width. */
  const shooting = (panel: string) => async (name: string, width = 380): Promise<void> => {
    const shots = process.env["KOS_SNAPSHOT_DIR"];
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await toFront(panel);
    await devtools.send("Emulation.setDeviceMetricsOverride", { width, height: 520, deviceScaleFactor: 2, mobile: false }, panel);
    const was = await devtools.evaluate(panel, "document.documentElement.dataset.theme");
    for (const theme of ["dark", "light"]) {
      await devtools.evaluate(panel, `void (document.documentElement.dataset.theme = ${JSON.stringify(theme)})`);
      await until(() => false, 250);
      const shot = (await devtools.send("Page.captureScreenshot", { format: "png" }, panel)) as { data: string };
      writeFileSync(join(shots, `chrome-voice-${name}-${theme}.png`), Buffer.from(shot.data, "base64"));
    }
    await devtools.evaluate(panel, `void (document.documentElement.dataset.theme = ${JSON.stringify(was)})`);
    await devtools.send("Emulation.clearDeviceMetricsOverride", {}, panel);
  };
  const toFront = async (page: string): Promise<unknown> =>
    devtools.send("Target.activateTarget", { targetId: ((await devtools.send("Target.getTargetInfo", {}, page)) as { targetInfo: { targetId: string } }).targetInfo.targetId });
  const pairBy = (code: string): Promise<unknown> => devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "pair", link: ${JSON.stringify(`kos-device://pair?url=${encodeURIComponent(base)}&code=${code}`)}, name: "Test Chrome" })`);
  const unpairFirst = (): Promise<unknown> => devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "unpair", id: "dev_test" })`);

  it("carries a side panel's chat, asks for a session there, and works in the tab beside it", async () => {
    const panel = await chatting();
    const text = (): Promise<string> => devtools.evaluate(panel, "document.body.innerText") as Promise<string>;
    await until(() => false, 300);
    expect(await text()).toContain("It is a shop.");
    // The tab beside the panel: KOS reads it only for the panel's chat, and only once the owner allows reading pages.
    await devtools.send("Target.createTarget", { url: `${site}/beside` });
    await until(() => false, 500);
    expect((await call("page.read", { conversation: "project:other" }))["error"]).toMatchObject({ code: "no_panel" });
    // Not allowed yet: asked in the panel, and "Not now" is a no that KOS hears in words.
    const read = call("page.read", { conversation: "chrome:owner" });
    const card = "document.querySelector('.ask-card--read')";
    for (let i = 0; i < 100 && !(await devtools.evaluate(panel, `!!${card}`)); i++) await until(() => false, 100);
    expect(await devtools.evaluate(panel, `${card}.textContent`)).toContain("127.0.0.1");
    await devtools.evaluate(panel, `${card}.querySelector('.btn').click()`);
    expect((await read)["error"]).toMatchObject({ code: "permission", message: "the owner did not let KOS read pages in this Chrome" });
    // An ask KOS takes back while the owner is asked: answered as withdrawn, not as a no. (The card leaves by an animation,
    // which a page in a tab behind others never runs, so the newest card is the one asked about from here on.)
    const consentCard = "[...document.querySelectorAll('.ask-card--consent')].at(-1)";
    const withdrawn = call("session.begin", { session: "p0", task: "add the mug", requester: "Chrome", conversation: "chrome:owner", minutes: 15 });
    for (let i = 0; i < 100 && !(await devtools.evaluate(panel, `!!${consentCard}`)); i++) await until(() => false, 100);
    expect(await call("session.end", { session: "p0" })).toMatchObject({ ok: true });
    expect(await withdrawn).toMatchObject({ ok: true, result: { granted: false, reason: "withdrawn" } });
    // The panel's chat asks for a session: asked in the panel, no window of its own, with how long it waits, and granted for the
    // tab beside it, its site's ordinary steps unasked.
    const begun = call("session.begin", { session: "p1", task: "add the mug", requester: "Chrome", conversation: "chrome:owner", minutes: 15 });
    const cards = (): Promise<unknown> => devtools.evaluate(panel, "document.querySelectorAll('.ask-card--consent').length");
    const before = (await cards()) as number;
    for (let i = 0; i < 100 && ((await cards()) as number) <= before; i++) await until(() => false, 100);
    expect(await text()).toContain("add the mug");
    expect(await devtools.evaluate(panel, `${consentCard}.querySelector('.countdown').textContent`)).toMatch(/^expires in (\d+s|1m 0s)$/);
    // One ask, three answers: this time, always (the site kept as a standing grant), or no. This time allows the site for the session.
    expect(await devtools.evaluate(panel, `[...${consentCard}.querySelectorAll('.row .btn')].map((b) => b.textContent.trim())`)).toEqual(["This time", "Always allow", "No"]);
    await devtools.evaluate(panel, `${consentCard}.querySelector('.btn--primary').click()`);
    expect(await begun).toMatchObject({ ok: true, result: { granted: true, auto: { site: new URL(site).origin } } });
    const listed = (await call("tabs.list", { session: "p1" }))["result"] as { tabs: { url: string; focus?: boolean; handed?: boolean }[] };
    expect(listed.tabs).toEqual([expect.objectContaining({ url: `${site}/beside`, focus: true, handed: true })]);
    expect(await call("session.end", { session: "p1" })).toMatchObject({ ok: true });
    // Words after the steps, the turn still going: the foot still says it works, until the turn ends.
    const foot = "document.querySelector('.working')";
    expect(await call("chat.status", { conversation: "chrome:owner", said: "Summarize this page", story: "› Read the page\nChecking the prices now." })).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && !(await devtools.evaluate(panel, `!!${foot}?.querySelector('.live-dots')`)); i++) await until(() => false, 100);
    expect(await devtools.evaluate(panel, `${foot}?.innerText ?? ''`)).toMatch(/^Working\s*\d+s$/);
    expect(await text()).toContain("Checking the prices now.");
    // While it runs Stop stands beside the main button, and stops the chat's turn.
    expect(await devtools.evaluate(panel, "document.querySelector('.send--stop')?.getAttribute('aria-label')")).toBe("Stop");
    await devtools.evaluate(panel, "document.querySelector('.send--stop').click()");
    await until(() => events.some((e) => e.name === "chat.stop"));
    expect(events.find((e) => e.name === "chat.stop")?.data).toMatchObject({ chat: "chrome:owner", waited: expect.any(Number) });
    // Said in the panel at once, with nothing heard back from KOS: the foot says Stopping with no dots and no clock, and the button is down.
    for (let i = 0; i < 50 && (await devtools.evaluate(panel, `${foot}?.innerText ?? ''`)) !== "Stopping"; i++) await until(() => false, 20);
    expect(await devtools.evaluate(panel, `${foot}?.innerText ?? ''`)).toBe("Stopping");
    expect(await devtools.evaluate(panel, `!!${foot}?.querySelector('.live-dots')`)).toBe(false);
    expect(await devtools.evaluate(panel, "getComputedStyle(document.querySelector('.send--stop')).pointerEvents")).toBe("none");
    // Said to a screen reader too, and the keys do not send a second Stop while the first is unanswered.
    expect(await devtools.evaluate(panel, "[document.querySelector('.send--stop').getAttribute('aria-label'), document.querySelector('.send--stop').getAttribute('aria-disabled')]")).toEqual(["Stopping", "true"]);
    await devtools.evaluate(panel, "document.querySelector('.composer textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }))");
    await until(() => false, 300);
    expect(events.filter((e) => e.name === "chat.stop")).toHaveLength(1);
    // The turn's end, as KOS pushes it, takes the word away; the next turn's foot is its own.
    expect(await call("chat.status", { conversation: "chrome:owner", said: "Summarize this page", story: null })).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && (await devtools.evaluate(panel, `!!${foot}`)); i++) await until(() => false, 20);
    expect(await devtools.evaluate(panel, "!!document.querySelector('.send--stop')")).toBe(false);
    expect(await call("chat.status", { conversation: "chrome:owner", said: "Summarize this page", story: "› Read the page\nChecking the prices now." })).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && !(await devtools.evaluate(panel, `!!${foot}?.querySelector('.live-dots')`)); i++) await until(() => false, 100);
    // Another chat's status, from a turn the owner moved away from, is not drawn here.
    expect(await call("chat.status", { chat: "cm1:owner", conversation: "cm1:owner", said: "elsewhere", story: "› Not here" })).toMatchObject({ ok: true });
    await until(() => false, 200);
    expect(await text()).not.toContain("Not here");
    // Nor does it move the panel: the page beside it is still read only for the chat it shows.
    expect((await call("page.read", { conversation: "cm1:owner" }))["error"]).toMatchObject({ code: "no_panel" });
    // Held on an approval, the turn is the owner's to move: it says so, with no dots and no clock; the narrow card puts Deny and Approve side by side, Approve last, and says why it asks in a note, never a tag.
    expect(await call("chat.ask", { approval: { id: "a1", tool: "shell.run", reason: "runs a program", expiresAt: Date.now() + 60_000 } })).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && (await devtools.evaluate(panel, `!!${foot}?.querySelector('.live-dots')`)); i++) await until(() => false, 100);
    expect(await devtools.evaluate(panel, `${foot}?.innerText ?? ''`)).toBe("Waiting on you");
    expect(await devtools.evaluate(panel, "[...document.querySelectorAll('.kos-ask .kos-ask-actions .btn')].map((b) => b.textContent)")).toEqual(["Deny", "Approve"]);
    expect(await devtools.evaluate(panel, "document.querySelector('.kos-ask-notice')?.textContent")).toBe("Runs a program");
    expect(await devtools.evaluate(panel, "document.querySelector('.kos-ask .countdown')?.textContent")).toMatch(/^expires in (59|60|1m 0)s$/);
    expect(await call("chat.settled", { approval: "a1" })).toMatchObject({ ok: true });
    // The owner holds the chat's session: the foot says so, with Hand back and Stop.
    expect(await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", held: true })).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && !(await devtools.evaluate(panel, "!!document.querySelector('.working--held')")); i++) await until(() => false, 100);
    expect(await devtools.evaluate(panel, "document.querySelector('.working--held').innerText")).toMatch(/Paused, you have control\s*Hand back\s*Stop/);
    expect(await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", held: false })).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && !(await devtools.evaluate(panel, `!!${foot}?.querySelector('.live-dots')`)); i++) await until(() => false, 100);
    expect(await devtools.evaluate(panel, `${foot}?.innerText ?? ''`)).toMatch(/^Working\s*\d+s$/);
    // Words queued behind it leave its clock alone; the next turn counts from its own start.
    const elapsed = async (): Promise<number> => Number(/(\d+)s$/.exec(String(await devtools.evaluate(panel, `${foot}?.innerText ?? ''`)))?.[1] ?? -1);
    for (let i = 0; i < 50 && (await elapsed()) < 2; i++) await until(() => false, 100);
    expect(await elapsed()).toBeGreaterThanOrEqual(2);
    expect(await call("chat.status", { conversation: "chrome:owner", taken: true, said: "And the shipping?" })).toMatchObject({ ok: true });
    await until(() => false, 200);
    expect(await elapsed()).toBeGreaterThanOrEqual(2);
    // Said under them, dim only while they wait.
    const queued = (): Promise<unknown> => devtools.evaluate(panel, "(() => { const b = [...document.querySelectorAll('.msg--you')].at(-1); return [b.nextElementSibling?.textContent ?? '', Number(getComputedStyle(b).opacity)]; })()");
    expect(await queued()).toEqual(["", 1]);
    expect(await call("chat.status", { conversation: "chrome:owner", said: "And the shipping?", story: QUEUED_STORY })).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && (await queued() as string[])[0] === ""; i++) await until(() => false, 50);
    expect(await queued()).toEqual(["Queued", MESSAGE_LOOK.dim]);
    expect(await text()).not.toContain("mid-turn");
    expect(await call("chat.status", { conversation: "chrome:owner", said: "Summarize this page", story: null })).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && (await elapsed()) >= 2; i++) await until(() => false, 50);
    expect(await elapsed()).toBeLessThan(2);
    expect(await call("chat.status", { conversation: "chrome:owner", story: null })).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && (await devtools.evaluate(panel, `!!${foot}`)); i++) await until(() => false, 100);
    expect(await devtools.evaluate(panel, `!!${foot}`)).toBe(false);
    // The queued words answered, so none is left on its way for the next test.
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "Summarize this page" }, { role: "kos", text: "It is a **shop**." }, { role: "you", text: "And the shipping?" }, { role: "kos", text: "Free." }] })).toMatchObject({ ok: true });
  }, 40_000);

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
    expect(await devtools.evaluate(panel, "document.querySelector('.panel-line')?.innerText ?? ''")).toBe("");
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

  it("asks in the panel the chat was last spoken to from, of two on it, before and after the worker started anew", async () => {
    const panel = await chatting();
    const other = await extensionPage("/panel.html#other");
    await until(() => events.filter((e) => e.name === "chat.open").length > 1);
    const show = (words: string[]): Promise<unknown> => call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: words.map((text) => ({ role: "you", text })) });
    await show(["Summarize this page"]);
    const asking = (page: string): Promise<unknown> => devtools.evaluate(page, "[...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'This time')");
    const type = async (page: string, words: string): Promise<void> => {
      await toFront(page);
      await devtools.evaluate(page, "document.querySelector('textarea').focus()");
      await devtools.send("Input.insertText", { text: words }, page);
      await devtools.evaluate(page, "void document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
      await until(() => events.some((e) => e.name === "chat.send" && e.data["text"] === words));
    };
    const asks = async (id: string, there: string, elsewhere: string): Promise<void> => {
      void call("session.begin", { session: id, conversation: "chrome:owner", task: "Compare the three quotes", requester: "Chrome", minutes: 5 }).catch(() => undefined);
      for (let i = 0; i < 100 && !(await asking(there)); i++) await until(() => false, 50);
      expect([await asking(there), await asking(elsewhere)]).toEqual([true, false]);
      await call("session.end", { session: id });
      await devtools.evaluate(there, "void [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'No')?.click()");
      for (let i = 0; i < 100 && (await asking(there)); i++) await until(() => false, 50);
    };
    await type(other, "work here");
    await asks("s1", other, panel);
    await type(panel, "and here");
    await asks("s2", panel, other);
    // KOS has those. Words on their way as the worker stops: the panel they went from says so to the next.
    await show(["Summarize this page", "work here", "and here"]);
    await until(() => false, 300);
    await type(other, "now here");
    const opens = events.filter((e) => e.name === "chat.open").length;
    await devtools.send("Target.closeTarget", { targetId: await workerTarget() });
    await until(() => false, 300);
    await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "state" })`).catch(() => undefined);
    await until(() => events.filter((e) => e.name === "chat.open").length > opens + 1);
    await asks("s3", other, panel);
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

  /** What a panel's chat needs to be spoken and typed to while Chrome answers the worker only when the test lets it. */
  const slowed = async (panel: string) => {
    const names = (): string[] => events.map((e) => e.name).filter((n) => ["chat.send", "session.paused", "session.resumed"].includes(n));
    const sent = (): Record<string, unknown> | undefined => events.filter((e) => e.name === "chat.send").at(-1)?.data;
    await until(() => events.some((e) => e.name === "voice.ask"));
    expect(await call("chat.voice", { transcribe: false })).toMatchObject({ ok: true });
    const say = await hearing(panel);
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "settings", patch: { chromeSpeech: true } })`)).toMatchObject({ ok: true });
    for (let i = 0; i < 100 && !(await devtools.evaluate(panel, `!!${MIC}`)); i++) await until(() => false, 50);
    // What the worker asks Chrome is answered when the test lets it: the tabs, and the badge, after which the panel is told of the session.
    const background = await workerSession();
    await devtools.evaluate(background, `(() => { const slow = (on, name) => { const real = on[name].bind(on); let go = Promise.resolve(), open = () => {}; on[name] = (...a) => go.then(() => real(...a)); return { hold: () => void (go = new Promise((r) => (open = r))), letGo: () => open() }; }; globalThis.__tabs = slow(chrome.tabs, "query"); globalThis.__badge = slow(chrome.action, "setBadgeText"); })()`);
    const tell = (what: string): Promise<unknown> => devtools.evaluate(background, `void ${what}()`);
    const type = (words: string): Promise<unknown> =>
      devtools.evaluate(
        panel,
        `(() => { const ta = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ${JSON.stringify(words)}); ta.dispatchEvent(new Event('input', { bubbles: true })); setTimeout(() => ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })), 50); })()`,
      );
    return { say, names, sent, tell, type };
  };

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

  it("sends each message to the chat it was said in, whichever is shown by the time KOS has it", async () => {
    const panel = await chatting();
    // Said before any chat was shown: for the one KOS has open.
    expect(events.find((e) => e.name === "chat.send")?.data).not.toHaveProperty("chat");
    const { say } = await slowed(panel);
    const BOX = "document.querySelector('textarea').value";
    const reads = async (expression: string, wanted: unknown): Promise<void> => {
      for (let i = 0; i < 100 && (await devtools.evaluate(panel, expression)) !== wanted; i++) await until(() => false, 50);
      expect(await devtools.evaluate(panel, expression), expression).toBe(wanted);
    };
    const show = async (conversation: string, takesChat = true): Promise<void> => {
      expect(await call("chat.show", { conversation, title: conversation, messages: [], ...(takesChat ? { takesChat } : {}) })).toMatchObject({ ok: true });
      await reads("document.querySelector('.chat-head').innerText.includes(" + JSON.stringify(conversation) + ")", true);
    };
    const enter = "document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))";
    const type = async (text: string, then = ""): Promise<void> => {
      await devtools.evaluate(panel, "document.querySelector('textarea').focus()");
      await devtools.send("Input.insertText", { text }, panel);
      await reads(BOX, text);
      await devtools.evaluate(panel, `void (${enter}${then})`);
    };
    /** What reached KOS since, once this many have: the words, and the chat they name. */
    const went = async (from: number, n: number): Promise<unknown[]> => {
      const since = (): typeof events => events.filter((e) => e.name === "chat.send").slice(from);
      await until(() => since().length >= n);
      return since().map((e) => [e.data["text"], e.data["chat"]]);
    };
    const count = (): number => events.filter((e) => e.name === "chat.send").length;
    await toFront(panel);
    await show("chrome:owner");

    // Send, then New chat in the same breath: each names the chat shown when it was pressed, and what follows /new is the new one's, which has no name yet.
    let from = count();
    await type("water the plants", ", document.querySelector('.chat-head button[aria-label=\"New chat\"]').click()");
    await type("and the lawn");
    expect(await went(from, 3)).toEqual([["water the plants", "chrome:owner"], ["/new", "chrome:owner"], ["and the lawn", null]]);
    await show("c2");
    from = count();
    await type("feed the cat");
    expect(await went(from, 1)).toEqual([["feed the cat", "c2"]]);

    // The chat they were for is gone: back in the box in sight, with why. Nothing else is waited on less for it.
    const clear = async (): Promise<void> => {
      await devtools.evaluate(panel, "document.querySelector('textarea').select()");
      await devtools.evaluate(panel, "document.execCommand('delete')");
      await reads(BOX, "");
    };
    expect(await call("chat.status", { chat: null, conversation: null, said: "and the lawn", error: "Not sent: that chat is gone.", gone: true })).toMatchObject({ ok: true });
    await reads("document.body.innerText.includes('Not sent: that chat is gone.')", true);
    await reads(BOX, "and the lawn");
    await clear();
    // Given back by a chat that is there still, while another is shown: back in its own box, not in this one's.
    expect(await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", said: "water the plants", error: "Not sent: Stop was pressed before KOS read this.", unread: "water the plants" })).toMatchObject({ ok: true });
    await reads("document.body.innerText.includes('Not sent: Stop was pressed before KOS read this. Kept in chrome:owner.')", true);
    await reads(BOX, "");
    await show("chrome:owner");
    await reads(BOX, "water the plants");
    await clear();

    // KOS itself moves the chat with Send pressed and the last words late: they go to the chat they were said in.
    const late = async (words: string, to: string, takesChat: boolean): Promise<void> => {
      await devtools.evaluate(panel, `${MIC}.click()`);
      await reads("!!document.querySelector('.composer-heard')", true);
      await say(words);
      await reads("document.querySelector('.composer-heard')?.innerText", words);
      await devtools.evaluate(panel, "void (window.__speech.at(-1).stop = () => undefined)");
      await devtools.evaluate(panel, `${MIC}.click()`);
      await show(to, takesChat);
    };
    from = count();
    await late("prune the roses", "c2", true);
    expect(await went(from, 1)).toEqual([["prune the roses", "chrome:owner"]]);
    await reads(BOX, "");

    // A KOS that reads no name would run them in the chat it has open: they wait in the box of theirs.
    await show("c2", false);
    from = count();
    await late("mow the lawn", "chrome:owner", false);
    await until(() => false, 300);
    expect(count()).toBe(from);
    await reads(BOX, "");
    await show("c2", false);
    await reads(BOX, "mow the lawn");
  }, 60_000);

  it("keeps the owner's words in one place, whichever way they go", async () => {
    const panel = await chatting();
    const { say } = await slowed(panel);
    await toFront(panel);
    const read = (expression: string): Promise<unknown> => devtools.evaluate(panel, expression);
    const settles = async (expression: string, wanted: unknown, what: string): Promise<void> => {
      for (let i = 0; i < 300 && (await read(expression)) !== wanted; i++) await until(() => false, 50);
      expect(await read(expression), `${what}: ${expression}`).toEqual(wanted);
    };
    const BOX = "document.querySelector('textarea').value";
    const TITLE = "document.querySelector('.chat-head').innerText";
    const show = async (conversation: string | null, title = conversation ?? "none", more: Record<string, unknown> = {}): Promise<void> => {
      expect(await call("chat.show", { conversation, title, messages: [], takesChat: true, ...more })).toMatchObject({ ok: true });
      await settles(`${TITLE}.includes(${JSON.stringify(title)})`, true, title);
    };
    const status = (data: Record<string, unknown>): Promise<Record<string, unknown>> => call("chat.status", { conversation: data["chat"] ?? null, ...data });
    const typed = async (text: string): Promise<void> => {
      await read("document.querySelector('textarea').focus()");
      const was = String(await read(BOX));
      await devtools.send("Input.insertText", { text }, panel);
      await settles(BOX, was + text, text);
    };
    const count = (): number => events.filter((e) => e.name === "chat.send").length;
    const enter = async (): Promise<void> => {
      const from = count();
      await read("void document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
      await until(() => count() > from);
    };
    /** What a chat's box holds once shown, then left empty for the next way. */
    const inBox = async (chat: string): Promise<unknown> => {
      await show(chat);
      await until(() => false, 100);
      const held = await read(BOX);
      await read("document.querySelector('textarea').select()");
      await read("document.execCommand('delete')");
      await settles(BOX, "", chat);
      return held;
    };
    const unread = { error: "Not sent: Stop was pressed before KOS read this." };
    const gone = { error: "Not sent: that chat is gone.", gone: true };
    /** As KOS says it: one thing, the panel's answer to it, then the next; the chat shown long enough to be slow to draw. */
    const LONG = Array.from({ length: 300 }, (_, i) => [{ role: "you", text: `question ${i}` }, { role: "kos", text: `**Answer** ${i}:\n\n- one\n- two\n\n\`\`\`js\nlet x = ${i};\n\`\`\`` }]).flat();
    const moved = async (...then: Record<string, unknown>[]): Promise<void> => {
      await devtools.send("Emulation.setCPUThrottlingRate", { rate: 6 }, panel);
      expect(await call("chat.show", { conversation: "kitchen", title: "kitchen", messages: LONG, takesChat: true, gone: "garden" })).toMatchObject({ ok: true });
      for (const data of then) await status(data);
      await devtools.send("Emulation.setCPUThrottlingRate", { rate: 1 }, panel);
      await settles(`${TITLE}.includes("kitchen")`, true, "moved to kitchen");
    };
    const pause = (ms = 60): Promise<void> => until(() => false, ms);
    const LINE = "document.querySelector('.panel-line')?.innerText ?? ''";
    const untaken = (says: string): Promise<void> => settles(LINE, says, "given back unanswered");
    // Each way out: what KOS does once the words went from Garden, what is said of it, and where they are then.
    const ways: { name: string; walk: (words: string) => Promise<unknown>; says?: string; garden?: string; kitchen?: string }[] = [
      { name: "sent, the chat left", walk: async (said) => (await status({ chat: "garden", said, taken: true }), await show("kitchen")) },
      { name: "refused in sight", walk: async (said) => status({ chat: "garden", said, unread: said, ...unread }), says: unread.error, garden: "all" },
      { name: "refused, the chat left", walk: async (said) => (await show("kitchen"), await status({ chat: "garden", said, unread: said, ...unread })), says: `${unread.error} Kept in garden.`, garden: "all" },
      { name: "failed, the chat left", walk: async (said) => (await status({ chat: "garden", said, taken: true }), await show("kitchen"), await status({ chat: "garden", said, error: "The model failed" })), says: "The model failed. Kept in garden.", garden: "all" },
      { name: "failed, the chat left and come back to", walk: async (said) => (await status({ chat: "garden", said, taken: true }), await show("kitchen"), await show("garden"), await status({ chat: "garden", said, error: "The model failed." })), says: "The model failed.", garden: "all" },
      { name: "the chat gone", walk: async (said) => moved({ chat: "garden", said, ...gone }), says: gone.error, kitchen: "all" },
      { name: "the chat gone after KOS took them", walk: async (said) => (await status({ chat: "garden", said, taken: true }), await moved({ chat: "garden", said, ...gone })), says: gone.error, kitchen: "all" },
      { name: "never taken, the chat left", walk: async () => show("kitchen"), says: "Not sent: kept in garden.", garden: "all" },
      { name: "never taken, though KOS says something else meanwhile", walk: async () => status({ chat: "garden", story: "› Looking", said: "Summarize this page" }), says: "Not sent", garden: "all" },
      // Back in the box as KOS never answered, and then KOS gives them back as well: once, with why.
      { name: "never taken, then refused in sight", walk: async (said) => (await untaken("Not sent"), await status({ chat: "garden", said, unread: said, ...unread, back: "l1" })), says: unread.error, garden: "all" },
      { name: "never taken, then refused, the chat left", walk: async (said) => (await show("kitchen"), await untaken("Not sent: kept in garden."), await status({ chat: "garden", said, unread: said, ...unread, back: "l2" })), says: `${unread.error} Kept in garden.`, garden: "all" },
      { name: "never taken, then the chat gone", walk: async (said) => (await show("kitchen"), await untaken("Not sent: kept in garden."), await status({ chat: "garden", said, ...gone, back: "l3" })), says: gone.error, kitchen: "all" },
    ];
    const found: unknown[] = [];
    const wanted: unknown[] = [];
    for (const [i, { name, walk, says, garden, kitchen }] of ways.entries()) {
      const words = `water plant ${i}`;
      await show("garden");
      await typed(words);
      await enter();
      await walk(words);
      const said = says === undefined ? "true" : `(${LINE}) === ${JSON.stringify(says)}`;
      for (let j = 0; j < 300 && !(await read(said)); j++) await until(() => false, 50);
      const told = await read(said);
      found.push({ name, told, garden: await inBox("garden"), kitchen: await inBox("kitchen") });
      wanted.push({ name, told: true, garden: garden ? words : "", kitchen: kitchen ? words : "" });
    }
    expect(found).toEqual(wanted);

    // Why, then where, whole at the narrowest the panel goes, however long the chat's name.
    await show("garden", "The garden's watering and planting plan for spring");
    await typed("water the plants");
    await enter();
    await status({ chat: "garden", said: "water the plants", taken: true });
    await show("kitchen");
    await status({ chat: "garden", said: "water the plants", error: "The model failed." });
    const NOTE = "document.querySelector('.panel-line')";
    await settles(`${NOTE}?.innerText`, "The model failed. Kept in The garden's watering and planting plan for spring.", "why and where");
    await shooting(panel)("kept-in-320", 320);
    await devtools.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 520, deviceScaleFactor: 1, mobile: false }, panel);
    await pause(300);
    expect(await read(`(() => { const n = ${NOTE}, r = n.getBoundingClientRect(), box = document.querySelector('.composer').getBoundingClientRect(); return [n.scrollWidth <= n.clientWidth, n.scrollHeight <= n.clientHeight, r.left >= 0 && r.right <= innerWidth, r.bottom <= box.top || r.top >= box.bottom, document.documentElement.scrollWidth <= innerWidth]; })()`)).toEqual([true, true, true, true, true]);
    await devtools.send("Emulation.clearDeviceMetricsOverride", {}, panel);
    expect(await inBox("garden")).toBe("water the plants");

    // Changed on the dashboard as they waited, their chat gone: they come back as changed.
    await show("garden");
    await typed("water the mint");
    await enter();
    await status({ chat: "garden", said: "water the mint", taken: true });
    await moved({ chat: "garden", said: "water the mint", unread: "water the mint, twice", ...gone });
    await settles(BOX, "water the mint, twice", "changed, and the chat gone");
    expect([await inBox("kitchen"), await inBox("garden")]).toEqual(["water the mint, twice", ""]);

    // Another KOS talked to meanwhile: back at theirs, words it never took come back to their chat.
    await show("garden");
    await typed("water the fern");
    await enter();
    const second = `kos-device://pair?url=${encodeURIComponent(base.replace("127.0.0.1", "localhost"))}&code=TEST-TWO`;
    await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "pair", link: ${JSON.stringify(second)}, name: "Test Chrome" })`);
    await until(() => lines.has("dev_two"));
    const PICKER = "document.querySelector('.kos-picker select')";
    const talkTo = async (id: string): Promise<void> => {
      await settles(`!!${PICKER}?.querySelector('option[value="${id}"]')`, true, `${id} to pick`);
      const opened = events.filter((e) => e.name === "chat.open").length;
      await read(`(() => { const s = ${PICKER}; s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
      await until(() => events.filter((e) => e.name === "chat.open").length > opened);
    };
    await talkTo("dev_two");
    expect(await call("chat.show", { conversation: "elsewhere", title: "elsewhere", messages: [], takesChat: true }, lines.get("dev_two")!)).toMatchObject({ ok: true });
    await settles(`${TITLE}.includes("elsewhere")`, true, "another KOS's chat");
    expect(await read(BOX)).toBe("");
    await talkTo("dev_test");
    await show("kitchen");
    await settles("document.body.innerText.includes('Not sent: kept in garden.')", true, "never taken, another KOS between");
    expect([await inBox("kitchen"), await inBox("garden")]).toEqual(["", "water the fern"]);

    // Sent right behind the picker, words are for the KOS they were typed to; what the other KOS heard is told apart by its line.
    await show("garden");
    await typed("prune the fig");
    const other: string[] = [];
    lines.get("dev_two")!.on("message", (data) => other.push(String(data)));
    const from = count();
    await read(`(() => { const s = ${PICKER}; s.value = "dev_two"; s.dispatchEvent(new Event("change", { bubbles: true })); document.querySelector("textarea").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); })()`);
    await until(() => count() > from && other.some((m) => m.includes("chat.open")));
    expect([events.filter((e) => e.name === "chat.send").at(-1)?.data, other.filter((m) => m.includes("chat.send"))]).toMatchObject([{ chat: "garden", text: "prune the fig" }, []]);
    expect(await call("chat.show", { conversation: "elsewhere", title: "elsewhere", messages: [], takesChat: true }, lines.get("dev_two")!)).toMatchObject({ ok: true });
    await settles(`${TITLE}.includes("elsewhere")`, true, "the KOS picked");
    // Given back while no panel shows their KOS, they are not had: KOS keeps them. Said again they are, once, though said twice,
    // and whether this panel knows them or they are from before it opened.
    const figs = { chat: "garden", said: "prune the fig", unread: "prune the fig", ...unread, back: "b1" };
    const pears = { chat: "orchard", said: "pick the pears", ...gone, back: "b2" };
    for (const words of [figs, pears]) expect(await status(words)).toMatchObject({ ok: false, error: { code: "no_panel" } });
    await talkTo("dev_test");
    await show("kitchen");
    for (const words of [figs, pears, figs, pears]) expect(await status(words)).toMatchObject({ ok: true });
    expect([await inBox("kitchen"), await inBox("garden")]).toEqual(["pick the pears", "prune the fig"]);

    // Typed on in the chat that is gone: that draft comes along with the words that went.
    await show("garden");
    await typed("water the plants");
    await enter();
    await typed("and the lawn");
    await moved({ chat: "garden", said: "water the plants", ...gone });
    await settles(BOX, "water the plants\nand the lawn", "the draft of a chat that is gone");
    expect([await inBox("kitchen"), await inBox("garden")]).toEqual(["water the plants\nand the lawn", ""]);

    // The chat gone with nothing on its way: what was typed there comes along all the same; from a chat only left, it stays.
    await show("garden");
    await typed("mow the lawn");
    await show("kitchen");
    await settles(BOX, "", "a chat only left");
    await show("garden");
    await settles(BOX, "mow the lawn", "come back to");
    await show("kitchen", "kitchen", { gone: "garden" });
    await settles(BOX, "mow the lawn", "a chat deleted in sight");
    expect([await inBox("kitchen"), await inBox("garden")]).toEqual(["mow the lawn", ""]);

    // Several given back stand in the order they were said, ahead of what was typed since: refused one by one, at once
    // or a moment apart; never taken, each in its own time; and the chat gone under them.
    const three = async (between = 0): Promise<void> => {
      await show("garden");
      for (const words of ["one", "two", "three"]) {
        await typed(words);
        await enter();
        await pause(between);
      }
      await typed("since");
    };
    const inOrder = "one\ntwo\nthree\nsince";
    for (const apart of [0, 60, 400]) {
      await three();
      for (const said of ["one", "two", "three"]) {
        await status({ chat: "garden", said, unread: said, ...unread });
        await pause(apart);
      }
      await settles(BOX, inOrder, `refused ${apart} ms apart`);
      expect(await inBox("garden")).toBe(inOrder);
    }
    // And in a box out of sight, with what draws the panel held up as a busy queue does.
    await read(`void ((post) => { window.__free = () => void (MessagePort.prototype.postMessage = post); MessagePort.prototype.postMessage = function (...a) { setTimeout(() => post.apply(this, a), 40); }; })(MessagePort.prototype.postMessage)`);
    for (const apart of [0, 16, 60]) {
      await three();
      await show("kitchen");
      for (const said of ["one", "two", "three"]) {
        await status({ chat: "garden", said, unread: said, ...unread });
        await pause(apart);
      }
      expect(await inBox("garden"), `refused ${apart} ms apart, out of sight`).toBe(inOrder);
    }
    await read("window.__free()");
    await three();
    for (const said of ["three", "one", "two"]) {
      await status({ chat: "garden", said, unread: said, ...unread });
      await pause();
    }
    await settles(BOX, inOrder, "refused in another order");
    expect(await inBox("garden")).toBe(inOrder);
    await three();
    await moved(...["one", "two", "three"].map((said) => ({ chat: "garden", said, ...gone })));
    await settles(BOX, inOrder, "the chat gone under three");
    expect([await inBox("kitchen"), await inBox("garden")]).toEqual([inOrder, ""]);
    await three(700);
    await settles(BOX, inOrder, "never taken, each late in its own time");

    // KOS had them after all: out of a box nobody touched since, whatever else it holds; a touched one keeps them.
    await status({ chat: "garden", said: "two", taken: true });
    await settles(BOX, "one\nthree\nsince", "two was taken, late");
    await status({ chat: "garden", said: "three", taken: true });
    await settles(BOX, "one\nsince", "three was taken, late");
    await typed(" and more");
    await settles(BOX, "one\nsince and more", "typed on");
    await status({ chat: "garden", said: "one", taken: true });
    await settles("document.body.innerText.includes('KOS took that after all.')", true, "a touched box");
    expect(await inBox("garden")).toBe("one\nsince and more");
    // Taken late and then failed, it comes back, once.
    await status({ chat: "garden", said: "two", error: "The model failed." });
    await settles(BOX, "two", "failed after a late taken");
    expect(await inBox("garden")).toBe("two");

    // Refused between the press on New chat and the chat it makes: in the box of the chat it was said in, not the new one's.
    await show("garden");
    await typed("rake the leaves");
    await enter();
    await read(`document.querySelector('.chat-head button[aria-label="New chat"]').click()`);
    await pause();
    await typed("for the new one");
    await status({ chat: "garden", said: "rake the leaves", unread: "rake the leaves", ...unread });
    await pause();
    await settles(BOX, "for the new one", "a refusal while a new chat is made");
    await show("c4");
    expect([await inBox("c4"), await inBox("garden")]).toEqual(["for the new one", "rake the leaves"]);

    // Said as its chat was left, which had the same words from before: that older line is not these, which come back.
    const before = { messages: [{ role: "you", text: "yes", at: 5 }, { role: "kos", text: "Noted.", at: 6 }] };
    await show("garden", "garden", before);
    const sentBy = count();
    await read(`${MIC}.click()`);
    await settles("!!document.querySelector('.composer-heard')", true, "listening");
    await say("yes");
    await settles("document.querySelector('.composer-heard')?.innerText", "yes", "heard");
    await read("void (window.__speech.at(-1).stop = () => undefined)");
    await read(`${MIC}.click()`);
    await show("kitchen");
    await until(() => count() > sentBy);
    expect(events.filter((e) => e.name === "chat.send").at(-1)?.data).toMatchObject({ text: "yes", chat: "garden" });
    await settles("document.body.innerText.includes('Not sent: kept in garden.')", false, "the note before, gone");
    await settles("document.body.innerText.includes('Not sent: kept in garden.')", true, "never taken, though the chat has an older one");
    await show("garden", "garden", before);
    await pause(200);
    await settles(BOX, "yes", "the same words as an older line");
    // The turn on that older line, told again as the line is back, is not on these.
    await status({ chat: "garden", said: "yes", taken: true, command: false, since: 4 });
    // Nor is the end of that turn, which names its words too.
    await status({ chat: "garden", said: "yes", story: null });
    await pause(200);
    expect(await read(BOX)).toBe("yes");
    // There after all, the older one trimmed as it landed.
    await show("garden", "garden", { messages: [{ role: "you", text: "yes", at: 9 }, { role: "kos", text: "Noted.", at: 10 }] });
    await settles(BOX, "", "known by its time");

    // A New chat KOS never made: what is said next is for the chat in sight, once that is known.
    const last = (): unknown[] => [events.filter((e) => e.name === "chat.send").at(-1)?.data["text"], events.filter((e) => e.name === "chat.send").at(-1)?.data["chat"]];
    await show("garden");
    await read(`document.querySelector('.chat-head button[aria-label="New chat"]').click()`);
    await settles(LINE, "Not sent", "/new lost");
    expect(await inBox("garden")).toBe("");
    await typed("feed the cat");
    await enter();
    expect(last()).toEqual(["feed the cat", "garden"]);
    await status({ chat: "garden", said: "feed the cat", taken: true });

    // Typed while a New chat is on its way: it is the new one's, and what the old one's box held stays there.
    await show("garden");
    await typed("water the plants");
    await read(`document.querySelector('.chat-head button[aria-label="New chat"]').click()`);
    await settles(BOX, "", "the new chat's own box");
    await typed("and the lawn");
    await show("c3");
    await settles(BOX, "and the lawn", "typed for the new chat");
    expect([await inBox("c3"), await inBox("garden")]).toEqual(["and the lawn", "water the plants"]);

    // Send pressed on a recording, and the chat left while KOS turns it to words: to the chat they were said in.
    await read(
      `(() => {
        navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [] });
        window.MediaRecorder = class extends EventTarget { state = "recording"; mimeType = "audio/webm"; start() {} stop() { this.state = "inactive"; const e = new Event("dataavailable"); e.data = new Blob(["words ".repeat(4000)]); this.dispatchEvent(e); this.ondataavailable?.(e); const end = new Event("stop"); this.dispatchEvent(end); this.onstop?.(end); } };
      })()`,
    );
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "settings", patch: { chromeSpeech: false } })`)).toMatchObject({ ok: true });
    expect(await call("chat.voice", { transcribe: true })).toMatchObject({ ok: true });
    await settles(`!!${MIC}`, true, "the microphone");
    const turned = (): typeof events => events.filter((e) => e.name === "voice.transcribe");
    for (const answer of [{ text: "prune the roses" }, { error: "The model is busy." }]) {
      await show("garden");
      const from = count();
      const asked = turned().length;
      await read(`${MIC}.click()`);
      await settles("!!document.querySelector('.composer-heard')", true, "recording");
      await read(`${MIC}.click()`);
      await until(() => turned().length > asked);
      await show("kitchen");
      expect(await call("chat.heard", { call: turned().at(-1)!.data["call"], ...answer })).toMatchObject({ ok: true });
      if (answer.text !== undefined) {
        await until(() => count() > from);
        expect(last()).toEqual([answer.text, "garden"]);
        expect(events.filter((e) => e.name === "chat.send").at(-1)?.data).toMatchObject({ voice: true });
      } else {
        await settles("document.querySelector('.voice-note')?.innerText.includes('The model is busy.') ?? false", true, "a recording that came to nothing");
        expect(count()).toBe(from);
      }
      expect([await inBox("kitchen"), await inBox("garden")]).toEqual(["", ""]);
    }
  }, 300_000);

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
      for (let i = 0; i < 100 && !(await devtools.evaluate(panel, `[...document.querySelectorAll(".msg--you")].some((m) => m.innerText.includes(${JSON.stringify(words)}))`)); i++) await until(() => false, 50);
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
    const said = (): Promise<unknown> => devtools.evaluate(panel, "document.querySelector('.panel-line')?.innerText ?? ''");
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

  it("never waits forever: words KOS does not take come back, and a KOS that never shows the chat is said to", async () => {
    const first = await chatting();
    // A second panel, on a KOS that will never show it the chat.
    const second = await extensionPage("/panel.html?again");
    await devtools.evaluate(
      first,
      `(() => { const ta = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'are you there'); ta.dispatchEvent(new Event('input', { bubbles: true })); setTimeout(() => document.querySelector('.send').click(), 50); })()`,
    );
    await until(() => events.some((e) => e.name === "chat.send" && e.data["text"] === "are you there"));
    await until(() => false, 13_000);
    expect(await devtools.evaluate(first, "document.querySelector('.panel-line')?.innerText ?? ''")).toBe("Not sent");
    expect(await devtools.evaluate(first, "document.querySelector('textarea').value")).toBe("are you there");
    expect(await devtools.evaluate(second, "document.body.innerText")).toContain("This KOS cannot talk here yet");
  }, 40_000);

  it("tells KOS when the owner unpairs it here, so KOS forgets it too", async () => {
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "unpair", id: "dev_test" })`)).toMatchObject({ ok: true, value: { kos: [] } });
    await until(() => unpaired.has("dev_test"));
    expect(unpaired.has("dev_test")).toBe(true);
  });

  it("says why KOS turned it away, in KOS's words, and pairs again from the card with a key of its own", async () => {
    type Line = { id: string; url: string; link: string; detail?: string };
    const kos = async (): Promise<Line[]> => ((await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "state" })`)) as { value: { kos: Line[] } }).value.kos;
    expect(await unpairFirst()).toMatchObject({ ok: true });
    await pairBy("test-three");
    await until(() => lines.has("dev_three"));
    // KOS forgets it while it is away; at its next hello it is told why.
    forgotten.add("dev_three");
    lines.get("dev_three")!.close(1001, "KOS is stopping");
    const reason = "Unknown device: KOS has no device by this id; pair again.";
    for (let i = 0; i < 100 && (await kos())[0]?.link !== "unpaired"; i++) await until(() => false, 100);
    expect((await kos())[0]).toMatchObject({ id: "dev_three", link: "unpaired", detail: reason });

    await devtools.send("Page.reload", {}, popup);
    await devtools.loaded(popup);
    const shown = async (js: string): Promise<unknown> => {
      for (let i = 0; i < 50 && !(await devtools.evaluate(popup, `!!(${js})`)); i++) await until(() => false, 100);
      return devtools.evaluate(popup, js);
    };
    expect(await shown("document.querySelector('.kos-reason p')?.textContent")).toBe("KOS removed this Chrome.");
    expect(await devtools.evaluate(popup, "document.querySelector('.head .pill').textContent")).toBe("Not paired");
    await devtools.evaluate(popup, "[...document.querySelectorAll('.kos-reason button')].find((b) => b.textContent === 'Pair again').click()");
    expect(await shown("document.querySelector('.pair-form--again input.mono')?.value")).toBe(base);
    await devtools.evaluate(
      popup,
      `(() => { const code = document.querySelectorAll('.pair-form--again input.mono')[1]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(code, 'test-again'); code.dispatchEvent(new Event('input', { bubbles: true })); setTimeout(() => document.querySelector('.pair-form--again button[type=submit]').click(), 50); })()`,
    );
    await until(() => lines.has("dev_again"));
    expect(lines.has("dev_again")).toBe(true);
    // A new key, not the one the forgotten pairing had: a KOS that still held the old one would refuse it as already paired.
    const raw = (id: string): string => keys.get(id)!.export({ format: "der", type: "spki" }).toString("base64");
    expect(raw("dev_again")).not.toBe(raw("dev_three"));
    for (let i = 0; i < 50 && (await kos())[0]?.link !== "online"; i++) await until(() => false, 100);
    expect((await kos()).map((k) => [k.id, k.link])).toEqual([["dev_again", "online"]]);
  }, 40_000);

  /** The extension's worker stopped, as Chrome stops an idle one or a restart does: the next message starts it afresh from storage. */
  const restartWorker = async (): Promise<void> => {
    await devtools.send("Target.closeTarget", { targetId: await workerTarget() });
    await until(() => false, 300);
  };
  type Shown = { id: string; link: string; detail?: string };
  const shownKos = async (): Promise<Shown[]> => ((await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "state" })`)) as { value: { kos: Shown[] } }).value.kos;
  const settled = async (want: (k: Shown[]) => boolean): Promise<Shown[]> => {
    for (let i = 0; i < 100 && !want(await shownKos().catch(() => [])); i++) await until(() => false, 100);
    return shownKos();
  };
  const storedKeys = (): Promise<unknown> =>
    devtools.evaluate(popup, `new Promise((res) => { const r = indexedDB.open("kos", 1); r.onsuccess = () => { const q = r.result.transaction("keys").objectStore("keys").getAllKeys(); q.onsuccess = () => res(q.result); }; })`);

  it("gives words back to the panel that sent them after the worker was started anew, whichever panel it finds first", async () => {
    const first = await chatting();
    const second = await extensionPage("/panel.html#second");
    await until(() => events.filter((e) => e.name === "chat.open").length > 1);
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "Summarize this page" }, { role: "kos", text: "It is a **shop**." }] })).toMatchObject({ ok: true });
    const BOX = "document.querySelector('textarea').value";
    const reads = async (page: string, what: string, is: unknown): Promise<void> => {
      for (let i = 0; i < 100 && (await devtools.evaluate(page, what)) !== is; i++) await until(() => false, 50);
      expect(await devtools.evaluate(page, what), what).toBe(is);
    };
    for (const page of [first, second]) {
      await reads(page, "document.body.innerText.includes('It is a shop.')", true);
      // What the panel tells a worker that finds it again.
      await devtools.evaluate(page, "void ((real) => (chrome.runtime.connect = (...a) => { const p = real(...a); const post = p.postMessage.bind(p); p.postMessage = (m) => { if (m.type === 'hello') window.__hello = m; post(m); }; return p; }))(chrome.runtime.connect.bind(chrome.runtime))");
    }
    // Whichever comes back first, one of the two is not the sender.
    for (const [from, other, words] of [[second, first, "use the Visa"], [first, second, "and gift wrap it"]] as const) {
      const about = { chat: "chrome:owner", conversation: "chrome:owner", said: words };
      await toFront(from);
      await devtools.evaluate(from, "document.querySelector('textarea').focus()");
      await devtools.send("Input.insertText", { text: words }, from);
      await devtools.evaluate(from, "void document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
      await until(() => events.some((e) => e.name === "chat.send" && e.data["text"] === words));
      expect(await call("chat.status", { ...about, taken: true, command: false })).toMatchObject({ ok: true });
      await reads(other, `document.body.innerText.includes(${JSON.stringify(words)})`, true);
      const line = lines.get("dev_test");
      for (const page of [first, second]) await devtools.evaluate(page, "void (window.__hello = undefined)");
      await restartWorker();
      for (const page of [first, second]) await reads(page, "window.__hello?.type", "hello");
      expect(await devtools.evaluate(from, "window.__hello.sent")).toEqual([words]);
      expect(await devtools.evaluate(other, "window.__hello.sent")).toEqual([]);
      await until(() => lines.get("dev_test") !== line);
      await until(() => false, 300);
      expect(await call("chat.status", { ...about, error: "Not sent: Stop was pressed before KOS read this.", unread: words }, lines.get("dev_test"))).toMatchObject({ ok: true });
      await reads(from, BOX, words);
      // As typed, and on their way nowhere: neither panel waits on them. In front, since a line leaves a hidden page only once it is seen.
      for (const page of [other, from]) {
        await toFront(page);
        await reads(page, `!!document.querySelector('.composer-mark') || [...document.querySelectorAll('.msg--you')].some((m) => m.innerText.includes(${JSON.stringify(words)}))`, false);
      }
      expect(await devtools.evaluate(other, BOX)).toBe("");
      await devtools.evaluate(from, `(() => { const ta = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    }
  }, 60_000);

  it("keeps the key for an id a KOS gives again, and says a KOS that refuses the pairing in its words", async () => {
    expect(await unpairFirst()).toMatchObject({ ok: true });
    expect(await pairBy("test-again")).toMatchObject({ ok: true });
    await until(() => lines.has("dev_again"));
    // The same id a second time.
    expect(await pairBy("test-again")).toMatchObject({ ok: true });
    expect(await storedKeys()).toContain("device:dev_again");
    await restartWorker();
    expect(await settled((k) => k[0]?.link === "online")).toMatchObject([{ id: "dev_again", link: "online" }]);
    expect(await pairBy("test-taken")).toEqual({ ok: false, error: "this device is already paired" });
    expect((await shownKos()).map((k) => k.id)).toEqual(["dev_again"]);
  }, 30_000);

  it("moves an older version's one pairing and the key it shared, and says when that key is gone rather than making another", async () => {
    // As an older version left it: one pairing under "paired", and one key under "device" for every KOS.
    const raw = (await devtools.evaluate(
      popup,
      `crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]).then(async (pair) => {
        await new Promise((res) => { const r = indexedDB.open("kos", 1); r.onsuccess = () => { const t = r.result.transaction("keys", "readwrite"); t.objectStore("keys").clear(); t.objectStore("keys").put(pair, "device"); t.oncomplete = res; }; });
        return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))));
      })`,
    )) as string;
    keys.set("dev_legacy", rawKey(Buffer.from(raw, "base64")));
    const paired = { url: base, device: "dev_legacy", hostKey: hostRaw.toString("base64"), name: "Test Chrome" };
    await devtools.evaluate(popup, `chrome.storage.local.remove("pairings").then(() => chrome.storage.local.set({ paired: ${JSON.stringify(paired)} }))`);
    await restartWorker();
    expect(await settled((k) => k[0]?.link === "online")).toMatchObject([{ id: "dev_legacy", link: "online" }]);
    expect(await devtools.evaluate(popup, `chrome.storage.local.get(["pairings", "paired"]).then((r) => [r.pairings.map((p) => p.device), r.paired ?? null])`)).toEqual([["dev_legacy"], null]);
    expect(lines.has("dev_legacy")).toBe(true);

    // The key gone, as when the extension's storage is cleared under it: no new key in its place, which KOS would refuse as a bad signature.
    await devtools.evaluate(popup, `new Promise((res) => { const r = indexedDB.open("kos", 1); r.onsuccess = () => { const t = r.result.transaction("keys", "readwrite"); t.objectStore("keys").clear(); t.oncomplete = res; }; })`);
    await restartWorker();
    expect(await settled((k) => k[0]?.link === "unpaired")).toEqual([expect.objectContaining({ id: "dev_legacy", link: "unpaired", detail: "This Chrome no longer has the key it paired with. Pair again." })]);
    expect(await storedKeys()).toEqual([]);
  }, 30_000);

  it("keeps the popup one size, its page scrolling inside, between home, settings, the pairing form and an open drawer", async () => {
    // In front, as a popup always is: a tab behind others gets no frames, and its pages never finish moving.
    await devtools.send("Page.bringToFront", {}, popup);
    await devtools.send("Page.reload", {}, popup);
    await devtools.loaded(popup);
    const shown = async (js: string): Promise<void> => {
      for (let i = 0; i < 50 && !(await devtools.evaluate(popup, `!!(${js})`)); i++) await until(() => false, 100);
    };
    // What Chrome sizes its popup to: the body, its page scrolling inside it rather than past it.
    const size = async (): Promise<unknown> => {
      await until(() => false, 600);
      return devtools.evaluate(popup, "(() => { const b = document.body.getBoundingClientRect(); return [b.width, b.height, document.body.scrollHeight]; })()");
    };
    await shown("document.querySelector('.drawer-row')");
    const sizes = [await size()];
    await devtools.evaluate(popup, "document.querySelector('[aria-label=Settings]').click()");
    await shown("document.querySelector('.page-head')");
    sizes.push(await size());
    // Settings are longer than the popup: they scroll inside it.
    expect(await devtools.evaluate(popup, "(() => { const p = document.querySelector('.popup-page'); return p.scrollHeight > p.clientHeight; })()")).toBe(true);
    // Scrolled down, settings leave from where they are, and home comes in at its top.
    const scrolled = (await devtools.evaluate(popup, "(() => { const p = document.querySelector('.popup-page'); p.scrollTop = 200; return [p.scrollTop, document.querySelector('.page-head').getBoundingClientRect().top]; })()")) as [number, number];
    expect(scrolled[0]).toBe(200);
    const leaving = (await devtools.evaluate(
      popup,
      "new Promise((res) => { document.querySelector('[aria-label=Back]').click(); requestAnimationFrame(() => res([document.querySelector('.popup-page').scrollTop, document.querySelector('.page-head').getBoundingClientRect().top])); })",
    )) as [number, number];
    expect(leaving[0]).toBe(0);
    expect(Math.abs(leaving[1] - scrolled[1])).toBeLessThan(1);
    // Back again on the settings still leaving goes nowhere; settings called back mid-leave come in where they were, their scroll given back.
    const returned = (await devtools.evaluate(
      popup,
      "new Promise((res) => { document.querySelector('[aria-label=Back]').click(); document.querySelector('[aria-label=Settings]').click(); requestAnimationFrame(() => res([document.querySelector('.popup-page').scrollTop, document.querySelector('.page-head').getBoundingClientRect().top])); })",
    )) as [number, number];
    expect(returned[0]).toBe(200);
    expect(Math.abs(returned[1] - scrolled[1])).toBeLessThan(1);
    await shown("document.querySelectorAll('.page-head').length === 1 && !document.querySelector('[aria-label=Settings]')");
    await devtools.evaluate(popup, "document.querySelector('[aria-label=Back]').click()");
    await shown("document.querySelector('.drawer-row') && !document.querySelector('.page-head')");
    await devtools.evaluate(popup, "document.querySelector('.drawer-row').click()");
    await shown("document.querySelector('.drawer-row[aria-expanded=true]')");
    sizes.push(await size());
    await devtools.evaluate(popup, "[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Add a KOS')).click()");
    await shown("document.querySelector('.pair-form:not(.pair-form--again)')");
    sizes.push(await size());
    // The form, wherever it falls on the page, scrolled up into the popup's view.
    expect(await devtools.evaluate(popup, "(() => { const f = document.querySelector('.pair-form').getBoundingClientRect(); const p = document.querySelector('.popup-page').getBoundingClientRect(); return f.top >= p.top && f.top < p.bottom; })()")).toBe(true);
    expect(sizes).toEqual(Array(4).fill([392, 580, 580]));
  }, 30_000);
});
