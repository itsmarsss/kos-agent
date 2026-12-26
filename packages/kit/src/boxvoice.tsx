import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { dictated, keptIn, type HeardBox } from "./heardbox.js";
import type { BoxVoice } from "./MessageBox.js";
import { isStop, NOT_KEPT, OFFLINE_NOTE, VoiceMachine, type Recognizer, type VoiceView } from "./voice.js";

/**
 * The message box's microphone, on the dashboard and in KOS for Chrome: the
 * machine (voice.ts) over the recognizer the surface has, what it hears
 * going to KOS or into the box (heardbox.ts), and what the box draws of it.
 */

interface Voice {
  machine: VoiceMachine;
  view: VoiceView;
}

/** How heard words came: any of them while KOS worked a device, and under the owner's press or hold (hands-free, neither hand was behind them). */
export interface HeardHow {
  duringSession: boolean;
  byHand: boolean;
  /** Sent since from the box: when each thing in it was heard, epoch ms. */
  at?: number[];
}

export interface BoxVoiceUse {
  /** What listens; none, and there is no microphone. Another is another microphone: what the first was hearing is dropped. */
  recognizer: Recognizer | undefined;
  box: HeardBox;
  /** KOS can be reached: words heard meanwhile are said not to have gone, and wait in the box. */
  online: boolean;
  /** KOS works a device this microphone may hear: what is heard says so. */
  session: boolean;
  /** The owner's choice: hands-free takes only Stop while it does. */
  onlyStop?: boolean;
  /** Something is going that Stop, said whole, stops; else the word is one for KOS. */
  stoppable: boolean;
  stopSaid: () => void;
  /** Words heard, to go now. */
  send: (words: string, how: HeardHow) => void;
  /** The box's own Send. */
  go: () => void;
  /** The owner began to speak to KOS, or their words went; `byHand`, under their press or hold. */
  speaking?: (on: boolean, byHand: boolean) => void;
}

export interface BoxVoiceState {
  machine?: VoiceMachine;
  view?: VoiceView;
  /** The microphone, for the message box. */
  voice?: BoxVoice;
  /** What is heard stands in the field's place. */
  covers: boolean;
  /** Hands-free with nothing heard yet: what the empty field says. */
  hint?: string;
  /** Open for as long as it may hear: listening, about to, or hands-free between two things said. */
  open: boolean;
  /** Nothing has listened, as the owner has not said yes to where the audio goes: their yes, which listens. */
  allow?: () => void;
  /** For a Stop: what was being heard is not sent, and waits in the box. Hands-free, the owner's to turn off, stays on. */
  drop: () => void;
}

/** The machine for a recognizer, or none without one. Listening ends with the box. */
function useMachine(recognizer: Recognizer | undefined, use: Omit<BoxVoiceUse, "recognizer" | "go"> & { heard: (words: string, how: HeardHow) => void }): Voice | undefined {
  const latest = useRef(use);
  latest.current = use;
  const [view, setView] = useState<VoiceView>();
  const machine = useMemo(() => {
    if (!recognizer) return undefined;
    const made: VoiceMachine = new VoiceMachine(recognizer, {
      send: (words, duringSession, byHand) => latest.current.heard(words, { duringSession, byHand }),
      // Not sent on purpose: the machine's note says why, and the words wait in the box, unless a press took over.
      dropped: (unsent) => {
        const { box } = latest.current;
        const kept = keptIn(box.now(), unsent);
        if (kept) box.put(kept);
        return kept !== undefined || unsent.why === "tookOver";
      },
      speaking: (on) => latest.current.speaking?.(on, made.byHand),
      changed: () => setView(made.view()),
    });
    return made;
  }, [recognizer]);
  useEffect(() => {
    setView(machine?.view());
    return () => machine?.cancel();
  }, [machine]);
  const { session, online, onlyStop = false } = use;
  useEffect(() => machine?.setSession(session), [machine, session]);
  useEffect(() => machine?.setOnlyStop(onlyStop), [machine, onlyStop]);
  // KOS's line went while listening: what was being said could not be sent, and waits in the box. Hands-free stays on.
  useEffect(() => {
    if (!online) machine?.drop("offline");
  }, [machine, online]);
  return machine && view ? { machine, view } : undefined;
}

export function useBoxVoice({ recognizer, go, ...use }: BoxVoiceUse): BoxVoiceState {
  const { box, online } = use;
  /** What is heard now joins the box's words, and whether Send was pressed meanwhile, to send the whole of it. */
  const adding = useRef<{ send: boolean } | undefined>(undefined);
  const machineNow = useRef<VoiceMachine>(undefined);
  const mic = useMachine(recognizer, {
    ...use,
    heard: (words, how) => {
      const more = adding.current;
      adding.current = undefined;
      if (use.stoppable && isStop(words)) return use.stopSaid();
      if (more) {
        box.put(dictated(box.now(), words, how.duringSession));
        if (more.send) go();
        return;
      }
      if (online) return use.send(words, how);
      // Hands-free stays on while KOS's line is down; what it hears then has nowhere to go.
      const kept = keptIn(box.now(), { words, ...how });
      if (kept) box.put(kept);
      machineNow.current?.tell(kept ? OFFLINE_NOTE : `${OFFLINE_NOTE} ${NOT_KEPT}`);
    },
  });
  machineNow.current = mic?.machine;
  // Dictating more ended with nothing more heard: what the box holds goes alone, if Send was pressed.
  const active = mic?.view.active === true;
  useEffect(() => {
    if (active || !adding.current) return;
    const { send } = adding.current;
    adding.current = undefined;
    if (send) go();
  }, [active]);
  if (!mic) return { covers: false, open: false, drop: () => undefined };
  const { machine, view } = mic;
  return {
    machine,
    view,
    voice: boxVoice(mic, {
      adding: adding.current !== undefined,
      text: box.draft.text,
      start: () => {
        adding.current = undefined;
        machine.press();
      },
      finish: () => {
        if (!adding.current) return machine.press();
        // Not listening yet, there is nothing more to wait for.
        if (view.state.kind === "asking") {
          adding.current = undefined;
          machine.cancel();
          return go();
        }
        adding.current.send = true;
        machine.press();
      },
      more: (held) => {
        adding.current = { send: false };
        if (held) machine.hold();
        else machine.press();
      },
    }),
    covers: view.active && !view.waitingOpen,
    ...(view.waitingOpen ? { hint: view.reconnecting ? "Reconnecting…" : view.stopOnly ? "Say Stop, or hold to talk" : "Listening, or type" } : {}),
    open: view.active || (view.handsFree && !view.muted),
    ...(view.leaves
      ? {
          allow: () => {
            recognizer?.agree?.();
            // Words in the box are added to, as the press that asked would have.
            adding.current = box.now().text.trim() ? { send: false } : undefined;
            machine.press();
          },
        }
      : {}),
    drop: () => machine.drop(),
  };
}

/** Over the field: nothing was heard, listening failed, the voice would leave the computer, or the microphone is not allowed, with the way to allow it where there is one. */
export function VoiceNote({ view, onAllow }: { view: VoiceView | undefined; onAllow?: () => void }): ReactElement | null {
  const words = view?.state.kind === "unavailable" ? view.state.why : view?.note;
  if (!words) return null;
  return (
    <p className="voice-note" role="status">
      <span>{words}</span>
      {(view?.denied || view?.leaves) && onAllow && (
        <button type="button" className="btn btn--sm" onClick={onAllow}>
          Allow
        </button>
      )}
    </p>
  );
}

/**
 * The machine as the message box's microphone. `adding`, the words heard
 * join the box's and wait there; otherwise a press or a pause sends them.
 * `text` is the box's, `start` its microphone and `finish` its Send while
 * listening.
 */
function boxVoice({ machine, view }: Voice, box: { adding: boolean; text: string; start: () => void; finish: () => void; more: (held: boolean) => void }): BoxVoice {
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
