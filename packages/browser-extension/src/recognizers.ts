/**
 * What listens for the side panel's microphone button (kit's voice.ts), and which
 * of the two the owner gets.
 *
 * Chrome's own recognizer (kit's speech.ts) comes first only where the owner
 * turned it on. Otherwise a recording goes to the owner's own KOS, when KOS
 * has a speech to text route set (Settings, Models), and to nowhere else.
 * With no route it is Chrome's again, which hears nothing that would go to
 * Google until the owner allows it, in the box or in Settings.
 */

import { micAccess, micMeter, type Recognizer, type SpeechAccess } from "@kos/kit";

export type VoiceSource = "chrome" | "kos";

/** Which recognizer the panel uses: Chrome's by the owner's setting, else their KOS's route, else Chrome's, which asks first. */
export function voiceSource(has: { chromeSpeech: boolean; chromeHas: boolean; kosRoute: boolean; recorder: boolean }): VoiceSource | undefined {
  if (has.chromeSpeech && has.chromeHas) return "chrome";
  if (has.kosRoute && has.recorder) return "kos";
  return has.chromeHas ? "chrome" : undefined;
}

/** What was recorded, ready for the device line. */
export interface Recorded {
  /** Base64. */
  audio: string;
  /** Its media type. */
  type: string;
}

/** A recording under way. */
export interface Recording {
  /** How loud it is now (Recognizer's `level`). */
  level?(): number | undefined;
  /** End it: what was recorded, or nothing when there is none worth sending. */
  stop(): Promise<Recorded | undefined>;
  /** End it and keep nothing. */
  drop(): void;
}

/** Stands where a microphone would while none may be opened: a press is answered with why, and hears nothing. */
export const shutRecognizer = (why: string): Recognizer => ({
  live: true,
  settleMs: 0,
  access: async () => ({ unavailable: why }),
  start: async () => Promise.reject(new Error(why)),
  finish: () => undefined,
  cancel: () => undefined,
});

/**
 * A recording the owner's KOS transcribes: nothing is heard until it is
 * sent, so the words come once, as final. The audio goes down the paired
 * line to that KOS and its speech to text route.
 */
export class KosRecognizer implements Recognizer {
  readonly live = false;
  /** Longer than the panel waits on KOS, so a slow answer is said as KOS's rather than as silence. */
  readonly settleMs = 35_000;
  private recording: Recording | undefined;
  /** The recording being turned to words; one dropped meanwhile is not taken, should its words still come. */
  private turning: { dropped: boolean } | undefined;
  private heard: (words: string, final: boolean) => void = () => undefined;
  private failed: (why: string) => void = () => undefined;

  constructor(
    private readonly record: () => Promise<Recording>,
    private readonly transcribe: (audio: Recorded) => Promise<string>,
    readonly access: () => Promise<SpeechAccess> = () => micAccess(),
  ) {}

  async start(heard: (words: string, final: boolean) => void, failed: (why: string) => void): Promise<void> {
    this.heard = heard;
    this.failed = failed;
    this.recording = await this.record();
  }

  level(): number | undefined {
    return this.recording?.level?.();
  }

  finish(): void {
    const recording = this.recording;
    this.recording = undefined;
    if (!recording) return;
    const mine = (this.turning = { dropped: false });
    // Its own, though another recording begins before its words come.
    const { heard, failed } = this;
    void recording
      .stop()
      .then((audio) => (audio ? this.transcribe(audio) : ""))
      .then(
        (words) => mine.dropped || heard(words, true),
        (err: unknown) => mine.dropped || failed(err instanceof Error ? err.message : ""),
      );
  }

  cancel(): void {
    if (this.turning) this.turning.dropped = true;
    this.turning = undefined;
    this.recording?.drop();
    this.recording = undefined;
  }

  letGo(): void {
    this.turning = undefined;
  }
}

/** A recording shorter than this many bytes holds no speech: a press and a release with nothing between. */
const EMPTY_BYTES = 1_200;

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Whether this page can record at all. */
export function canRecord(): boolean {
  return typeof MediaRecorder !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";
}

/** The microphone, recorded as Chrome encodes speech (Opus in WebM), small enough for the line. */
export async function micRecording(): Promise<Recording> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    throw new Error(err instanceof DOMException && err.name === "NotFoundError" ? "No microphone" : "Microphone access is off");
  }
  const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 32_000 });
  const parts: Blob[] = [];
  recorder.ondataavailable = (e) => void parts.push(e.data);
  const meter = micMeter(stream);
  const close = (): void => {
    meter.close();
    stream.getTracks().forEach((t) => t.stop());
  };
  // Over by our own stop, or with the microphone taken away: either way all of it is let go.
  const over = new Promise<void>((done) => {
    recorder.onstop = () => {
      close();
      done();
    };
  });
  const end = (): void => void (recorder.state !== "inactive" && recorder.stop());
  recorder.start();
  return {
    level: () => meter.level(),
    stop: async () => {
      end();
      await over;
      const blob = new Blob(parts, { type: recorder.mimeType });
      if (blob.size < EMPTY_BYTES) return undefined;
      return { audio: base64(new Uint8Array(await blob.arrayBuffer())), type: recorder.mimeType };
    },
    drop: () => {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      end();
      close();
    },
  };
}
