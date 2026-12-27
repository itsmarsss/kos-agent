/**
 * The browser's own speech recognition, as the voice machine's (voice.ts)
 * recognizer. Where the browser can hear the language on the computer it is
 * held to that. Elsewhere the audio may go to the browser's maker, so nothing
 * listens until the owner has said yes to it, once.
 */

import { VOICE_BARS, VoiceBars } from "@kos/shared";

import { meterBeside, type MicMeter } from "./micmeter.js";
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
  /** Only on the computer: it fails rather than send the audio. Not every browser has it. */
  processLocally?: boolean;
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  /** The microphone is open, so the owner has allowed it. */
  onaudiostart?: (() => void) | null;
}

export interface BrowserSpeechMaker {
  new (): BrowserSpeech;
  /** Whether it can hear these languages now, on the computer alone where asked. */
  available?(want: { langs: string[]; processLocally: boolean }): Promise<string>;
}

/** The browser's recognizer, where it has one. */
export function browserSpeech(): BrowserSpeechMaker | undefined {
  const page = globalThis as { SpeechRecognition?: BrowserSpeechMaker; webkitSpeechRecognition?: BrowserSpeechMaker };
  return page.webkitSpeechRecognition ?? page.SpeechRecognition;
}

/** The owner's yes to their voice leaving the computer, where the surface keeps it. */
export interface VoiceConsent {
  given(): boolean;
  give(): void;
}

/** Whether the recognizer hears this language on the computer alone. Never a download: a language it would have to fetch is one it cannot. */
async function onDevice(make: BrowserSpeechMaker, lang: string): Promise<boolean> {
  if (!make.available || !("processLocally" in make.prototype)) return false;
  return (await make.available({ langs: [lang], processLocally: true }).catch(() => "")) === "available";
}

const MAKERS: Record<string, string> = { "Google Chrome": "Google", "Microsoft Edge": "Microsoft" };

/** Who the browser's recognizer sends the audio to, as far as the browser says what it is. */
function speechMaker(): string {
  const { userAgentData, vendor } = navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } };
  const named = userAgentData?.brands.map((b) => MAKERS[b.brand]).find(Boolean);
  return named ?? (vendor.startsWith("Apple") ? "Apple" : "your browser's maker");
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

/** The level had beside the recognizer, for as long as the page lives. */
export interface Beside {
  open(): Promise<MicMeter | undefined>;
  /** A voice was plain in it and the recognizer heard no word: it may be what silenced it, so it is not opened again. */
  costly?: boolean;
}

const BESIDE: Beside = { open: meterBeside };

/** Steps over half the bars' height that make a voice plain: a second of them, some three of speech. */
const VOICE_STEPS = 1_000 / VOICE_BARS.stepMs;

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
  /** It hears on the computer alone, and is held to that. */
  private local = false;
  /** How loud it is, for as long as this listening is on. */
  private meter: MicMeter | undefined;
  /** Counts the listenings, so a meter that opens after its own is over is closed. */
  private run = 0;
  /** Watches the level for a voice while no word has come, and the steps it was plain in. */
  private watch: ReturnType<typeof setInterval> | undefined;
  private voiced = 0;

  constructor(
    private readonly make: BrowserSpeechMaker,
    private readonly lang: string,
    private readonly consent: VoiceConsent,
    private readonly microphone: () => Promise<SpeechAccess> = () => micAccess(),
    private readonly now: () => number = Date.now,
    private readonly beside: Beside = BESIDE,
  ) {}

  async access(): Promise<SpeechAccess> {
    this.local = await onDevice(this.make, this.lang);
    return this.local || this.consent.given() ? this.microphone() : { leaves: speechMaker() };
  }

  agree(): void {
    this.consent.give();
  }

  async start(heard: (words: string, final: boolean) => void, failed: (why: string, refused?: boolean) => void): Promise<void> {
    let said = "";
    let finishing = false;
    this.unmeter();
    this.voiced = 0;
    const mine = this.run;
    let measured = false;
    const listen = (): void => {
      const engine = new this.make();
      const began = this.now();
      let error: string | undefined;
      engine.lang = this.lang;
      if (this.local) engine.processLocally = true;
      engine.continuous = true;
      engine.interimResults = true;
      engine.onaudiostart = () => {
        // Told late, of a listening that is over: no microphone is opened for it.
        if (measured || this.beside.costly || mine !== this.run) return;
        measured = true;
        // None, and it listens all the same.
        void this.beside.open().then(
          (meter) => {
            if (!meter || mine !== this.run) return meter?.close();
            this.meter = meter;
            if (!said) this.watchFor(meter);
          },
          () => undefined,
        );
      };
      engine.onresult = (event) => {
        said = Array.from(event.results, (r) => r[0]?.transcript ?? "").join("").replace(/\s+/g, " ").trim();
        if (said) this.worded();
        heard(said, false);
      };
      engine.onerror = (event) => {
        error = event.error ?? "";
      };
      engine.onend = () => {
        if (this.engine !== engine) return;
        const why = error === undefined ? undefined : ERRORS[error];
        if (why === undefined) this.wordless();
        else this.worded();
        // Silence, waited through.
        if (why === undefined && !said && !finishing && this.now() - began >= TOO_SHORT_MS) return listen();
        this.unmeter();
        // The browser or the owner will not let it listen: the one failure that is not tried again.
        if (why !== undefined) return failed(why, error === "not-allowed" || error === "service-not-allowed");
        if (said || finishing) return heard(said, true);
        failed("");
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
    this.unmeter();
    this.end();
  }

  cancel(): void {
    const engine = this.engine;
    this.engine = undefined;
    this.wordless();
    this.unmeter();
    engine?.abort();
  }

  level(): number | undefined {
    return this.meter?.level();
  }

  private watchFor(meter: MicMeter): void {
    const bars = new VoiceBars();
    this.watch = setInterval(() => {
      if (bars.heights(this.now(), meter.level() ?? 0)[0]! > (VOICE_BARS.flat + VOICE_BARS.tall) / 2) this.voiced += 1;
    }, VOICE_BARS.stepMs);
  }

  /** A word came, or it failed for a reason of its own: the stream beside it did no harm. */
  private worded(): void {
    clearInterval(this.watch);
    this.voiced = 0;
  }

  /** It ended with no word since the last: with a voice plain in the level, the stream is not worth its cost. */
  private wordless(): void {
    if (this.voiced < VOICE_STEPS) return;
    this.beside.costly = true;
    this.voiced = 0;
    this.unmeter();
  }

  private unmeter(): void {
    clearInterval(this.watch);
    this.run += 1;
    this.meter?.close();
    this.meter = undefined;
  }
}
