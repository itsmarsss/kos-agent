/**
 * The browser's own speech recognition, as the voice machine's (voice.ts)
 * recognizer. It is not kept on the computer: Chrome's sends the audio to
 * Google and Safari's may send it to Apple, so whoever offers it says so.
 */

import type { Recognizer, SpeechAccess } from "./voice.js";

/** Whether this page may use the microphone now. One that can show the browser's prompt may start before it is allowed, and listening asks; a side panel cannot, so there not yet allowed is denied. */
export async function micAccess(asks = false): Promise<SpeechAccess> {
  try {
    const status = await navigator.permissions.query({ name: "microphone" as PermissionName });
    return status.state === "granted" || (asks && status.state === "prompt") ? "allowed" : "denied";
  } catch {
    // A browser that cannot say: a page that asks finds out by listening.
    return asks ? "allowed" : { unavailable: "No microphone" };
  }
}

/** The browser's recognizer, as much of it as is used. */
export interface BrowserSpeech {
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

/** The browser's recognizer, where it has one. */
export function browserSpeech(): (new () => BrowserSpeech) | undefined {
  const page = globalThis as { SpeechRecognition?: new () => BrowserSpeech; webkitSpeechRecognition?: new () => BrowserSpeech };
  return page.webkitSpeechRecognition ?? page.SpeechRecognition;
}

/** Why it stopped, in a few words; nothing for the ends that are not failures. */
const ERRORS: Record<string, string> = {
  "not-allowed": "Microphone access is off",
  "service-not-allowed": "Speech recognition is off",
  "audio-capture": "No microphone",
  network: "Speech recognition is offline",
  "language-not-supported": "No speech recognition in this language",
};

/** A listening shorter than this that ends on nothing is the browser failing to listen, not silence. */
const TOO_SHORT_MS = 1_000;

/**
 * The browser's own recognizer: words as they are said. It ends a listening
 * after some seconds of silence; one that has heard nothing yet is begun
 * again here, so the machine's own patience decides when to give up.
 */
export class BrowserRecognizer implements Recognizer {
  readonly live = true;
  readonly settleMs = 1_500;
  private engine: BrowserSpeech | undefined;
  /** Asks the engine listening now for its last words. */
  private end: () => void = () => undefined;

  constructor(
    private readonly make: new () => BrowserSpeech,
    private readonly lang: string,
    readonly access: () => Promise<SpeechAccess> = () => micAccess(),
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
        const why = error === undefined ? undefined : ERRORS[error];
        // The browser or the owner will not let it listen: the one failure that is not tried again.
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
