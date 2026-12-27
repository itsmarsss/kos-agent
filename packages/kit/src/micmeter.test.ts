import { afterEach, describe, expect, it, vi } from "vitest";

import { meterBeside, type MicMeter } from "./micmeter.js";
import { BrowserRecognizer, type BrowserSpeech } from "./speech.js";

afterEach(() => void vi.unstubAllGlobals());

const settle = (): Promise<void> => new Promise((r) => setTimeout(r));

describe("the level beside the browser's recognizer", () => {
  it("opens no stream outside a desktop Chromium, where it could silence the recognizer", async () => {
    const getUserMedia = vi.fn();
    const Chromium = { brand: "Chromium" };
    for (const userAgentData of [undefined, { mobile: true, brands: [Chromium] }, { mobile: false, brands: [{ brand: "Other" }] }]) {
      vi.stubGlobal("navigator", { mediaDevices: { getUserMedia }, userAgentData });
      expect(await meterBeside()).toBeUndefined();
    }
    expect(getUserMedia).not.toHaveBeenCalled();
    getUserMedia.mockRejectedValue(new Error("refused"));
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia }, userAgentData: { mobile: false, brands: [Chromium] } });
    await expect(meterBeside()).rejects.toThrow("refused");
  });

  it("is there while a listening is, once, and gone with it", async () => {
    const engines: BrowserSpeech[] = [];
    class Engine {
      onaudiostart: BrowserSpeech["onaudiostart"] = null;
      onend: BrowserSpeech["onend"] = null;
      onresult: BrowserSpeech["onresult"] = null;
      constructor() {
        engines.push(this as unknown as BrowserSpeech);
      }
      start(): void {}
      stop(): void {}
      abort(): void {}
    }
    let now = 0;
    const opens: ((meter: MicMeter | undefined) => void)[] = [];
    const meter = (): MicMeter & { close: ReturnType<typeof vi.fn> } => ({ level: () => 0.2, close: vi.fn() });
    const recognizer = new BrowserRecognizer(Engine as never, "en-GB", { given: () => true, give: () => undefined }, async () => "allowed", () => now, () => new Promise((done) => opens.push(done)));
    const listen = (): Promise<void> => recognizer.start(() => undefined, () => undefined);

    await listen();
    // Not before the microphone is open: it is never what asks for it.
    expect(opens).toHaveLength(0);
    engines[0]!.onaudiostart?.();
    const first = meter();
    opens[0]!(first);
    await settle();
    expect(recognizer.level()).toBe(0.2);
    // Silence waited through is the same listening.
    now = 9_000;
    engines[0]!.onend?.();
    engines[1]!.onaudiostart?.();
    expect(opens).toHaveLength(1);
    expect(first.close).not.toHaveBeenCalled();
    recognizer.finish();
    engines[1]!.onend?.();
    expect(first.close).toHaveBeenCalledOnce();
    expect(recognizer.level()).toBeUndefined();

    // Crossed out while it opens: closed as it comes.
    await listen();
    engines[2]!.onaudiostart?.();
    recognizer.cancel();
    const late = meter();
    opens[1]!(late);
    await settle();
    expect(late.close).toHaveBeenCalledOnce();
    expect(recognizer.level()).toBeUndefined();
  });
});
