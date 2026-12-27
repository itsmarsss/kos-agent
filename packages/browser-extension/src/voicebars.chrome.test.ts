import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VOICE_BARS } from "@kos/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, call, devtools, events, openPage, popup, startExtension, stopExtension, until } from "../test/extensionrig.js";

/** The listening bars over a stream of the panel's own: a tone stands for the voice, as loud as the test says, through the browser's own analyser. */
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
        const shape = [0.5, 0.9, 1, 0.6, 0.2, 0.05, 0.4, 0.8, 0.7, 0.9, 0.3, 0.1];
        setInterval(() => (gain.gain.value = window.__loud * Math.SQRT2 * shape[Math.floor(performance.now() / 90) % shape.length]), 30);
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
    const heights = async (loud: number, ms = 1_500): Promise<number[]> => {
      await read(`void (window.__loud = ${loud})`);
      await until(() => false, ms);
      return (await read("[...document.querySelectorAll('.listening-bars i')].map((b) => b.getBoundingClientRect().height)")) as number[];
    };
    const silence = await heights(0);
    expect(silence).toHaveLength(VOICE_BARS.count);
    expect(Math.max(...silence)).toBeLessThan(VOICE_BARS.flat + 0.5);
    await shoot("silence");
    const soft = Math.max(...(await heights(0.012)));
    await shoot("soft");
    const all = await heights(0.15);
    const loud = Math.max(...all);
    await shoot("loud");
    expect(soft).toBeGreaterThan(VOICE_BARS.flat + 3);
    expect(loud).toBeGreaterThan(soft + 3);
    expect(new Set(all.map(Math.round)).size).toBeGreaterThan(3);
    // Quiet again, flat again, once the last of it has sunk and gone by.
    expect(Math.max(...(await heights(0, 3_000)))).toBeLessThan(VOICE_BARS.flat + 0.5);
  }, 40_000);
});
