import { describe, expect, it } from "vitest";

import { KosRecognizer, voiceSource, type Recorded } from "./recognizers.js";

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
