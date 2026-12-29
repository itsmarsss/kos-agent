import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MESSAGE_MENU_LOOK } from "@kos/shared";

import { CHROME } from "./chromepage.js";
import { FIELD, key, open, page, press, text, until } from "./messagebox.fixture.js";

/**
 * A message's menu on the dashboard, in a real Chrome (docs/design.md, A
 * message's menu): what stands under a message at rest, the mark under a
 * pointer, the menu under a finger, and an edit in the box. Skipped without
 * Chrome.
 */

const { raw, value, pass } = page;
const LINE = "(document.querySelector('.composer-editing')?.textContent ?? '')";
const items = (): Promise<string[]> => value("[...document.querySelectorAll('.kos-menu [role=menuitem]')].map((el) => el.textContent)");
const rect = (selector: string): string => `document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()`;
const mark = (words: string): string => `.msg-mark[aria-label*="${words}"]`;

/** Kept when asked for (KOS_SNAPSHOT_DIR), in both themes. */
const shot = async (name: string, width: number, height: number, mobile = false): Promise<void> => {
  const shots = process.env["KOS_SNAPSHOT_DIR"];
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  for (const theme of ["dark", "light"]) {
    await value(`((document.documentElement.dataset.theme = ${JSON.stringify(theme)}), true)`);
    await pass(300);
    const { data } = (await raw("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width, height, scale: 2 } })) as { data: string };
    writeFileSync(join(shots, `${mobile ? "phone" : "desk"}-menu-${name}-${theme}.png`), Buffer.from(data, "base64"));
  }
};
const over = async (selector: string): Promise<void> => {
  const at = await value<{ x: number; y: number }>(`(() => { const r = ${rect(selector)}; return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await raw("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  await pass(300);
};
const hold = async (expression: string): Promise<void> => {
  const at = await value<{ x: number; y: number }>(`(() => { const r = ${expression}.getBoundingClientRect(); return { x: r.left + Math.min(60, r.width / 2), y: r.top + Math.min(16, r.height / 2) }; })()`);
  await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await pass(MESSAGE_MENU_LOOK.hold + 100);
  await until("!!document.querySelector('.kos-menu')");
  await raw("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await pass(300);
};
const choose = async (entry: string): Promise<void> => {
  await value(`([...document.querySelectorAll('.kos-menu [role=menuitem]')].find((el) => el.textContent === ${JSON.stringify(entry)}).click(), true)`);
  await until("!document.querySelector('.kos-menu')");
  await pass(300);
};
const bubble = (words: string): string => `[...document.querySelectorAll('.chats-thread .bubble')].find((el) => el.textContent.includes(${JSON.stringify(words)}))`;
/** Where the open menu stands by a box: its near edges' distance and the room between them. */
const byBox = (box: string, edge: "left" | "right"): Promise<[number, number]> => value(`(() => { const m = ${rect(".kos-menu")}, b = ${box}.getBoundingClientRect(); return [Math.round(m.${edge} - b.${edge}), Math.round(m.top >= b.bottom ? m.top - b.bottom : b.top - m.bottom)]; })()`);
const markOf = (words: string): string => `document.querySelector(${JSON.stringify(mark(words))})`;
/** The room between each message and the next. */
const gaps = (): Promise<number[]> => value("(() => { const all = [...document.querySelectorAll('.chats-thread .turn')].map((el) => el.getBoundingClientRect()); return all.slice(1).map((r, i) => Math.round(r.top - all[i].bottom)); })()");

describe.skipIf(!CHROME)("a message's menu on the dashboard, in a real Chrome", () => {
  beforeAll(async () => {
    await page.start();
    await raw("Emulation.setFocusEmulationEnabled", { enabled: true });
  }, 90_000);
  afterAll(() => page.stop());

  it("is one mark beside a message under a pointer, and nothing moves for it", async () => {
    await open(1280, { also: "&menus=1" });
    expect(await value("[...document.querySelectorAll('.msg-mark')].filter((el) => getComputedStyle(el).opacity !== '0').length")).toBe(0);
    const at = await gaps();
    expect([at[0], at[2], at[4]]).toEqual([12, 12, 12]);
    expect([at[1], at[3]]).toEqual([24, 24]);
    await shot("rest", 1280, 720);
    await over(".turn--you:last-of-type .bubble, .turn--you .bubble");
    expect(await gaps()).toEqual(at);
    await value(`(${bubble("Which one would")}.closest(".turn").querySelector(".msg-mark").focus(), true)`);
    await pass(300);
    await shot("mark", 1280, 720);
    // Left of the bubble, the time left of that.
    const row = await value<number[]>(`(() => { const t = ${bubble("Which one would")}.closest(".turn"); const [time, m, b] = [".msg-time", ".msg-mark", ".bubble"].map((s) => t.querySelector(s).getBoundingClientRect()); return [b.left - m.right, m.left - time.right].map(Math.round); })()`);
    expect(row).toEqual([MESSAGE_MENU_LOOK.mark.gap, MESSAGE_MENU_LOOK.mark.time]);
    await press(mark("Which one would"));
    await until("!!document.querySelector('.kos-menu')");
    await pass(300);
    expect(await items()).toEqual(["Copy", "Edit", "Retry"]);
    expect(await byBox(markOf("Which one would"), "right")).toEqual([0, 6]);
    await shot("last", 1280, 720);
    await key("Escape");
    await until("!document.querySelector('.kos-menu')");
    await press(mark("Compare these"));
    await until("!!document.querySelector('.kos-menu')");
    expect(await items()).toEqual(["Copy", "Edit in new chat"]);
    // Only the reply whose turn changed something has more than Copy, and hangs its mark under its words.
    expect(await value("[...document.querySelectorAll('.turn--kos .msg-mark')].map((el) => el.hasAttribute('aria-haspopup'))")).toEqual([false, true, false]);
    await press(mark("Done. The list"));
    await until("!!document.querySelector('.kos-menu')");
    expect(await items()).toEqual(["Copy", "Undo changes…"]);
    await pass(300);
    // From one menu to the next, it hangs by the message pressed.
    expect(await value(`(() => { const m = ${rect(".kos-menu")}, t = ${bubble("Done. The list")}.getBoundingClientRect(); return [Math.round(m.left - t.left), m.top >= t.bottom && m.top < t.bottom + 60]; })()`)).toEqual([expect.closeTo(-6, 0), true]);
    await shot("reply", 1280, 720);
    await key("Escape");
  }, 60_000);

  it("puts a message in the box, and what was there back", async () => {
    await open(1280, { also: "&menus=1" });
    await press(".chats-composer textarea");
    await raw("Input.insertText", { text: "half a thought" });
    await press(mark("Which one would"));
    await until("!!document.querySelector('.kos-menu')");
    await choose("Edit");
    expect([await text(), await value(LINE)]).toEqual(["Which one would you keep?", "Editing"]);
    await pass(300);
    expect(await value("[...document.querySelectorAll('.chats-thread .turn')].map((el) => Number(getComputedStyle(el).opacity))")).toEqual([1, 1, 1, 1, MESSAGE_MENU_LOOK.replaced, MESSAGE_MENU_LOOK.replaced]);
    // What is dimmed has no menu; the rest keep theirs.
    expect(await value("[...document.querySelectorAll('.chats-thread .turn')].map((el) => !!el.querySelector('.msg-mark'))")).toEqual([true, true, true, true, false, false]);
    await shot("editing", 1280, 720);
    await key("Escape");
    expect([await text(), await value(LINE)]).toEqual(["half a thought", ""]);
    await press(mark("Compare these"));
    await until("!!document.querySelector('.kos-menu')");
    await choose("Edit in new chat");
    expect(await value(LINE)).toBe("Editing in a new chat");
    await shot("new-chat", 1280, 720);
    await raw("Input.insertText", { text: " and the lid" });
    await key("Enter", { vk: 13 });
    await until("window.posted.some(([path]) => path === '/api/conversations/rewind')");
    expect(await value("window.posted.find(([path]) => path === '/api/conversations/rewind')[1]")).toMatchObject({ text: "Compare these two mugs and the lid", forkTitle: "" });
    expect(await text()).toBe("half a thought");
  }, 60_000);

  it("is a finger's hold, under the bubble or at the finger, with the time at its head", async () => {
    await open(390, { height: 844, also: "&menus=1" });
    await shot("rest", 390, 844, true);
    await hold(bubble("Which one would"));
    expect(await items()).toEqual(["Copy", "Select text", "Edit", "Retry"]);
    expect(await value("document.querySelector('.kos-menu-head').textContent")).toMatch(/\d:06/);
    const [right, clear, row] = await value<[number, boolean, number]>(`(() => { const m = ${rect(".kos-menu")}, b = ${bubble("Which one would")}.getBoundingClientRect(); return [Math.round(m.right - b.right), m.top >= b.bottom || m.bottom <= b.top, document.querySelector(".kos-menu [role=menuitem]").getBoundingClientRect().height]; })()`);
    expect([Math.abs(right) <= 8, clear, row >= 44]).toEqual([true, true, true]);
    await shot("last", 390, 844, true);
    await choose("Edit");
    expect(await value(LINE)).toBe("Editing");
    // The × takes a finger's press, whatever it is drawn at.
    expect(await value("(() => { const r = document.querySelector('.composer-editing-x').getBoundingClientRect(); const s = getComputedStyle(document.querySelector('.composer-editing-x'), '::after'); return r.width - 2 * parseFloat(s.left) >= 44; })()")).toBe(true);
    await shot("editing", 390, 844, true);
    await press(".composer-editing-x");
    await until(`${LINE} === ''`);
    await hold(bubble("The taller one"));
    expect(await items()).toEqual(["Copy", "Select text"]);
    // Clear of the ground that is lit under the words, as of a bubble.
    expect((await byBox(bubble("The taller one"), "left"))[1]).toBe(7 + 6);
    await shot("reply", 390, 844, true);
    await choose("Select text");
    expect(await value("getSelection().toString()")).toContain("The taller one");
  }, 60_000);

  it("hangs by the mark of a long message, and by its bubble under a finger", async () => {
    await open(1280, { also: "&menus=long" });
    await press(mark("Which one would"));
    await until("!!document.querySelector('.kos-menu')");
    await pass(300);
    expect(await byBox(markOf("Which one would"), "right")).toEqual([0, 6]);
    await shot("long", 1280, 720);
    await open(390, { height: 844, also: "&menus=long" });
    await hold(bubble("Which one would"));
    expect(await byBox(bubble("Which one would"), "right")).toEqual([0, 6]);
    await shot("long", 390, 844, true);
  }, 60_000);

  it("has a mark and a hold on a message of files alone, with nothing to copy", async () => {
    await open(1280, { also: "&menus=files" });
    await press(mark("tray.pdf"));
    await until("!!document.querySelector('.kos-menu')");
    await pass(300);
    expect(await items()).toEqual(["Edit", "Retry"]);
    await shot("files", 1280, 720);
    await open(390, { height: 844, also: "&menus=files" });
    const FILE = "document.querySelector('.turn-files')";
    await hold(FILE);
    expect(await items()).toEqual(["Edit", "Retry"]);
    expect(await byBox(FILE, "right")).toEqual([0, 6]);
    await shot("files", 390, 844, true);
  }, 60_000);

  it("drops a guest's message that waits", async () => {
    await open(1280, { also: "&menus=theirs" });
    await until(`!!document.querySelector('${mark("Could you order")}')`);
    await press(mark("Could you order"));
    await until("!!document.querySelector('.kos-menu')");
    await pass(300);
    expect(await items()).toEqual(["Copy", "Drop"]);
    await shot("drop", 1280, 720);
    await choose("Drop");
    await until(`!${bubble("Could you order")}`);
  }, 60_000);

  it("takes a message that waits back into the box", async () => {
    await open(1280, { also: "&menus=waits" });
    await until(`!!document.querySelector('${mark("And does it")}')`);
    await shot("queued", 1280, 720);
    await press(mark("And does it"));
    await until("!!document.querySelector('.kos-menu')");
    expect(await items()).toEqual(["Copy", "Edit", "Drop"]);
    await choose("Edit");
    await until(`${FIELD}.value === "And does it come in green?"`);
    expect(await value(LINE)).toBe("Editing");
    await shot("queued-edit", 1280, 720);
  }, 60_000);
});
