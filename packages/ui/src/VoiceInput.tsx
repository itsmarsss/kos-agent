import { useEffect, useRef, useState, type ReactElement } from "react";

import { IconButton, MicIcon } from "@kos/kit";

/**
 * Dictating a message instead of typing it.
 *
 * Uses the browser's own speech recognition (the Web Speech API), and the
 * text arrives in the composer as if it had been typed. KOS itself uploads
 * no audio and needs no key, but where the audio goes is the browser's
 * choice, not KOS's: Chrome sends it to Google to be recognized, and Safari
 * to Apple unless the language is recognized on the device. KOS for Chrome
 * asks before using the same recognizer (browser-extension.md, Talking to
 * KOS); this button does not yet.
 *
 * Not every browser has it. Where it is absent the button is simply not
 * rendered, because a button that explains why it cannot work is worse than no
 * button.
 */

/** The vendor-prefixed constructor, where the browser has one. */
function recognizer(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

interface SpeechEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: { isFinal: boolean; 0: { transcript: string } };
  };
}

export function VoiceInput({
  onText,
  disabled,
}: {
  /** Called with each finished phrase, to be appended to the draft. */
  onText: (text: string) => void;
  disabled?: boolean;
}): ReactElement | null {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const engine = useRef<SpeechRecognitionLike | null>(null);
  const supported = useRef(recognizer());

  useEffect(() => {
    return () => {
      // Stop the microphone if the composer goes away mid-phrase.
      engine.current?.stop();
      engine.current = null;
    };
  }, []);

  if (!supported.current) return null;

  const start = (): void => {
    const Engine = supported.current!;
    const it = new Engine();
    it.lang = navigator.language || "en-US";
    // Continuous, because dictating a paragraph should not need the button
    // pressed again after every sentence.
    it.continuous = true;
    it.interimResults = false;
    it.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result?.isFinal) onText(result[0].transcript.trim());
      }
    };
    it.onerror = (e) => {
      // "no-speech" is a pause, not a fault, and saying so would be noise.
      if (e.error && e.error !== "no-speech" && e.error !== "aborted") {
        setError(
          e.error === "not-allowed"
            ? "Microphone permission was refused."
            : `Dictation stopped: ${e.error}`,
        );
      }
      setListening(false);
    };
    it.onend = () => setListening(false);
    engine.current = it;
    setError(null);
    setListening(true);
    it.start();
  };

  const stop = (): void => {
    engine.current?.stop();
    setListening(false);
  };

  return (
    <IconButton
      className={`voice-input${listening ? " is-listening" : ""}`}
      disabled={disabled}
      aria-pressed={listening}
      label={error ?? (listening ? "Stop dictating" : "Dictate a message")}
      onClick={() => (listening ? stop() : start())}
    >
      <MicIcon />
    </IconButton>
  );
}
