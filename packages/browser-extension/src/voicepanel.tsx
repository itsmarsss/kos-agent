import { CloseIcon, IconButton, ListeningBars, MicIcon, RepeatIcon } from "@kos/kit";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { ChromeRecognizer, KosRecognizer, chromeSpeech, micRecording, type Recorded, type VoiceSource } from "./recognizers.js";
import { VoiceMachine, type VoiceDrop, type VoiceView } from "./voice.js";

/**
 * The side panel's microphone: the machine (voice.ts) over whichever
 * recognizer the owner has (recognizers.ts), and what the composer draws of
 * it. The button listens on a press and sends on the next, or while it is
 * held; the words so far take the box's place; the cross drops them.
 */

export interface Voice {
  machine: VoiceMachine;
  view: VoiceView;
}

export interface VoiceHooks {
  /** What the owner said, whole, whether any of it was heard while KOS worked this Chrome, and whether their press or hold was behind it. */
  heard: (words: string, duringSession: boolean, byHand: boolean) => void;
  /** Words heard and not sent on purpose (voice.ts): the composer keeps them for the owner, and the note says why. */
  dropped: (words: string, why: VoiceDrop) => void;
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
      dropped: (words, why) => latest.current.dropped(words, why),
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

/** What the box shows while listening: the words so far, or what it is waiting on. */
export function Heard({ view }: { view: VoiceView }): ReactElement {
  const waiting = view.state.kind === "asking" ? "Asking…" : view.state.kind === "finishing" && !view.live ? "Transcribing…" : "Listening…";
  return (
    <div className="heard" role="status">
      <ListeningBars on={view.state.kind === "listening"} />
      {view.words ? <span className="heard-words">{view.words}</span> : <span className="heard-words heard-words--waiting">{waiting}</span>}
    </div>
  );
}

/** Under the box: nothing was heard, listening failed, or the microphone is not allowed, with the way to allow it. */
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

/** How long the button is down before it is a hold, which sends on release, rather than a press. */
const HOLD_MS = 300;

/** The composer's voice controls: hands-free, there before any press where words come live; the cross while it listens; then the microphone. */
export function VoiceControls({ voice, disabled }: { voice: Voice; disabled: boolean }): ReactElement {
  const { machine, view } = voice;
  /** The press under way: whether it found the button listening, and whether it became a hold. */
  const down = useRef<{ was: boolean; held: boolean; timer: ReturnType<typeof setTimeout> } | undefined>(undefined);
  const press = (): void => {
    const was = view.state.kind === "listening";
    if (!was) machine.press();
    const now = {
      was,
      held: false,
      timer: setTimeout(() => {
        now.held = true;
        machine.hold();
      }, HOLD_MS),
    };
    down.current = now;
  };
  const lift = (): void => {
    const now = down.current;
    if (!now) return;
    down.current = undefined;
    clearTimeout(now.timer);
    if (now.held) machine.release();
    else if (now.was) machine.press();
  };
  return (
    <span className="voice-controls">
      {view.live && (
        <IconButton
          label={view.handsFree ? "Hands-free on" : "Hands-free"}
          // The panel is the page that holds the microphone: closed, it is closed.
          title={view.handsFree ? "Hands-free is on: listening until you turn it off or close this panel" : "Hands-free: keep listening until you turn it off"}
          lit={view.handsFree}
          disabled={disabled}
          onClick={() => machine.setHandsFree(!view.handsFree)}
        >
          <RepeatIcon size={14} />
        </IconButton>
      )}
      {(view.active || view.handsFree) && (
        <IconButton label="Cancel" onClick={() => machine.cancel()}>
          <CloseIcon size={13} title="" />
        </IconButton>
      )}
      <IconButton
        label={view.active ? "Send what was heard" : "Talk to KOS"}
        title={view.active ? "Send" : "Talk once: listens until you stop talking, then sends. Or hold and release."}
        lit={view.active}
        disabled={disabled}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          press();
        }}
        onPointerUp={lift}
        onPointerCancel={lift}
        // A key on the button (Enter, Space) is a press with no pointer.
        onClick={(e) => e.detail === 0 && machine.press()}
      >
        <MicIcon size={14} />
      </IconButton>
    </span>
  );
}
