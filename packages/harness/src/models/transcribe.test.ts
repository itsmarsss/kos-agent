import { describe, expect, it } from "vitest";

import { SecretsRegistry } from "../secrets/secrets.js";
import type { Provider } from "./provider.js";
import { ModelRouter, type RoutingTable } from "./router.js";
import { readTranscribeRoute, transcribeRouteOf, TRANSCRIBE_OFF, type SpeechAudio } from "./transcribe.js";
import type { ModelResponse } from "./types.js";

const answer: ModelResponse = { content: [], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "m" };
const routing: RoutingTable = { reasoning: { provider: "talks", spec: { model: "m" } }, cheap: { provider: "talks", spec: { model: "m" } } };
const audio: SpeechAudio = { bytes: new Uint8Array([1, 2, 3]), type: "audio/webm" };

/** A provider that only talks, and one that also hears, remembering what it was asked with. */
const talks: Provider = { name: "talks", keyName: "talks", generate: async () => answer };
function hears(heard: { model: string; apiKey: string; bytes: number }[]): Provider {
  return {
    name: "hears",
    keyName: "hears",
    generate: async () => answer,
    transcribe: async (given, model, apiKey) => {
      heard.push({ model, apiKey, bytes: given.bytes.byteLength });
      return { text: "open the report", usage: { inputTokens: 40, outputTokens: 4 } };
    },
  };
}

describe("the transcribe route", () => {
  it("reads provider:model, from settings first, and from the environment only when the owner said nothing", () => {
    expect(transcribeRouteOf("openai:gpt-4o-transcribe")).toEqual({ provider: "openai", model: "gpt-4o-transcribe" });
    // A model id may hold a colon of its own.
    expect(transcribeRouteOf("custom:whisper:large")).toEqual({ provider: "custom", model: "whisper:large" });
    for (const bad of ["", "whisper", ":whisper", "openai:", "my provider:whisper"]) expect(transcribeRouteOf(bad)).toBeUndefined();
    const env = { KOS_TRANSCRIBE_MODEL: "openai:x" };
    expect(readTranscribeRoute({ provider: "custom", model: "whisper" }, env)).toEqual({ route: { provider: "custom", model: "whisper" }, from: "settings" });
    expect(readTranscribeRoute(undefined, env)).toEqual({ route: { provider: "openai", model: "x" }, from: "environment" });
    // Turned off by the owner, it is off: the environment's route does not come back.
    expect(readTranscribeRoute(TRANSCRIBE_OFF, env)).toBeUndefined();
    // Nothing set anywhere is no route: there is no default to fall to.
    expect(readTranscribeRoute(undefined, {})).toBeUndefined();
  });

  it("counts what a transcription used, as the transcribe route's", async () => {
    const router = new ModelRouter([talks, hears([])], routing, new SecretsRegistry({ talks: "sk-t", hears: "sk-h" }));
    const used: unknown[] = [];
    router.onUsage = (event) => void used.push(event);
    await router.transcribe({ provider: "hears", model: "whisper" }, audio);
    expect(used).toEqual([{ task: "transcribe", provider: "hears", model: "whisper", inputTokens: 40, outputTokens: 4 }]);
    // A provider that bills by the second says the seconds, and no tokens are made up for them.
    const timed: Provider = { name: "timed", keyName: "timed", generate: async () => answer, transcribe: async () => ({ text: "hello", usage: { audioSeconds: 7.5 } }) };
    const other = new ModelRouter([talks, timed], routing, new SecretsRegistry({ talks: "sk-t", timed: "sk-d" }));
    other.onUsage = (event) => void used.push(event);
    await other.transcribe({ provider: "timed", model: "whisper-1" }, audio);
    expect(used[1]).toEqual({ task: "transcribe", provider: "timed", model: "whisper-1", inputTokens: 0, outputTokens: 0, audioSeconds: 7.5 });
  });

  it("asks the named provider with its own key, and no other", async () => {
    const heard: { model: string; apiKey: string; bytes: number }[] = [];
    const router = new ModelRouter([talks, hears(heard)], routing, new SecretsRegistry({ talks: "sk-t", hears: "sk-h" }));
    expect(router.canTranscribe({ provider: "hears", model: "whisper" })).toBe(true);
    expect(await router.transcribe({ provider: "hears", model: "whisper" }, audio)).toBe("open the report");
    expect(heard).toEqual([{ model: "whisper", apiKey: "sk-h", bytes: 3 }]);
  });

  it("is not ready on a provider that cannot hear, is not there, or has no key", async () => {
    const router = new ModelRouter([talks, hears([])], routing, new SecretsRegistry({ talks: "sk-t" }));
    expect(router.canTranscribe({ provider: "talks", model: "m" })).toBe(false);
    expect(router.canTranscribe({ provider: "gone", model: "m" })).toBe(false);
    expect(router.canTranscribe({ provider: "hears", model: "whisper" })).toBe(false);
    await expect(router.transcribe({ provider: "talks", model: "m" }, audio)).rejects.toThrow(/transcribes/);
  });
});
