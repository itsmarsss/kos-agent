import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { VOICE_BARS } from "@kos/shared";

import { meterBeside, micMeter, type MicMeter } from "./micmeter.js";
import { BrowserRecognizer, type Beside, type BrowserSpeech } from "./speech.js";

const { speech } = (JSON.parse(readFileSync(new URL("../../shared/fixtures/composer.json", import.meta.url), "utf8")) as { bars: { speech: { sizes: number[]; loud: Record<string, number> } } }).bars;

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

  const lasts = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms));
  const at = (db: number): number => 10 ** (db / 20);
  /** Steady speech at a laptop's distance, four and a half syllables a second (the shared table's). */
  const voice = (): number => {
    const said = (Date.now() / 1_000) * 4.5;
    return speech.loud["normal"]! * speech.sizes[Math.floor(said) % speech.sizes.length]! * Math.sin(Math.PI * (said % 1)) ** 1.5;
  };
  /** Clocks a test begins at: what is heard hangs on the time, so each is another part of it. */
  const CLOCKS = Array.from({ length: 24 }, (_, i) => Date.UTC(2026, 0, 1) + i * 677);
  /** What the microphone has, which a test changes as it goes. */
  const heard = (): { level: () => number } => ({ level: () => 0 });

  type Rig = ReturnType<typeof rig>;
  const ends: [string, (r: Rig) => void][] = [
    ["ends by itself", (r) => r.engine().onend?.()],
    ["says it heard no speech", (r) => (r.engine().onerror?.({ error: "no-speech" }), r.engine().onend?.())],
    ["is finished", (r) => (r.recognizer.finish(), r.engine().onend?.())],
    ["never ends, and is given up on", (r) => (r.recognizer.finish(), r.recognizer.cancel())],
  ];
  it.each(ends)("is not had again on this page once it twice may have cost the owner words: a voice, no word, and the recognizer %s", async (_, end) => {
    vi.useFakeTimers();
    const mic = heard();
    const open = vi.fn(async () => meter(() => mic.level()));
    const r = rig(open);
    const listening = async (): Promise<void> => {
      await r.listen();
      r.engine().onaudiostart?.();
      await lasts(6_000);
      mic.level = voice;
      await lasts(4_000);
      mic.level = () => 0;
      end(r);
      r.recognizer.cancel();
    };
    await listening();
    expect(r.beside.costly).toBeUndefined();
    await listening();
    expect(r.beside.costly).toBe(true);
    // From then on it listens alone.
    await listening();
    expect(open).toHaveBeenCalledTimes(2);
    expect(r.recognizer.level()).toBeUndefined();
  });

  it("is closed there and then once it is known for costly, and the recognizer waits on alone", async () => {
    vi.useFakeTimers();
    const from = Date.now();
    const only = meter(() => (Date.now() - from > 6_000 ? voice() : 0));
    const r = rig(async () => only);
    await r.listen();
    r.engine().onaudiostart?.();
    await lasts(12_000);
    r.engine().onend?.();
    expect(only.close).not.toHaveBeenCalled();
    await lasts(9_000);
    r.engine().onend?.();
    expect(only.close).toHaveBeenCalledOnce();
    expect(Engine.made).toHaveLength(3);
    r.recognizer.cancel();
  });

  it.each<[string, () => number]>([
    ["a quiet room", () => 0.002],
    ["a loud fan", () => at(-25 + 1.5 * Math.sin(Date.now() / 90))],
    ["steady music", () => at(-30 + 4 * Math.sin(Date.now() / 160))],
    ["a knock now and then", () => (Date.now() % 15_000 < 150 ? 0.1 : 0.001)],
  ])("is kept through %s with nobody speaking, however many listenings it lasts", async (_, level) => {
    vi.useFakeTimers();
    const worst: number[] = [];
    for (const clock of CLOCKS) {
      vi.setSystemTime(clock);
      const r = rig(async () => meter(level));
      for (let i = 0; i < 12; i++) {
        await r.listen();
        r.engine().onaudiostart?.();
        for (let ended = 0; ended < 3; ended++) {
          await lasts(9_000);
          r.engine().onend?.();
        }
        r.recognizer.cancel();
      }
      worst.push(r.beside.costly ? 2 : (r.beside.wordless ?? 0));
    }
    expect(worst).toEqual(CLOCKS.map(() => 0));
  });

  it("is kept through two minutes of coughs, each as long as a word", async () => {
    vi.useFakeTimers();
    for (const clock of CLOCKS) {
      vi.setSystemTime(clock);
      const r = rig(async () => meter(() => (Date.now() % 15_000 < 300 ? 0.1 : 0.001)));
      await r.listen();
      r.engine().onaudiostart?.();
      for (let ended = 0; ended < 13; ended++) {
        await lasts(9_000);
        r.engine().onend?.();
      }
      r.recognizer.cancel();
      expect(r.beside.costly).toBeUndefined();
    }
  });

  it("is kept through a loud fan though each time it says nothing for its first half second", async () => {
    vi.useFakeTimers();
    const r = rig(async () => {
      const opened = Date.now();
      return { ...meter(), level: () => (Date.now() - opened <= 10 * VOICE_BARS.stepMs ? undefined : at(-30 + 1.5 * Math.sin(Date.now() / 90))) };
    });
    for (let i = 0; i < 6; i++) {
      await r.listen();
      r.engine().onaudiostart?.();
      await lasts(9_000);
      r.engine().onend?.();
      r.recognizer.cancel();
    }
    expect(r.beside.costly).toBeUndefined();
  });

  describe("short words, each too few to tell a voice by", () => {
    /** Which listening lets the stream go, each with a second's speech, `heardIn` saying in which a word comes. */
    const letGoIn = async (clock: number, heardIn: (nth: number) => boolean): Promise<number> => {
      vi.useFakeTimers();
      vi.setSystemTime(clock);
      const mic = heard();
      const r = rig(async () => meter(() => mic.level()));
      for (let nth = 1; nth <= 20; nth++) {
        await r.listen();
        r.engine().onaudiostart?.();
        mic.level = () => 0.002;
        await lasts(6_000);
        mic.level = voice;
        await lasts(1_000);
        if (heardIn(nth)) r.engine().onresult?.({ results: [[{ transcript: "stop" }]] });
        r.engine().onend?.();
        r.recognizer.cancel();
        if (r.beside.costly) return nth;
      }
      return Infinity;
    };

    it("add up from one listening to the next, until it is known for costly", async () => {
      for (const clock of CLOCKS) {
        const nth = await letGoIn(clock, () => false);
        expect(nth).toBeGreaterThan(2);
        expect(nth).toBeLessThan(12);
      }
    });

    it.each([
      [500, 20_000],
      [500, 30_000],
      [1_000, 30_000],
    ])("add up, %i ms said at a time with %i ms of quiet between", async (said, quiet) => {
      vi.useFakeTimers();
      for (const clock of CLOCKS) {
        vi.setSystemTime(clock);
        const mic = heard();
        const r = rig(async () => meter(() => mic.level()));
        await r.listen();
        r.engine().onaudiostart?.();
        let times = 0;
        while (!r.beside.costly && times < 40) {
          mic.level = () => 0.002;
          await lasts(quiet);
          mic.level = voice;
          await lasts(said);
          r.engine().onend?.();
          times += 1;
        }
        r.recognizer.cancel();
        expect(times).toBeLessThan(25);
      }
    });

    it("count for nothing once a word comes", async () => {
      for (const clock of CLOCKS) expect(await letGoIn(clock, (nth) => nth % 3 === 0)).toBe(Infinity);
    });
  });

  it.each<[string, (r: Rig) => void]>([
    ["words came", (r) => r.engine().onresult?.({ results: [[{ transcript: "water the plants" }]] })],
    ["the line failed", (r) => r.engine().onerror?.({ error: "network" })],
  ])("is not to blame when %s", async (_, happens) => {
    vi.useFakeTimers();
    const r = rig(async () => meter(voice));
    for (let i = 0; i < 4; i++) {
      await r.listen();
      r.engine().onaudiostart?.();
      await lasts(8_000);
      happens(r);
      await lasts(4_000);
      r.engine().onend?.();
      r.recognizer.cancel();
    }
    expect(r.beside.costly).toBeUndefined();
  });

  it("is to blame at once for a recognizer that says there is no microphone, where it was opened", async () => {
    const r = rig(async () => meter());
    const refused = async (): Promise<void> => {
      await r.listen();
      r.engine().onerror?.({ error: "audio-capture" });
      r.engine().onend?.();
    };
    // Before it is opened there is none for it to have taken.
    await refused();
    expect(r.beside.costly).toBeUndefined();
    await r.listen();
    r.engine().onaudiostart?.();
    await settle();
    r.engine().onerror?.({ error: "audio-capture" });
    r.engine().onend?.();
    expect(r.beside.costly).toBe(true);
    expect(r.failures).toEqual(["No microphone", "No microphone"]);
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
