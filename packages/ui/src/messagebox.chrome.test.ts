import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, leap, pause } from "./chromepage.js";
import { CHIP, FIELD, MAIN, SHELL, focused, key, main, named, open, page, press, text, types, until } from "./messagebox.fixture.js";

/**
 * The message box where the owner uses it: the dashboard's own page in a
 * real Chrome, with made-up answers and a recognizer played in the page. Real
 * keys, a real mouse and a finger: where the focus is after each control,
 * what the field says at each width, what is drawn on the way from one line
 * to two, where the menus stand, and the thread behind it. Skipped without
 * Chrome.
 */


const { raw, value, pass } = page;

describe.skipIf(!CHROME)("the message box in the dashboard's page, in a real Chrome", () => {
  beforeAll(async () => {
    await page.start();
    await page.raw("Emulation.setFocusEmulationEnabled", { enabled: true });
  }, 90_000);
  afterAll(() => page.stop());

  it("gives the keyboard back to the field once any control has done its work", async () => {
    await open(1280);
    const after = async (what: string, act: () => Promise<unknown>): Promise<void> => {
      await act();
      await pass(550);
      expect(await focused(), what).toBe("field");
    };
    await press(".chats-composer textarea");
    await types("one");
    await pass(550);
    await after("Send", () => press(MAIN));
    expect(await main()).toBe("mic");
    // Typed on at once, a Space is a space: it starts no microphone.
    await types(" two");
    expect([await text(), await main()]).toEqual([" two", "send"]);
    await value(`(${FIELD}.select(), document.execCommand("delete"), true)`);
    await pass(550);
    await after("the microphone", () => press(MAIN));
    await after("Hands-free", () => press(named("Hands-free")));
    await after("Mute", () => press(MAIN));
    await after("Unmute", () => press(MAIN));
    await after("the cross", () => press(named("Stop listening")));
    await after("the plus, shut", async () => (await press(named("Add")), await pass(250), await key("Escape")));
    await after("the chip, shut", async () => (await press(CHIP), await pass(250), await key("Escape")));
    await after("a mode picked", async () => (await press(CHIP), await pass(250), await press(".box-menu [role=menuitemradio]")));
    await value("(document.activeElement.blur(), true)");
    await after("the keyboard's own press", () => value(`(document.querySelector('${MAIN}').focus(), document.activeElement.click(), true)`));
    await key("Escape");
  }, 60_000);

  it("on a phone is one line while it is empty and says only what fits, whole, at every width and in Auto", async () => {
    for (const [width, auto, zoom] of [[320, undefined, 100], [320, "task", 100], [320, "8", 100], [320, "", 100], [380, "task", 100], [380, "8", 100], [380, undefined, 100], [380, "8", 150], [320, "8", 200], [320, undefined, 200]] as const) {
      const what = `${width}, Auto ${auto}, ${zoom}%`;
      await open(width, { ...(auto !== undefined ? { auto } : {}), text: zoom });
      const box = await value<{ lines: string; hint: string; wide: number; least: number; room: number; chip: string | null }>(`(() => {
        const own = ${FIELD}, look = getComputedStyle(own), pen = document.createElement("canvas").getContext("2d");
        pen.font = look.font;
        return { lines: document.querySelector(".composer-in").dataset.lines, hint: own.placeholder, wide: pen.measureText(own.placeholder).width, least: pen.measureText("Message").width, room: own.clientWidth - parseFloat(look.paddingLeft) - parseFloat(look.paddingRight), chip: document.querySelector('${CHIP}')?.innerText ?? null };
      })()`);
      expect(box.lines, what).toBe("1");
      expect(["Message KOS", "Message", ""], what).toContain(box.hint);
      expect(box.wide, what).toBeLessThanOrEqual(box.room + 1);
      if (auto === undefined) expect(box.chip, what).toBeNull();
      // The time just set, as it was set, wherever the field keeps a finger's width beside it; the bolt alone past that. What the field says gives way first.
      else expect(box.chip, what).toBe(zoom === 200 ? "" : auto === "8" ? "8h" : auto === "task" ? "this task" : "Auto");
      if (box.least < box.room) expect(box.hint, what).not.toBe("");
      // Nothing beside it but its ends, or a wider phone: room for the word, in any font at the usual size.
      if (zoom === 100 && (auto === undefined || width === 380)) expect(box.hint, what).not.toBe("");
    }
  }, 90_000);

  it("on a phone goes from one line to two and back with the letter, the button and the corners in sight in every frame", async () => {
    await open(380);
    await press(".chats-composer textarea");
    await pass(400);
    /** The box's height and corners, the field's place in it, and the button's strength. */
    const read = `(() => { const box = document.querySelector(".composer-shell"), r = box.getBoundingClientRect(), f = ${FIELD}.getBoundingClientRect(), b = document.querySelector('${MAIN}');
      return { height: r.height, radius: Math.min(parseFloat(getComputedStyle(box).borderTopLeftRadius), r.height / 2), above: f.top - r.top, below: r.bottom - f.top - 30, plus: Number(getComputedStyle(document.querySelector(".composer-plus")).opacity), button: Number(getComputedStyle(b).opacity) * Number(getComputedStyle(b.firstElementChild).opacity), foot: r.bottom }; })()`;
    for (const [what, change] of [["the first letter", `document.execCommand("insertText", false, "S")`], ["Send", `document.querySelector('${MAIN}').click()`]] as const) {
      const seen = await page.during<{ height: number; radius: number; above: number; below: number; plus: number; button: number; foot: number }>(change, read);
      const moved = seen.map((f) => f.height);
      expect(leap(moved), `${what}: its longest step: ${moved.map(Math.round).join()}`).toBeLessThan(0.4);
      for (const f of seen) {
        expect(f.above, `${what}: the words' line under the box's top`).toBeGreaterThanOrEqual(0);
        expect(f.below, `${what}: and over its foot`).toBeGreaterThanOrEqual(0);
        expect([f.button, f.plus], `${what}: the button and the plus`).toEqual([1, 1]);
        expect(f.foot, `${what}: the box's foot`).toBeCloseTo(seen[0]!.foot, 0);
        // A line's capsule (25), or two lines' 24, and never rounder than its height lets it be: any others, on the way or at an end, are corners that jump.
        expect(Math.abs(f.radius - Math.min(24, f.height / 2)), `${what}: its corners, ${f.radius} at ${f.height} tall`).toBeLessThanOrEqual(1.1);
      }
      await pass(550);
    }
  }, 60_000);

  it("on a phone stands where it stood when it is tapped, until a keyboard is really up", async () => {
    await open(380);
    const was = await value<number>(`${SHELL}.bottom`);
    await press(".chats-composer textarea");
    await pass(400);
    expect(await focused()).toBe("field");
    expect(await value<number>(`${SHELL}.bottom`)).toBeCloseTo(was, 0);
  }, 30_000);

  it("stands its menus over the whole box, as far off as the / list, inside the window however large the text", async () => {
    for (const [width, zoom] of [[1280, 100], [380, 100], [320, 100], [380, 200]] as const) {
      const what = `${width} at ${zoom}%`;
      await open(width, { text: zoom, auto: "8" });
      await press(".chats-composer textarea");
      await types("/");
      await until("!!document.querySelector('.ac')");
      await pass(300);
      const gap = await value<number>(`${SHELL}.top - document.querySelector(".ac").getBoundingClientRect().bottom`);
      expect(gap, what).toBeCloseTo(6, 0);
      await key("Escape");
      await until("!document.querySelector('.ac')");
      for (const [button, menu] of [[named("Add"), ".kos-menu"], [CHIP, width < 640 ? ".kos-menu" : ".box-menu"]] as const) {
        await pass(550);
        await press(button);
        await until(`!!document.querySelector("${menu}")`);
        await pass(300);
        const at = await value<{ gap: number; left: number; right: number; top: number; bottom: number }>(`(() => { const r = document.querySelector("${menu}").getBoundingClientRect(); return { gap: ${SHELL}.top - r.bottom, left: r.left, right: innerWidth - r.right, top: r.top, bottom: Math.round(innerHeight - r.bottom) }; })()`);
        // On a phone it is a sheet, on the window's own edges.
        if (width < 640) expect([at.left, at.right, at.bottom], `${what}: ${menu}`).toEqual([0, 0, 0]);
        else expect(at.gap, `${what}: ${menu}`).toBeCloseTo(gap, 0);
        expect(Math.min(at.left, at.right, at.top), `${what}: ${menu} inside`).toBeGreaterThanOrEqual(0);
        await key("Escape");
        await until(`!document.querySelector("${menu}")`);
      }
    }
  }, 90_000);

  it("says a draft holds a card over what to do about it, on the box's own inset: whole words, a finger's 44 px", async () => {
    for (const theme of ["dark", "light"])
      for (const width of [320, 375, 1280]) {
        await open(width, { also: `&theme=${theme}`, height: 600 });
        await value(`(${FIELD}.focus(), true)`);
        await raw("Input.insertText", { text: "buy it with 4242 4242 4242 4242" });
        await until(`document.querySelectorAll(".secret-offer button").length === 2`);
        await pass(500);
        const out = process.env["KOS_SNAPSHOT_DIR"];
        if (out) writeFileSync(join(out, `card-strip-${width}-${theme}.png`), Buffer.from(((await raw("Page.captureScreenshot", { format: "png" })) as { data: string }).data, "base64"));
        const at = await value<{ lines: number; under: boolean; left: number; right: number; mid: number; past: number; taps: number[] }>(`(() => {
          const box = document.querySelector(".secret-offer").getBoundingClientRect(), text = document.querySelector(".secret-offer-text"), field = document.querySelector(".composer-field").getBoundingClientRect(), r = document.createRange();
          r.selectNodeContents(text);
          const [save, x] = [...document.querySelectorAll(".secret-offer button")].map((b) => b.getBoundingClientRect());
          const tap = (b) => { const cx = b.left + b.width / 2; let n = 0; for (let y = b.top - 30; y < b.bottom + 30; y++) if (document.elementFromPoint(cx, y)?.closest("button")?.getBoundingClientRect().left === b.left) n++; return n; };
          return { lines: new Set([...r.getClientRects()].map((q) => Math.round(q.top))).size, under: save.top >= text.getBoundingClientRect().bottom, left: Math.abs(box.left - field.left), right: Math.abs(box.right - field.right), mid: Math.abs(save.top + save.height / 2 - x.top - x.height / 2), past: document.documentElement.scrollWidth - innerWidth, taps: [tap(save), tap(x)] };
        })()`);
        expect(at, `at ${width}`).toMatchObject({ lines: 1, under: width < 640, past: 0 });
        for (const off of [at.left, at.right, at.mid]) expect(off, `at ${width}: ${JSON.stringify(at)}`).toBeLessThanOrEqual(0.5);
        if (width < 640) for (const tap of at.taps) expect(tap, `a press at ${width}`).toBeGreaterThanOrEqual(43);
      }
  }, 60_000);

  it("shuts the / and @ lists on Escape, and they stay shut until more is typed", async () => {
    await open(1280);
    await press(".chats-composer textarea");
    for (const letter of ["/", "@"]) {
      await types(letter);
      await until("!!document.querySelector('.ac')");
      await key("Escape", { vk: 27 });
      await pass(400);
      expect(await value("!!document.querySelector('.ac')"), letter).toBe(false);
      await key("ArrowLeft", { vk: 37 });
      await pass(200);
      expect(await value("!!document.querySelector('.ac')"), `${letter}, the caret moved`).toBe(false);
      await value(`(${FIELD}.select(), document.execCommand("delete"), true)`);
    }
    await types("/n");
    await until("!!document.querySelector('.ac')");
  }, 30_000);

  it("keeps the thread at its end while the box grows a line at a time", async () => {
    await open(1280, { height: 620 });
    const below = (): Promise<number> => value(`(() => { const t = document.querySelector(".chats-thread"); return Math.round(t.scrollHeight - t.scrollTop - t.clientHeight); })()`);
    await until("(() => { const t = document.querySelector('.chats-thread'); return t.scrollHeight > t.clientHeight + 200; })()");
    expect(await below()).toBeLessThanOrEqual(1);
    await press(".chats-composer textarea");
    for (let i = 0; i < 6; i++) {
      await value(`(document.execCommand("insertText", false, "line\\n"), true)`);
      await pass(300);
      expect(await below(), `line ${i + 1}`).toBeLessThanOrEqual(1);
    }
  }, 30_000);

  it("follows to the very end as a line comes, and leaves a reader who went a little way up", async () => {
    await open(380, { height: 620 });
    const below = (): Promise<number> => value(`(() => { const t = document.querySelector(".chats-thread"); return Math.round(t.scrollHeight - t.scrollTop - t.clientHeight); })()`);
    const line = (): Promise<unknown> => value(`(document.querySelector(".chats-thread").append(Object.assign(document.createElement("div"), { style: "flex: none; height: 23px" })), true)`);
    await until("(() => { const t = document.querySelector('.chats-thread'); return t.scrollHeight > t.clientHeight + 200; })()");
    await line();
    await pause(200);
    expect(await below()).toBeLessThanOrEqual(1);
    await value(`(() => { const t = document.querySelector(".chats-thread"); t.dispatchEvent(new WheelEvent("wheel", { deltaY: -30 })); t.scrollTop -= 30; return true; })()`);
    await pause(100);
    await line();
    await pause(200);
    expect(await below()).toBeGreaterThan(40);
  }, 30_000);

  it("answers a tap on the chip as soon as the box is emptied", async () => {
    await open(380, { auto: "8" });
    await press(".chats-composer textarea");
    await types("a");
    await pass(600);
    await key("Backspace", { vk: 8 });
    await until("document.querySelector('.composer-in').dataset.lines === '1'");
    // Real, not moved past: within the half second in which one just come takes no press.
    await pause(200);
    await press(CHIP);
    await until("!!document.querySelector('.kos-menu .box-menu-body')");
  }, 30_000);

  it("keeps a short chat at its end while a long draft is typed right after a reply, at every row it has grown to", async () => {
    for (const width of [1280, 768]) {
      await open(width, { height: 800, also: "&empty=1" });
      await press(".chats-composer textarea");
      for (const [i, words] of ["Hello", "Again", "More", "Last"].entries()) {
        await types(words);
        await key("Enter", { vk: 13 });
        await until(`window.CHAT.events.length === ${2 * i + 2} && document.querySelectorAll(".chats-thread .bubble").length >= ${2 * i + 2}`);
      }
      // Past its twelve rows, where the box grows no more, too.
      for (let i = 0; i < 16; i++) {
        await raw("Input.insertText", { text: `Line ${i}\n` });
        // As typed, while what the reply set moving is still on its way.
        await pause(120);
      }
      await pass(300);
      const at = await value<{ below: number; over: number }>(`(() => { const t = document.querySelector(".chats-thread"); return { below: Math.round(t.scrollHeight - t.scrollTop - t.clientHeight), over: t.scrollHeight - t.clientHeight }; })()`);
      expect(at.over, "the thread has something to scroll").toBeGreaterThan(48);
      expect(at.below, String(width)).toBeLessThanOrEqual(1);
    }
  }, 60_000);

  it("keeps the focus through a double press on Stop, and walks the whole menu by Home and End", async () => {
    await open(1280, { auto: "8" });
    await value("(window.HOLD = '/api/message', true)");
    await press(".chats-composer textarea");
    await types("compare them");
    await key("Enter", { vk: 13 });
    await until("!!document.querySelector('.send--stop')");
    await pass(550);
    const stop = await value<{ x: number; y: number }>(`(() => { const r = document.querySelector(".send--stop").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const clickCount of [1, 2]) {
      for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, ...stop, button: "left", clickCount });
      await pause(120);
    }
    expect(await value("document.querySelector('.send--stop').getAttribute('aria-label')")).toBe("Stopping");
    expect(await focused()).toBe("field");
    await value("(window.HOLD = undefined, true)");
    await pass(700);
    await press(CHIP);
    await until("!!document.querySelector('.box-menu')");
    await pass(250);
    const on = (): Promise<string> => value("document.activeElement.innerText || document.activeElement.getAttribute('aria-label')");
    await key("End");
    expect(await on()).toBe("All model settings…");
    await key("Home");
    expect(await on()).toBe("Ask");
  }, 30_000);

  it("says a file's name whole where there is room, and cuts a long one in its middle with its ending kept", async () => {
    const names = ["outline.pdf", "notes.md", "Early careers reading list for the spring term.pdf"];
    for (const [width, zoom] of [[1280, 100], [380, 100], [320, 200]] as const) {
      const what = `${width} at ${zoom}%`;
      await open(width, { text: zoom });
      await value(`(() => { const into = document.querySelector('.chats-composer input[type="file"]'), held = new DataTransfer(); for (const name of ${JSON.stringify(names)}) held.items.add(new File(["words"], name, { type: "text/plain" })); into.files = held.files; into.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
      await until("document.querySelectorAll('.composer-over .strip-item').length === 3");
      await pass(300);
      const files = await value<{ said: string; cut: boolean; inside: boolean; square: number; cross: number }[]>(`(() => {
        const box = ${SHELL};
        return [...document.querySelectorAll(".composer-over .strip-item")].map((el) => {
          const name = el.querySelector(".strip-name"), r = el.getBoundingClientRect(), tile = el.querySelector(".strip-tile").getBoundingClientRect(), x = el.querySelector(".strip-x").getBoundingClientRect();
          return { said: (name.querySelector("[aria-hidden]") ?? name).textContent, cut: name.scrollWidth > name.clientWidth, inside: r.left >= box.left && r.right <= box.right, square: Math.round(tile.width - tile.height), cross: Math.abs(x.left + x.width / 2 - tile.right) };
        });
      })()`);
      expect(files.slice(0, 2).map((f) => [f.said, f.cut]), what).toEqual([["outline.pdf", false], ["notes.md", false]]);
      // Read by its whole name, never by the kind drawn on its tile.
      expect(await value("[...document.querySelectorAll('.composer-over .strip-tile')].map((b) => b.getAttribute('aria-label'))"), what).toEqual(names);
      expect(files[2]!.said, what).toMatch(/^Ear.*….*\.pdf$/);
      for (const f of files) {
        expect([f.cut, f.inside, f.square], `${what}: ${f.said}`).toEqual([false, true, 0]);
        // The cross stays on the corner of its picture, however long the name under it.
        expect(f.cross, `${what}: ${f.said}`).toBeLessThan(12 * (zoom / 100));
      }
    }
  }, 60_000);
});
