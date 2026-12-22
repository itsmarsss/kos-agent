import { SPEECH_AUDIO_BYTES, type SpeechAudio } from "@kos/harness";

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
  ready(): boolean;
  hear(audio: SpeechAudio, signal: AbortSignal): Promise<string>;
}

/** How long a provider has to answer, under the 30 s a panel waits: a device is not left busy behind a call that hangs. */
export const HEAR_MS = 25_000;

const REFUSED = {
  off: "KOS has no speech to text set up.",
  bad: "That was not a recording.",
  tooLong: "That recording is too long.",
  busy: "Still transcribing the last one.",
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

  constructor(private readonly voice: PanelVoice | undefined) {}

  ready(): boolean {
    return this.voice?.ready() === true;
  }

  /** The answer to one `voice.transcribe`; nothing for one that names no call to answer. */
  async heard(device: string, data: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    const call = data["call"];
    if (typeof call !== "number" || !Number.isInteger(call)) return undefined;
    if (!this.voice || !this.ready()) return { call, error: REFUSED.off };
    const audio = readRecording(data);
    if ("refused" in audio) return { call, error: audio.refused };
    if (this.hearing.has(device)) return { call, error: REFUSED.busy };
    this.hearing.add(device);
    try {
      return { call, text: await this.voice.hear(audio, AbortSignal.timeout(HEAR_MS)) };
    } catch {
      // The provider's own words may name a key or an address: the host's log has them, the device does not.
      return { call, error: REFUSED.failed };
    } finally {
      this.hearing.delete(device);
    }
  }
}
