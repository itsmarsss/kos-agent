import OpenAI, { toFile } from "openai";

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

/** The longest recording taken: a few minutes of speech as a browser records it. */
export const SPEECH_AUDIO_BYTES = 4 * 1024 * 1024;

/** A route as the owner writes one: `provider:model`, the provider a name the router knows (`openai`, `custom`). */
export function transcribeRouteOf(text: string): TranscribeRoute | undefined {
  const cut = text.indexOf(":");
  if (cut < 1) return undefined;
  const provider = text.slice(0, cut).trim();
  const model = text.slice(cut + 1).trim();
  return provider && model && !/\s/.test(provider) ? { provider, model } : undefined;
}

/** The route from settings, or from KOS_TRANSCRIBE_MODEL when settings name none. */
export function parseTranscribeRoute(raw: unknown, env: NodeJS.ProcessEnv = process.env): TranscribeRoute | undefined {
  const kept = typeof raw === "object" && raw !== null ? (raw as { provider?: unknown; model?: unknown }) : {};
  if (typeof kept.provider === "string" && typeof kept.model === "string") return transcribeRouteOf(`${kept.provider}:${kept.model}`);
  return transcribeRouteOf(env["KOS_TRANSCRIBE_MODEL"] ?? "");
}

/** A file name the endpoint can tell the format by. */
function nameOf(type: string): string {
  const kind = /^audio\/([a-z0-9]+)/i.exec(type)?.[1]?.toLowerCase() ?? "webm";
  return `speech.${kind === "mpeg" ? "mp3" : kind === "x-m4a" ? "m4a" : kind}`;
}

/** The transcription call every OpenAI-shaped endpoint takes: the audio as a file, a model, words back. */
export async function transcribeWith(client: OpenAI, audio: SpeechAudio, model: string, signal?: AbortSignal): Promise<string> {
  const file = await toFile(audio.bytes, nameOf(audio.type), { type: audio.type });
  const heard = await client.audio.transcriptions.create({ file, model }, ...(signal ? [{ signal }] : []));
  return heard.text.trim();
}
