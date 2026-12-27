import { afterEach, describe, expect, it, vi } from "vitest";

import { VOICE_BARS } from "@kos/shared";

import { meterBeside, micMeter, type MicMeter } from "./micmeter.js";
import { BrowserRecognizer, type Beside, type BrowserSpeech } from "./speech.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

const DESKTOP = { mobile: false, platform: "macOS", brands: [{ brand: "Chromium" }] };

describe("the stream beside the browser's recognizer", () => {
  const page = (userAgentData: unknown, still = false): ReturnType<typeof vi.fn> => {
    const getUserMedia = vi.fn().mockRejectedValue(new Error("refused"));
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia }, userAgentData });
    vi.stubGlobal("matchMedia", () => ({ matches: still }));
    return getUserMedia;
  };

  it("is opened in a desktop Chromium alone: elsewhere it could silence the recognizer", async () => {
    for (const other of [undefined, { ...DESKTOP, mobile: true }, { ...DESKTOP, platform: "Android" }, { ...DESKTOP, platform: "" }, { ...DESKTOP, brands: [{ brand: "Other" }] }]) {
      const getUserMedia = page(other);
      expect(await meterBeside()).toBeUndefined();
      expect(getUserMedia).not.toHaveBeenCalled();
    }
    for (const platform of ["macOS", "Windows", "Linux", "Chrome OS", "Chromium OS"]) {
      page({ ...DESKTOP, platform });
      await expect(meterBeside()).rejects.toThrow("refused");
    }
  });

  it("is the microphone the recognizer has, as it is", async () => {
    const getUserMedia = page(DESKTOP);
    await expect(meterBeside()).rejects.toThrow();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: "default", echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  });

  it("is not opened where no bar would move", async () => {
    const getUserMedia = page(DESKTOP, true);
    expect(await meterBeside()).toBeUndefined();
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

it("measures without a sound output of its own", () => {
  const made = vi.fn();
  vi.stubGlobal("AudioContext", function (this: unknown, options: unknown) {
    made(options);
    throw new Error("none here");
  });
  micMeter({} as MediaStream);
  expect(made).toHaveBeenCalledWith({ sinkId: { type: "none" } });
});

describe("the level beside the browser's recognizer", () => {
  class Engine {
    static made: Engine[] = [];
    onaudiostart: BrowserSpeech["onaudiostart"] = null;
    onend: BrowserSpeech["onend"] = null;
    onerror: BrowserSpeech["onerror"] = null;
    onresult: BrowserSpeech["onresult"] = null;
    constructor() {
      Engine.made.push(this);
    }
    start(): void {}
    stop(): void {}
    abort(): void {}
  }
  const meter = (level = (): number => 0.2): MicMeter & { close: ReturnType<typeof vi.fn> } => ({ level, close: vi.fn() });
  function rig(open: Beside["open"], now?: () => number) {
    Engine.made = [];
    const beside: Beside = { open };
    const recognizer = new BrowserRecognizer(Engine as never, "en-GB", { given: () => true, give: () => undefined }, async () => "allowed", now, beside);
    const failures: string[] = [];
    const listen = (): Promise<void> => recognizer.start(() => undefined, (why) => void failures.push(why));
    return { recognizer, beside, listen, failures, engine: () => Engine.made.at(-1)! };
  }

  it("is there while a listening is, once, and gone with it", async () => {
    let now = 0;
    const opens: ((meter: MicMeter | undefined) => void)[] = [];
    const { recognizer, listen, engine } = rig(() => new Promise((done) => opens.push(done)), () => now);

    await listen();
    // Not before the microphone is open: it is never what asks for it.
    expect(opens).toHaveLength(0);
    engine().onaudiostart?.();
    const first = meter();
    opens[0]!(first);
    await settle();
    expect(recognizer.level()).toBe(0.2);
    // Silence waited through is the same listening.
    now = 9_000;
    engine().onend?.();
    expect(Engine.made).toHaveLength(2);
    engine().onaudiostart?.();
    expect(opens).toHaveLength(1);
    expect(first.close).not.toHaveBeenCalled();
    // Finished: closed at once, though the browser's own end never comes.
    recognizer.finish();
    expect(first.close).toHaveBeenCalledOnce();
    expect(recognizer.level()).toBeUndefined();

    // Crossed out while it opens: closed as it comes.
    await listen();
    engine().onaudiostart?.();
    recognizer.cancel();
    const late = meter();
    opens[1]!(late);
    await settle();
    expect(late.close).toHaveBeenCalledOnce();
    expect(recognizer.level()).toBeUndefined();

    // The microphone's opening told after the cross, or after the last words are asked for: none is opened.
    await listen();
    recognizer.cancel();
    engine().onaudiostart?.();
    await listen();
    recognizer.finish();
    engine().onaudiostart?.();
    expect(opens).toHaveLength(2);
  });

  /** A voice 4 seconds long, as the meter hears it. */
  const speaks = async (): Promise<void> => void (await vi.advanceTimersByTimeAsync(4_000));
  const voice = (): number => 0.05 * Math.abs(Math.sin(performance.now() / 70)) + 0.0005;

  it.each<[string, (r: ReturnType<typeof rig>) => void]>([
    ["ends by itself", (r) => r.engine().onend?.()],
    ["says it heard no speech", (r) => (r.engine().onerror?.({ error: "no-speech" }), r.engine().onend?.())],
    ["is finished", (r) => (r.recognizer.finish(), r.engine().onend?.())],
    ["never ends, and is given up on", (r) => (r.recognizer.finish(), r.recognizer.cancel())],
  ])("is not had again on this page once it may have cost the owner words: a voice, no word, and the recognizer %s", async (_, end) => {
    vi.useFakeTimers();
    const only = meter(voice);
    const open = vi.fn(async () => only);
    const r = rig(open);
    await r.listen();
    r.engine().onaudiostart?.();
    await speaks();
    end(r);
    expect(r.beside.costly).toBe(true);
    expect(only.close).toHaveBeenCalledOnce();
    // It listens on, and from then on alone.
    r.engine().onaudiostart?.();
    await r.listen();
    r.engine().onaudiostart?.();
    await settle();
    expect(open).toHaveBeenCalledOnce();
    expect(r.recognizer.level()).toBeUndefined();
    r.recognizer.cancel();
  });

  it.each<[string, () => number, (r: ReturnType<typeof rig>) => void]>([
    ["words came", voice, (r) => r.engine().onresult?.({ results: [[{ transcript: "water the plants" }]] })],
    ["the room was quiet", () => 0.002, () => undefined],
    ["the line failed", voice, (r) => r.engine().onerror?.({ error: "network" })],
  ])("is had again when %s", async (_, level, happens) => {
    vi.useFakeTimers();
    const r = rig(async () => meter(level));
    await r.listen();
    r.engine().onaudiostart?.();
    await speaks();
    happens(r);
    await speaks();
    r.engine().onend?.();
    r.recognizer.cancel();
    expect(r.beside.costly).toBeUndefined();
  });

  it("watches at the bars' own pace, and no longer than it is open", async () => {
    vi.useFakeTimers();
    const level = vi.fn(() => 0);
    const r = rig(async () => meter(level));
    await r.listen();
    r.engine().onaudiostart?.();
    await vi.advanceTimersByTimeAsync(10 * VOICE_BARS.stepMs);
    expect(level).toHaveBeenCalledTimes(10);
    r.recognizer.cancel();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(level).toHaveBeenCalledTimes(10);
  });
});
