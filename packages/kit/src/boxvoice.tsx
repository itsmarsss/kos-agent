import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { changed, dictated, keptIn, waiting, type HeardBox } from "./heardbox.js";
import type { BoxVoice } from "./MessageBox.js";
import { isStop, OFFLINE_NOTE, VoiceMachine, type Recognizer, type VoiceView } from "./voice.js";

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
  /** Sent since from the box, with the owner's own typing in it too. */
  edited?: true;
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
  /** The owner has put something beside the box's words that goes with them: a file, a quote, or a secret they are asked about. */
  added?: boolean;
  /** Something is going that Stop, said whole, stops; else the word is one for KOS. */
  stoppable: boolean;
  stopSaid: () => void;
  /** A Stop was pressed on this surface, the box's own or any other. */
  stopping?: boolean;
  /** Words heard, to go now. */
  send: (words: string, how: HeardHow) => void;
  /** The box's own Send: `byHand`, pressed; else hands-free's, at the end of what was said after the words in it. */
  go: (byHand: boolean) => void;
  /**
   * The chat was left with the owner's words said and only the last of them awaited: they go to it now, whatever is
   * shown. False, or none, where the surface can no longer send to that chat, and they wait in its box. `whole`, Send was
   * pressed for all that is in it: what stands beside the words goes with them.
   */
  away?: (words: string, how: HeardHow, whole: boolean) => boolean;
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
  /** The microphone's own press, for a key that stands for it: starts, or sends what was heard. */
  press: () => void;
  /** For a Stop: what was being heard is not sent, and waits in the box. Hands-free, the owner's to turn off, stays on. */
  drop: () => void;
}

/**
 * The machine for a recognizer and a chat, or none without a recognizer. A listening is the chat's it began in: another
 * chat shown, or the box gone, ends it, and what it had heard so far waits in that chat's box, or goes to that chat
 * where the owner had finished (`leaving`, what takes them once they come). `ends` comes before anything but the owner's own
 * Send ends one. `asked`: what is cut off now was to join the box, which it does then.
 */
function useMachine(recognizer: Recognizer | undefined, use: Omit<BoxVoiceUse, "recognizer" | "go" | "away"> & { heard: (words: string, how: HeardHow) => void; leaving?: () => (words: string, how: HeardHow) => void; asked: () => boolean; ends: () => void }): Voice | undefined {
  const latest = useRef(use);
  latest.current = use;
  const [view, setView] = useState<VoiceView>();
  const { chat, seat } = use.box;
  /** The chat this listening is for, by the name it has now. */
  const home = useMemo(() => ({ chat, use }), [recognizer, seat]);
  home.chat = chat;
  home.use = use;
  /** What the listening that ended with the last chat has to say. */
  const left = useRef<string | undefined>(undefined);
  const machine = useMemo(() => {
    if (!recognizer) return undefined;
    const made: VoiceMachine = new VoiceMachine(recognizer, {
      send: (words, duringSession, byHand) => latest.current.heard(words, { duringSession, byHand }),
      // Not sent on purpose: the machine's note says why, and the words wait in the box, unless a press took over.
      dropped: (unsent) => {
        const { box, onlyStop, asked } = latest.current;
        const mine = unsent.why === "interrupted" && asked();
        // Where hands-free takes only Stop, whatever ended it, what it heard is the room's, and is not sent by it later either.
        const rooms = onlyStop && unsent.duringSession && !unsent.byHand && !mine && unsent.why !== "tookOver";
        const kept = keptIn(box.now(home.chat), { ...unsent, ...(mine ? { byHand: true } : {}), ...(rooms ? { why: "working" as const } : {}) });
        if (kept) box.put(rooms ? waiting(kept) : kept, home.chat);
        return kept !== undefined || unsent.why === "tookOver";
      },
      stopped: () => {
        const { stoppable, stopSaid } = latest.current;
        if (stoppable) stopSaid();
        return stoppable;
      },
      speaking: (on) => latest.current.speaking?.(on, made.byHand),
      changed: () => setView(made.view()),
    });
    return made;
  }, [recognizer, home]);
  const now = useRef<VoiceMachine>(undefined);
  // Before anything else runs: nothing said in one chat is left to be sent in the next.
  useLayoutEffect(() => {
    now.current = machine;
    if (left.current) machine?.tell(left.current);
    left.current = undefined;
    setView(machine?.view());
    return () => {
      const { leaving, ends } = home.use;
      const goes = machine?.finished ? leaving?.() : undefined;
      if (!goes) ends();
      left.current = machine?.leave(goes && ((words, duringSession, byHand) => goes(words, { duringSession, byHand })), (why) => now.current?.tell(why));
    };
  }, [machine]);
  const { session, online, onlyStop = false } = use;
  useEffect(() => machine?.setSession(session), [machine, session]);
  useEffect(() => machine?.setOnlyStop(onlyStop), [machine, onlyStop]);
  // KOS's line went while listening: what was being said could not be sent, and waits in the box. Hands-free stays on.
  useEffect(() => {
    if (online) return;
    latest.current.ends();
    machine?.drop("offline");
  }, [machine, online]);
  return machine && view ? { machine, view } : undefined;
}

export function useBoxVoice({ recognizer, go, away, ...use }: BoxVoiceUse): BoxVoiceState {
  const { box, online, added = false, stopping = false } = use;
  /** What is heard now joins the box's words, and whether Send was pressed meanwhile, to send the whole of it; `beside`, the owner types on as it comes, and it goes in `after` what they had there. */
  const adding = useRef<{ send: boolean; beside?: true; after?: string } | undefined>(undefined);
  /** The owner types on while the last words come. */
  const [typing, setTyping] = useState(false);
  /** Ended by anything but its own Send, the box stays where it is: a Stop, the cross, a mute, KOS or the chat gone. */
  const ends = (): void => {
    if (adding.current) adding.current = { ...adding.current, send: false };
  };
  const machineNow = useRef<VoiceMachine>(undefined);
  const putAway = useRef(false);
  /** What the box holds waits for a press of Send from here on. */
  const wait = (): void => void (box.now().muted && box.put(waiting(box.now())));
  /** Hands-free, words a mute held are what the next ones follow, and all of it goes together. */
  const carries = (): boolean => machineNow.current?.view().handsFree === true && !added && box.now().muted === true;
  const mic = useMachine(recognizer, {
    ...use,
    ends,
    // Cut off, there is nothing more to join it: the next thing heard is a message of its own.
    asked: () => {
      const more = adding.current !== undefined;
      adding.current = undefined;
      return more;
    },
    ...(away
      ? {
          leaving: () => {
            const { chat } = box;
            const more = adding.current;
            adding.current = undefined;
            return (words, how) => {
              const now = box.now(chat);
              if (use.stoppable && isStop(words)) return (box.put(waiting(now), chat), use.stopSaid());
              const joins = more !== undefined || (!added && !how.byHand && now.muted === true);
              const all = joins && words ? dictated(now, words, how.duringSession, Date.now(), more?.after) : now;
              const goes = joins ? (!more || more.send) && all.text.trim() !== "" : words !== "";
              const { mark, byHand: edited } = all;
              const heard = !joins ? how : { duringSession: mark?.duringSession === true, byHand: how.byHand, ...(mark ? { at: mark.at } : {}), ...(edited ? { edited } : {}) };
              if (goes && (!joins || mark)) {
                // Out of the box before they go: what takes them may put them back.
                if (joins) box.put(changed(all, ""), chat);
                if (away(joins ? all.text.trim() : words, heard, more !== undefined)) return;
              }
              const kept = joins ? waiting(all) : words ? keptIn(now, { words, ...how, why: "stopped" }) : undefined;
              if (kept) box.put(kept, chat);
            };
          },
        }
      : {}),
    heard: (words, how) => {
      const more = adding.current ?? (carries() ? { send: true, after: undefined } : undefined);
      const pressed = adding.current !== undefined || how.byHand;
      adding.current = undefined;
      if (use.stoppable && isStop(words)) return (wait(), use.stopSaid());
      if (more) {
        box.put(dictated(box.now(), words, how.duringSession, Date.now(), more.after));
        if (more.send && online) go(pressed);
        else if (more.send) machineNow.current?.tell(OFFLINE_NOTE);
        return;
      }
      if (online) return use.send(words, how);
      // Hands-free stays on while KOS's line is down; what it hears then has nowhere to go.
      const kept = keptIn(box.now(), { words, ...how });
      if (kept) box.put(kept);
      machineNow.current?.tell(OFFLINE_NOTE);
    },
  });
  machineNow.current = mic?.machine;
  // Something put beside them, a Stop, or the hands-free that was muted ended: they wait for Send from then on.
  const over = added || stopping || !mic?.view.handsFree;
  useEffect(() => {
    if (over) wait();
  }, [over, box.draft.muted]);
  // The box was emptied: what was said of the words that were in it goes with them.
  const filled = box.draft.text.trim() !== "";
  const { text } = box.draft;
  const had = useRef({ filled, text, seat: box.seat });
  useEffect(() => {
    const was = had.current;
    had.current = { filled, text, seat: box.seat };
    if (was.seat !== box.seat) return;
    if (was.filled && !filled) machineNow.current?.clearNote();
    // Nothing listens, and the owner types instead: why it does not goes.
    if (was.text !== text) machineNow.current?.dismiss();
  }, [filled, text, box.seat]);
  // Dictating more ended with nothing more heard: what the box holds goes alone, if Send was pressed.
  const active = mic?.view.active === true;
  useEffect(() => {
    if (active || !adding.current) return;
    const { send } = adding.current;
    adding.current = undefined;
    if (send) go(true);
  }, [active]);
  const finishing = mic?.view.state.kind === "finishing";
  useEffect(() => void (finishing || setTyping(false)), [finishing]);
  if (!mic) return { covers: false, open: false, press: () => undefined, drop: () => undefined };
  const { machine, view } = mic;
  const carrying = !adding.current && carries();
  // Hands-free with words of the owner's in the box, the field is theirs: what is heard is said over it.
  const beside = (finishing && typing) || (adding.current ? adding.current.beside === true : view.handsFree && !carrying && box.draft.text.trim() !== "");
  /** A recording has no words yet: it is turned to them, and they join what the box holds, sent by nothing but another Send. */
  const transcribe = (): boolean => {
    if (view.live || !(finishing || view.state.kind === "listening")) return false;
    adding.current = { send: false, beside: true, after: adding.current?.after ?? box.now().text };
    setTyping(true);
    machine.press();
    return true;
  };
  /** The note that asks where the voice may go is up: the press that brought it puts it away, and held on does no more. */
  const asked = (): boolean => {
    putAway.current = view.leaves;
    if (view.leaves) machine.dismiss();
    return view.leaves;
  };
  const finish = (): void => {
    if (asked()) return;
    // The last thing said is on its way: this Send is for what was typed since.
    if (!adding.current) return finishing && typing ? go(true) : machine.press();
    // Not listening yet, there is nothing more to wait for.
    if (view.state.kind === "asking") {
      adding.current = undefined;
      machine.cancel();
      return go(true);
    }
    adding.current.send = true;
    machine.press();
  };
  return {
    machine,
    view,
    voice: boxVoice(mic, recognizer, {
      adding: adding.current !== undefined || carrying,
      hold: () => putAway.current || machine.hold(),
      beside,
      text: box.draft.text,
      start: () => {
        if (asked()) return;
        adding.current = undefined;
        machine.press();
      },
      finish,
      ends,
      end: () => {
        machine.dismiss();
        if (transcribe()) return;
        adding.current = undefined;
        const kept = machine.end();
        if (kept) box.put(dictated(box.now(), kept.words, kept.duringSession));
      },
      take: () => {
        // Sent already, what was said goes: the letter is the next message's.
        if (finishing && !adding.current) return setTyping(true);
        if (transcribe()) return;
        adding.current = undefined;
        const taken = machine.yield();
        if (!taken) return;
        box.put(dictated(box.now(), taken.words, taken.duringSession));
        box.setText((text) => `${text} `);
      },
      more: (held) => {
        if (asked()) return;
        adding.current = { send: false };
        if (held) machine.hold();
        else machine.press();
      },
    }),
    covers: view.active && !view.waitingOpen && !beside,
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
    press: finish,
    drop: () => {
      ends();
      wait();
      machine.drop();
    },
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
 * `text` is the box's, `start` its microphone, `hold` the same held on, `finish` its Send while
 * listening, `ends` before anything else that ends it, `end` that keeps what
 * was heard, and `take` the same for the owner to type on. `beside`, the field
 * is the owner's meanwhile.
 */
function boxVoice({ machine, view }: Voice, recognizer: Recognizer | undefined, box: { adding: boolean; beside: boolean; text: string; start: () => void; hold: () => void; finish: () => void; ends: () => void; end: () => void; take: () => void; more: (held: boolean) => void }): BoxVoice {
  const waiting = view.state.kind === "asking" ? "Asking…" : view.state.kind === "finishing" && !view.live ? "Transcribing…" : "Listening…";
  return {
    mic: view.muted ? "muted" : view.handsFree ? "handsfree" : view.active ? "dictating" : "off",
    on: view.state.kind === "listening",
    ...(recognizer?.level ? { level: () => recognizer.level?.() } : {}),
    // Hands-free with nothing heard yet leaves the field the owner's to type in.
    ...(view.active && !view.waitingOpen ? { hearing: { before: box.adding ? box.text.trim() : "", words: view.words, waiting, ...(box.beside ? { beside: true } : {}) } } : {}),
    // Words in the box, or a recording, whose words are not known yet.
    sendable: (view.state.kind === "listening" && (view.words !== "" || !view.live)) || ((box.adding || box.beside) && box.text.trim() !== "" && (box.beside || view.state.kind !== "finishing")),
    asks: view.state.kind === "unavailable",
    start: box.start,
    send: box.finish,
    cancel: () => {
      box.ends();
      machine.cancel();
    },
    end: box.end,
    take: box.take,
    ...(view.live ? { handsFree: { on: () => machine.setHandsFree(true), mute: () => (box.ends(), machine.mute()), unmute: () => machine.unmute() } } : {}),
    hold: { began: box.hold, ended: () => machine.release() },
    more: box.more,
    moreEnded: () => machine.release(),
  };
}
