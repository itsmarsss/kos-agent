import { ASK, askCame, askLeft, askRisk, CHAT_COMMANDS, endUndone, parseChatMode, QUEUED_STORY, readStepLine, STEP_MARK, tieAsks, type AskView, type ChatMode, startsChat, type StepAsk, type StoryStep } from "@kos/shared";

import type { HeardMark, Words } from "@kos/kit";
import { keep, frameOf, picturesOf, type Pictured } from "./frames.js";
import type { ConsentRequest } from "./worker.js";

/**
 * The side panel's chat as KOS tells it: what it shows, what is on its way,
 * and the turn on the go, each call from KOS folded into the chat as it
 * stood. Kept apart from the panel's drawing so every call can be tried on
 * its own.
 */

/** What the owner quoted with their words, and where from: a page's address once sent, its site while selected. */
export interface Quote {
  text: string;
  from: string;
}

/** One of the owner's messages, as everything here tells it apart: the id it went with, or its words, from a KOS that knows no ids. */
export type Key = string;

/** A line of the chat as KOS shows it; `line` is KOS's count of the owner's messages, on one that may be said again (nameOf); `at` is when a line of words was said, epoch ms, absent for one kept before lines kept their time. */
export type Line =
  | { role: "you"; text: string; mid?: string; line?: number; files?: string[]; quote?: Quote; at?: number }
  | { role: "kos"; text: string; at?: number }
  | { role: "note"; text: string; at?: number }
  | { role: "steps"; steps: Step[] };

/** One of the owner's messages as KOS is told of it: its number, and the id or the time it was seen with. */
export type Named = { line: number } & ({ seen: string } | { at: number });
type Yours = Extract<Line, { role: "you" }>;

/** What names a message to KOS; none for one it does not let be said again. */
export function nameOf({ line, mid, at }: Yours): Named | undefined {
  if (line === undefined) return undefined;
  return mid !== undefined ? { line, seen: mid } : at ? { line, at } : undefined;
}

/** Where a message stands in the chat now, by what it was seen with: its number may have moved. */
export const placeOf = (lines: Line[], of: Named): number => lines.findIndex((l) => l.role === "you" && ("seen" in of ? l.mid === of.seen : l.at === of.at));

/** A step of a turn, with the frame id of what it saw when it kept a picture. */
export interface Step {
  summary: string;
  /** How it ended when it did not simply run; from a KOS before it, only that it failed. */
  end?: string;
  failed?: true;
  frame?: number;
  /** How long it ran, ms, when it was timed. */
  ms?: number;
}

export interface Approval extends Partial<Omit<AskView, "title">> {
  id: string;
  /** Which card of this ask's it is, when it was answered and came back. */
  came?: number;
  /** The chat it is asked in, as KOS says: what keeps it up once that chat is shown. */
  chat?: string;
  tool: string;
  /** The action in words, its ids named. */
  summary?: string;
  /** What the card leads with: the step's purpose, or what a run of actions acts on. */
  title?: string;
  /** Who asks, by the name the owner knows the chat by. */
  asker?: string;
  args?: string;
  /** Every action a step said by its purpose takes, which the arguments, cut to fit, may not reach. */
  mechanics?: string;
  why?: string;
  reason?: string;
  /** When it lapses if nobody decides, epoch ms. */
  expiresAt?: number;
  /** Why KOS did not take the last yes to it. */
  refused?: string;
}

/**
 * An ask as the panel's card lays it out: all the host sent, so no warning
 * and no post is left behind by being left out of a list here. An older
 * host sends the rule's words alone, and may send no title.
 */
export function askShown(approval: Approval): AskView {
  const risk = approval.risk ?? askRisk(approval.reason);
  return { ...approval, title: approval.title ?? approval.summary ?? approval.tool, ...(risk ? { risk } : {}) };
}

/** Something said in the chat's run that is not in its words, kept after the exchange it came in. */
export interface Extra {
  after: number;
  text: string;
  /** The owner's message it is about, when KOS says: it goes under it, wherever that is. */
  said?: Key;
  from?: string;
  /** A turn held on the owner: true until the chat moves on. */
  waiting?: true;
}

export interface Chat {
  conversation: string | null;
  /** Counts the times another chat was shown in this one's place: the first, given its name, is the same one. */
  seat: number;
  title: string;
  lines: Line[];
  /** The owner's words on their way, until the chat has them. */
  sending: Key[];
  /** The words of those with an id. */
  texts: Record<Key, string>;
  /** Which of them wait behind the turn that runs, as KOS says. */
  queued: Key[];
  /** Which of them were sent from this panel, and how: only these are given back here, and heard ones as heard. */
  own: Mine[];
  /** One of those on its way is said in place of a message of the chat's: that one, and what followed it, is not drawn meanwhile. */
  again?: { key: Key; of: Named };
  /** KOS lets a message be said again, and one that waits taken back. */
  rewinds?: true;
  /** While none is shown, the chat the first status about words on their way named: the one they are on their way to. */
  upcoming?: string;
  /** Words went since a chat was last shown: the next one shown from none is theirs, unless a status named another. */
  unshown?: true;
  /** The story of each turn on the go, under the words it is about: one running, and one said meanwhile. */
  stories: Extra[];
  working: boolean;
  /** KOS showed the chat with a turn running in it, told right after: nothing is offered to ask until it ends. */
  running?: true;
  /** The words of the turn on the go, and when KOS took them: a turn queued behind another starts its own clock once that is over. */
  taken?: { said: Key; at: number };
  extras: Extra[];
  asks: Approval[];
  /** The running turn's asks, each with its step in the story of these words, kept past its card. */
  stepAsks: (StepAsk & { story?: Key })[];
  consent?: ConsentRequest;
  /** Words KOS did not run (a turn that failed, a Stop that took them first), back for the owner to send again: the box takes them, and says so (unsentTaken). */
  unsent?: Words[];
  /** The chat's mode: Ask, or Auto within its bounds. */
  mode: ChatMode;
  /** The steps' pictures, by frame id: sent as each step ran, and with the chat as it stands. */
  pictures: Map<number, Pictured>;
  /** The pictures of each turn on the go, by the owner's words it is about. */
  live: { said?: Key; frames: number[] }[];
  /** What KOS says the chat waits on: the owner allowing a session, or deciding an approval. */
  waiting?: "consent" | "approval";
  /** The owner has control of the chat's session: KOS waits for them to hand it back. */
  held: boolean;
  /** The chat read text the owner did not write. */
  outside: boolean;
}

/** Words sent from this panel, and the id they went with. */
export type Mine = Words & { id?: string };
export const mineKey = (o: Mine): Key => o.id ?? o.words;
const lineKey = (l: { text: string; mid?: string }): Key => l.mid ?? l.text;
/** What a message on its way says. */
export const wordsOf = (c: Pick<Chat, "texts">, key: Key): string => c.texts[key] ?? key;

export const EMPTY: Chat = { conversation: null, seat: 0, title: "Chrome", lines: [], sending: [], texts: {}, queued: [], own: [], working: false, extras: [], stories: [], asks: [], stepAsks: [], mode: ASK, pictures: new Map(), live: [], held: false, outside: false };

/**
 * A story as the panel draws it: its steps, and what KOS says, its paragraphs
 * as they were said. A KOS that sends only the end of a long story starts it
 * with "…": its first line is then a fragment, left out where more follows.
 */
export function storyParts(story: string, asks: readonly StepAsk[] = []): { steps: StoryStep[]; words: string } {
  const all = story.split("\n");
  const steps: StoryStep[] = [];
  const words: string[] = [];
  for (const line of story.startsWith("…") && all.length > 1 ? all.slice(1) : all) {
    if (!line.startsWith(STEP_MARK)) {
      words.push(line);
      continue;
    }
    steps.push(readStepLine(line));
    // What is said after a step is another paragraph than what was said before it.
    words.push("");
  }
  return { steps: endUndone(steps, asks), words: words.join("\n").trim() };
}

const yours = (lines: Line[]): number => lines.filter((l) => l.role === "you").length;

/** The commands the panel can run, as its / menu offers them: the dashboard's own left out. */
export const PANEL_COMMANDS = CHAT_COMMANDS.filter((c) => c.where !== "dashboard");

/** Whether the owner's words name one of the panel's commands; anything else, "/etc/hosts" too, is a message. */
export function isCommand(said: string): boolean {
  const word = /^\/(\S+)/.exec(said.trim())?.[1]?.toLowerCase();
  return startsChat(said) || (word !== undefined && PANEL_COMMANDS.some((c) => c.name === word));
}

/** Whether words typed to a KOS lift a Stop pressed on it: all but /trust, in any case, as KOS reads it, which loosens one thing, not two. */
export function liftsStop(said: string): boolean {
  return !/^\/trust(\s|$)/i.test(said.trim());
}

/**
 * The owner's words, sent. A command (/new, /switch) is never in the chat's
 * words, so it waits for nothing but its answer. The turn already running
 * keeps its story: these words go to it at its next step, or run after it.
 * `mark`: they were heard, and are never a command; `byHand`, and typed on. `id`: what they went with.
 */
export function sent(c: Chat, said: string, mark?: HeardMark, byHand?: boolean, id?: string): Chat {
  if (!mark && isCommand(said)) return { ...c, working: true, unsent: undefined };
  return { ...c, sending: [...c.sending, id ?? said], ...(id !== undefined ? { texts: { ...c.texts, [id]: said } } : {}), own: [...c.own, { words: said, ...(id !== undefined ? { id } : {}), ...(mark ? { mark } : {}), ...(mark && byHand ? { byHand: true } : {}) }], unshown: true, working: true, unsent: undefined };
}

/** One of the owner's messages said again in its place, with other `words` or its own, which are never given back: they are the chat's. */
export function saidAgain(c: Chat, of: Named, id: string, words?: Words): Chat {
  const was = c.lines[placeOf(c.lines, of)];
  const text = words?.words ?? (was?.role === "you" ? was.text : "");
  return { ...c, sending: [...c.sending, id], texts: { ...c.texts, [id]: text }, own: words ? [...c.own, { ...words, id }] : c.own, again: { key: id, of }, working: true, unsent: undefined };
}

/** The message another on its way is said in place of, where the chat holds it still. */
export function replacedBy(c: Chat, key: Key): Yours | undefined {
  const was = c.again?.key === key ? c.lines[placeOf(c.lines, c.again.of)] : undefined;
  return was?.role === "you" ? was : undefined;
}

/** The chat as it is drawn: without what a message on its way replaces. */
export function drawn(c: Chat): Chat {
  const at = c.again && c.sending.includes(c.again.key) ? placeOf(c.lines, c.again.of) : -1;
  return at < 0 ? c : { ...c, lines: c.lines.slice(0, at) };
}

/** The chat of a KOS that knows messages by no ids: those sent before it said so go by their words. */
export function withoutIds(c: Chat): Chat {
  if (!c.own.some((o) => o.id !== undefined)) return c;
  return { ...c, sending: c.sending.map((key) => wordsOf(c, key)), queued: c.queued.map((key) => wordsOf(c, key)), texts: {}, own: c.own.map(({ id: _id, ...o }) => o) };
}

/** What a status may say beyond the chat's state: one with none of these says the state alone. */
const STATUS_WORDS = ["said", "taken", "story", "more", "error", "frame"];

/**
 * A status from KOS folded into the chat: the state it says, then a step's
 * picture, the owner's words taken, or the turn's story. One about another
 * chat leaves this one as it was.
 */
export function statused(c: Chat, message: Record<string, unknown>): Chat {
  if (!isShown(c, message)) return c;
  const { mid, said } = message;
  if (typeof mid !== "string") return folded(c, message);
  // By its id from here on, its words beside it.
  return folded(typeof said === "string" ? { ...c, texts: { ...c.texts, [mid]: said } } : c, { ...message, said: mid });
}

/** `said` is the message's key. */
function folded(c: Chat, message: Record<string, unknown>): Chat {
  const s = stated(noted(c, message), message);
  // A step's picture, on its own: the story it belongs to is told apart.
  if (message["frame"] !== undefined) return framed(s, message);
  if (message["taken"] === true) return took(s, message);
  // The state alone: what the chat waits on, and who holds it.
  if (!STATUS_WORDS.some((k) => k in message)) return s;
  return storied(s, message);
}

/** Whether a call from KOS is about the chat shown: one it names as another chat is not. */
export function isShown(c: Chat, message: Record<string, unknown>): boolean {
  const about = message["chat"];
  return typeof about !== "string" || c.conversation === null || about === c.conversation;
}

/** While none is shown, the chat the first status about words on their way names: where those words went. */
function noted(c: Chat, message: Record<string, unknown>): Chat {
  const chat = message["chat"];
  const said = message["said"];
  if (c.conversation !== null || c.upcoming !== undefined || typeof chat !== "string") return c;
  return typeof said === "string" && c.sending.includes(said) ? { ...c, upcoming: chat } : c;
}

/** The chat's state as a status says it: what it waits on, whether the owner holds it, and whether it read outside text. A status without them clears them. */
function stated(c: Chat, message: Record<string, unknown>): Chat {
  const waiting = message["waiting"] === "consent" || message["waiting"] === "approval" ? message["waiting"] : undefined;
  // Decided: what said it waited is over with it.
  const extras = c.waiting !== undefined && waiting === undefined && c.extras.some((x) => x.waiting) ? c.extras.filter((x) => !x.waiting) : c.extras;
  return { ...c, extras, waiting, held: message["held"] === true, outside: message["outside"] === true };
}

/**
 * The chat as KOS says it stands now: the owner's words that arrived leave
 * the waiting ones, and a finished turn's steps are in the chat itself.
 * Another chat than the one shown, the first one made from none too, starts
 * afresh: nothing on its way to the last one is on its way to this, though
 * words sent while none was shown are on their way to the first: the chat a
 * status named them in, or, before any did, the first one shown. An ask
 * made in the chat now shown stays, though it came before it was: the first
 * chat's first turn can ask while the panel still shows none.
 */
export function shown(c: Chat, message: Record<string, unknown>): Chat {
  const conversation = (message["conversation"] as string | null) ?? null;
  const lines = (message["messages"] as Line[]) ?? [];
  const fresh = conversation !== c.conversation;
  const elsewhere = fresh && !(c.conversation === null && (c.upcoming !== undefined ? c.upcoming === conversation : c.unshown === true));
  const said = lines.filter((l): l is Extract<Line, { role: "you" }> => l.role === "you").map(lineKey);
  // Words sent while no chat was shown are on their way to the chat they went in: still waiting until it has them.
  const sending = elsewhere ? [] : c.sending.filter((t) => !said.includes(t));
  const notice = message["notice"] as { text: string; from?: string; waiting?: true; said?: string; mid?: string } | undefined;
  const about = notice?.mid ?? notice?.said;
  // A wait said before is over once the chat is shown again: decided, or still asked in its own card.
  // What came with the exchanges a message was said in place of went with them.
  const redone = c.again ? said.indexOf(c.again.key) : -1;
  const kept = fresh ? [] : c.extras.filter((x) => !x.waiting && (redone < 0 || x.after <= redone || x.said === c.again?.key));
  const extras = [
    ...kept,
    // A new chat is its own answer: empty, with the things to ask.
    ...(notice && !startsChat(notice.said ?? "") ? [{ after: yours(lines), text: notice.text, ...(about ? { said: about } : {}), ...(notice.from ? { from: notice.from } : {}), ...(notice.waiting ? { waiting: true as const } : {}) }] : []),
  ];
  // Answered by KOS's words after the owner's, or by an answer outside them; a wait on the owner or words the turn heard leave it running.
  const owed = pending(sending, extras);
  // A KOS that knows ids says when a turn runs in the chat it shows: with none, and nothing owed or asked, it ended, though nothing came of it here.
  const ended = message["ids"] === true && message["running"] !== true && !notice?.waiting && !c.asks.length && c.waiting === undefined;
  const answered = !owed.length && (ended || (notice !== undefined && !notice.waiting) || lines.at(-1)?.role === "kos");
  const now = nextUp({
    ...c,
    // Shown none again, the words still wait for the first chat.
    ...(conversation !== null ? { upcoming: undefined, unshown: undefined } : {}),
    conversation,
    seat: c.seat + (elsewhere ? 1 : 0),
    title: String(message["title"] ?? "Chrome"),
    outside: message["outside"] === true,
    running: message["running"] === true ? true : undefined,
    // A KOS from before modes says only whether the chat acts alone.
    mode: parseChatMode(message["mode"]) ?? (message["auto"] === true ? { mode: "auto" } : ASK),
    lines,
    sending,
    texts: Object.fromEntries(Object.entries(c.texts).filter(([key]) => sending.includes(key))),
    queued: c.queued.filter((t) => sending.includes(t)),
    own: c.own.filter((o) => sending.includes(mineKey(o))),
    again: c.again && sending.includes(c.again.key) ? c.again : undefined,
    rewinds: message["rewind"] === true ? true : undefined,
    extras,
    working: owed.length > 0 || (c.working && !answered && !elsewhere),
    // A turn of the chat left is not this one's; one this chat shows answered has its words there, never twice.
    // One a notice answers (a blob's, whose words this chat never holds) is said there, under its name.
    stories: c.stories.filter((x) => !elsewhere && !(x.said !== undefined && ((notice !== undefined && !notice.waiting && about === x.said) || answerIn(lines, x.said)))),
    pictures: keep(fresh ? new Map() : c.pictures, picturesOf(message)),
    ...(answered || elsewhere ? { stories: [], live: [] } : {}),
    ...(fresh ? { asks: c.asks.filter((a) => a.chat !== undefined && a.chat === conversation) } : {}),
  });
  return answered || elsewhere ? untold(now) : now;
}

/** Whether the turn on these words may still run: its story stands, or nothing in the chat answers them. */
const onTheGo = (c: Chat, said: string): boolean => c.stories.some((x) => x.said === said) || c.sending.includes(said) || awaiting(c.lines, said);

/** The turn on the go and when it began: one that runs keeps its clock, whatever is said behind it. */
const clockOf = (c: Chat, said: string, since = Date.now()): { said: string; at: number } => (c.taken && c.working && (c.taken.said === said || onTheGo(c, c.taken.said)) ? c.taken : { said, at: since });

/** The turn that ran is over and words wait behind it: theirs is next, on a clock of its own. */
function nextUp(c: Chat): Chat {
  const next = pending(c.sending, c.extras)[0];
  return c.taken && c.working && next !== undefined && !onTheGo(c, c.taken.said) ? { ...c, taken: { said: next, at: Date.now() } } : c;
}

/** An approval to decide here, kept with the chat it is asked in; one asked in another chat than the one shown is not this one's. */
export function asked(c: Chat, message: Record<string, unknown>): Chat {
  if (!isShown(c, message)) return c;
  const chat = typeof message["chat"] === "string" ? message["chat"] : undefined;
  const approval: Approval = { ...(message["approval"] as Approval), ...(chat !== undefined ? { chat } : {}) };
  const up = c.asks.find((a) => a.id === approval.id);
  const card = up ? { ...approval, came: up.came } : newCard(approval);
  return cameIn({ ...c, asks: [...c.asks.filter((a) => a.id !== approval.id), card] }, card);
}

let cards = 0;
/** An ask whose card is not up, as a card of its own: the one it had may still be leaving, answered, and takes no more presses. */
const newCard = (ask: Approval): Approval => ({ ...ask, came: ++cards });

/** An ask's card came, or came back: tied to its step while that waits. */
const cameIn = (c: Chat, ask: Approval): Chat => tied({ ...c, stepAsks: askCame(c.stepAsks, ask.id, ask.summary ?? ask.title ?? "") });

/** The turn is over, or another chat's shown: its asks are let go, but those whose card is still up. */
const untold = (c: Chat): Chat => ({ ...c, stepAsks: c.stepAsks.filter((a) => (a.step ? c.stories.some((x) => x.said === a.story) : c.asks.some((o) => o.id === a.id))) });

/** The asks as the latest story stands: each tied to its step, and those whose story is over let go. One pressed here has no card and is still asked for until KOS settles it: another is not to take its step for its own. */
function tied(c: Chat): Chat {
  if (!c.stepAsks.length) return c;
  const story = c.stories.at(-1);
  const kept = c.stepAsks.filter((a) => !a.step || c.stories.some((x) => x.said === a.story));
  if (!story) return { ...c, stepAsks: kept };
  const here = (a: Chat["stepAsks"][number]): boolean => !a.step || a.story === story.said;
  const now = tieAsks(storyParts(story.text).steps, kept.filter(here), story.text.startsWith("…"));
  return { ...c, stepAsks: [...kept.filter((a) => !here(a)), ...now.map((a) => (a.step && story.said !== undefined ? { ...a, story: story.said } : a))] };
}

/** A story's steps and words as they stand, a step whose ask was refused ended. */
export const toldNow = (c: Pick<Chat, "stepAsks">, story: Extra): ReturnType<typeof storyParts> => storyParts(story.text, c.stepAsks.filter((a) => a.story === story.said));

/** An ask decided or lapsed: off its card, which a press here took down already, and a call that will not run is ended in the running story. */
export function settled(c: Chat, message: Record<string, unknown>): Chat {
  const id = String(message["approval"]);
  const end = message["outcome"] === "denied" ? "denied" : message["outcome"] === "expired" ? "lapsed" : undefined;
  return { ...c, asks: c.asks.filter((a) => a.id !== id), stepAsks: askLeft(c.stepAsks, id, end) };
}

/**
 * The owner's words, taken by KOS. Ones said somewhere else (on the
 * dashboard, in another Chrome) show here on their way, as if typed here,
 * and the turn on them is told as it goes. What KOS took as a command
 * (/new, /stop) is never in the chat's words, so it is never on its way to
 * them: its answer is all it waits for.
 */
function took(c: Chat, message: Record<string, unknown>): Chat {
  const said = typeof message["said"] === "string" ? message["said"] : undefined;
  if (said !== undefined && tookAsCommand(message, said)) return { ...c, sending: c.sending.filter((t) => t !== said), queued: c.queued.filter((t) => t !== said), own: c.own.filter((o) => mineKey(o) !== said) };
  if (!said || message["conversation"] !== c.conversation) return c;
  const byId = message["mid"] !== undefined && c.lines.some((l) => l.role === "you" && l.mid === said);
  const shown = c.sending.includes(said) || byId || awaiting(c.lines, said);
  // When the turn began, as KOS says: a panel opened or found again mid-turn keeps its clock.
  const since = typeof message["since"] === "number" ? message["since"] : undefined;
  return { ...c, sending: shown ? c.sending : [...c.sending, said], working: true, taken: clockOf(c, said, since) };
}

/** Whether KOS took the words as a command, as it says; a KOS from before it said so took any words starting with "/" as one. */
function tookAsCommand(message: Record<string, unknown>, said: string): boolean {
  return "command" in message ? message["command"] === true : said.startsWith("/");
}

/** The owner's words are the chat's latest and not yet answered: the turn on them is in the chat already. */
function awaiting(lines: Line[], said: string): boolean {
  const words = lines.flatMap((l) => (l.role === "you" ? [lineKey(l)] : []));
  return words.at(-1) === said && answeredWith(lines, words.length) < 0;
}

/** A story told in pieces, whole again: what stands of the one the panel has, and what follows it. None when the panel does not have it: the next comes whole. */
function pieced(c: Chat, message: Record<string, unknown>, said: string | undefined): string | undefined {
  const has = [...(c.stories.find((x) => x.said === said)?.text ?? "")];
  const keep = typeof message["keep"] === "number" ? message["keep"] : 0;
  return has.length < keep ? undefined : has.slice(0, keep).join("") + String(message["more"]);
}

function storied(c: Chat, message: Record<string, unknown>): Chat {
  const said = typeof message["said"] === "string" ? message["said"] : undefined;
  const story = typeof message["more"] === "string" ? pieced(c, message, said) : message["story"];
  if (typeof message["more"] === "string" && story === undefined) return c;
  if (typeof message["error"] === "string") {
    // One message a Stop took before KOS read it, as it stood: it alone goes back. The turn that was stopped is not
    // this status's to end, and its own words are not given back: sent again, they would run the stopped task again.
    if (typeof message["unread"] === "string") {
      const elsewhere = message["elsewhere"] === true;
      // Another panel of this Chrome's takes them (the worker says which). The same words from here are another message,
      // still on their way.
      if (elsewhere && c.own.some((o) => mineKey(o) === said)) return c;
      const { chat: rest, own } = without(c, said);
      // The turn that was stopped may be over already, these words then all there was to wait for.
      const chat = { ...rest, working: c.working && (rest.stories.length > 0 || pending(rest.sending, rest.extras).length > 0 || (c.taken !== undefined && onTheGo(rest, c.taken.said))) };
      if (elsewhere) return chat;
      // Not sent from here, their panel closed since or this one opened again, how they were said is not known: they
      // are taken for heard.
      const mark = own ? own.mark : { duringSession: true, at: [Date.now()] };
      const words = message["unread"];
      const byHand = mark !== undefined && own !== undefined && (own.byHand === true || words !== own.words);
      return { ...chat, unsent: [...(c.unsent ?? []), { words, ...(mark ? { mark } : {}), ...(byHand ? { byHand } : {}) }] };
    }
    // A failed turn: its words go back to the owner. What waits behind it is still KOS's to run.
    if (said !== undefined && c.sending.includes(said)) {
      const { chat, own } = without(c, said);
      return { ...chat, working: false, stories: [], live: [], ...(own ? { unsent: [...(c.unsent ?? []), own] } : {}) };
    }
    // Of a message this chat is not waiting for: what it does wait for is still on its way.
    return said === undefined ? givenBack(c) : { ...c, working: c.sending.length > 0, stories: c.stories.filter((x) => x.said !== said) };
  }
  // That turn is done; one still going, or words still waiting, keep the foot. One that names no words ends them all.
  if (story === null) {
    c = { ...c, running: undefined };
    if (said === undefined) return untold({ ...c, working: false, stories: [] });
    const stories = c.stories.filter((x) => x.said !== said);
    const next = pending(c.sending, c.extras).find((t) => t !== said);
    const over = { ...c, stories };
    return { ...(stories.length ? over : untold(over)), working: stories.length > 0 || next !== undefined, queued: c.queued.filter((t) => t !== said), ...(c.taken?.said === said && next !== undefined ? { taken: { said: next, at: Date.now() } } : {}) };
  }
  if (typeof story !== "string") return { ...c, working: false };
  // Behind the turn that runs, told in words older apps draw: said under the message, and no story of its own.
  if (said !== undefined && story === QUEUED_STORY) return { ...c, working: true, queued: [...c.queued.filter((t) => t !== said), said] };
  const after = anchorOf(c, said);
  // The steps a finished turn already shows, told once more as it closed: nothing new. A turn on no words of the owner's
  // (one KOS started, told to a panel that opened meanwhile) is never one that closed: its story is of a turn running now.
  if (said !== undefined && !c.sending.includes(said) && answeredWith(c.lines, after) >= stepsIn(story)) return c;
  const from = typeof message["from"] === "string" ? message["from"] : undefined;
  const next: Extra = { after, text: story, ...(said !== undefined ? { said } : {}), ...(from !== undefined ? { from } : {}) };
  const others = c.stories.filter((x) => (said !== undefined ? x.said !== said : x.after !== after));
  return tied({ ...c, working: true, stories: [...others, next], queued: c.queued.filter((t) => t !== said), ...(said !== undefined ? { taken: clockOf(c, said) } : {}) });
}

/** A step's picture as the turn takes it: kept, and shown with the story of the words it is about. */
function framed(c: Chat, message: Record<string, unknown>): Chat {
  const frame = frameOf(message);
  if (!frame || message["conversation"] !== c.conversation) return c;
  const said = typeof message["said"] === "string" ? message["said"] : undefined;
  const at = c.live.findIndex((x) => x.said === said);
  const entry = at >= 0 ? c.live[at]! : { ...(said !== undefined ? { said } : {}), frames: [] };
  const next = { ...entry, frames: [...entry.frames.filter((id) => id !== frame[0]), frame[0]] };
  return { ...c, pictures: keep(c.pictures, [frame]), live: at >= 0 ? c.live.map((x, i) => (i === at ? next : x)) : [...c.live, next] };
}

/** The chat with these words of the owner's no longer on their way, and nothing working on them. */
export function notSent(c: Chat, said: Key): Chat {
  const { chat } = without(c, said);
  return { ...chat, working: chat.sending.length > 0 || chat.stories.length > 0 };
}

/** Words that went from this panel and were never taken, back in the box for the owner to send again; nothing works on them. Another device's are that device's to give back. */
export function givenBack(c: Chat): Chat {
  return { ...c, working: false, stories: [], live: [], sending: [], again: undefined, queued: [], own: [], ...(c.own.length ? { unsent: [...(c.unsent ?? []), ...c.own] } : {}) };
}

/**
 * The chat with one message no longer on its way, the latest of those words
 * where they were said twice, and how it went when it went from here: a
 * heard one first, so that none given back loses its mark.
 */
function without(c: Chat, said: string | undefined): { chat: Chat; own?: Words } {
  const at = said === undefined ? -1 : c.sending.lastIndexOf(said);
  if (at < 0) return { chat: c };
  const ours = c.own.filter((o) => mineKey(o) === said);
  const own = ours.filter((o) => o.mark).at(-1) ?? ours.at(-1);
  return { chat: { ...c, sending: c.sending.filter((_, i) => i !== at), again: c.again?.key === said ? undefined : c.again, queued: c.queued.filter((t) => t !== said), own: c.own.filter((o) => o !== own) }, ...(own ? { own } : {}) };
}

/** The words on their way that nothing has answered: a blob's answer is a notice, and the words it answers never come to the chat. */
function pending(sending: string[], extras: Extra[]): string[] {
  const owed = [...sending];
  for (const x of extras) {
    const at = x.said !== undefined && !x.waiting ? owed.indexOf(x.said) : -1;
    if (at >= 0) owed.splice(at, 1);
  }
  return owed;
}

/** The box has the words given back: they are not given again. */
export function unsentTaken(c: Chat): Chat {
  if (c.unsent === undefined) return c;
  const { unsent: _taken, ...rest } = c;
  return rest;
}

/** The owner's messages in order, said and on their way: what a story or a notice is placed under. */
export const yourWords = (c: Pick<Chat, "lines" | "sending">): Key[] => [...c.lines.flatMap((l) => (l.role === "you" ? [lineKey(l)] : [])), ...c.sending];

/** The exchange the owner's words began, counted from one; the latest exchange when they are not there. */
function anchorOf(c: Pick<Chat, "lines" | "sending">, said: string | undefined): number {
  const words = yourWords(c);
  const at = said !== undefined ? words.lastIndexOf(said) : -1;
  return at >= 0 ? at + 1 : words.length;
}

/** The owner's latest such words have KOS's answer somewhere under them. */
function answerIn(lines: Line[], said: string): boolean {
  const at = lines.map((l) => l.role === "you" && lineKey(l) === said).lastIndexOf(true);
  return at >= 0 && lines.slice(at + 1).some((l) => l.role === "kos");
}

const stepsIn = (story: string): number => story.split("\n").filter((l) => l.startsWith(STEP_MARK)).length;

/** How many steps the exchange after the owner's n-th words shows, once KOS has answered it; -1 before. */
function answeredWith(lines: Line[], n: number): number {
  let seen = 0;
  let steps = 0;
  let answered = false;
  for (const line of lines) {
    if (line.role === "you") seen++;
    else if (seen === n && line.role === "steps") steps += line.steps.length;
    else if (seen === n && line.role === "kos") answered = true;
  }
  return answered && seen === n ? steps : -1;
}


/** An ask given back to the panel (a yes with a code that could not go): shown again once, nothing running for it. */
export function givenBackAsk(chat: Chat, ask: Approval | undefined): Chat {
  if (!ask || chat.asks.some((a) => a.id === ask.id)) return chat;
  return cameIn({ ...chat, asks: [...chat.asks, newCard(ask)], working: false }, ask);
}
