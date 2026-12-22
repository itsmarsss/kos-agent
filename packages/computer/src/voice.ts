import { SPEECH_AUDIO_BYTES, type SpeechAudio } from "@kos/harness";

import { loggable } from "./hub.js";

/**
 * The owner's speech from a device that cannot turn it to words itself:
 * KOS for Chrome, which records in the side panel and has no recognizer of
 * its own that keeps the audio from a third party. The device asks whether
 * KOS can transcribe (`voice.ask`, answered `chat.voice`), and sends one
 * recording at a time (`voice.transcribe`, answered `chat.heard`). The words
 * go back to the device, which sends them as the owner's message as it would
 * typed ones; the audio is given to the owner's transcribe route and kept
 * nowhere. KOS for Mac and KOS for iPhone recognise speech on the device and
 * never send audio.
 */

/** What KOS says back to a device about voice. */
export type VoiceMethod = "chat.voice" | "chat.heard";

/** What the host gives a panel to hear with: whether a route is set and ready, and the route itself. */
export interface PanelVoice {
  /** The kill switch is on: nothing is heard, and no provider is asked. */
  halted(): boolean;
  ready(): boolean;
  /** `chat` is the chat the device shows, which the recording is for: what the transcription used is counted there. */
  hear(audio: SpeechAudio, signal: AbortSignal, chat?: string): Promise<string>;
}

/** How long a provider has to answer, under the 30 s a panel waits to hear back: a device is not left busy behind a call that hangs. */
export const PROVIDER_MS = 25_000;
/** How many recordings are heard in a stretch of time, from all of a panel's devices: an owner talking is far under it, a device calling back to back is not. */
export const HEAR_RATE = { count: 30, withinMs: 10 * 60_000 } as const;
/** How often a transcription in flight looks at the kill switch. */
const HALT_CHECK_MS = 250;

const REFUSED = {
  halted: "KOS is halted by the kill switch.",
  off: "KOS has no speech to text set up.",
  bad: "That was not a recording.",
  tooLong: "That recording is too long.",
  busy: "Still transcribing the last one.",
  tooMany: "Too many recordings. Try again in a few minutes.",
  failed: "KOS could not transcribe that.",
} as const;

/** A recording as a device sent it: base64 with its media type, within the size taken. */
export function readRecording(data: Record<string, unknown>): SpeechAudio | { refused: string } {
  const { audio, type } = data;
  if (typeof audio !== "string" || !audio || typeof type !== "string" || !/^audio\/[a-z0-9.+-]+(;[ a-z0-9=.+-]*)?$/i.test(type)) return { refused: REFUSED.bad };
  if (Math.floor((audio.length * 3) / 4) > SPEECH_AUDIO_BYTES) return { refused: REFUSED.tooLong };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) return { refused: REFUSED.bad };
  const bytes = Buffer.from(audio, "base64");
  return bytes.byteLength ? { bytes, type: type.split(";")[0]!.trim().toLowerCase() } : { refused: REFUSED.bad };
}

/** Each device's recordings, one at a time, answered by call number with the words or why there are none. */
export class VoiceDesk {
  private readonly hearing = new Set<string>();
  /** When each recording lately given to the provider was. */
  private readonly lately: number[] = [];

  /** `log` takes why a provider failed, which the device is never told. */
  constructor(
    private readonly voice: PanelVoice | undefined,
    private readonly log: (line: string) => void = () => undefined,
    private readonly now: () => number = Date.now,
  ) {}

  /** Whether a recording sent now would be heard: a route is set and ready, and KOS is not halted. A host still starting hears nothing yet. */
  ready(): boolean {
    try {
      return this.voice !== undefined && !this.voice.halted() && this.voice.ready();
    } catch {
      return false;
    }
  }

  /** The answer to one `voice.transcribe`, for the chat the device shows; nothing for one that names no call to answer. */
  async heard(device: string, data: Record<string, unknown>, chat?: string): Promise<Record<string, unknown> | undefined> {
    const call = data["call"];
    if (typeof call !== "number" || !Number.isInteger(call)) return undefined;
    const voice = this.voice;
    if (!voice || !this.ready()) return { call, error: this.halted() ? REFUSED.halted : REFUSED.off };
    const audio = readRecording(data);
    if ("refused" in audio) return { call, error: audio.refused };
    if (this.hearing.has(device)) return { call, error: REFUSED.busy };
    if (!this.within()) return { call, error: REFUSED.tooMany };
    this.hearing.add(device);
    // The kill switch, thrown while the provider is asked, ends the asking: the words are not waited for, nor given.
    const halt = new AbortController();
    const watch = setInterval(() => this.halted() && halt.abort(), HALT_CHECK_MS);
    try {
      const text = await voice.hear(audio, AbortSignal.any([halt.signal, AbortSignal.timeout(PROVIDER_MS)]), chat);
      return this.halted() ? { call, error: REFUSED.halted } : { call, text };
    } catch (err) {
      if (this.halted()) return { call, error: REFUSED.halted };
      // The provider's own words may name an address or a model: the host's log has them, the device does not.
      this.log(`voice.transcribe failed: ${loggable(err instanceof Error ? err.message : String(err))}`);
      return { call, error: REFUSED.failed };
    } finally {
      clearInterval(watch);
      this.hearing.delete(device);
    }
  }

  private halted(): boolean {
    try {
      return this.voice?.halted() === true;
    } catch {
      return false;
    }
  }

  /** Whether one more recording is within the rate, counting it when it is. */
  private within(): boolean {
    const now = this.now();
    while (this.lately.length && now - this.lately[0]! >= HEAR_RATE.withinMs) this.lately.shift();
    if (this.lately.length >= HEAR_RATE.count) return false;
    this.lately.push(now);
    return true;
  }
}
