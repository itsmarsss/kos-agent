/**
 * A message box: what is typed in it, and whether heard words are in
 * it. Voice.swift's HeardInBox and Unsent, the same rules: from the moment
 * heard words enter the box until it is empty, whatever is sent from it goes
 * as heard, however it was corrected or typed over. The words themselves are
 * read for one thing: two or more of them coming back whole in one step, an
 * undo or a paste, after the box was emptied.
 */

import type { BoxWords } from "@kos/shared";
import { useMemo, useRef, useState } from "react";

import type { Unsent } from "./voice.js";

/** What a message sent from the box carries of the heard words that were put there. */
export interface HeardMark {
  /** Any of them heard while KOS worked this Chrome. */
  duringSession: boolean;
  /** When each thing was heard, epoch ms: KOS judges another device's session by it, not by when they are sent. */
  at: number[];
}

/** What a message is said about: words picked out, and where from. */
export interface Quoted {
  text: string;
  from: string;
}

/** Words for the box, with their mark when they were heard. */
export interface Words {
  words: string;
  /** What they are said about. */
  quote?: Quoted;
  mark?: HeardMark;
  /** Beside heard words the owner's own hand was in them. */
  byHand?: true;
}

export interface Draft {
  text: string;
  /** What it is said about, given back with its words. */
  quote?: Quoted;
  /** Heard words are in the box. */
  mark?: HeardMark;
  /** Beside heard words the owner's own hand is in it. */
  byHand?: true;
  /** All of it is what a mute held, with nothing added since: what hands-free carries on. Anything else in the box waits for Send. */
  muted?: true;
  /** Heard phrases of two words or more that were in a box of the surface, the latest last: cut from one chat's and pasted in another's, they are heard still. */
  phrases: { words: string; mark: HeardMark }[];
  /** Heard words on lines of their own at the head of the box, over what the owner typed: the next such ones go under them. */
  heardAhead?: string;
}

export const EMPTY_DRAFT: Draft = { text: "", phrases: [] };
const REMEMBERED = 20;

const joinedMarks = (a: HeardMark, b: HeardMark | undefined): HeardMark => (b ? { duringSession: a.duringSession || b.duringSession, at: [...new Set([...a.at, ...b.at])] } : a);

/** The box, all of it left to a press of Send. */
export function waiting({ muted: _muted, ...d }: Draft): Draft {
  return d;
}

/** The box, about nothing but its words. */
export function unquoted({ quote: _quote, ...d }: Draft): Draft {
  return d;
}

/** The box changed, by any hand. Typed a letter at a time, words heard before are the owner's own. */
export function changed(d: Draft, text: string): Draft {
  const { mark: _was, byHand: _hand, quote: _quote, ...rest } = waiting(d);
  if (!text.trim()) return { ...rest, text };
  const next = { ...waiting(d), text };
  if (text.length === d.text.length + 1) return next;
  const back = d.phrases.filter((p) => text.includes(p.words) && !d.text.includes(p.words));
  return back.length ? { ...next, mark: back.reduce((mark, p) => joinedMarks(p.mark, mark), d.mark)! } : next;
}

/** The box as the owner's own hand changed it. One letter in place of everything in it is a draft begun anew. */
function typedOn(d: Draft, text: string): Draft {
  if ([...text.trim()].length === 1 && [...d.text].length > 2) return changed(changed(d, ""), text);
  const next = changed(d, text);
  return next.mark ? { ...next, byHand: true } : next;
}

/** What the box holds, for the row of controls under it (packages/shared's table): a file is the owner's own hand. */
export function wordsIn({ text, mark, byHand }: Draft, files = false): Exclude<BoxWords, "hearing"> {
  if (!text.trim()) return files ? "typed" : "none";
  return !mark ? "typed" : byHand || files ? "edited" : "heard";
}

/** Words after what is in the box, a space between. */
export function joined(text: string, words: string): string {
  return !text.trim() ? words : /\s$/.test(text) ? text + words : `${text} ${words}`;
}

/** The box with words put in it, marked when they were heard. */
function put(d: Draft, text: string, added: Words[]): Draft {
  const mine = (d.text.trim() !== "" && !d.mark) || added.some((a) => !a.mark || a.byHand);
  const next = added.reduce<Draft>((was, { words, mark, quote }) => {
    const now = quote && !was.quote ? { ...was, quote } : was;
    if (!mark) return now;
    const phrases = words.trim().split(/\s+/).length > 1 ? [...now.phrases, { words, mark }].slice(-REMEMBERED) : now.phrases;
    return { ...now, mark: joinedMarks(mark, now.mark), phrases };
  }, changed(d, text));
  return next.mark && mine ? { ...next, byHand: true } : next;
}

/**
 * The box with words heard and not sent; undefined where it does not take them: a
 * press took over from them, or hands-free takes only Stop, and what it heard is
 * the room's for an empty box alone. Under the owner's press or hold they were speaking on purpose, and,
 * stopped, muted or cut off, the words follow what is there, as they do words a mute held.
 * What hands-free heard while KOS worked may be the room's, and like all that
 * could not be sent never runs on from what is there: it stands on a line of its own, ahead of
 * what the owner typed, as words given back do. Cut off by an error, which is no act
 * of the owner's, what it heard follows heard words, never a draft they typed in.
 */
export function keptIn(d: Draft, unsent: Pick<Unsent, "words" | "duringSession" | "byHand"> & { why?: Unsent["why"] }, now = Date.now()): Draft | undefined {
  const { words, why, duringSession, byHand } = unsent;
  const act = why === "stopped" || why === "muted";
  const heardOnly = d.mark !== undefined && d.byHand !== true;
  const follows = byHand || (why !== "working" && (d.muted === true || (!duringSession && (act || heardOnly))));
  if (why === "tookOver" || (why === "working" && d.text.trim())) return undefined;
  const heard = { words, mark: { duringSession, at: [now] } };
  if (d.text.trim() && !follows) {
    const ahead = d.heardAhead !== undefined && d.text.startsWith(`${d.heardAhead}\n`) ? d.heardAhead : "";
    const after = heardOnly ? d.text : ahead;
    return { ...backIn(d, [heard], after), heardAhead: after ? `${after}\n${words}` : words };
  }
  const kept = put(d, joined(d.text, words), [heard]);
  return why === "muted" && (!d.text.trim() || d.muted) ? { ...kept, muted: true } : kept;
}

/**
 * The box with more dictated into it: after what is there, and heard from then on, as anything sent from it goes.
 * Words said after `after`, the owner having typed on since, stand between the two.
 */
export function dictated(d: Draft, words: string, duringSession: boolean, now = Date.now(), after = d.text): Draft {
  const since = d.text.startsWith(after) ? d.text.slice(after.length).trimStart() : "";
  const text = since ? joined(joined(after, words), since) : joined(d.text, words);
  return put(d, text, [{ words, mark: { duringSession, at: [now] } }]);
}

/** Words for a box that is about `quote` already: a box has one, so what these are said about, being another, goes in the words. */
export function besideQuote(quote: Quoted | undefined, words: Words): Words {
  const { quote: mine, ...rest } = words;
  return !quote || !mine || mine.text === quote.text ? words : { ...rest, words: `> ${mine.text.replace(/\n/g, "\n> ")}\n\n${words.words}` };
}

/**
 * The box with words given back: ahead of what the owner has typed since, never in place of it and never dropped.
 * `after`, what the box begins with that they go behind: words given back before that were said before them.
 */
export function backIn(d: Draft, given: Words[], after = ""): Draft {
  const back = given.reduce<Words[]>((all, w) => [...all, besideQuote(d.quote ?? all.find((b) => b.quote)?.quote, w)], []);
  const since = after ? d.text.slice(after.length + 1) : d.text;
  return put(d, [...(after ? [after] : []), ...back.map((b) => b.words), ...(since.trim() ? [since] : [])].join("\n"), back);
}

/** The box of each chat, the one shown now by default, and the ways its surface changes it. */
export interface HeardBox {
  /** The chat shown, and what makes it the same one: a new chat keeps its seat when it gets its name. */
  chat: string;
  seat: string;
  draft: Draft;
  /** A box as it stands, for what is heard or given back between two renders, or for a chat left since. */
  now: (chat?: string) => Draft;
  put: (next: Draft, chat?: string) => void;
  /** Words by the owner's hand, or the surface's, in place of what is there. */
  setText: (next: string | ((was: string) => string)) => void;
}

/** The boxes of a surface that is drawn anew without its page going (another page of the dashboard's opened): in memory, and no longer. */
export interface Drafts {
  boxes: Map<string, Draft>;
  phrases: Draft["phrases"];
}
export const newDrafts = (): Drafts => ({ boxes: new Map(), phrases: [] });

/** Whether a box is of no chat made or shown yet: "", or, where several KOS are talked to, one of them alone ("id/"). */
const isNext = (chat: string): boolean => chat === "" || chat.endsWith("/");
/** Whether the box of no chat yet is that of `chat`, now that it is shown: one of its own KOS's. */
export const becomes = (was: string, chat: string): boolean => was !== chat && isNext(was) && chat.startsWith(was);

/**
 * A draft for each chat, so what was typed or heard in one never stands in
 * another's box. With no chat shown yet it is the next one's.
 */
export function useHeardBox(chat = "", seat = chat, kept?: Drafts): HeardBox {
  const [drafts] = useState(() => kept ?? newDrafts());
  const at = useRef({ chat, seat });
  const [, draw] = useState(0);
  const was = at.current;
  if (was.chat !== chat) {
    const left = drafts.boxes.get(was.chat);
    if (left && (becomes(was.chat, chat) || was.seat === seat)) {
      drafts.boxes.delete(was.chat);
      const { text, mark, byHand, quote } = left;
      const has = drafts.boxes.get(chat);
      // The same box under its name, unless there is one of that name already.
      drafts.boxes.set(chat, !text || (!has?.text && was.seat === seat) ? left : backIn({ ...(has ?? EMPTY_DRAFT), phrases: drafts.phrases }, [{ words: text, ...(quote ? { quote } : {}), ...(mark ? { mark } : {}), ...(byHand ? { byHand } : {}) }]));
    }
  }
  at.current = { chat, seat };
  const ways = useMemo(() => {
    const of = (named: string | undefined): string => named || at.current.chat;
    const now = (named?: string): Draft => ({ ...(drafts.boxes.get(of(named)) ?? EMPTY_DRAFT), phrases: drafts.phrases });
    const put = (next: Draft, named?: string): void => {
      drafts.boxes.set(of(named), next);
      drafts.phrases = next.phrases;
      draw((n) => n + 1);
    };
    return { now, put, setText: (next: string | ((was: string) => string)) => put(typedOn(now(), typeof next === "string" ? next : next(now().text))) };
  }, [drafts]);
  return { chat, seat, draft: ways.now(chat), ...ways };
}
