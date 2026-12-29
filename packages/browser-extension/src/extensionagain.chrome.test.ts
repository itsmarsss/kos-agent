import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { QUEUED_STORY } from "@kos/shared";
import { READY, call, devtools, events, outOfReach, startExtension, stopExtension, until } from "../test/extensionrig.js";
import { chatting, toFront } from "../test/panelrig.js";

/** A message's menu in the side panel, and what it does with it, against a KOS played here (docs/browser-extension.md, Said again). */
describe.skipIf(!READY)("a message's menu in the side panel", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  const AT = new Date().setHours(9, 41, 0, 0) - 3 * 86_400_000;
  const messages = [
    { role: "you", text: "Compare these two mugs", line: 0, at: AT, files: ["mugs.png"] },
    { role: "kos", text: "The taller one holds **12 oz** and is dishwasher safe. The short one is lighter, and stacks.", at: AT + 40_000 },
    { role: "you", text: "Which ships sooner?", line: 1, mid: "m2", at: AT + 90_000 },
    { role: "kos", text: "The short one, on Friday.", at: AT + 120_000 },
  ];
  let panel = "";
  const show = (more: Record<string, unknown> = {}): Promise<unknown> => call("chat.show", { conversation: "chrome:owner", title: "Mugs", ids: true, takesChat: true, rewind: true, messages, ...more });
  const page = (expression: string): Promise<unknown> => devtools.evaluate(panel, expression);
  const becomes = async (expression: string, value: unknown): Promise<void> => {
    let now: unknown;
    for (let i = 0; i < 60; i++) {
      now = await page(expression);
      if (JSON.stringify(now) === JSON.stringify(value)) return;
      await until(() => false, 50);
    }
    expect(now, expression).toEqual(value);
  };
  const BOX = "document.querySelector('.composer textarea')";
  const LINE = "(document.querySelector('.composer-editing')?.textContent ?? '')";
  const DRAWN = "[...document.querySelectorAll('.thread .msg')].map((el) => el.innerText.trim().split('\\n')[0].slice(0, 24))";
  const FAINT = "[...document.querySelectorAll('.thread > *')].filter((el) => Number(getComputedStyle(el).opacity) < 0.5).length";
  const type = (words: string): Promise<unknown> => page(`(() => { const ta = ${BOX}; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ${JSON.stringify(words)}); ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const enter = (): Promise<unknown> => page(`void ${BOX}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
  const press = (selector: string): Promise<unknown> => page(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const mark = (words: string): string => `.msg-mark[aria-label*="${words}"]`;
  /** How far the open menu's nearer edge is from the mark's, and the room between them. */
  const BY_MARK = (words: string): string => `(() => { const m = document.querySelector('.kos-menu').getBoundingClientRect(), b = document.querySelector(${JSON.stringify(mark(words))}).getBoundingClientRect(); return [Math.round(Math.min(Math.abs(m.right - b.right), Math.abs(m.left - b.left))), Math.round(m.top >= b.bottom ? m.top - b.bottom : b.top - m.bottom)]; })()`;
  const items = "[...document.querySelectorAll('.kos-menu [role=menuitem]')].map((el) => el.textContent)";
  const choose = async (words: string, entry: string): Promise<void> => {
    await press(mark(words));
    await becomes("!!document.querySelector('.kos-menu')", true);
    await page(`[...document.querySelectorAll('.kos-menu [role=menuitem]')].find((el) => el.textContent === ${JSON.stringify(entry)}).click()`);
    await becomes("!!document.querySelector('.kos-menu')", false);
  };
  const last = (name: string): Record<string, unknown> | undefined => events.filter((e) => e.name === name).at(-1)?.data;
  const went = async (name: string, count: number): Promise<Record<string, unknown>> => {
    await until(() => events.filter((e) => e.name === name).length >= count);
    return last(name)!;
  };
  /** Kept when asked for (KOS_SNAPSHOT_DIR), in both themes. */
  const shot = async (name: string): Promise<void> => {
    const shots = process.env["KOS_SNAPSHOT_DIR"];
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    for (const theme of ["dark", "light"]) {
      await page(`void (document.documentElement.dataset.theme = ${JSON.stringify(theme)})`);
      await until(() => false, 300);
      const { data } = (await devtools.send("Page.captureScreenshot", { format: "png" }, panel)) as { data: string };
      writeFileSync(join(shots, `chrome-menu-${name}-${theme}.png`), Buffer.from(data, "base64"));
    }
  };

  /** The thread at rest: a menu hangs by what is there as it opens, and shuts as that is scrolled. */
  const still = async (): Promise<void> => {
    const at = "[...document.querySelectorAll('.msg-mark')].at(-1).getBoundingClientRect().top";
    let was: unknown;
    for (let now = await page(at); now !== was; now = await page(at)) {
      was = now;
      await until(() => false, 300);
    }
  };

  const open = async (): Promise<void> => {
    panel = await chatting();
    await toFront(panel);
    await devtools.send("Emulation.setDeviceMetricsOverride", { width: 380, height: 620, deviceScaleFactor: 2, mobile: false }, panel);
    await show();
    await becomes("document.querySelectorAll('.msg-mark').length", 4);
    await still();
  };

  it("holds what may be done, stands clear of the words, and keeps no room for itself", async () => {
    await open();
    await shot("rest");
    // 12 under the owner's words, 24 over them and under KOS's.
    expect(await page("(() => { const all = [...document.querySelectorAll('.thread > :is(.said, .msg--kos)')].map((el) => el.getBoundingClientRect()); return all.slice(1).map((r, i) => Math.round(r.top - all[i].bottom)); })()")).toEqual([12, 24, 12]);
    expect(await page("[...document.querySelectorAll('.msg-mark')].map((el) => getComputedStyle(el).opacity)")).toEqual(["0", "0", "0", "0"]);
    await press(mark("Which ships"));
    await becomes(items, ["Copy", "Edit", "Retry"]);
    await until(() => false, 300);
    expect(await page("document.querySelector('.kos-menu-head').textContent")).toMatch(/9:42/);
    expect(await page(BY_MARK("Which ships"))).toEqual([0, 6]);
    await shot("last");
    await press(mark("Compare these"));
    await becomes(items, ["Copy", "Edit in new chat"]);
    await page("document.querySelector('.kos-menu').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await becomes("!!document.querySelector('.kos-menu')", false);
    // A reply has Copy alone, and that is its mark.
    expect(await page("document.querySelector('.msg--kos .msg-mark').getAttribute('aria-haspopup')")).toBeNull();
    // A long one's hangs by its mark too.
    const long = "Which ships sooner, and would it still come in one box with the lid if I add the tray and the two small spoons to the same order today?";
    await show({ messages: messages.map((m) => (m.line === 1 ? { ...m, text: long } : m)) });
    await becomes("document.querySelector('.thread').innerText.includes('two small spoons')", true);
    await still();
    await press(mark("Which ships"));
    await becomes(items, ["Copy", "Edit", "Retry"]);
    await until(() => false, 300);
    await shot("long");
    expect(await page(BY_MARK("Which ships"))).toEqual([0, 6]);
    await page("document.querySelector('.kos-menu').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    // A KOS from before: Copy everywhere.
    await show({ rewind: undefined });
    await becomes("document.querySelectorAll('.msg-mark[aria-haspopup]').length", 0);
  }, 60_000);

  it("edits the last message in the box, and gives the draft back as it goes, or as it is let go", async () => {
    await open();
    await type("half a thought");
    await choose("Which ships", "Edit");
    await becomes(`${BOX}.value`, "Which ships sooner?");
    expect(await page(LINE)).toBe("Editing");
    await becomes(FAINT, 2);
    // What is dimmed has no menu.
    await becomes("document.querySelectorAll('.msg-mark').length", 2);
    await shot("editing");
    await press(".composer-editing-x");
    await becomes(`${BOX}.value`, "half a thought");
    await becomes(FAINT, 0);
    await choose("Which ships", "Edit");
    // A command is words here.
    await type("/new");
    await enter();
    const sent = await went("chat.rewind", 1);
    expect(sent).toMatchObject({ chat: "chrome:owner", line: 1, seen: "m2", text: "/new", mid: expect.any(String), beside: expect.anything() });
    expect(["new", "voice", "at"].filter((k) => k in sent)).toEqual([]);
    expect(events.filter((e) => e.name === "chat.send")).toHaveLength(1);
    await becomes(`${BOX}.value`, "half a thought");
    await becomes(DRAWN, ["Compare these two mugs", "The taller one holds 12 ", "/new"]);
    // Refused: the chat as it stands, then why, with the words. They are an edit again.
    await show();
    await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", held: false, said: "/new", mid: sent["mid"], back: "b1", error: "This chat is working: stop it or wait, then try again." });
    await becomes(`${BOX}.value`, "/new");
    expect(await page(LINE)).toBe("Editing");
    expect(await page("document.querySelector('.panel-line').textContent")).toContain("This chat is working");
    await becomes("document.querySelectorAll('.thread .msg').length", 4);
    await shot("refused");
  }, 60_000);

  it("says one again as it was, drawn once, and gives nothing back to the box where KOS will not", async () => {
    await open();
    await choose("Which ships", "Retry");
    const sent = await went("chat.rewind", 1);
    expect(sent).toMatchObject({ line: 1, seen: "m2" });
    expect("text" in sent).toBe(false);
    await becomes(DRAWN, ["Compare these two mugs", "The taller one holds 12 ", "Which ships sooner?"]);
    await show();
    await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", held: false, mid: sent["mid"], error: "This chat is working." });
    await until(() => events.some((e) => e.name === "chat.standing"));
    await call("chat.standing", { asked: [sent["mid"]], standings: { [String(sent["mid"])]: { standing: "notrun", chat: "chrome:owner", why: "This chat is working." } } });
    await becomes("document.querySelectorAll('.thread .msg').length", 4);
    expect(await page(`${BOX}.value`)).toBe("");
    expect(await page("document.querySelector('.panel-line').textContent")).toContain("This chat is working");
  }, 60_000);

  it("edits an earlier one in a new chat, with its files named, and this one whole", async () => {
    await open();
    await choose("Compare these", "Edit in new chat");
    await becomes(LINE, "Editing in a new chat");
    expect(await page("document.querySelector('.composer .file-chip').textContent")).toBe("mugs.png");
    expect(await page(FAINT)).toBe(0);
    await shot("new-chat");
    await type("Compare these three mugs");
    await enter();
    const sent = await went("chat.rewind", 1);
    expect(sent).toMatchObject({ line: 0, at: AT, new: true, text: "Compare these three mugs" });
    await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", held: false, taken: true, command: false, said: "Compare these three mugs", mid: sent["mid"] });
    await until(() => false, 200);
    expect(await page("document.querySelectorAll('.thread .msg').length")).toBe(4);
    await call("chat.show", { conversation: "c9", title: "Mugs (2)", ids: true, takesChat: true, rewind: true, running: true, messages: [{ role: "you", text: "Compare these three mugs", mid: sent["mid"], line: 0, at: AT + 200_000 }] });
    await becomes(DRAWN, ["Compare these three mugs"]);
  }, 60_000);

  it("takes a message that waits back into the box, and × sends it back to wait", async () => {
    await open();
    await type("And gift wrap?");
    await enter();
    const { mid } = await went("chat.send", 2);
    await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", held: false, said: "And gift wrap?", mid, story: QUEUED_STORY });
    await becomes("document.querySelector('.msg-word')?.textContent ?? ''", "Queued");
    await shot("queued");
    await still();
    await choose("And gift wrap", "Edit");
    expect(await went("chat.unqueue", 1)).toMatchObject({ chat: "chrome:owner", mid });
    await call("chat.unqueued", { chat: "chrome:owner", mid, taken: true, text: "And gift wrap?" });
    await becomes(`${BOX}.value`, "And gift wrap?");
    expect(await page(LINE)).toBe("Editing");
    await becomes("document.querySelectorAll('.thread .msg--you').length", 2);
    await type("And a card?");
    await press(".composer-editing-x");
    expect(await went("chat.send", 3)).toMatchObject({ text: "And gift wrap?" });
    await becomes(`${BOX}.value`, "");
  }, 60_000);

  it("has a message that waited in one place, whichever way its edit goes", async () => {
    await open();
    let sends = 1;
    let asks = 0;
    const queue = async (words: string): Promise<unknown> => {
      await type(words);
      await enter();
      const { mid } = await went("chat.send", ++sends);
      await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", held: false, said: words, mid, story: QUEUED_STORY });
      await becomes("document.querySelector('.msg-word')?.textContent ?? ''", "Queued");
      return mid;
    };
    const ask = async (words: string, entry: string): Promise<unknown> => {
      const mid = await queue(words);
      await still();
      await choose(words, entry);
      await went("chat.unqueue", ++asks);
      return mid;
    };
    const edit = async (words: string): Promise<unknown> => {
      const mid = await ask(words, "Edit");
      await call("chat.unqueued", { chat: "chrome:owner", mid, taken: true, text: words });
      await becomes(`${BOX}.value`, words);
      return mid;
    };
    /** The panel shut and opened again. */
    const reopen = async (first = "0"): Promise<void> => {
      const opened = events.filter((e) => e.name === "chat.open").length;
      // Kept as the panel shuts: what the test adds is written over that.
      await page(`addEventListener("pagehide", () => { ${first}; })`);
      await devtools.send("Page.reload", {}, panel);
      await until(() => events.filter((e) => e.name === "chat.open").length > opened);
      await show();
      await becomes("document.querySelectorAll('.msg-mark').length", 4);
    };
    const drawnOf = (words: string): string => `document.querySelector('.thread').innerText.split(${JSON.stringify(words)}).length - 1`;
    const clear = async (): Promise<void> => {
      await type("");
      await becomes(`${BOX}.value`, "");
    };

    // Dropped: one press, and nowhere.
    const dropped = await ask("Wrap one", "Drop");
    await call("chat.unqueued", { chat: "chrome:owner", mid: dropped, taken: true, text: "Wrap one" });
    await becomes(drawnOf("Wrap one"), 0);
    expect(await page(`${BOX}.value`)).toBe("");

    // The line drops with KOS's answer, the panel open: how the message stands once it is back brings the words, or lets them go.
    for (const [entry, there] of [["Edit", "Wrap it"], ["Drop", ""]] as const) {
      const lost = await ask("Wrap it", entry);
      outOfReach(true);
      await becomes("document.querySelector('.chat-head').innerText.includes(\"Can't reach\")", true);
      // KOS away, nothing of it can be taken back.
      await press(mark("Wrap it"));
      await becomes("[...document.querySelectorAll('.kos-menu [role=menuitem]')].map((el) => el.disabled)", [false, true, true]);
      await press(mark("Wrap it"));
      const opened = events.filter((e) => e.name === "chat.open").length;
      const stood = events.filter((e) => e.name === "chat.standing").length;
      outOfReach(false);
      await until(() => events.filter((e) => e.name === "chat.open").length > opened, 30_000);
      await show({ running: true });
      await went("chat.standing", stood + 1);
      expect(last("chat.standing")).toEqual({ mids: [lost] });
      await call("chat.standing", { asked: [lost], standings: { [lost as string]: { standing: "dropped", chat: "chrome:owner" } } });
      await becomes(drawnOf("Wrap it"), 0);
      await becomes(`${BOX}.value`, there);
      expect(await page("localStorage.getItem('kos.unsent') ?? ''")).not.toContain(lost);
      if (there) {
        expect(await page(LINE)).toBe("Editing");
        await press(".composer-editing-x");
        await went("chat.send", ++sends);
        const { mid } = last("chat.send")!;
        await call("chat.unqueued", { chat: "chrome:owner", mid, taken: true, text: "Wrap it" });
        // Its answer after it was told to wait still: the words are its panel's yet.
        await becomes(`${BOX}.value`, "Wrap it");
        await type("");
        await press(".composer-editing-x");
        await went("chat.send", ++sends);
        await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", held: false, said: "Wrap it", mid: last("chat.send")!["mid"], unread: "Wrap it", error: "Not sent: Stop was pressed before KOS read this.", back: "w1" });
        await becomes(`${BOX}.value`, "Wrap it");
        await clear();
      }
    }
    await show();

    // Let go from an emptied box: as it was.
    await edit("Wrap two");
    await type("");
    await press(".composer-editing-x");
    expect(await went("chat.send", ++sends)).toMatchObject({ text: "Wrap two" });
    expect(await page(`${BOX}.value`)).toBe("");
    await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", held: false, said: "Wrap two", mid: last("chat.send")!["mid"], unread: "Wrap two", error: "Not sent: Stop was pressed before KOS read this.", back: "w2" });
    await becomes(`${BOX}.value`, "Wrap two");
    await clear();

    // The panel shut over the edit: its words as changed are back, once.
    await edit("Wrap three");
    await type("Wrap three, in red");
    await until(() => false, 900);
    const stood = events.filter((e) => e.name === "chat.standing").length;
    await reopen(`void localStorage.setItem("kos.unsent", localStorage.getItem("kos.unsent").replace('"words":"Wrap three, in red"', '"words":"Wrap three, in red","quote":{"text":"red paper","from":"shop.example"}'))`);
    await went("chat.standing", stood + 1);
    const asked = (last("chat.standing")!["mids"] as string[]);
    await call("chat.standing", { asked, standings: {} });
    await becomes(`${BOX}.value`, "Wrap three, in red");
    // With what it was about, which goes with it still.
    await becomes("document.querySelector('.composer-quote').innerText.includes('red paper')", true);
    await enter();
    expect(await went("chat.send", ++sends)).toMatchObject({ text: "Wrap three, in red", quote: { text: "red paper", from: "shop.example" } });
    await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", held: false, said: "Wrap three, in red", mid: last("chat.send")!["mid"], unread: "Wrap three, in red", error: "Not sent: Stop was pressed before KOS read this.", back: "w3" });
    await becomes(`${BOX}.value`, "Wrap three, in red");
    expect(await page("document.querySelector('.composer-quote').innerText")).toContain("red paper");
    await clear();

    // The panel shut before KOS answered. The answer there before the next panel has read what this one left says nothing
    // to it, so it asks, and how the message stands brings the words.
    const early = await ask("Wrap up", "Edit");
    await devtools.send("Page.enable", {}, panel);
    const { identifier } = (await devtools.send("Page.addScriptToEvaluateOnNewDocument", { source: `{ const query = LockManager.prototype.query, read = new Promise((go) => (window.READ = go)); LockManager.prototype.query = async function () { await read; return query.call(this); }; }` }, panel)) as { identifier: string };
    let asking = events.filter((e) => e.name === "chat.standing").length;
    await reopen();
    await call("chat.unqueued", { chat: "chrome:owner", mid: early, taken: true, text: "Wrap up" });
    await page("void READ()");
    expect(await went("chat.standing", ++asking)).toEqual({ mids: [early] });
    expect(await page(`${BOX}.value`)).toBe("");
    await call("chat.standing", { asked: [early], standings: { [early as string]: { standing: "dropped", chat: "chrome:owner" } } });
    await becomes(`${BOX}.value`, "Wrap up");
    expect(await page(LINE)).toBe("Editing");
    await press(".composer-editing-x");
    await went("chat.send", ++sends);
    await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", held: false, said: "Wrap up", mid: last("chat.send")!["mid"], unread: "Wrap up", error: "Not sent: Stop was pressed before KOS read this.", back: "w4" });
    await becomes(`${BOX}.value`, "Wrap up");
    await clear();
    await devtools.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }, panel);

    // The answer there once it has read it, as its asking says, brings them itself.
    const late = await ask("Wrap four", "Edit");
    await reopen();
    expect(await went("chat.standing", ++asking)).toEqual({ mids: [late] });
    await call("chat.unqueued", { chat: "chrome:owner", mid: late, taken: true, text: "Wrap four" });
    await becomes(`${BOX}.value`, "Wrap four");
    expect(await page(LINE)).toBe("Editing");

    // Its chat gone: the edit ends, and its words are in the box in sight.
    await call("chat.show", { conversation: "c2", title: "Kitchen", ids: true, takesChat: true, rewind: true, messages: [], gone: "chrome:owner" });
    await becomes("document.querySelector('.chat-head').innerText.includes('Kitchen')", true);
    await becomes(`${BOX}.value`, "Wrap four");
    expect(await page(LINE)).toBe("");
    await clear();
    await reopen();
    await until(() => false, 300);
    expect(await page(`${BOX}.value`)).toBe("");
  }, 120_000);
});
