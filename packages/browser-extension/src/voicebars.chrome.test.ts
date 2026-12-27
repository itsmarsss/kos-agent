import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VOICE_BARS } from "@kos/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, call, devtools, events, openPage, popup, startExtension, stopExtension, until } from "../test/extensionrig.js";

const { speech } = (JSON.parse(readFileSync(new URL("../../shared/fixtures/composer.json", import.meta.url), "utf8")) as { bars: { speech: { sizes: number[]; loud: Record<string, number> } } }).bars;

/** The listening bars over a stream of the panel's own: a tone stands for the voice, syllable by syllable, through the browser's own analyser. */
describe.skipIf(!READY)("the side panel's listening bars", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  it("follow the voice, and lie flat in silence", async () => {
    const panel = await openPage(String(await devtools.evaluate(popup, "location.href")).replace("popup.html", "panel.html"));
    const read = (js: string): Promise<unknown> => devtools.evaluate(panel, js);
    const drawn = async (selector: string): Promise<void> => {
      for (let i = 0; i < 100 && !(await read(`!!document.querySelector(${JSON.stringify(selector)})`)); i++) await until(() => false, 50);
    };
    await until(() => events.some((e) => e.name === "chat.open"));
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "Summarize this page" }, { role: "kos", text: "It is a shop." }] })).toMatchObject({ ok: true });
    await read(`(() => {
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (d) => (d.name === "microphone" ? Promise.resolve({ state: "granted" }) : query(d));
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
        return out.stream;
      };
    })()`);
    expect(await call("chat.voice", { transcribe: true })).toMatchObject({ ok: true });
    await drawn(".send[data-main=mic]");
    await devtools.send("Page.bringToFront", {}, panel);
    await devtools.send("Runtime.evaluate", { expression: "document.querySelector('.send[data-main=mic]').click()", userGesture: true }, panel);
    await drawn(".listening-bars[data-on]");

    const shoot = async (name: string): Promise<void> => {
      const shots = process.env["KOS_SNAPSHOT_DIR"];
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      await devtools.send("Emulation.setDeviceMetricsOverride", { width: 380, height: 400, deviceScaleFactor: 2, mobile: false }, panel);
      for (const theme of ["dark", "light"]) {
        await read(`void (document.documentElement.dataset.theme = ${JSON.stringify(theme)})`);
        await until(() => false, 250);
        const { data } = (await devtools.send("Page.captureScreenshot", { format: "png" }, panel)) as { data: string };
        writeFileSync(join(shots, `chrome-bars-${name}-${theme}.png`), Buffer.from(data, "base64"));
      }
    };
    /** The heights drawn once a voice has been this loud for as long as the bars look back. */
    const heights = async (loud: number, ms = 3_000): Promise<number[]> => {
      await read(`void (window.__loud = ${loud})`);
      await until(() => false, ms);
      return (await read("[...document.querySelectorAll('.listening-bars i')].map((b) => b.getBoundingClientRect().height)")) as number[];
    };
    const silence = await heights(0);
    expect(silence).toHaveLength(VOICE_BARS.count);
    expect(Math.max(...silence)).toBeLessThan(VOICE_BARS.flat + 0.5);
    await shoot("silence");
    for (const [name, loud] of Object.entries(speech.loud)) {
      const row = await heights(loud);
      await shoot(name);
      const said = `${name}: ${row.map(Math.round).join(" ")}`;
      // Its syllables, however quiet or loud the speaker: tall ones, short ones between them, never a block.
      expect(Math.max(...row), said).toBeGreaterThan(VOICE_BARS.tall * 0.6);
      expect(Math.min(...row), said).toBeLessThan(VOICE_BARS.tall / 2);
      expect(row.filter((h) => h > VOICE_BARS.tall * 0.8).length, said).toBeLessThan(VOICE_BARS.count * 0.6);
      expect(row.slice(1).filter((h, i) => Math.abs(h - row[i]!) > 1).length, said).toBeGreaterThan(VOICE_BARS.count / 4);
    }
    // Quiet again, flat again, once the last of it has sunk and gone by.
    expect(Math.max(...(await heights(0)))).toBeLessThan(VOICE_BARS.flat + 0.5);
  }, 40_000);
});
