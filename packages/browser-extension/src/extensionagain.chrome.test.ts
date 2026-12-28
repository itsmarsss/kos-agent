import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { QUEUED_STORY } from "@kos/shared";
import { READY, call, devtools, events, startExtension, stopExtension, until } from "../test/extensionrig.js";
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
  const LINE = "(document.querySelector('.box-line--editing')?.textContent ?? '')";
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

  const open = async (): Promise<void> => {
    panel = await chatting();
    await toFront(panel);
    await devtools.send("Emulation.setDeviceMetricsOverride", { width: 380, height: 620, deviceScaleFactor: 2, mobile: false }, panel);
    await show();
    await becomes("document.querySelectorAll('.msg-mark').length", 4);
  };

  it("holds what may be done, stands clear of the words, and keeps no room for itself", async () => {
    await open();
    await shot("rest");
    // 12 under the owner's words, 24 over them and under KOS's.
    expect(await page("(() => { const all = [...document.querySelectorAll('.thread > :is(.said, .msg--kos)')].map((el) => el.getBoundingClientRect()); return all.slice(1).map((r, i) => Math.round(r.top - all[i].bottom)); })()")).toEqual([12, 24, 12]);
    expect(await page("[...document.querySelectorAll('.msg-mark')].map((el) => getComputedStyle(el).opacity)")).toEqual(["0", "0", "0", "0"]);
    await press(mark("Which ships"));
    await becomes(items, ["Copy", "Edit", "Retry"]);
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
    await becomes(`!!document.querySelector(${JSON.stringify(mark("Which ships"))})`, true);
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
    await press(".box-line-x");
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
    await choose("And gift wrap", "Edit");
    expect(await went("chat.unqueue", 1)).toMatchObject({ chat: "chrome:owner", mid });
    await call("chat.unqueued", { chat: "chrome:owner", mid, taken: true, text: "And gift wrap?" });
    await becomes(`${BOX}.value`, "And gift wrap?");
    expect(await page(LINE)).toBe("Editing");
    await becomes("document.querySelectorAll('.thread .msg--you').length", 2);
    await type("And a card?");
    await press(".box-line-x");
    expect(await went("chat.send", 3)).toMatchObject({ text: "And gift wrap?" });
    await becomes(`${BOX}.value`, "");
  }, 60_000);
});
