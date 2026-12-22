/**
 * Speech to text, as a route the owner sets: a provider and one of its
 * models. There is no default. Unset, KOS transcribes nothing, and a
 * device that would have sent it audio keeps its microphone to itself.
 *
 * It is a route of its own rather than a task class: it takes audio and
 * answers words, where every task class takes a conversation, and only a
 * provider that says it can transcribe may be named.
 */

export const TRANSCRIBE_KEY = "models.transcribe";

export interface TranscribeRoute {
  provider: string;
  model: string;
}

/** What was recorded, as it left the device. */
export interface SpeechAudio {
  bytes: Uint8Array;
  /** Its media type, `audio/webm` say. */
  type: string;
}

/** What a provider heard, and what it says that used: tokens, or the seconds of audio where it bills by those. */
export interface Transcript {
  text: string;
  usage?: { inputTokens: number; outputTokens: number } | { audioSeconds: number };
}

/** The longest recording taken: about a quarter of an hour of speech as a browser records it, far past the two minutes a device records. */
export const SPEECH_AUDIO_BYTES = 4 * 1024 * 1024;

/** A route as the owner writes one: `provider:model`, the provider a name the router knows. */
export function transcribeRouteOf(text: string): TranscribeRoute | undefined {
  const cut = text.indexOf(":");
  if (cut < 1) return undefined;
  const provider = text.slice(0, cut).trim();
  const model = text.slice(cut + 1).trim();
  return provider && model && !/\s/.test(provider) ? { provider, model } : undefined;
}

/** The route KOS_TRANSCRIBE_MODEL names, when it names one. */
export function environmentTranscribeRoute(env: NodeJS.ProcessEnv = process.env): TranscribeRoute | undefined {
  return transcribeRouteOf(env["KOS_TRANSCRIBE_MODEL"] ?? "");
}

/** What settings keep once the owner turned speech to text off: it stays off, whatever the environment names. */
export const TRANSCRIBE_OFF = { off: true } as const;

/** Where the route in force comes from: the owner's setting, or the host's environment. */
export type TranscribeSource = "settings" | "environment";

/**
 * The route in force and where it is from: the owner's setting first, an
 * explicit off of theirs next, and KOS_TRANSCRIBE_MODEL only when they have
 * said nothing either way.
 */
export function readTranscribeRoute(raw: unknown, env: NodeJS.ProcessEnv = process.env): { route: TranscribeRoute; from: TranscribeSource } | undefined {
  const kept = typeof raw === "object" && raw !== null ? (raw as { provider?: unknown; model?: unknown; off?: unknown }) : {};
  if (kept.off === true) return undefined;
  if (typeof kept.provider === "string" && typeof kept.model === "string") {
    const route = transcribeRouteOf(`${kept.provider}:${kept.model}`);
    return route && { route, from: "settings" };
  }
  const route = environmentTranscribeRoute(env);
  return route && { route, from: "environment" };
}

