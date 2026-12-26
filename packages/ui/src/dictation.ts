import { useEffect, useRef, useState } from "react";

import { toast, type BoxVoice } from "@kos/kit";

/**
 * Dictating a message instead of typing it.
 *
 * Uses the browser's own speech recognition (the Web Speech API): KOS
 * sends the audio nowhere and keeps none of it, and each finished phrase
 * joins the words in the box, with no key to configure. The browser may send
 * it, though: Chrome's recognition is done on Google's servers, so what is
 * said into the microphone goes to Google while it is on. Nothing is heard
 * until the owner presses it, and nothing said is sent until they press Send.
 *
 * Not every browser has it. Where it is absent there is no microphone: a
 * button that explains why it cannot work is worse than no button.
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

/** How long Send waits for the last phrase of a microphone it has just closed. */
const LAST_WORDS_MS = 1_500;

export interface Dictation {
  /** The microphone, or nothing where the browser has none. */
  voice: BoxVoice | undefined;
  /** The words in the box, or some of them, were heard. */
  heard: boolean;
}

/**
 * The box's microphone on the dashboard. `words`, what the box holds; each
 * finished phrase goes to `onText`, to join them; `onSend` sends the box.
 */
export function useDictation({ words, onText, onSend }: { words: string; onText: (said: string) => void; onSend: () => void }): Dictation {
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState(false);
  const engine = useRef<SpeechRecognitionLike | null>(null);
  const [Engine] = useState(() => recognizer());
  const latest = useRef({ onText, onSend });
  latest.current = { onText, onSend };
  /** Send was pressed: what the box holds goes once the last phrase is in it. */
  const [sending, setSending] = useState(false);

  // An emptied box holds nothing heard.
  const empty = words.trim() === "";
  useEffect(() => {
    if (empty) setHeard(false);
  }, [empty]);
  // Stop the microphone if the box goes away mid-phrase.
  useEffect(
    () => () => {
      engine.current?.stop();
      engine.current = null;
    },
    [],
  );
  // The last phrase is in the box by the render after the microphone closed, so it is what is sent.
  useEffect(() => {
    if (!sending) return undefined;
    if (!listening) {
      setSending(false);
      latest.current.onSend();
      return undefined;
    }
    const timer = setTimeout(() => {
      engine.current = null;
      setListening(false);
    }, LAST_WORDS_MS);
    return () => clearTimeout(timer);
  }, [sending, listening]);

  if (!Engine) return { voice: undefined, heard: false };

  const start = (): void => {
    if (engine.current) return;
    const it = new Engine();
    it.lang = navigator.language || "en-US";
    // Continuous, because dictating a paragraph should not need the button pressed again after every sentence.
    it.continuous = true;
    it.interimResults = false;
    it.onresult = (event) => {
      // One that was given up on says nothing more into the box.
      if (engine.current !== it) return;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const said = result?.isFinal ? result[0].transcript.trim() : "";
        if (!said) continue;
        latest.current.onText(said);
        setHeard(true);
      }
    };
    it.onerror = (e) => {
      // "no-speech" is a pause, not a fault, and saying so would be noise.
      if (e.error && e.error !== "no-speech" && e.error !== "aborted") {
        toast.error(e.error === "not-allowed" ? "Microphone permission was refused." : `Dictation stopped: ${e.error}`);
      }
    };
    it.onend = () => {
      if (engine.current !== it) return;
      engine.current = null;
      setListening(false);
    };
    engine.current = it;
    try {
      it.start();
      setListening(true);
    } catch (err) {
      engine.current = null;
      toast.error(err);
    }
  };
  /** The microphone closes; the phrase under way still comes, then `onend`. */
  const end = (): void => engine.current?.stop();

  return {
    heard,
    voice: {
      mic: listening ? "dictating" : "off",
      on: listening && !sending,
      ...(listening && empty ? { hearing: { before: "", words: "", waiting: "Listening…" } } : {}),
      sendable: !empty && !sending,
      start,
      send: () => {
        setSending(true);
        end();
      },
      cancel: end,
      more: start,
      moreEnded: end,
    },
  };
}
