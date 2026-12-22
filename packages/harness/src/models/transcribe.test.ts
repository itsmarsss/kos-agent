import { describe, expect, it } from "vitest";

import { SecretsRegistry } from "../secrets/secrets.js";
import type { Provider } from "./provider.js";
import { ModelRouter, type RoutingTable } from "./router.js";
import { parseTranscribeRoute, transcribeRouteOf, type SpeechAudio } from "./transcribe.js";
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
      return "open the report";
    },
  };
}

describe("the transcribe route", () => {
  it("reads provider:model, from settings first and the environment otherwise", () => {
    expect(transcribeRouteOf("openai:gpt-4o-transcribe")).toEqual({ provider: "openai", model: "gpt-4o-transcribe" });
    // A model id may hold a colon of its own.
    expect(transcribeRouteOf("custom:whisper:large")).toEqual({ provider: "custom", model: "whisper:large" });
    for (const bad of ["", "whisper", ":whisper", "openai:", "my provider:whisper"]) expect(transcribeRouteOf(bad)).toBeUndefined();
    expect(parseTranscribeRoute({ provider: "custom", model: "whisper" }, { KOS_TRANSCRIBE_MODEL: "openai:x" })).toEqual({ provider: "custom", model: "whisper" });
    expect(parseTranscribeRoute({}, { KOS_TRANSCRIBE_MODEL: "openai:x" })).toEqual({ provider: "openai", model: "x" });
    // Nothing set anywhere is no route: there is no default to fall to.
    expect(parseTranscribeRoute(undefined, {})).toBeUndefined();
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
