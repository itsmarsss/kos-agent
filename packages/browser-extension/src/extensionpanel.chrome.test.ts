import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MESSAGE_LOOK, QUEUED_STORY } from "@kos/shared";
import { READY, call, devtools, events, popup, site, startExtension, stopExtension, until, workerTarget } from "../test/extensionrig.js";
import { chatting, extensionPage, toFront } from "../test/panelrig.js";

/**
 * The extension's own pages in a real Chrome, against a KOS played here: the
 * side panel's chat with a session asked for there, of two panels the one
 * last spoken from, and the popup's size. Run on the built extension, as
 * extension.chrome.test.ts is; skipped without a Chrome or a build.
 */
describe.skipIf(!READY)("the side panel and the popup", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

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
