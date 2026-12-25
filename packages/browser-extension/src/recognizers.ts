/**
 * What listens for the side panel's microphone button (voice.ts), and which
 * of the two the owner gets.
 *
 * Chrome has no speech recognition that stays on the computer: its own
 * (`webkitSpeechRecognition`) sends the audio to Google. So it is used only
 * when the owner turned it on in Settings, where that is said. Otherwise a
 * recording goes to the owner's own KOS, when KOS has a speech to text route
 * set (Settings, Models), and to nowhere else. With neither there is no
 * microphone button at all.
 */

import type { Recognizer, SpeechAccess } from "./voice.js";

export type VoiceSource = "chrome" | "kos";

/** Which recognizer the panel uses: Chrome's only by the owner's own setting, else their KOS's route, else none. */
export function voiceSource(has: { chromeSpeech: boolean; chromeHas: boolean; kosRoute: boolean; recorder: boolean }): VoiceSource | undefined {
  if (has.chromeSpeech && has.chromeHas) return "chrome";
  return has.kosRoute && has.recorder ? "kos" : undefined;
}

/** Whether this page may use the microphone now. A side panel cannot show Chrome's prompt, so not yet allowed is denied, and mic.html asks. */
export async function micAccess(): Promise<SpeechAccess> {
  try {
    const status = await navigator.permissions.query({ name: "microphone" as PermissionName });
    return status.state === "granted" ? "allowed" : "denied";
  } catch {
    return { unavailable: "No microphone" };
  }
}

/** Chrome's recognizer, as much of it as is used. */
export interface ChromeSpeech {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

export function chromeSpeech(): (new () => ChromeSpeech) | undefined {
  return (globalThis as { webkitSpeechRecognition?: new () => ChromeSpeech }).webkitSpeechRecognition;
}

/** Why Chrome's recognizer stopped, in a few words; nothing for the ends that are not failures. */
const CHROME_ERRORS: Record<string, string> = {
  "not-allowed": "Microphone access is off",
  "service-not-allowed": "Chrome's speech recognition is off",
  "audio-capture": "No microphone",
  network: "Chrome's speech recognition is offline",
  "language-not-supported": "Chrome does not know this language",
};

/** A listening shorter than this that ends on nothing is Chrome failing to listen, not silence. */
const TOO_SHORT_MS = 1_000;

/**
 * Chrome's own recognizer: words as they are said. Chrome ends a listening
 * after some seconds of silence; one that has heard nothing yet is begun
 * again here, so the machine's own patience decides when to give up.
 */
export class ChromeRecognizer implements Recognizer {
  readonly live = true;
  readonly settleMs = 1_500;
  private engine: ChromeSpeech | undefined;
  /** Asks the engine listening now for its last words. */
  private end: () => void = () => undefined;

  constructor(
    private readonly make: new () => ChromeSpeech,
    private readonly lang: string,
    readonly access: () => Promise<SpeechAccess> = micAccess,
    private readonly now: () => number = Date.now,
  ) {}

  async start(heard: (words: string, final: boolean) => void, failed: (why: string, refused?: boolean) => void): Promise<void> {
    let said = "";
    let finishing = false;
    const listen = (): void => {
      const engine = new this.make();
      const began = this.now();
      let error: string | undefined;
      engine.lang = this.lang;
      engine.continuous = true;
      engine.interimResults = true;
      engine.onresult = (event) => {
        said = Array.from(event.results, (r) => r[0]?.transcript ?? "").join("").replace(/\s+/g, " ").trim();
        heard(said, false);
      };
      engine.onerror = (event) => {
        error = event.error ?? "";
      };
      engine.onend = () => {
        if (this.engine !== engine) return;
        const why = error === undefined ? undefined : CHROME_ERRORS[error];
        // Chrome or the owner will not let it listen: the one failure that is not tried again.
        if (why !== undefined) return failed(why, error === "not-allowed" || error === "service-not-allowed");
        if (said || finishing) return heard(said, true);
        if (this.now() - began < TOO_SHORT_MS) return failed("");
        listen();
      };
      this.engine = engine;
      this.end = () => {
        finishing = true;
        engine.stop();
      };
      engine.start();
    };
    listen();
  }

  finish(): void {
    this.end();
  }

  cancel(): void {
    const engine = this.engine;
    this.engine = undefined;
    engine?.abort();
  }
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
  /** End it: what was recorded, or nothing when there is none worth sending. */
  stop(): Promise<Recorded | undefined>;
  /** End it and keep nothing. */
  drop(): void;
}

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
  /** Bumped when a recording is dropped, so its transcript, should it still come, is not taken. */
  private round = 0;
  private heard: (words: string, final: boolean) => void = () => undefined;
  private failed: (why: string) => void = () => undefined;

  constructor(
    private readonly record: () => Promise<Recording>,
    private readonly transcribe: (audio: Recorded) => Promise<string>,
    readonly access: () => Promise<SpeechAccess> = micAccess,
  ) {}

  async start(heard: (words: string, final: boolean) => void, failed: (why: string) => void): Promise<void> {
    this.heard = heard;
    this.failed = failed;
    this.recording = await this.record();
  }

  finish(): void {
    const recording = this.recording;
    this.recording = undefined;
    if (!recording) return;
    const mine = this.round;
    void recording
      .stop()
      .then((audio) => (audio ? this.transcribe(audio) : ""))
      .then(
        (words) => mine === this.round && this.heard(words, true),
        (err: unknown) => mine === this.round && this.failed(err instanceof Error ? err.message : ""),
      );
  }

  cancel(): void {
    this.round += 1;
    this.recording?.drop();
    this.recording = undefined;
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
  const close = (): void => stream.getTracks().forEach((t) => t.stop());
  recorder.start();
  return {
    stop: () =>
      new Promise((done) => {
        recorder.onstop = () => {
          close();
          const blob = new Blob(parts, { type: recorder.mimeType });
          if (blob.size < EMPTY_BYTES) return done(undefined);
          void blob.arrayBuffer().then((buffer) => done({ audio: base64(new Uint8Array(buffer)), type: recorder.mimeType }));
        };
        recorder.stop();
      }),
    drop: () => {
      recorder.ondataavailable = null;
      if (recorder.state !== "inactive") recorder.stop();
      close();
    },
  };
}
