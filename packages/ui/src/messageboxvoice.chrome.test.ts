import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, pause } from "./chromepage.js";
import { FIELD, MAIN, focused, hears, key, main, named, open, page, press, text, types, until } from "./messagebox.fixture.js";

/**
 * The message box's voice where the owner uses it, in a real Chrome
 * (messagebox.chrome.test.ts), with a recognizer and a microphone played in
 * the page: dictating and hands-free, a mute and going on after it, the bars
 * of what is heard, and the ask for where the voice may go. Skipped without
 * Chrome.
 */

const { raw, value, pass } = page;

const { speech } = (JSON.parse(readFileSync(join(import.meta.dirname, "../../shared/fixtures/composer.json"), "utf8")) as { bars: { speech: { sizes: number[]; loud: Record<string, number> } } }).bars;

describe.skipIf(!CHROME)("the message box in the dashboard's page, in a real Chrome", () => {
  beforeAll(async () => {
    await page.start();
    await page.raw("Emulation.setFocusEmulationEnabled", { enabled: true });
  }, 90_000);
  afterAll(() => page.stop());

  it("dictates from an empty box with its keys, keeps the words on Escape, and adds to them by the wave", async () => {
    await open(1280);
    await press(".chats-composer textarea");
    await key("d", { code: "KeyD", vk: 68, meta: true });
    await until("window.speech.length === 1");
    await hears("water the plants");
    await until("document.querySelector('.composer-heard')?.innerText === 'water the plants'");
    await key("Escape");
    expect([await text(), await focused()]).toEqual(["water the plants", "field"]);
    // Not now, nor after the 1.6 s that send what is said hands-free.
    await pass(3_000);
    expect(await value("window.posted.some(([path]) => path === '/api/message')")).toBe(false);
    await press("#composer-mark");
    await until("!!document.querySelector('.composer-heard')");
    expect(await focused()).toBe("field");
    await hears("in the hall");
    await types("!");
    expect(await text()).toBe("water the plants in the hall !");
    // Hands-free is on no longer than Escape, either.
    await value(`(${FIELD}.select(), document.execCommand("delete"), true)`);
    await pass(550);
    await press(MAIN);
    await until("!!document.querySelector('.composer-heard')");
    await pass(550);
    await press(named("Hands-free"));
    await until(`document.querySelector('${MAIN}').dataset.main === "mute"`);
    await hears("and the ferns");
    await key("Escape");
    expect([await text(), await main()]).toEqual(["and the ferns", "send"]);
    await pass(3_000);
    expect(await value("window.posted.some(([path]) => path === '/api/message')")).toBe(false);
  }, 60_000);

  it("draws the voice the browser hears, syllable by syllable, and lets the microphone go with the last words", async () => {
    await open(1280);
    await value(`(() => {
      window.__loud = 0;
      navigator.mediaDevices.getUserMedia = async () => {
        const c = new AudioContext(), tone = new OscillatorNode(c, { frequency: 220 }), gain = new GainNode(c, { gain: 0 }), out = c.createMediaStreamDestination();
        tone.connect(gain).connect(out);
        tone.start();
        // Four and a half syllables a second, as loud at the loudest as the test says.
        const sizes = ${JSON.stringify(speech.sizes)};
        setInterval(() => {
          const at = (performance.now() / 1000) * 4.5;
          gain.gain.value = window.__loud * Math.SQRT2 * sizes[Math.floor(at) % sizes.length] * Math.sin(Math.PI * (at % 1)) ** 1.5;
        }, 10);
        return (window.beside = out.stream);
      };
      return true;
    })()`);
    await press(MAIN);
    await until("window.speech.length === 1");
    await value("(window.speech[0].onaudiostart(), true)");
    await until("!!window.beside");
    for (const [name, loud] of [["silence", 0], ...Object.entries(speech.loud)] as const) {
      await value(`(window.__loud = ${loud}, true)`);
      await pause(3_000);
      const row = await value<number[]>("[...document.querySelectorAll('.listening-bars i')].map((b) => b.getBoundingClientRect().height)");
      const said = `${name}: ${row.map(Math.round).join(" ")}`;
      if (loud) {
        expect(Math.max(...row), said).toBeGreaterThan(12);
        expect(Math.min(...row), said).toBeLessThan(10);
        expect(row.filter((h) => h > 16).length, said).toBeLessThan(12);
      } else expect(Math.max(...row), said).toBeLessThan(3.5);
      const dir = process.env["KOS_SNAPSHOT_DIR"];
      if (!dir) continue;
      mkdirSync(dir, { recursive: true });
      const { data } = (await raw("Page.captureScreenshot", { format: "png" })) as { data: string };
      writeFileSync(join(dir, `dashboard-bars-${name}.png`), Buffer.from(data, "base64"));
    }
    // The browser never says it has ended: its last words are asked for, and the stream beside it is closed there and then.
    await value("(window.speech[0].stop = () => undefined, true)");
    await hears("water the plants");
    await until(`document.querySelector('${MAIN}').dataset.main === "send"`);
    await pass(550);
    await press(MAIN);
    await until("window.beside.getTracks().every((t) => t.readyState === 'ended')");
    await until("window.posted.some(([path]) => path === '/api/message')");
  }, 60_000);

  it("stays muted, and the button the microphone's, over words it heard and through a Stop, until the owner types", async () => {
    await open(1280);
    await value("(window.HOLD = '/api/message', true)");
    await press(".chats-composer textarea");
    await types("compare them");
    await key("Enter", { vk: 13 });
    await until("!!document.querySelector('.send--stop')");
    await pass(550);
    await press(MAIN);
    await until("!!document.querySelector('.composer-heard')");
    await pass(550);
    await press(named("Hands-free"));
    await until(`document.querySelector('${MAIN}').dataset.main === "mute"`);
    await hears("and the legend");
    await pass(550);
    await press(MAIN);
    await until("document.querySelector('.voice-note')?.innerText === 'Not sent: muted.'");
    expect([await text(), await main()]).toEqual(["and the legend", "unmute"]);
    // The words have their own Send, beside a microphone that stays one.
    expect(await value(`[...document.querySelectorAll(".composer-right button")].map((b) => b.getAttribute("aria-label")).join()`)).toBe("Send,Stop,Unmute");
    // One red, the Stop's.
    const colours = await value<string[]>(`[...document.querySelectorAll('.composer-right > :is(.send--stop, [data-main])')].map((b) => getComputedStyle(b).color)`);
    expect(new Set(colours).size).toBe(2);
    expect(await value(`getComputedStyle(document.querySelector('${MAIN}')).color === getComputedStyle(${FIELD}.closest('.hl').querySelector('.hl-mirror')).color`)).toBe(true);
    await press(".send--stop");
    await pass(300);
    expect(await main()).toBe("unmute");
    // Emptied, what was said of the words goes with them.
    await value(`(${FIELD}.select(), document.execCommand("delete"), true)`);
    await until("!document.querySelector('.voice-note')");
    expect(await main()).toBe("unmute");
    await types("a");
    expect(await main()).toBe("send");
  }, 60_000);

  it("goes on after a mute from the words in the box, in the same text, and sends all of it at the pause", async () => {
    await open(1280);
    await press(MAIN);
    await until("!!document.querySelector('.composer-heard')");
    await pass(550);
    await press(named("Hands-free"));
    await until(`document.querySelector('${MAIN}').dataset.main === "mute"`);
    await hears("compare the two");
    await pass(550);
    await press(MAIN);
    await until(`${FIELD}.value === "compare the two"`);
    await pass(550);
    await press(MAIN);
    await until("window.speech.length === 2");
    await hears("outlines please");
    await until("document.querySelector('.composer-heard')?.innerText === 'compare the two outlines please'");
    expect(await value("!!document.querySelector('.composer-aside')")).toBe(false);
    await until("window.posted.some(([path]) => path === '/api/message')");
    expect(await value("window.posted.filter(([path]) => path === '/api/message').map(([, body]) => [body.text, body.voice])")).toEqual([["compare the two outlines please", true]]);
    expect(await main()).toBe("mute");
  }, 30_000);

  it("asks where the voice may go once a press, over a line with the taller box's corners, and is put away by Escape, a letter or the microphone", async () => {
    const note = "document.querySelector('.voice-note')";
    for (const zoom of [100, 200]) {
      await open(380, { text: zoom, also: "&asks=1" });
      await press(MAIN);
      await until(`!!${note}`);
      await pass(400);
      const at = await value<{ radius: number; inside: boolean; words: number[] }>(`(() => {
        const box = document.querySelector(".composer-shell"), b = box.getBoundingClientRect(), radius = Math.min(parseFloat(getComputedStyle(box).borderTopLeftRadius), b.height / 2);
        // Nothing drawn through the curve: each thing's corners against the circle the box's own corner is on.
        const inside = [...box.querySelectorAll(".voice-note > *, .composer-plus svg, .send svg")].every((el) => { const r = el.getBoundingClientRect(); return [[r.left, r.top], [r.right, r.top], [r.left, r.bottom], [r.right, r.bottom]].every(([x, y]) => { const dx = Math.max(0, b.left + radius - x, x - (b.right - radius)), dy = Math.max(0, b.top + radius - y, y - (b.bottom - radius)); return Math.hypot(dx, dy) <= radius; }); });
        return { radius, inside, words: [${FIELD}.getBoundingClientRect().height, box.scrollHeight - box.clientHeight] };
      })()`);
      expect(at.radius, `${zoom}%`).toBeCloseTo(24, 0);
      expect(at.inside, `${zoom}%`).toBe(true);
      expect(at.words[1], `${zoom}%`).toBeLessThanOrEqual(1);
      await pass(550);
      await press(MAIN);
      await until(`!${note}`);
      await pass(550);
      await press(MAIN);
      await until(`!!${note}`);
      await pass(400);
      await press(".chats-composer textarea");
      await pass(300);
      expect(await focused()).toBe("field");
      await key("Escape");
      await until(`!${note}`);
      await pass(550);
      await press(MAIN);
      await until(`!!${note}`);
      await types("a");
      await until(`!${note}`);
    }
    await pass(3_000);
    expect(await value("window.speech.length")).toBe(0);
  }, 60_000);
});
