import { SPEECH_AUDIO_BYTES } from "@kos/harness";
import { describe, expect, it } from "vitest";

import { HEAR_RATE, readRecording, VoiceDesk } from "./voice.js";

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

    const logged: string[] = [];
    const failing = new VoiceDesk({ halted: () => false, ready: () => true, hear: async () => Promise.reject(new Error("404 no such model: wisper")) }, (line) => void logged.push(line));
    expect(await failing.heard("d1", { call: 4, audio, type: "audio/webm" })).toEqual({ call: 4, error: "KOS could not transcribe that." });
    // Why is in the host's log, to set it right from.
    expect(logged).toEqual(["voice.transcribe failed: 404 no such model: wisper"]);
    expect(await failing.heard("d1", { audio, type: "audio/webm" })).toBeUndefined();
  });

  it("is heard for the chat the device shows", async () => {
    const chats: (string | undefined)[] = [];
    const desk = new VoiceDesk({
      halted: () => false,
      ready: () => true,
      hear: async (_audio, _signal, chat) => {
        chats.push(chat);
        return "hello";
      },
    });
    await desk.heard("d1", { call: 1, audio, type: "audio/webm" }, "chrome:owner");
    await desk.heard("d1", { call: 2, audio, type: "audio/webm" });
    expect(chats).toEqual(["chrome:owner", undefined]);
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

  it("stops asking the provider when the kill switch is thrown meanwhile, and gives no words", async () => {
    let halted = false;
    let signal: AbortSignal | undefined;
    const desk = new VoiceDesk({
      halted: () => halted,
      ready: () => true,
      hear: (_audio, given) => {
        signal = given;
        return new Promise((_done, failed) => given.addEventListener("abort", () => failed(new Error("aborted"))));
      },
    });
    const asked = desk.heard("d1", { call: 1, audio, type: "audio/webm" });
    halted = true;
    expect(await asked).toEqual({ call: 1, error: "KOS is halted by the kill switch." });
    expect(signal?.aborted).toBe(true);
    // Words that came back as it was thrown are not given either.
    halted = false;
    const late = new VoiceDesk({
      halted: () => halted,
      ready: () => true,
      hear: async () => {
        halted = true;
        return "open the report";
      },
    });
    expect(await late.heard("d1", { call: 2, audio, type: "audio/webm" })).toEqual({ call: 2, error: "KOS is halted by the kill switch." });
  });

  it("hears only so many in a stretch, from all its devices, and again once the stretch has passed", async () => {
    let now = 0;
    let asked = 0;
    const desk = new VoiceDesk({ halted: () => false, ready: () => true, hear: async () => String((asked += 1)) }, undefined, () => now);
    for (let i = 0; i < HEAR_RATE.count; i++) expect(await desk.heard(`d${i % 2}`, { call: i, audio, type: "audio/webm" })).toHaveProperty("text");
    expect(await desk.heard("d1", { call: 99, audio, type: "audio/webm" })).toEqual({ call: 99, error: "Too many recordings. Try again in a few minutes." });
    expect(asked).toBe(HEAR_RATE.count);
    now = HEAR_RATE.withinMs;
    expect(await desk.heard("d1", { call: 100, audio, type: "audio/webm" })).toHaveProperty("text");
  });

  it("hears nothing, and throws nothing, while the host is still starting", async () => {
    const starting = (): never => {
      throw new Error("KOS is starting");
    };
    const desk = new VoiceDesk({ halted: starting, ready: starting, hear: async () => "x" });
    expect(desk.ready()).toBe(false);
    expect(await desk.heard("d1", { call: 1, audio, type: "audio/webm" })).toEqual({ call: 1, error: "KOS has no speech to text set up." });
  });
});
