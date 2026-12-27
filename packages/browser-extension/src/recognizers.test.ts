import { describe, expect, it, vi } from "vitest";

import { KosRecognizer, micRecording, voiceSource, type Recorded } from "./recognizers.js";

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("what listens in the side panel", () => {
  it("is Chrome's recognizer only when the owner turned it on, else their KOS's route, else nothing", () => {
    expect(voiceSource({ chromeSpeech: true, chromeHas: true, kosRoute: true, recorder: true })).toBe("chrome");
    expect(voiceSource({ chromeSpeech: false, chromeHas: true, kosRoute: true, recorder: true })).toBe("kos");
    expect(voiceSource({ chromeSpeech: true, chromeHas: false, kosRoute: true, recorder: true })).toBe("kos");
    // Chrome's by default only with no route, and then it asks before it hears.
    expect(voiceSource({ chromeSpeech: false, chromeHas: true, kosRoute: false, recorder: true })).toBe("chrome");
    expect(voiceSource({ chromeSpeech: false, chromeHas: false, kosRoute: true, recorder: false })).toBeUndefined();
  });

  it("sends a recording to KOS once, when finished, and takes no transcript for one dropped", async () => {
    const audio: Recorded = { audio: "AAAA", type: "audio/webm" };
    let answer: (words: string) => void = () => undefined;
    const asked: Recorded[] = [];
    let dropped = 0;
    const recognizer = new KosRecognizer(
      async () => ({ stop: async () => audio, drop: () => void (dropped += 1) }),
      (given) => {
        asked.push(given);
        return new Promise((done) => (answer = done));
      },
      async () => "allowed",
    );
    const heard: [string, boolean][] = [];
    await recognizer.start((words, final) => void heard.push([words, final]), () => undefined);
    expect(asked).toEqual([]);
    recognizer.finish();
    await settle();
    expect(asked).toEqual([audio]);
    answer("book the earlier train");
    await settle();
    expect(heard).toEqual([["book the earlier train", true]]);

    await recognizer.start((words, final) => void heard.push([words, final]), () => undefined);
    recognizer.cancel();
    expect(dropped).toBe(1);
    recognizer.finish();
    await settle();
    expect(asked).toHaveLength(1);

    // Let go of, it comes to whoever began it, whatever is recorded or cancelled since.
    await recognizer.start((words, final) => void heard.push([`first: ${words}`, final]), () => undefined);
    recognizer.finish();
    await settle();
    const first = answer;
    recognizer.letGo();
    await recognizer.start((words, final) => void heard.push([`second: ${words}`, final]), () => undefined);
    recognizer.cancel();
    first("water the plants");
    await settle();
    expect(heard.at(-1)).toEqual(["first: water the plants", true]);
    // Not let go of, a cancel is the end of it.
    await recognizer.start((words, final) => void heard.push([words, final]), () => undefined);
    recognizer.finish();
    await settle();
    recognizer.cancel();
    answer("never mind");
    await settle();
    expect(heard).toHaveLength(2);

    // Nothing recorded is nothing said, and KOS is not asked; a refusal is said in KOS's words.
    const failures: string[] = [];
    const empty = new KosRecognizer(async () => ({ stop: async () => undefined, drop: () => undefined }), async () => "never", async () => "allowed");
    await empty.start((words, final) => void heard.push([words, final]), () => undefined);
    empty.finish();
    await settle();
    expect(heard.at(-1)).toEqual(["", true]);
    const refused = new KosRecognizer(async () => ({ stop: async () => audio, drop: () => undefined }), async () => Promise.reject(new Error("KOS has no speech to text set up.")), async () => "allowed");
    await refused.start(() => undefined, (why) => void failures.push(why));
    refused.finish();
    await settle();
    expect(failures).toEqual(["KOS has no speech to text set up."]);
  });
});

describe("the microphone's recording", () => {
  /** A recorder and a sound context played here: the microphone may go before it is asked to stop. */
  async function recording() {
    let closed = 0;
    class Recorder {
      static now: Recorder;
      state = "recording";
      mimeType = "audio/webm";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor() {
        Recorder.now = this;
      }
      start(): void {}
      stop(): void {
        if (this.state === "inactive") throw new DOMException("over", "InvalidStateError");
        this.ends();
      }
      ends(): void {
        this.state = "inactive";
        queueMicrotask(() => (this.ondataavailable?.({ data: new Blob(["x".repeat(2_000)]) }), this.onstop?.()));
      }
    }
    vi.stubGlobal("MediaRecorder", Recorder);
    vi.stubGlobal("AudioContext", class {
      state = "running";
      createAnalyser = () => ({ getFloatTimeDomainData: () => undefined });
      createMediaStreamSource = () => ({ connect: () => undefined });
      resume = async () => undefined;
      close = async () => void (closed += 1);
    });
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } });
    const made = await micRecording();
    vi.unstubAllGlobals();
    return { made, recorder: Recorder.now, closed: () => closed };
  }

  it("lets its meter go when the microphone is taken away, and still has what was said", async () => {
    const { made, recorder, closed } = await recording();
    recorder.ends();
    await settle();
    expect(closed()).toBe(1);
    expect((await made.stop())?.type).toBe("audio/webm");
  });

  it("is stopped, or dropped, once", async () => {
    const stopped = await recording();
    expect((await stopped.made.stop())?.audio).toHaveLength(2_668);
    expect(stopped.closed()).toBe(1);
    const dropped = await recording();
    dropped.made.drop();
    await settle();
    expect(dropped.closed()).toBe(1);
  });
});
