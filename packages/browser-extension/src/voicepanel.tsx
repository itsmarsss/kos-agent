import type { BoxVoice } from "@kos/kit";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { ChromeRecognizer, KosRecognizer, chromeSpeech, micRecording, type Recorded, type VoiceSource } from "./recognizers.js";
import { VoiceMachine, type Unsent, type VoiceView } from "./voice.js";

/**
 * The side panel's microphone: the machine (voice.ts) over whichever
 * recognizer the owner has (recognizers.ts), and what the message box draws
 * of it.
 */

export interface Voice {
  machine: VoiceMachine;
  view: VoiceView;
}

export interface VoiceHooks {
  /** What the owner said, whole, whether any of it was heard while KOS worked this Chrome, and whether their press or hold was behind it. */
  heard: (words: string, duringSession: boolean, byHand: boolean) => void;
  /** Words heard and not sent on purpose (voice.ts): the composer keeps them for the owner, or says false, and the note says why. */
  dropped: (unsent: Unsent) => boolean;
  /** The owner began to speak to KOS, or their words went; `byHand`, under their press or hold. */
  speaking: (on: boolean, byHand: boolean) => void;
  /** A recording, for the owner's KOS to turn to words. */
  transcribe: (audio: Recorded) => Promise<string>;
}

/**
 * The microphone for a source, or none without one. Listening ends with the panel, or when the source changes.
 * `session` is whether KOS is working this Chrome, for any chat: what is heard meanwhile says so, and where the
 * owner chose it (`onlyStop`) hands-free takes only Stop.
 */
export function useVoice(source: VoiceSource | undefined, hooks: VoiceHooks, session: boolean, onlyStop: boolean): Voice | undefined {
  const latest = useRef(hooks);
  latest.current = hooks;
  const [view, setView] = useState<VoiceView>();
  const machine = useMemo(() => {
    if (!source) return undefined;
    const chrome = source === "chrome" ? chromeSpeech() : undefined;
    const recognizer = chrome ? new ChromeRecognizer(chrome, navigator.language) : new KosRecognizer(micRecording, (audio) => latest.current.transcribe(audio));
    const made: VoiceMachine = new VoiceMachine(recognizer, {
      send: (words, duringSession, byHand) => latest.current.heard(words, duringSession, byHand),
      dropped: (unsent) => latest.current.dropped(unsent),
      speaking: (on) => latest.current.speaking(on, made.byHand),
      changed: () => setView(made.view()),
    });
    return made;
  }, [source]);
  useEffect(() => {
    setView(machine?.view());
    return () => machine?.cancel();
  }, [machine]);
  useEffect(() => machine?.setSession(session), [machine, session]);
  useEffect(() => machine?.setOnlyStop(onlyStop), [machine, onlyStop]);
  return machine && view ? { machine, view } : undefined;
}

/** The page of the extension's that asks Chrome for the microphone, which a side panel cannot. */
export function allowMicrophone(): void {
  void chrome.tabs.create({ url: chrome.runtime.getURL("mic.html") });
}

/** Over the field: nothing was heard, listening failed, or the microphone is not allowed, with the way to allow it. */
export function VoiceNote({ view }: { view: VoiceView }): ReactElement | null {
  const words = view.state.kind === "unavailable" ? view.state.why : view.note;
  if (!words) return null;
  return (
    <p className="voice-note" role="status">
      <span>{words}</span>
      {view.denied && (
        <button type="button" className="btn btn--sm" onClick={allowMicrophone}>
          Allow
        </button>
      )}
    </p>
  );
}

/**
 * The machine as the message box's microphone (kit MessageBox). `adding`,
 * the words heard join the box's and wait there; otherwise a press or a pause
 * sends them. `text` is the box's, `start` its microphone and `finish` its Send while listening.
 */
export function boxVoice({ machine, view }: Voice, box: { adding: boolean; text: string; start: () => void; finish: () => void; more: (held: boolean) => void }): BoxVoice {
  const waiting = view.state.kind === "asking" ? "Asking…" : view.state.kind === "finishing" && !view.live ? "Transcribing…" : "Listening…";
  return {
    mic: view.muted ? "muted" : view.handsFree ? "handsfree" : view.active ? "dictating" : "off",
    on: view.state.kind === "listening",
    // Hands-free with nothing heard yet leaves the field the owner's to type in.
    ...(view.active && !view.waitingOpen ? { hearing: { before: box.adding ? box.text.trim() : "", words: view.words, waiting } } : {}),
    // Words in the box, or a recording, whose words are not known yet.
    sendable: (view.state.kind === "listening" && (view.words !== "" || !view.live)) || (box.adding && box.text.trim() !== "" && view.state.kind !== "finishing"),
    start: box.start,
    send: box.finish,
    cancel: () => machine.cancel(),
    ...(view.live ? { handsFree: { on: () => machine.setHandsFree(true), mute: () => machine.mute(), unmute: () => machine.unmute() } } : {}),
    hold: { began: () => machine.hold(), ended: () => machine.release() },
    more: box.more,
    moreEnded: () => machine.release(),
  };
}
