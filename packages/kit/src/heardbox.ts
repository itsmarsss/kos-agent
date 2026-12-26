/**
 * A message box: what is typed in it, and whether heard words are in
 * it. Voice.swift's HeardInBox and Unsent, the same rules: from the moment
 * heard words enter the box until it is empty, whatever is sent from it goes
 * as heard, however it was corrected or typed over. The words themselves are
 * read for one thing: two or more of them coming back whole in one step, an
 * undo or a paste, after the box was emptied.
 */

import { useMemo, useRef, useState } from "react";

import type { Unsent } from "./voice.js";

/** What a message sent from the box carries of the heard words that were put there. */
export interface HeardMark {
  /** Any of them heard while KOS worked this Chrome. */
  duringSession: boolean;
  /** When each thing was heard, epoch ms: KOS judges another device's session by it, not by when they are sent. */
  at: number[];
}

/** Words for the box, with their mark when they were heard. */
export interface Words {
  words: string;
  mark?: HeardMark;
}

export interface Draft {
  text: string;
  /** Heard words are in the box. */
  mark?: HeardMark;
  /** Heard phrases of two words or more that were in it, the latest last. */
  phrases: { words: string; mark: HeardMark }[];
}

export const EMPTY_DRAFT: Draft = { text: "", phrases: [] };
const REMEMBERED = 20;

const joinedMarks = (a: HeardMark, b: HeardMark | undefined): HeardMark => (b ? { duringSession: a.duringSession || b.duringSession, at: [...new Set([...a.at, ...b.at])] } : a);

/** The box changed, by any hand. Typed a letter at a time, words heard before are the owner's own. */
export function changed(d: Draft, text: string): Draft {
  const { mark: _was, ...rest } = d;
  if (!text.trim()) return { ...rest, text };
  const next = { ...d, text };
  if (text.length === d.text.length + 1) return next;
  const back = d.phrases.filter((p) => text.includes(p.words) && !d.text.includes(p.words));
  return back.length ? { ...next, mark: back.reduce((mark, p) => joinedMarks(p.mark, mark), d.mark)! } : next;
}

/** Words after what is in the box, a space between. */
export function joined(text: string, words: string): string {
  return !text.trim() ? words : /\s$/.test(text) ? text + words : `${text} ${words}`;
}

/** The box with words put in it, marked when they were heard. */
function put(d: Draft, text: string, added: Words[]): Draft {
  return added.reduce<Draft>((now, { words, mark }) => {
    if (!mark) return now;
    const phrases = words.trim().split(/\s+/).length > 1 ? [...now.phrases, { words, mark }].slice(-REMEMBERED) : now.phrases;
    return { ...now, mark: joinedMarks(mark, now.mark), phrases };
  }, changed(d, text));
}

/**
 * The box with words heard and not sent, or undefined where it does not take
 * them. Under the owner's press or hold they were speaking on purpose, and
 * the words follow what is there. What hands-free heard while KOS worked may
 * be the room's, and like all that could not be sent takes an empty box only.
 */
export function keptIn(d: Draft, unsent: Pick<Unsent, "words" | "duringSession" | "byHand"> & { why?: Unsent["why"] }, now = Date.now()): Draft | undefined {
  const { words, why, duringSession, byHand } = unsent;
  const follows = (why === "stopped" || why === "muted") && (byHand || !duringSession);
  if (why === "tookOver" || (d.text.trim() && !follows)) return undefined;
  return put(d, joined(d.text, words), [{ words, mark: { duringSession, at: [now] } }]);
}

/** The box with more dictated into it: after what is there, and heard from then on, as anything sent from it goes. */
export function dictated(d: Draft, words: string, duringSession: boolean, now = Date.now()): Draft {
  return put(d, joined(d.text, words), [{ words, mark: { duringSession, at: [now] } }]);
}

/** The box with words given back: ahead of what the owner has typed since, never in place of it and never dropped. */
export function backIn(d: Draft, back: Words[]): Draft {
  const words = back.map((b) => b.words).join("\n");
  return put(d, d.text.trim() ? `${words}\n${d.text}` : words, back);
}

/** A box's draft, and the ways its surface changes it. */
export interface HeardBox {
  draft: Draft;
  /** The box as it stands, for what is heard or given back between two renders. */
  now: () => Draft;
  put: (next: Draft) => void;
  /** Words by the owner's hand, or the surface's, in place of what is there. */
  setText: (next: string | ((was: string) => string)) => void;
}

export function useHeardBox(): HeardBox {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const held = useRef(draft);
  const ways = useMemo(() => {
    const now = (): Draft => held.current;
    const put = (next: Draft): void => {
      held.current = next;
      setDraft(next);
    };
    return { now, put, setText: (next: string | ((was: string) => string)) => put(changed(now(), typeof next === "string" ? next : next(now().text))) };
  }, []);
  return { draft, ...ways };
}
