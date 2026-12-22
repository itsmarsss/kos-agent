import { SPEECH_AUDIO_BYTES } from "@kos/harness";
import { describe, expect, it } from "vitest";

import { readRecording, VoiceDesk } from "./voice.js";

const audio = Buffer.from([1, 2, 3, 4]).toString("base64");

describe("a device's recording", () => {
  it("is read as audio of a named type, within the size taken", () => {
    expect(readRecording({ audio, type: "audio/webm;codecs=opus" })).toEqual({ bytes: Buffer.from([1, 2, 3, 4]), type: "audio/webm" });
    for (const bad of [{ audio, type: "text/html" }, { audio: "", type: "audio/webm" }, { audio: "not base64!", type: "audio/webm" }, { audio: 4, type: "audio/webm" }, { audio }]) {
      expect(readRecording(bad)).toHaveProperty("refused");
    }
    const long = "A".repeat(Math.ceil((SPEECH_AUDIO_BYTES + 3) / 3) * 4);
    expect(readRecording({ audio: long, type: "audio/webm" })).toEqual({ refused: "That recording is too long." });
  });

  it("is heard one at a time for a device, and a failure says nothing of the provider", async () => {
    let release = (_words: string): void => undefined;
    const desk = new VoiceDesk({ halted: () => false, ready: () => true, hear: () => new Promise((done) => (release = done)) });
    const first = desk.heard("d1", { call: 1, audio, type: "audio/webm" });
    expect(await desk.heard("d1", { call: 2, audio, type: "audio/webm" })).toEqual({ call: 2, error: "Still transcribing the last one." });
    release("hello");
    expect(await first).toEqual({ call: 1, text: "hello" });
    // Done with, the next is taken.
    const next = desk.heard("d1", { call: 3, audio, type: "audio/webm" });
    release("again");
    expect(await next).toEqual({ call: 3, text: "again" });

    const failing = new VoiceDesk({ halted: () => false, ready: () => true, hear: async () => Promise.reject(new Error("401 from https://api.example with key sk-123")) });
    expect(await failing.heard("d1", { call: 4, audio, type: "audio/webm" })).toEqual({ call: 4, error: "KOS could not transcribe that." });
    expect(await failing.heard("d1", { audio, type: "audio/webm" })).toBeUndefined();
  });

  it("is refused while no route is ready", async () => {
    expect(await new VoiceDesk(undefined).heard("d1", { call: 1, audio, type: "audio/webm" })).toEqual({ call: 1, error: "KOS has no speech to text set up." });
    expect(new VoiceDesk({ halted: () => false, ready: () => false, hear: async () => "x" }).ready()).toBe(false);
  });

  it("is refused under the kill switch, before any provider is asked", async () => {
    let halted = true;
    let asked = 0;
    const desk = new VoiceDesk({
      halted: () => halted,
      ready: () => true,
      hear: async () => {
        asked += 1;
        return "open the report";
      },
    });
    expect(desk.ready()).toBe(false);
    expect(await desk.heard("d1", { call: 1, audio, type: "audio/webm" })).toEqual({ call: 1, error: "KOS is halted by the kill switch." });
    expect(asked).toBe(0);
    // Let run again, it hears.
    halted = false;
    expect(desk.ready()).toBe(true);
    expect(await desk.heard("d1", { call: 2, audio, type: "audio/webm" })).toEqual({ call: 2, text: "open the report" });
    expect(asked).toBe(1);
  });
});
