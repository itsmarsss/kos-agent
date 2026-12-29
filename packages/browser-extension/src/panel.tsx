import { briefModel, MESSAGE_MENU_LOOK, ownLineState, CHAT_HEAD_WORDS, KOS_SEED, MESSAGE_WORDS, readStepEnd, STEP_MARK, stepTime, timeMarks, turnFoot, writeRef, workingLine, type ChatMode, mayBeginSecret, mayKeep, MESSAGE_MENU_WORDS, newMessageId, type HadMessage, CHAT_ASKS, startsChat, type ChatLink, chatAgeSaid, type StoryStep } from "@kos/shared";
import { AskCard, backIn, BoxLine, type BoxModel, BrowserRecognizer, browserSpeech, CalendarIcon, ChatHead, ChatHeadButton, ChevronDown, Chips, Collapse, ComposeIcon, COMPOSER_ROWS, Countdown, DeskMenus, dictated, ease, type Edited, type Editing, EditingLine, Elapsed, EMPTY_DRAFT, Face, GivenBack, type GivenWords, type HeardBox, holdWords, type MenuMessage, MessageMark, type MessageMenuWays, GlobeIcon, HandIcon, HEARD_MARK_ID, type HeardHow, KEPT_IN, keptInChat, saidOfChat, KosLink, Markdown, MessageBox, MessageTime, MessageWord, PageIcon, Pill, pointerMoved, QuoteLine, type Recognizer, showWaiting, spring, StepPicture, Steps, type StepsRow, type Stopping, stoppingWords, TimeLine, type Tone, useAutoGrow, useBoxVoice, turnWords, unquoted, useDismiss, useEditing, useHeardBox, useMessageMenu, useOverlayScroll, useStopping, useTimeReveal, wordsIn, VOICE_WORDS, VoiceNote, type Words, WorkingDots, EmptyChat, When, CHAT_LINE_ID } from "@kos/kit";
import { AnimatePresence, LazyMotion, MotionConfig, domMax, m } from "motion/react";
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { Calendar, keepCalendars, type AtWork } from "./calendar.js";
import { asked, askShown, drawn, EMPTY, givenBackAsk, type Named, nameOf, placeOf, replacedBy, saidAgain, isCommand, isShown, notSent, PANEL_COMMANDS, mineKey, sent, settled, shown, statused, storyParts, toldNow, unsentTaken, withoutIds, wordsOf, yourWords, type Approval, type Chat, type Extra, type Line, type Quote, type Step } from "./chat.js";
import { pictureSrc, showable, type Pictured } from "./frames.js";
import { chatLink, cureOf, linkWords } from "./linkwords.js";
import { boxOf, boxParts, keepWords, panelKept } from "./panelkept.js";
import { kept } from "./waiting.js";
import { canRecord, KosRecognizer, micRecording, shutRecognizer, voiceSource, type Recorded } from "./recognizers.js";
import { isHidden, PAUSED_NOT_SENT } from "./settings.js";
import { ask, minutesLeft, minutesWords } from "./pages.js";
import { SameCode } from "./samecode.js";
import { type Went, Wents } from "./went.js";
import type { ConsentRequest, KosState, PopupState } from "./worker.js";

/**
 * The side panel: a chat with KOS beside the owner's tabs. It shows the
 * chat as KOS keeps it, the steps of the turn running now, approvals, asks
 * to work in this tab and to read pages, all answered in place, and the tab
 * beside it, with what KOS may do there. The chat can be switched to
 * another and the model chosen, as on the dashboard. Nothing waits forever:
 * a KOS that never shows the chat, or never takes the owner's words, is
 * said to, and the words come back to be sent again.
 */

/** A chat the panel may switch to. */
interface ChatItem {
  id: string;
  title: string;
  updatedAt: number;
}

/** What answers, and what it may be changed to; on the chat engine, "" is the default and each choice has the engine's name. */
interface Models {
  current: string;
  choices: string[];
  labels?: Record<string, string>;
  /** The provider's names, where one model answers every chat. */
  names?: Record<string, string>;
}

/** Something an @ can name, as KOS's index answers it. */
interface Mention {
  kind: string;
  id: string;
  label: string;
  hint?: string;
}

/** An ask to let KOS read pages, waiting on the owner. */
interface ReadAsk {
  id: string;
  host: string;
}

/** The most the panel keeps for a worker that is away; the oldest go first. */
const OUTBOX_MAX = 50;
/** How long a KOS has to show the chat once the panel opens. */
const SHOW_MS = 6_000;
/** How long KOS has to turn a recording to words. */
const HEARD_BACK_MS = 30_000;

/**
 * What a box is to do, in the order it came: take words given back, by their place among those that went (GivenBack);
 * take a message that waited, for the owner to edit; take what the box of a chat that is gone holds; give up words KOS had after all; or know that KOS said how some ended, which stay. "" is the box in sight.
 */
type BoxTurn = { box: string } & ({ words: GivenWords; n: number } | { queued: Words; id: string } | { gone: string; n: number } | { had: number } | { answered: number });

/** A message being edited in the box: one of the chat's, said again in its place or, `anew`, in a copy of the chat; or one that waited, taken back out of KOS's queue. */
type Reword = { of: Named; files: string[]; anew: boolean } | { queued: Words; id: string };

/** KOS did not answer for them, and they are back in the box. */
const NOT_TAKEN = MESSAGE_WORDS.unsent;

/** The chat's commands that show another chat. */
const MOVES = /^\/(new|switch|fork|agent|archive|here|project)\b/;
/** The header's first line while the owner has KOS paused in this Chrome. */
const PAUSED_HERE = "Paused in this Chrome";

/** Where a quote is kept while its words are on their way: its chat and the message's key. */
/** A quote as it goes: `kept`, it came with words given back or out of the queue; else it is the page's selection, which the worker sends only while the page holds it. */
type Going = Quote & { kept?: true };
const keptOf = (words: Pick<Words, "quote">): Going | undefined => words.quote && { ...words.quote, kept: true };
const NO_QUOTE: Quote = { text: "", from: "" };

function quoteKey(conversation: string | null, said: string): string {
  return `${conversation ?? ""}\n${said}`;
}

function useChat(windowId: number | undefined, online: boolean): {
  chat: Chat;
  kos: string | null;
  error: string;
  /** It has shown a chat. */
  shownOnce: boolean;
  /** KOS is on and has not shown the chat in its time: one from before the side panel, or one still starting. */
  unshown: boolean;
  /** The chats KOS said it has here; none until it has answered. */
  chats: ChatItem[] | undefined;
  models: Models | undefined;
  reads: ReadAsk[];
  /** What the owner has selected on the page beside the panel, as it is now, and the page's site. */
  selection: Quote;
  /** What an @ being typed can name, for the words typed after it. */
  mentions: { q: string; list: Mention[] };
  /** What each of the owner's messages on its way was sent about, by its words: shown above it until the chat has it. */
  quotes: Map<string, Quote>;
  /** The extension's state as it last said it: the session, and each KOS's line. */
  worker: PopupState | undefined;
  /** The chat's last session in this Chrome and why it ended, as the extension said it. */
  ended: { conversation: string; words: string } | undefined;
  /** Whether this KOS turns a recording to words: it has a speech to text route, set and ready. */
  hears: boolean;
  /** How many times the talk shortcut was pressed for this panel. */
  talks: number;
  heldHeard: number;
  /** A recording, for this KOS to turn to words. */
  transcribe: (audio: Recorded) => Promise<string>;
  /** Said under the chat, until the owner does something else. */
  warn: (why: string) => void;
  say: (message: Record<string, unknown>) => void;
  /** `left`, the chat they were said in, when another is shown by now. */
  /** `givenBack`: words given back from that place, sent again as they were. */
  send: (text: string, selection?: Going, heard?: HeardHow, left?: string, givenBack?: number) => void;
  /** One of the chat's messages said again: with these words, or as it was; `copy`, in a copy of the chat. Its place among all that went. */
  sayAgain: (of: Named, words: Words | undefined, copy: boolean) => number;
  /** Takes a message that waits back out of KOS's queue: it comes to its box as an edit, or is let go. */
  unqueue: (id: string, why: "edit" | "drop") => void;
  /** The chat shown, for KOS to hold what is asked to it. */
  forChat: () => { chat?: string | null };
  /** Whether a new chat was asked for and is not shown yet, and how many were asked for. */
  newChat: { on: boolean; times: number };
  chatLeft: (box: string) => string | undefined;
  /** What the boxes are to do, and that they did, with those of KOS's words the owner has in hand still. */
  turns: BoxTurn[];
  turned: (done: BoxTurn[], inHand: number[]) => void;
  answer: (message: Record<string, unknown>) => void;
  answerRead: (id: string, granted: boolean) => void;
  /** The KOS this Chrome is paired with, each time the worker says them. */
  paired: (kos: KosState[]) => void;
} {
  const [chat, drawChat] = useState<Chat>(EMPTY);
  /** The chat as KOS last said it, known as each thing it says is read: two in one breath are each read by what the one before left. */
  const now = useRef(chat);
  const setChat = useCallback((next: (c: Chat) => Chat): void => drawChat((now.current = next(now.current))), []);
  const [kos, setKos] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [shownOnce, setShownOnce] = useState(false);
  const [unshown, setUnshown] = useState(false);
  const [chats, setChats] = useState<ChatItem[]>();
  const [models, setModels] = useState<Models>();
  const [reads, setReads] = useState<ReadAsk[]>([]);
  const [selection, setSelection] = useState<Quote>(NO_QUOTE);
  const [mentions, setMentions] = useState<{ q: string; list: Mention[] }>({ q: "", list: [] });
  const [worker, setWorker] = useState<PopupState>();
  const [ended, setEnded] = useState<{ conversation: string; words: string }>();
  const [hears, setHears] = useState(false);
  const [talks, setTalks] = useState(0);
  /** Counts the times the worker said hands-free words went to a held session: the composer says so under the box. */
  const [heldHeard, setHeldHeard] = useState(0);
  /** Recordings KOS is turning to words, by the call each went as. */
  const hearing = useRef(new Map<number, { done: (words: string) => void; failed: (why: Error) => void; timer: ReturnType<typeof setTimeout> }>());
  // What each message was said about, by chat and words: a Map, so no message text can be a key it already holds.
  const [quotes, setQuotes] = useState<Map<string, Quote>>(() => new Map());
  const quoted = useRef(quotes);
  quoted.current = quotes;
  /** The owner's own /new went, and the chat it makes is not shown yet: what they say next is for that one, which has no name here. */
  const making = useRef(false);
  /** As drawn, and how many were asked for: each has a box of its own from the press on. */
  const [newChat, drawNewChat] = useState({ on: false, times: 0 });
  const setMaking = useCallback((on: boolean): void => {
    making.current = on;
    drawNewChat((was) => (was.on === on ? was : { on, times: was.times + (on ? 1 : 0) }));
  }, []);
  /** Set once this KOS shows a chat: whether it runs words in the chat they name. An older one runs them in the chat it has open. */
  const names = useRef<{ taken: boolean; /** It knows messages by their ids. */ ids: boolean } | undefined>(undefined);
  /** What went to each KOS, kept while another is talked to, and to this one. */
  const [wents] = useState(() => new Map<string | null, Wents>());
  const went = useRef(new Wents());
  const wentsOf = (id: string | null): Wents => {
    const had = wents.get(id) ?? new Wents();
    wents.set(id, had);
    return had;
  };
  /** The messages kept on this device, by their ids, till KOS is known to have them; and those it gave back before they were read here. */
  const inFlight = useRef(new Set<string>());
  const gaveBack = useRef(new Set<string>());
  /** Those said again in a copy of the chat shown, which is drawn once KOS shows it; and the messages asked back from KOS's queue, to edit or to drop. */
  const copying = useRef(new Set<string>());
  const asking = useRef(new Map<string, "edit" | "drop">());
  /** Those asked back by a panel closed before KOS answered it. */
  const askedBefore = useRef(new Set<string>());
  /** Each chat shown, by its box, and the name to say it by. */
  const titles = useRef(new Map<string, string>());
  const [turns, setTurns] = useState<BoxTurn[]>([]);
  const port = useRef<chrome.runtime.Port | null>(null);
  /** What the owner did while the worker was away (a Stop, an approval, words), with when, sent in order once it is back. */
  const outbox = useRef<{ message: Record<string, unknown>; at: number }[]>([]);
  /** Asks answered with a one-time code, by id, until KOS has them or the worker says they could not go. */
  const sentAsks = useRef(new Map<string, Approval>());
  const chosen = useRef<string | null>(null);
  const taking = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The words KOS has not said it took come back once they are late, and the panel says why. While the line is down KOS has no say: they wait for it. */
  const waitOn = (): void => {
    clearTimeout(taking.current);
    const open = new Set([...wents.values()].flatMap((w) => w.open()));
    for (const id of inFlight.current) {
      if (open.has(id) || askedBefore.current.has(id) || asking.current.get(id) === "edit") continue;
      inFlight.current.delete(id);
      panelKept.message(id, undefined);
    }
    const next = went.current.next();
    if (next === undefined || !line.current) return;
    taking.current = setTimeout(() => {
      for (const w of went.current.late(Date.now(), silent.current)) notTaken(w, NOT_TAKEN);
      askAbout(went.current.toAsk());
      waitOn();
    }, Math.max(0, next - Date.now()));
  };
  const line = useRef(online);
  /** The chat is late: words KOS was asked about and says nothing of come back in their own time, ids or not. */
  const silent = useRef(false);
  /** When the line KOS was last heard on came up. */
  const lineSince = useRef<number | undefined>(undefined);
  useEffect(() => {
    // A New chat the line took with it was not made, or is the chat shown when the line is back.
    if (!online) setMaking(false);
    else if (!line.current) went.current.waitAgain();
    line.current = online;
    waitOn();
    return () => clearTimeout(taking.current);
  }, [online]);

  /** What was kept was taken up: once, as the KOS it may be for are known. */
  const takenUp = useRef(false);
  const paired = useCallback((all: KosState[]): void => {
    for (const { id, was = [] } of all) {
      for (const old of was) {
        const theirs = wents.get(old);
        if (!theirs) continue;
        wents.delete(old);
        wentsOf(id).join(theirs);
      }
    }
    for (const id of wents.keys()) if (id !== null && id !== chosen.current && !all.some((k) => k.id === id)) wents.delete(id);
    for (const [from, to] of keepWords(all)) turn({ box: to, gone: from, n: went.current.place() });
    waitOn();
    if (takenUp.current) return;
    takenUp.current = true;
    // What a panel closed since left in this Chrome: boxes with words given back, and messages KOS never answered for, to ask it about.
    void panelKept.left().then(({ messages, boxes }) => {
      for (const [name, { given = [], ...all }] of boxes) {
        const { kos: of, chat: there } = boxParts(name);
        const box = there === null && of === chosen.current ? sight() : name;
        for (const words of given.length ? given : [all]) turn({ box, words, n: "id" in words && words.id !== undefined ? wentsOf(of).left(there, words, words.id) : went.current.place() });
      }
      for (const [id, { chat, at: _at, files: _files, asked, ...words }] of messages) {
        if (gaveBack.current.has(id)) {
          panelKept.message(id, undefined);
          continue;
        }
        const { kos: of, chat: there } = boxParts(chat);
        const to = wentsOf(of);
        if (asked) askedBefore.current.add(id);
        inFlight.current.add(id);
        to.add(there, words, Date.now(), id);
        to.waitAgain();
      }
      waitOn();
    });
  }, []);

  useEffect(() => {
    if (windowId === undefined) return;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const open = (): void => {
      // Reloaded or updated, the extension leaves this page behind: its old
      // runtime connects to nothing again, so the page loads itself afresh.
      if (!chrome.runtime?.id) return location.reload();
      let p: chrome.runtime.Port;
      try {
        p = chrome.runtime.connect({ name: "panel" });
      } catch {
        return location.reload();
      }
      p.onMessage.addListener((message: Record<string, unknown>) => heard(message));
      // The worker sleeps and wakes; the panel finds it again.
      p.onDisconnect.addListener(() => {
        port.current = null;
        if (!stopped) retry = setTimeout(open, 600);
      });
      // The KOS and the chat it showed, so a Stop said meanwhile still names its chat; then what waited for the worker.
      const waiting = outbox.current.map((x) => x.message["mid"] ?? x.message["text"]);
      p.postMessage({ type: "hello", window: windowId, kos: chosen.current, conversation: now.current.conversation, sent: now.current.own.map(mineKey).filter((key) => !waiting.includes(key)) });
      port.current = p;
      const since = Date.now();
      for (const { message, at } of outbox.current.splice(0)) {
        const how = kept(message["type"], at, since);
        const mine = how === "given back" ? went.current.byId(String(message["mid"])) : undefined;
        if (mine) stood(mine.id!, undefined);
        else if (how !== "lapses") post(message);
      }
    };
    const heard = (message: Record<string, unknown>): void => {
      const since = message["lineSince"];
      if (typeof since === "number" && since !== lineSince.current) {
        // KOS over another line than last: known here before the chat it shows is read, however short the outage was.
        const again = lineSince.current !== undefined;
        lineSince.current = since;
        if (again) {
          went.current.waitAgain();
          waitOn();
        }
      }
      switch (message["type"]) {
        case "kos": {
          const id = (message["id"] as string | null) ?? null;
          // The same KOS found again after the worker slept: the chat stays as it was until it is drawn again.
          if (id === chosen.current && id !== null) return;
          chosen.current = id;
          names.current = undefined;
          silent.current = false;
          lineSince.current = undefined;
          setMaking(false);
          // What went to this one before waits for its word from now.
          went.current = wentsOf(id);
          went.current.waitAgain();
          setKos(id);
          setChat(() => EMPTY);
          setShownOnce(false);
          setUnshown(false);
          setModels(undefined);
          setChats(undefined);
          setHears(false);
          return;
        }
        case "chat.voice":
          return setHears(message["transcribe"] === true);
        case "chat.heard": {
          const call = hearing.current.get(Number(message["call"]));
          if (!call) return;
          hearing.current.delete(Number(message["call"]));
          clearTimeout(call.timer);
          return typeof message["text"] === "string" ? call.done(message["text"]) : call.failed(new Error(String(message["error"] ?? "")));
        }
        case "chat.held":
          // Hands-free words went to a session the owner's hand holds: sent and shown, and it stays theirs.
          return setHeldHeard((n) => n + 1);
        case "still.held":
          return setError("Your words have not gone yet, so KOS is still paused. Hand back to go on without them.");
        case "talk":
          return setTalks((n) => n + 1);
        case "state":
          return setWorker(message["state"] as PopupState);
        case "session.ended":
          return setEnded({ conversation: String(message["conversation"] ?? ""), words: String(message["words"] ?? "") });
        case "chat.show": {
          setShownOnce(true);
          setUnshown(false);
          silent.current = false;
          names.current = { taken: message["takesChat"] === true, ids: message["ids"] === true };
          const was = now.current.conversation;
          // The chat being made, shown, is the one the panel has been in since it was asked for.
          if (!names.current.ids) idless();
          setChat((c) => (making.current ? { ...shown(c, message), seat: c.seat } : shown(c, message)));
          const { conversation, title, lines, sending } = now.current;
          if (conversation !== null) titles.current.set(boxOf(chosen.current, conversation), title);
          // The chat asked for, or the answer to a /new that showed no other: none is being made.
          if (conversation !== was || startsChat(String((message["notice"] as { said?: string } | undefined)?.said ?? ""))) setMaking(false);
          const { gone } = message;
          if (typeof gone === "string" && gone !== conversation) turn({ box: sight(), gone: boxOf(chosen.current, gone), n: went.current.place() });
          for (const late of went.current.shown(conversation, lines.filter((l) => l.role === "you"))) turn({ box: boxFor(late.chat), had: late.n });
          if (!names.current.taken && !sending.length) went.current.allTaken();
          return waitOn();
        }
        case "chat.standing": {
          const { standings } = message as { standings?: Record<string, HadMessage> };
          // Only KOS's own list is a verdict.
          if (typeof standings !== "object" || standings === null) return;
          for (const id of (message["asked"] as string[]) ?? []) stood(id, standings[id]);
          return waitOn();
        }
        case "chat.status": {
          const { chat: about, said, mid, error, back: id } = message;
          if (!names.current && mid === undefined && went.current.sentWithId(said)) idless();
          let status = message;
          let back: Went[] = [];
          if (typeof error === "string" && typeof mid === "string" && message["elsewhere"] !== true) {
            // Its turn is over, and these words are KOS's still, or were not run: which, it is asked.
            if (typeof id !== "string" && message["unread"] === undefined) {
              if (startsChat(String(said ?? ""))) setMaking(false);
              if (isShown(now.current, message)) {
                setError(error);
                setChat((c) => statused(c, { ...message, error: undefined, story: null }));
              } else setError(saidOfChat(titles.current.get(boxOf(chosen.current, typeof about === "string" ? about : null)), error));
              if (went.current.byId(mid)) askAbout([mid]);
              return waitOn();
            }
            gaveBack.current.add(mid);
            panelKept.message(mid, undefined);
          }
          if (typeof error === "string") {
            // Said again, as KOS did not hear that these words are back: they are in the box, or the owner has moved them on.
            if (typeof id === "string" && message["elsewhere"] !== true && !went.current.first(id)) return;
            if (startsChat(String(said ?? "")) || (message["gone"] === true && about === null)) setMaking(false);
            const one = message["elsewhere"] === true ? undefined : went.current.back(about, said, mid);
            if (one?.stays) {
              notTaken(one, error);
              return waitOn();
            }
            if (one && strayedBack(one, message)) return waitOn();
            // In their box already, KOS not having answered in time: only why, and the box of a chat that is gone.
            if (!one && message["elsewhere"] !== true && went.current.lapsedBack(about, said, mid)) {
              if (!isShown(now.current, message)) {
                if (message["gone"] === true) turn({ box: sight(), gone: boxOf(chosen.current, String(about)), n: went.current.place() });
                saysBack(boxFor(message["gone"] === true ? null : String(about)), error);
                return waitOn();
              }
              status = { ...message, unread: undefined };
            } else if (!one && typeof id === "string" && message["elsewhere"] !== true && typeof said === "string" && !isCommand(said) && (message["gone"] === true || message["unread"] === undefined || !isShown(now.current, message))) {
              // From before this panel opened, for a box the chat below does not fill: how they were said is not known, so they are taken for heard.
              keepIn(message["gone"] === true || typeof about !== "string" ? null : about, { words: typeof message["unread"] === "string" ? message["unread"] : said, mark: { duringSession: true, at: [Date.now()] } }, went.current.place(), error);
              return waitOn();
            }
            back = one ? [one] : [];
          } else if (message["taken"] === true) {
            // Only that: a turn's story and its end name its words too, and the same words sent since are not in it.
            const late = went.current.taken(about, said, message["since"], mid);
            if (late) turn({ box: boxFor(late.chat), had: late.n });
          }
          // Taken for a copy of this chat: nothing is on its way to this one.
          if (message["taken"] === true && typeof mid === "string" && copying.current.has(mid)) return waitOn();
          // Another chat's, from a turn the owner moved away from: not drawn over this one.
          if (isShown(now.current, message)) {
            if (!names.current?.taken) went.current.allTaken();
            if (typeof error === "string") {
              if (typeof said !== "string") back = went.current.allBack(now.current.conversation);
              setError(error);
            }
            setChat((c) => statused(c, status));
            // Words the chat gives back go in its own box, which is not the one in sight once a New chat was pressed.
            const { unsent = [], conversation } = now.current;
            for (const words of unsent) {
              const one = back.shift();
              keepIn(conversation, one?.words.quote ? { ...words, quote: one.words.quote } : words, one?.n ?? went.current.place(), String(error));
            }
            setChat(unsentTaken);
          }
          return waitOn();
        }
        // The page held the selection no more, or is not to be told of: the message went without it, and is about nothing.
        case "unquoted": {
          const { mid, said } = message;
          setQuotes((q) => new Map([...q].filter(([key]) => !key.endsWith(`\n${String(mid ?? said)}`))));
          for (const [of, went] of wents) {
            const mine = went.unquoted(said, mid);
            if (mine?.id !== undefined && inFlight.current.has(mine.id)) panelKept.message(mine.id, { ...mine.words, chat: boxOf(of, mine.chat), at: mine.at });
          }
          return;
        }
        case "chat.unqueued": {
          const { chat: about, mid, taken, text } = message;
          if (typeof mid !== "string") return;
          const why = asking.current.get(mid);
          const before = askedBefore.current.delete(mid);
          asking.current.delete(mid);
          if (why || before) panelKept.message(mid, undefined);
          if (taken !== true) return why ? setError(MESSAGE_WORDS.started) : undefined;
          const was = went.current.byId(mid);
          const words = was?.words ?? now.current.own.find((o) => o.id === mid);
          const quote = quoted.current.get(quoteKey(typeof about === "string" ? about : null, mid));
          if (was) went.current.forget(was.n);
          setChat((c) => notSent(c, mid));
          // Known here, it is this panel's to give back, though it has asked how it stands since.
          if (why !== "drop" && words) takenBack(typeof about === "string" ? about : null, { ...words, ...(quote ? { quote } : {}), ...(typeof text === "string" ? { words: text } : {}) });
          return waitOn();
        }
        case "chat.chats":
          return setChats((message["chats"] as ChatItem[]) ?? []);
        case "chat.models":
          if (typeof message["error"] === "string") setError(message["error"]);
          return setModels(message["error"] ? undefined : { current: String(message["current"] ?? ""), choices: (message["choices"] as string[]) ?? [], ...(message["labels"] && typeof message["labels"] === "object" ? { labels: message["labels"] as Record<string, string> } : {}), ...(message["names"] && typeof message["names"] === "object" ? { names: message["names"] as Record<string, string> } : {}) });
        case "read.ask":
          return setReads((r) => [...r, { id: String(message["id"]), host: String(message["host"] ?? "") }]);
        case "read.done":
          return setReads((r) => r.filter((x) => x.id !== message["id"]));
        case "selection":
          return setSelection({ text: String(message["text"] ?? ""), from: String(message["from"] ?? "") });
        case "chat.mentions":
          return setMentions({ q: String(message["q"] ?? ""), list: (message["mentions"] as Mention[]) ?? [] });
        case "chat.ask":
          // Asked again: a yes KOS did not take is the owner's to give again.
          answered.current.delete(String((message["approval"] as { id?: unknown } | undefined)?.id));
          return setChat((c) => asked(c, message));
        case "chat.settled":
          sentAsks.current.delete(String(message["approval"]));
          return setChat((c) => settled(c, message));
        case "consent":
          return setChat((c) => ({ ...c, consent: message["request"] as ConsentRequest }));
        case "consent.done":
          return setChat((c) => (c.consent?.id === message["id"] ? { ...c, consent: undefined } : c));
        case "decide.unsent": {
          // A yes with a one-time code that could not go: the card comes back, its box empty, and says so.
          const id = String(message["approval"] ?? "");
          const back = sentAsks.current.get(id);
          sentAsks.current.delete(id);
          answered.current.delete(id);
          setChat((c) => givenBackAsk(c, back));
          return setError(String(message["why"] ?? "Not sent."));
        }
        case "error": {
          // The worker could not send it: one message, given back; nothing else of theirs is waited on less for it.
          const why = String(message["message"] ?? "");
          // Words for the KOS talked to before: kept with what went to it, and given back as it is talked to again.
          if (typeof message["kos"] === "string" && message["kos"] !== chosen.current) return;
          const back = went.current.back(message["chat"], message["said"], message["mid"]);
          if (back) notTaken(back, why);
          else setError(why);
          return waitOn();
        }
        default:
          return;
      }
    };
    open();
    return () => {
      stopped = true;
      clearTimeout(retry);
      port.current?.disconnect();
    };
  }, [windowId]);

  // A KOS that is on and never shows the chat is one without a side panel to talk to, unless it says it has one: that one is still starting.
  const has = worker?.kos.find((x) => x.id === kos)?.chats === true;
  useEffect(() => {
    if (!online || !kos || shownOnce) return;
    const timer = setTimeout(() => {
      setUnshown(true);
      if (has) {
        askAbout(went.current.toAskEarly());
        silent.current = true;
        return;
      }
      // It answers for none either: what went is back in its time.
      idless();
      waitOn();
    }, SHOW_MS);
    return () => {
      clearTimeout(timer);
      silent.current = false;
    };
  }, [online, kos, shownOnce, has]);
  // What answers, asked for as soon as there is a KOS to ask, and again with each chat shown until it is known.
  useEffect(() => {
    if (online && kos && shownOnce && !models) port.current?.postMessage({ type: "models" });
  }, [online, kos, shownOnce, models, chat.conversation]);
  // Whether this KOS can hear a recording, asked once it has shown the chat; one that never answers cannot.
  useEffect(() => {
    if (online && kos && shownOnce) port.current?.postMessage({ type: "voice" });
  }, [online, kos, shownOnce]);
  const transcribe = useCallback((audio: Recorded): Promise<string> => {
    const call = Math.floor(Math.random() * 2 ** 31);
    return new Promise((done, failed) => {
      const timer = setTimeout(() => {
        hearing.current.delete(call);
        failed(new Error("KOS did not answer."));
      }, HEARD_BACK_MS);
      hearing.current.set(call, { done, failed, timer });
      // Now or not at all: a recording kept for a worker that is away would reach the provider after its answer stopped being waited for.
      try {
        if (!port.current) throw new Error("no worker");
        port.current.postMessage({ type: "transcribe", call, audio: audio.audio, media: audio.type });
      } catch {
        clearTimeout(timer);
        hearing.current.delete(call);
        failed(new Error("KOS is not connected."));
      }
    });
  }, []);

  /** The chat what the owner does is for, as they see it: null for one still being made, or none. Not said before KOS has shown any: it is the one open there. */
  const forChat = useCallback((): { chat?: string | null } => (names.current ? { chat: making.current ? null : now.current.conversation } : {}), []);
  /** The chat a box is of (boxOf), where words can still go to it though another is shown. */
  const chatLeft = useCallback((box: string): string | undefined => {
    const { kos: of, chat: id } = boxParts(box);
    return names.current?.taken && of === chosen.current ? (id ?? undefined) : undefined;
  }, []);
  /** Only what the boxes did is done: more may have come since they were drawn. */
  const turned = useCallback((done: BoxTurn[], inHand: number[]) => {
    setTurns((all) => all.filter((t) => !done.includes(t)));
    const had = done.flatMap((t) => ("had" in t ? [t.had] : []));
    if (!had.length) return;
    for (const n of inHand) went.current.forget(n);
    setError((was) => (inHand.length ? MESSAGE_WORDS.took : was === NOT_TAKEN || was.startsWith(KEPT_IN) ? "" : was));
  }, []);
  const say = useCallback((message: Record<string, unknown>) => {
    setError("");
    // Stop is said in the panel as it goes; one already said and not yet late is not sent twice, from the button or the keys.
    if (message["type"] === "stop" && [...stopPresses].map((told) => told()).includes(false)) return;
    post(message);
  }, []);
  const send = useCallback(
    (text: string, going?: Going, heard?: HeardHow, left?: string, givenBack?: number) => {
      const said = text.trim();
      if (!said) return;
      const about = going && { text: going.text, from: going.from };
      const named = left === undefined ? forChat() : { chat: left };
      const mark = heard && { duringSession: heard.duringSession, at: heard.at ?? [Date.now()] };
      // Before this KOS has shown a chat it is not known whether it reads ids: one that does not leaves it be.
      const again = givenBack === undefined ? undefined : went.current.again(givenBack, { words: said, ...(about ? { quote: about } : {}) }, named.chat ?? null);
      const id = names.current?.ids === false ? undefined : (again ?? newMessageId());
      if (about) setQuotes((q) => new Map(q).set(quoteKey(left ?? now.current.conversation, id ?? said), about));
      const words: Words = { words: said, ...(about ? { quote: about } : {}), ...(mark ? { mark } : {}), ...(heard?.edited ? { byHand: true as const } : {}) };
      went.current.add(named.chat ?? null, words, Date.now(), id);
      if (id !== undefined && (mark || !isCommand(said))) {
        inFlight.current.add(id);
        panelKept.message(id, { ...words, chat: boxOf(chosen.current, named.chat ?? null), at: Date.now() });
      }
      // To a chat no longer shown, nothing is drawn on its way here.
      if (left === undefined) setChat((c) => sent(c, said, mark, heard?.edited, id));
      waitOn();
      // Typed in the box, or heard by the microphone: said which, since only typed words lift a Stop and KOS reads no command in heard ones.
      // Heard while KOS worked this Chrome says that too: KOS taints the turn that takes it, as with a page's text.
      const how = heard ? { voice: true, ...(heard.duringSession ? { duringSession: true } : {}), ...(heard.byHand ? { hand: true } : {}), ...(heard.at ? { heardAt: heard.at } : {}) } : { typed: true };
      say({ type: "send", ...(chosen.current ? { kos: chosen.current } : {}), ...how, ...named, text: said, ...(id !== undefined ? { mid: id, ...(id === again ? { again: true } : {}) } : {}), ...(going ? { quote: going } : {}) });
      if (!heard && startsChat(said)) setMaking(true);
    },
    [say],
  );
  const sayAgain = useCallback(
    (of: Named, words: Words | undefined, copy: boolean): number => {
      const { conversation } = now.current;
      const id = newMessageId();
      const n = went.current.add(conversation, words ?? { words: "" }, Date.now(), id, words === undefined);
      if (words) {
        inFlight.current.add(id);
        panelKept.message(id, { ...words, chat: boxOf(chosen.current, conversation), at: Date.now() });
      }
      if (copy) copying.current.add(id);
      else setChat((c) => saidAgain(c, of, id, words));
      waitOn();
      const { mark } = words ?? {};
      const how = !words ? {} : mark ? { voice: true, hand: true, heardAt: mark.at, ...(mark.duringSession ? { duringSession: true } : {}) } : { typed: true };
      say({ type: "send", ...(chosen.current ? { kos: chosen.current } : {}), chat: conversation, mid: id, ...of, ...how, ...(words ? { text: words.words } : {}), ...(copy ? { new: true } : {}) });
      return n;
    },
    [say],
  );
  const unqueue = useCallback(
    (id: string, why: "edit" | "drop"): void => {
      asking.current.set(id, why);
      const { own, conversation } = now.current;
      const words = went.current.byId(id)?.words ?? own.find((o) => o.id === id);
      const quote = quoted.current.get(quoteKey(conversation, id));
      // Kept from the press on: the panel may be shut before KOS's answer comes.
      if (why === "edit" && words) panelKept.message(id, { words: words.words, ...(quote ? { quote } : {}), ...(words.mark ? { mark: words.mark } : {}), ...(words.byHand ? { byHand: true } : {}), chat: boxOf(chosen.current, conversation), at: Date.now(), asked: true });
      say({ type: "unqueue", chat: now.current.conversation, mid: id });
    },
    [say],
  );
  const answerRead = useCallback(
    (id: string, granted: boolean) => {
      setReads((r) => r.filter((x) => x.id !== id));
      say({ type: "read.answer", id, granted });
    },
    [say],
  );
  /*
   * An approval or an ask to work here, answered: its card goes at once, and
   * a second press while it leaves says nothing, rather than asking KOS
   * about a decision already made.
   */
  const answered = useRef(new Set<string>());
  const answer = useCallback(
    (message: Record<string, unknown>) => {
      const id = String(message["approval"] ?? message["id"]);
      if (answered.current.has(id)) return;
      answered.current.add(id);
      setChat((c) => {
        if (message["type"] !== "decide") return { ...c, consent: undefined };
        // Kept while a yes with a code is on its way, to give back should the worker find KOS's line down.
        const ask = c.asks.find((a) => a.id === id);
        if (ask && typeof message["code"] === "string") sentAsks.current.set(id, ask);
        return { ...c, asks: c.asks.filter((a) => a.id !== id), working: message["approved"] === true };
      });
      say(message);
    },
    [say],
  );
  return { chat, kos, error, shownOnce, unshown, chats, models, reads, selection, mentions, quotes, worker, ended, hears, talks, heldHeard, transcribe, warn: setError, say, send, sayAgain, unqueue, forChat, newChat, chatLeft, turns, turned, answer, answerRead, paired };

  /** This KOS knows messages by no ids: those sent before it was known go by their words. */
  function idless(): void {
    went.current.noIds();
    setChat(withoutIds);
  }

  function turn(next: BoxTurn): void {
    setTurns((all) => [...all, next]);
  }

  /** The box in sight: a new chat's own from the press on, and before any chat was shown, the first's. */
  function sight(): string {
    return making.current || !names.current ? "" : boxOf(chosen.current, now.current.conversation);
  }

  /** The box of a chat; none, of one still being made or never shown, is the one in sight. */
  function boxFor(chat: string | null): string {
    return chat === null || !names.current ? sight() : boxOf(chosen.current, chat);
  }

  /**
   * Words given back that the chat shown was not waiting for: to the box they were said in, or, that chat gone, to the
   * one in sight, with what the owner had typed there since. Whether they were.
   */
  function strayedBack({ words: mine, n, id }: Went, message: Record<string, unknown>): boolean {
    const { chat: about, said, unread, error } = message;
    const gone = message["gone"] === true;
    const { conversation, own } = now.current;
    const here = typeof about !== "string" || about === conversation;
    if (here && own.some((o) => mineKey(o) === (id ?? mine.words))) return false;
    if (!mine.mark && isCommand(mine.words)) return false;
    const words: Words = typeof unread === "string" && unread !== said ? { ...mine, words: unread, byHand: true } : mine;
    if (gone && typeof about === "string" && !here) turn({ box: sight(), gone: boxOf(chosen.current, about), n: went.current.place() });
    keepIn(gone || typeof about !== "string" ? null : about, words, n, String(error));
    return true;
  }

  /** Words that did not go, back where they were said: on their way no more. A New chat pressed is no words of theirs. */
  function notTaken({ chat, words, n, id, stays, unsaid }: Went, why: string): void {
    const { words: said, mark } = words;
    // Words back in the box are the owner's to send again, not the worker's when it is back.
    const at = outbox.current.findIndex((x) => x.message["type"] === "send" && x.message["mid"] === id && x.message["text"] === said);
    outbox.current = outbox.current.filter((_, i) => i !== at);
    if (chat === null || chat === now.current.conversation) setChat((c) => notSent(c, id ?? said));
    if (stays) return setError(why);
    if (!mark && startsChat(said)) setMaking(false);
    if (!mark && said === "/new") return setError(why);
    keepIn(chat, unsaid && id !== undefined ? { ...words, id } : words, n, why);
  }

  /** One out of KOS's queue: the owner's again, in its box, and kept from now on until it is sent, put back or dropped. */
  function takenBack(chat: string | null, words: Words): void {
    const id = newMessageId();
    const box = boxFor(chat);
    panelKept.message(id, { ...words, chat: box, at: Date.now() });
    turn({ box, queued: words, id });
  }

  /** What became of messages with ids: asked now or not at all, as it is asked again. */
  function askAbout(mids: string[]): void {
    // Before a chat was shown it is not known whether KOS knows ids: one that does not says nothing.
    if (!mids.length || names.current?.ids === false) return;
    try {
      port.current?.postMessage({ type: "standing", mids });
    } catch {
      port.current = null;
    }
  }

  /** How one of this panel's stands with KOS: had, and nothing is said of it but why it failed; or not, and it is the owner's again. */
  function stood(id: string, had: HadMessage | undefined): void {
    const mine = went.current.byId(id);
    const before = askedBefore.current.delete(id);
    const asks = asking.current.get(id);
    // A Drop still waited on lets the words go whenever KOS answers it.
    if (asks !== "drop" || had?.standing !== "waiting") asking.current.delete(id);
    if (asks === "edit" || before) panelKept.message(id, undefined);
    if (!mine) {
      if (!had || had.standing === "notrun") return;
      const over = had.standing === "failed" || had.standing === "dropped";
      const late = over ? went.current.ended(id) : went.current.hadAfterAll(id);
      if (!late) return;
      turn({ box: boxFor(late.chat), ...(over ? { answered: late.n } : { had: late.n }) });
      if (over && had.why) setError(late.chat === null || late.chat === now.current.conversation ? had.why : saidOfChat(titles.current.get(boxOf(chosen.current, late.chat)), had.why));
      return;
    }
    // Out of its queue, the answer that said so lost with the line or the panel.
    if ((asks || before) && (had ? had.standing === "dropped" : !mine.there)) {
      went.current.forget(mine.n);
      setChat((c) => notSent(c, id));
      return asks === "drop" ? undefined : takenBack(mine.chat, mine.words);
    }
    // In its chat, KOS has it, whatever its list has let go of since.
    if (!had && mine.there) return went.current.forget(mine.n);
    if (!had || had.standing === "notrun") {
      went.current.lapse([mine]);
      return notTaken(mine, had?.why ?? NOT_TAKEN);
    }
    went.current.stands(mine, had.chat);
    if (had.standing !== "failed" && had.standing !== "dropped") return;
    went.current.forget(mine.n);
    const { why } = had;
    if (mine.chat !== null && mine.chat !== now.current.conversation) {
      if (why) setError(saidOfChat(titles.current.get(boxOf(chosen.current, mine.chat)), why));
      return;
    }
    setChat((c) => notSent(c, id));
    // One a restart cut says so in the chat itself.
    if (why && !now.current.lines.slice(-3).some((l) => "text" in l && l.text.includes(why))) setError(why);
  }

  function keepIn(chat: string | null, words: GivenWords, n: number, why: string): void {
    const box = boxFor(chat);
    turn({ box, words, n });
    saysBack(box, why);
  }

  /** Why the words now in a box are there. */
  function saysBack(box: string, why: string): void {
    // Never taken, they are not back in the box in sight, as that says.
    setError(box === sight() ? why : keptInChat(titles.current.get(box), why === NOT_TAKEN ? undefined : why));
  }

  /** To the worker, or kept for it while it is away: a port it dropped throws, and a message to none is lost. */
  function post(message: Record<string, unknown>): void {
    try {
      if (port.current) return port.current.postMessage(message);
    } catch {
      port.current = null;
    }
    outbox.current = [...outbox.current, { message, at: Date.now() }].slice(-OUTBOX_MAX);
  }
}

/** The tab in front of this window, as it changes. */
function useTab(windowId: number | undefined): chrome.tabs.Tab | undefined {
  const [tab, setTab] = useState<chrome.tabs.Tab>();
  useEffect(() => {
    if (windowId === undefined) return;
    const look = (): void => void chrome.tabs.query({ active: true, windowId }).then(([t]) => setTab(t));
    look();
    const activated = (info: chrome.tabs.OnActivatedInfo): void => (info.windowId === windowId ? look() : undefined);
    const updated = (_id: number, change: chrome.tabs.OnUpdatedInfo, t: chrome.tabs.Tab): void => (t.active && t.windowId === windowId && (change.url || change.title || change.favIconUrl || change.status) ? setTab(t) : undefined);
    chrome.tabs.onActivated.addListener(activated);
    chrome.tabs.onUpdated.addListener(updated);
    return () => {
      chrome.tabs.onActivated.removeListener(activated);
      chrome.tabs.onUpdated.removeListener(updated);
    };
  }, [windowId]);
  return tab;
}

/** Whether KOS may read pages in this Chrome: one grant for every site, asked for in the panel. */
function useReading(): { can: boolean; allow: () => void } {
  const [can, setCan] = useState(false);
  useEffect(() => {
    const check = (): void => void chrome.permissions.contains({ origins: ["<all_urls>"] }).then(setCan);
    check();
    chrome.permissions.onAdded.addListener(check);
    chrome.permissions.onRemoved.addListener(check);
    return () => {
      chrome.permissions.onAdded.removeListener(check);
      chrome.permissions.onRemoved.removeListener(check);
    };
  }, []);
  return { can, allow: () => void chrome.permissions.request({ origins: ["<all_urls>"] }).then(setCan) };
}

/** The extension's state: as the worker pushes it on each change to a session, and read now and then for the rest. */
function useWorkerState(pushed: PopupState | undefined): PopupState | undefined {
  const [state, setState] = useState<PopupState>();
  useEffect(() => {
    const read = (): void => void ask<PopupState>({ type: "state" }).then(setState, () => undefined);
    read();
    const timer = setInterval(read, 2_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (pushed) setState(pushed);
  }, [pushed]);
  return state;
}

function Panel(): ReactElement {
  const [windowId, setWindowId] = useState<number>();
  useEffect(() => void chrome.windows.getCurrent().then((w) => setWindowId(w.id)), []);
  const tab = useTab(windowId);
  const reading = useReading();
  const [kosId, setKosId] = useState<string | null>(null);
  const [online, setOnline] = useState(false);
  const { chat, kos, error, shownOnce, unshown, chats, models, reads, selection, mentions, quotes, worker, ended, hears, talks, heldHeard, transcribe, warn, say, send, sayAgain, unqueue, forChat, newChat, chatLeft, turns, turned, answer, answerRead, paired } = useChat(windowId, online);
  const state = useWorkerState(worker);
  const k = state?.kos.find((x) => x.id === kosId);
  useEffect(() => setOnline(!!k && k.link === "online" && !k.held), [k]);
  // The chat's own session in this Chrome, whichever tab is beside the panel.
  const session = state?.session && chat.conversation !== null && state.session.conversation === chat.conversation ? state.session : undefined;
  const held = chat.held || session?.paused === true;
  // Something to stop: a turn running, a session at work, or an ask up for one.
  const busy = chat.working || chat.consent !== undefined || session !== undefined;
  // Stop, said here at once and until what was running ends (useStopping), whichever button said it.
  // Keyed on the turn, not the chat: the next turn, begun as this one ends, is not the one that was stopped.
  const stopFlag = useStopping(busy, chat.taken ? String(chat.taken.at) : null);
  useEffect(() => (stopPresses.add(stopFlag.press), () => void stopPresses.delete(stopFlag.press)), [stopFlag.press]);
  // When it was pressed goes with it: a Stop that waited for the worker is not for a turn begun since.
  const stop = (): void => say({ type: "stop", at: Date.now() });
  const [listening, setListening] = useState(false);
  /** Stop, pressed on the calendar: the box's microphone lets go of what it hears, and is turned off where it was all there was to stop. */
  const [hushes, setHushes] = useState({ times: 0, off: false });
  const micOpen = useCallback((on: boolean) => (setListening(on), say({ type: "listening", on })), [say]);
  // The owner asked for another chat or another KOS: what is being heard was for this one, before the other is shown,
  // and what they had finished saying is on its way there before the ask is.
  const [moves, setMoves] = useState(0);
  const moving = (): void => flushSync(() => setMoves((n) => n + 1));
  // Words to a chat whose session the owner holds hand it back with them, when their hand sent them: typed, or
  // heard under their press or hold. KOS takes them at its next step, and nobody has to press Hand back first. A
  // command of the chat's hands nothing back, and nor does what hands-free heard: a voice in the room does not end
  // a pause their hand made (the worker says so in the panel, and ends a pause that was only the voice's own).
  const sendOn: typeof send = (text, about, heard, left, givenBack) => {
    if (!heard && MOVES.test(text)) moving();
    send(text, about, heard, left, givenBack);
    // The session held is the shown chat's, not the one these go to.
    if (left !== undefined) return;
    if (session?.paused && text.trim() && (heard ? heard.byHand : !isCommand(text))) say({ type: "handback" });
  };
  /** One of the chat's messages said again: by the owner's hand, so it hands back a session they hold, as their words do. */
  const sayAgainOn: typeof sayAgain = (of, words, copy) => {
    const n = sayAgain(of, words, copy);
    if (session?.paused && !copy) say({ type: "handback" });
    return n;
  };
  // Stop, said aloud: whatever KOS is at in this Chrome ends, another chat's session too, and this chat's turn with it.
  const stopSaid = (): void => {
    if (state?.session && !session) say({ type: "stop.session" });
    if (busy) stop();
  };
  // Before any chat was shown, or the new one asked for is, what is typed is for the one that comes.
  const box = useHeardBox(boxOf(kos, shownOnce && !newChat.on ? chat.conversation : null), `${kos ?? ""}/${chat.seat}/${moves}/${newChat.times}`);
  const edits = useEditing<Reword>(box);
  const rewording = edits.now && "of" in edits.now.of ? edits.now.of : undefined;
  const yours = chat.lines.filter((l) => l.role === "you");
  const place = rewording ? placeOf(yours, rewording.of) : -1;
  /** Said again in a copy of the chat: only the last of the owner's messages is changed where it is. */
  const anew = rewording !== undefined && (rewording.anew || place !== yours.length - 1);
  // The message went under its edit, not up out of what KOS shows of a long chat: what was typed is the box's own, never said over another message.
  const lineGone = rewording !== undefined && place < 0 && rewording.of.line >= (yours.find((l) => l.line !== undefined)?.line ?? 0);
  useEffect(() => {
    if (!lineGone) return;
    const { text = "", mark } = endEdit()?.draft ?? {};
    if (text.trim()) edits.under.put(backIn(edits.under.now(), [{ words: text, ...(mark ? { mark } : {}), byHand: true }]));
  }, [lineGone]);
  /** Ends the edit of a chat's box, which has what it held again. One that waited is kept as an edit no more. */
  const endEdit = (chat?: string): Edited<Reword> | undefined => {
    const was = edits.stop(chat);
    if (was && "queued" in was.of) panelKept.message(was.of.id, undefined);
    return was;
  };
  // What the box holds of one that waited is kept as it is changed; as it was, where nothing of it is left or what is may not be written.
  const taken = edits.now && "queued" in edits.now.of ? edits.now.of : undefined;
  useEffect(() => {
    if (!taken) return;
    const { text, mark, byHand } = box.now();
    const { quote } = taken.queued;
    const kept: Words = text.trim() && mayKeep(text) && !mayBeginSecret(text) ? { words: text, ...(quote ? { quote } : {}), ...(mark ? { mark } : {}), ...(byHand ? { byHand } : {}) } : taken.queued;
    panelKept.message(taken.id, { ...kept, chat: box.chat, at: Date.now() }, true);
  }, [taken, box.draft.text]);
  const toBox = (): void => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus();
  /** The × over an edit: everything as it was. One that waited goes back to wait, whatever the box had come to; no new word of the owner's, it hands back no session they hold. */
  const stopEdit = (of = box.chat): void => {
    const was = endEdit(of)?.of;
    if (was && "queued" in was) {
      const left = of === box.chat ? undefined : chatLeft(of);
      if (of === box.chat || left !== undefined) send(was.queued.words, keptOf(was.queued), howOf(was.queued), left);
      // To a KOS not talked to now nothing can go: they wait in their box.
      else edits.under.put(backIn(edits.under.now(of), [was.queued]), of);
    }
    if (of !== box.chat) return;
    toBox();
  };
  /** What a message's menu does with it: `of`, one the chat holds; or the id of one that waits. */
  const act = (of: Extract<Line, { role: "you" }> | string, entry: "edit" | "editNew" | "retry" | "drop"): void => {
    if (typeof of === "string") return unqueue(of, entry === "drop" ? "drop" : "edit");
    if (entry === "drop") return;
    const named = nameOf(of);
    if (!named) return;
    if (entry === "retry") return void sayAgainOn(named, undefined, false);
    stopEdit();
    edits.start(box.chat, { of: named, files: of.files ?? [], anew: entry === "editNew" }, { ...EMPTY_DRAFT, text: of.text });
    warn("");
  };
  useEffect(() => setKosId(kos), [kos]);
  const [switching, setSwitching] = useState(false);
  /** The calendar is open over the chat; the talk shortcut, pressed to talk, shuts it. */
  const [calendar, setCalendar] = useState(false);
  /** The KOS whose calendar may be drawn: none it unpaired from, whose events go with it. */
  const calendarOf = k?.link === "unpaired" ? undefined : k;
  useEffect(() => setCalendar(false), [kosId, talks, !calendarOf]);
  useEffect(() => state && paired(state.kos), [state]);
  useEffect(() => state && keepCalendars(state.kos.filter((x) => x.link !== "unpaired").map((x) => x.id)), [state]);
  const calendarButton = useRef<HTMLButtonElement>(null);
  const shutCalendar = (): void => {
    flushSync(() => setCalendar(false));
    calendarButton.current?.focus({ preventScroll: true });
  };
  const titleRef = useRef<HTMLButtonElement>(null);
  const silent = unshown && k?.chats !== true;
  const usable = online && !silent;
  // What listens, if anything. The yes to Chrome's sending the voice to Google is the setting, given here or there.
  const chromeSpeech = state?.settings.chromeSpeech === true;
  const agreed = useRef(chromeSpeech);
  // Turned off in Settings: what listens now ends with the recognizer it had.
  const [withdrawn, setWithdrawn] = useState(0);
  useEffect(() => {
    if (agreed.current && !chromeSpeech) setWithdrawn((n) => n + 1);
    agreed.current = chromeSpeech;
  }, [chromeSpeech]);
  // Paused in this Chrome, nothing listens: what was being heard is dropped with the recognizer it had, and a press opens no microphone.
  const pausedHere = state?.pausedHere === true;
  const engine = browserSpeech();
  const source = voiceSource({ chromeSpeech, chromeHas: engine !== undefined, kosRoute: hears, recorder: canRecord() });
  const recognizer = useMemo((): Recognizer | undefined => {
    if (source && pausedHere) return shutRecognizer(PAUSED_HERE);
    if (source === "kos") return new KosRecognizer(micRecording, transcribe);
    if (!source || !engine) return undefined;
    return new BrowserRecognizer(engine, navigator.language, {
      given: () => agreed.current,
      give: () => {
        agreed.current = true;
        void chrome.runtime.sendMessage({ type: "settings", patch: { chromeSpeech: true } });
      },
    });
  }, [source, engine, transcribe, withdrawn, pausedHere]);
  /** What the owner is waited on for: the asks in the thread, or one shown somewhere else. */
  const waiting = Math.max(chat.asks.length + (chat.consent ? 1 : 0) + reads.length, chat.waiting ? 1 : 0);
  /** What Stop on the calendar ends: the session in this Chrome, this chat's or not, and whatever listens. */
  const atWork: AtWork | undefined =
    state?.session || listening
      ? {
          words: !state?.session ? "The microphone is on" : state.session.paused ? "Paused, you have control" : "KOS is using this Chrome",
          stop: () => {
            setHushes(({ times }) => ({ times: times + 1, off: !state?.session }));
            stopSaid();
          },
        }
      : undefined;
  const pausedLine = pausedHere && online && !silent;
  const link: ChatLink = !state ? "connecting" : !state.kos.length ? "unpaired" : unshown && online ? (silent ? "silent" : "connecting") : chatLink(k);
  const several = state !== undefined && state.kos.length > 1;
  return (
    <div className="panel">
      <div className="panel-chat" inert={calendar && !!calendarOf}>
      <ChatHead
        state={{ link, working: chat.working, waiting, held, outside: chat.outside }}
        name={chat.conversation ? chat.title : CHAT_HEAD_WORDS.newChat}
        face={{ drawing: k?.face }}
        who={(line, tone) => {
          const said = pausedLine ? { line: PAUSED_HERE, tone: "warn" } : { line, tone };
          return several ? <KosPicker {...said} all={state.kos} chosen={kos} choose={(id) => (moving(), say({ type: "kos", id }))} /> : <HeadLine {...said} />;
        }}
        {...(usable ? { chats: { open: switching, toggle: () => (switching || say({ type: "list" }), setSwitching(!switching)), ref: titleRef } } : {})}
        onWaiting={() => showWaiting(document.querySelector(".thread"))}
        onTrust={() => say({ type: "trust", ...forChat() })}
      >
        <ChatHeadButton ref={calendarButton} label="Calendar" disabled={!usable} onClick={() => (setSwitching(false), setCalendar(true))}>
          <CalendarIcon />
        </ChatHeadButton>
        <ChatHeadButton label={CHAT_HEAD_WORDS.newChat} disabled={!usable} onClick={() => (moving(), send("/new"))}>
          <ComposeIcon title="" />
        </ChatHeadButton>
        <AnimatePresence>
          {switching && usable && (
            <ChatSwitcher
              anchor={titleRef}
              chats={chats}
              current={chat.conversation}
              close={() => setSwitching(false)}
              pick={(id) => {
                setSwitching(false);
                if (id !== chat.conversation) moving();
                if (id === null) send("/new");
                else if (id !== chat.conversation) say({ type: "switch", conversation: id });
              }}
            />
          )}
        </AnimatePresence>
      </ChatHead>
      <AnimatePresence initial={false}>{k && ["refused", "elsewhere"].includes(chatLink(k)) && <Trouble key="trouble" k={k} />}</AnimatePresence>
      <TabBar tab={tab} state={state} reading={reading} session={session} ended={!session && ended?.conversation === chat.conversation ? ended.words : undefined} say={say} />
      {!state?.kos.length ? (
        <Unpaired />
      ) : silent ? (
        <Silent />
      ) : (
        <>
          <KosLink.Provider value={link}>
          <Stopped.Provider value={stopFlag.stopping}>
          <Pictures.Provider value={{ cache: chat.pictures, hidden: state?.settings.hiddenSites ?? [] }}>
            <Thread chat={chat} link={link} read={shownOnce} face={k?.face} send={sendOn} answer={answer} reads={reads} answerRead={answerRead} quotes={quotes} held={held} paused={pausedHere} say={say} warn={warn} act={act} replaces={rewording && !anew ? rewording.of : undefined} />
          </Pictures.Provider>
          </Stopped.Provider>
          </KosLink.Provider>
          <AnimatePresence>
            {pausedHere && <PausedHere key="paused" notSent={error === PAUSED_NOT_SENT} />}
            {error && !(pausedHere && error === PAUSED_NOT_SENT) && (
              <m.div key="error" className="panel-line" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={ease}>
                <BoxLine>{error}</BoxLine>
              </m.div>
            )}
          </AnimatePresence>
          <Composer
            online={online}
            send={sendOn}
            sayAgain={sayAgainOn}
            words={box}
            edits={edits}
            anew={anew}
            stopEdit={stopEdit}
              endEdit={endEdit}
            busy={busy}
            working={Boolean(state?.session)}
            onlyStop={state?.settings.onlyStopInSession === true}
            stop={stop}
            stopSaid={stopSaid}
            turns={turns}
            turned={turned}
            chatLeft={chatLeft}
            stopping={stopFlag.stopping}
            models={models}
            chooseModel={(model) => say({ type: "model", model })}
            mode={chat.mode}
            setMode={(mode) => say({ type: "mode", ...mode, ...forChat() })}
            // Nothing of the page goes while paused, so the box shows none going.
            selection={pausedHere ? NO_QUOTE : selection}
            mentions={mentions}
            askMentions={(q) => say({ type: "mentions", q })}
            recognizer={recognizer}
            talks={talks}
            heldHeard={heldHeard}
            speaking={(on, byHand) => say({ type: "speaking", on, ...(byHand ? { hand: true } : {}) })}
            micOpen={micOpen}
            hushes={hushes}
            warn={warn}
          />
        </>
      )}
      </div>
      <AnimatePresence>{calendar && calendarOf && <Calendar key={calendarOf.id} kos={calendarOf} online={online} waiting={waiting > 0} atWork={atWork} back={shutCalendar} />}</AnimatePresence>
    </div>
  );
}

/** The header's first line where Chrome is paired with one KOS: who is there, or why not, one fading to the next. */
function HeadLine({ line, tone }: { line: string; tone: string }): ReactElement {
  return (
    <AnimatePresence initial={false} mode="popLayout">
      <m.span key={line} className="chat-head-kos" data-tone={tone} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={ease}>
        {line}
      </m.span>
    </AnimatePresence>
  );
}

/** Over the box while KOS is paused in this Chrome: that it is, or that what was heard did not go for it, and the way out. */
function PausedHere({ notSent }: { notSent: boolean }): ReactElement {
  const [failed, setFailed] = useState("");
  const end = (): void => void ask({ type: "pauseHere", on: false }).catch((err: unknown) => setFailed(err instanceof Error ? err.message : String(err)));
  return (
    <m.div className="panel-paused" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={ease}>
      <p role="status">{failed || (notSent ? PAUSED_NOT_SENT : "KOS is paused in this Chrome.")}</p>
      <button type="button" className="btn btn--sm" onClick={end}>
        End pause
      </button>
    </m.div>
  );
}

/** Which KOS, on the header's first line in place of its name, where Chrome is paired with several: what the line says, over the browser's own list. */
function KosPicker({ line, tone, all, chosen, choose }: { line: string; tone: string; all: KosState[]; chosen: string | null; choose: (id: string) => void }): ReactElement {
  const host = all.find((k) => k.id === chosen)?.host;
  return (
    <span className="chat-head-kos kos-picker" data-tone={tone}>
      <span>{line === CHAT_HEAD_WORDS.kos && host ? `${line} · ${host}` : line}</span>
      <ChevronDown size={11} title="" />
      <select value={chosen ?? ""} aria-label="Which KOS" onChange={(e) => choose(e.target.value)}>
        {all.map((k) => (
          <option key={k.id} value={k.id}>
            {k.host}
          </option>
        ))}
      </select>
    </span>
  );
}

/** Why a KOS that answers cannot be talked to, under the header, and what mends it: the pairing is made in the toolbar's popup. */
function Trouble({ k }: { k: KosState }): ReactElement {
  /** Chrome refused to open the popup: where to press is said in the reason's place. */
  const [shut, setShut] = useState(false);
  const cure = cureOf(k);
  const inPopup = cure?.does === "pair" || cure?.does === "address";
  const toPopup = async (): Promise<void> => {
    try {
      await chrome.action.openPopup();
      setShut(false);
    } catch {
      setShut(true);
    }
  };
  return (
    <m.div className="panel-trouble" role="status" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={ease}>
      <p>{shut ? `Press KOS in Chrome's toolbar to ${cure?.words.toLowerCase()}.` : linkWords(k).detail}</p>
      {cure && inPopup && (
        <button type="button" className="btn btn--sm" onClick={() => void toPopup()}>
          {cure.words}
        </button>
      )}
    </m.div>
  );
}

/** The tab beside the panel: what it is, what KOS may do in it, and the chat's session with Take over, Hand back and Stop wherever it works. */
function TabBar({
  tab,
  state,
  reading,
  session,
  ended,
  say,
}: {
  tab: chrome.tabs.Tab | undefined;
  state: PopupState | undefined;
  reading: { can: boolean; allow: () => void };
  session: PopupState["session"] | undefined;
  /** Why the chat's last session here ended, while no other has begun. */
  ended: string | undefined;
  say: (m: Record<string, unknown>) => void;
}): ReactElement | null {
  if (!tab) return null;
  const url = tab.url ?? "";
  const web = /^https?:\/\//.test(url);
  const host = web ? new URL(url).host : "";
  const hidden = web && !!state && isHidden(url, state.settings.hiddenSites);
  const here = !!session;
  // The pill speaks of this tab: KOS at work in it, or the owner holding the chat's session wherever it is.
  const live = here && (session.paused || session.beside === tab.id);
  const pill: [string, Tone] = !web ? ["Not a web page", "muted"] : hidden ? ["Hidden from KOS", "muted"] : live ? [session.paused ? "You have it" : "KOS is working", session.paused ? "warn" : "accent"] : reading.can ? ["KOS can read", "ok"] : ["Not read", "muted"];
  return (
    <section className="tabbar" data-live={here || undefined}>
      <div className="line">
        <span className="icon-tile icon-tile--sm">{tab.favIconUrl ? <img src={tab.favIconUrl} alt="" /> : <GlobeIcon size={13} />}</span>
        <div className="line-text">
          <strong>{tab.title || host || "This tab"}</strong>
          <span>{here ? `${session.task} · ${minutesLeft(session.until)}` : host || url}</span>
        </div>
        <Pill tone={pill[1]}>{pill[0]}</Pill>
      </div>
      <Collapse open={here}>
        <div className="row">
          <button type="button" className="btn btn--sm" onClick={() => say({ type: session?.paused ? "handback" : "take" })}>
            {session?.paused ? "Hand back" : "Take over"}
          </button>
          <button type="button" className="btn btn--sm btn--danger" onClick={() => say({ type: "stop", at: Date.now() })}>
            Stop
          </button>
        </div>
      </Collapse>
      <Collapse open={ended !== undefined}>
        <div className="row">
          <span className="hint">KOS's session in this Chrome ended. {ended}</span>
        </div>
      </Collapse>
      <Collapse open={web && !hidden && !reading.can}>
        <div className="row row--between">
          <span className="hint">Let KOS read the pages you ask it about. It reads one only when you ask, never a hidden site.</span>
          <button type="button" className="btn btn--sm btn--primary" onClick={reading.allow}>
            Allow
          </button>
        </div>
      </Collapse>
    </section>
  );
}

/** The chats this panel may continue, newest first, with a new one on top; a filter once there are many. */
function ChatSwitcher({ anchor, chats, current, pick, close }: { anchor: RefObject<HTMLButtonElement | null>; chats: ChatItem[] | undefined; current: string | null; pick: (id: string | null) => void; close: () => void }): ReactElement {
  const [q, setQ] = useState("");
  const shown = (chats ?? []).filter((c) => !q || c.title.toLowerCase().includes(q.toLowerCase()));
  const own = useRef<HTMLDivElement>(null);
  // Escape, or a press anywhere else, puts it away; the chat's name, which opens and shuts it, is its own.
  useDismiss(true, close, { inside: [own, anchor], scroll: false, resize: false });
  return (
    <m.div ref={own} className="switcher" initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={ease}>
      <button type="button" className="switcher-row switcher-new" onClick={() => pick(null)}>
        <ComposeIcon size={13} title="" />
        <span>{CHAT_HEAD_WORDS.newChat}</span>
      </button>
      {(chats?.length ?? 0) > 8 && <input className="switcher-find" type="text" placeholder="Find a chat" value={q} autoFocus onChange={(e) => setQ(e.target.value)} />}
      <div className="switcher-list">
        {!chats?.length && <p className="hint switcher-empty">{chats ? CHAT_HEAD_WORDS.noChats : CHAT_HEAD_WORDS.loadingChats}</p>}
        {chats && chats.length > 0 && !shown.length && <p className="hint switcher-empty">None</p>}
        {shown.map((c) => (
          <button key={c.id} type="button" className="switcher-row" aria-label={`${c.title}, ${chatAgeSaid(c.updatedAt)}`} aria-current={c.id === current || undefined} onClick={() => pick(c.id)}>
            <span className="switcher-title">{c.title}</span>
            <span className="switcher-when"><When at={c.updatedAt} say="age" /></span>
          </button>
        ))}
      </div>
    </m.div>
  );
}

/** A KOS that is on and never showed the chat: one from before the side panel. */
function Silent(): ReactElement {
  return (
    <div className="empty-state">
      <Face seed={KOS_SEED} size={56} mood="error" label="KOS" />
      <strong>This KOS cannot talk here yet</strong>
      <p className="hint">It is connected, but it does not answer the side panel. Update KOS, restart it, then reopen this panel. Its other work in this Chrome is not affected.</p>
    </div>
  );
}

function Unpaired(): ReactElement {
  return (
    <div className="empty-state">
      <Face seed={KOS_SEED} size={64} mood="asleep" label="KOS" />
      <strong>Pair this Chrome with KOS</strong>
      <p className="hint">Click the KOS icon in the toolbar and paste a pairing link from KOS: Settings, Devices, Add a device.</p>
    </div>
  );
}

/** The chat: each exchange, then what came with it, then what is waiting on the owner. */
function Thread({
  chat: told,
  link,
  read,
  face,
  send,
  answer,
  reads,
  answerRead,
  quotes,
  held,
  paused,
  say,
  warn,
  act,
  replaces,
}: {
  chat: Chat;
  link: ChatLink;
  /** KOS has shown the chat: before that it is not known to be empty. */
  read: boolean;
  /** KOS's face as it is drawn on this KOS. */
  face: KosState["face"];
  send: (t: string) => void;
  answer: (m: Record<string, unknown>) => void;
  reads: ReadAsk[];
  answerRead: (id: string, granted: boolean) => void;
  /** What each of the owner's messages on its way was sent about, shown above it. */
  quotes: Map<string, Quote>;
  /** The owner has control of the chat's session. */
  held: boolean;
  /** KOS is paused in this Chrome: the page is not offered. */
  paused: boolean;
  say: (m: Record<string, unknown>) => void;
  act: (of: Extract<Line, { role: "you" }> | string, entry: "edit" | "editNew" | "retry" | "drop") => void;
  /** Said by the box. */
  warn: (why: string) => void;
  /** The message an edit in the box stands to replace, and all that followed it. */
  replaces: Named | undefined;
}): ReactElement {
  const chat = drawn(told);
  /** What the thread's menus know a message by. */
  const idOf = (line: Said, i: number): string => (line.role === "you" && line.mid !== undefined ? line.mid : `${line.role}:${i}:${line.at ?? ""}`);
  const last = chat.lines.map((l) => l.role === "you").lastIndexOf(true);
  const atRest = !chat.working && !chat.running && !chat.waiting && !chat.sending.length && !chat.asks.length;
  const standsAs = (line: Said, i: number): Stands => {
    if (line.role === "kos") return { state: "kos", own: false };
    return { state: ownLineState({ later: i !== last, busy: !atRest }), own: chat.rewinds === true && nameOf(line) !== undefined };
  };
  const waitsAs = (key: string): Stands => ({ state: chat.queued.includes(key) ? "queued" : "working", own: chat.rewinds === true && chat.own.some((o) => o.id === key) });
  const find = (id: string): { line: Said; i: number } | undefined => {
    const i = chat.lines.findIndex((l, at) => (l.role === "you" || l.role === "kos") && idOf(l, at) === id);
    return i < 0 ? undefined : { line: chat.lines[i] as Said, i };
  };
  /** Where what an edit in the box replaces begins. */
  const from = replaces ? placeOf(chat.lines, replaces) : -1;
  /** KOS is not answering: what needs it is off in a menu. */
  const down = link !== "on";
  const menus = useMessageMenu({
    of: (id) => {
      if (chat.sending.includes(id)) return { ...menuOf({ role: "you", text: wordsOf(chat, id) }, waitsAs(id)), down };
      const at = find(id);
      return at && { ...menuOf(at.line, { ...standsAs(at.line, at.i), replaced: from >= 0 && at.i >= from }), down };
    },
    act: (id, entry) => {
      if (entry === "undo") return;
      const line = find(id)?.line;
      if (!line) act(id, entry);
      else if (line.role === "you") act(line, entry);
    },
    copied: (done) => warn(done ? "" : MESSAGE_MENU_WORDS.uncopied),
  });
  const menuOpen = useRef(false);
  menuOpen.current = menus.held !== null || menus.opened !== null;
  const scroller = useRef<HTMLDivElement>(null);
  const scroll = useOverlayScroll(scroller);
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    // A menu hangs by its message, which stays where it is meanwhile.
    if (el && pinned.current && !menuOpen.current) el.scrollTop = el.scrollHeight;
  });
  // The box under it grows without the thread being drawn again.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const room = new ResizeObserver(() => {
      if (pinned.current && !menuOpen.current) el.scrollTop = el.scrollHeight;
    });
    room.observe(el);
    return () => room.disconnect();
  }, []);
  /** A thing to ask goes as it is, and the cursor to the box, for what comes next. */
  const ask = (words: string): void => {
    send(words);
    document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus();
  };
  const empty = !chat.lines.length && !chat.sending.length && !chat.extras.length;
  const items: ReactNode[] = [];
  let seen = 0;
  // Each placed under the words it is about, where KOS said; otherwise after the exchange it came in.
  const words = yourWords(chat);
  const placed = (x: Extra): number => (x.said !== undefined && words.includes(x.said) ? words.lastIndexOf(x.said) + 1 : x.after);
  // A turn's steps by their place, not by what tells them: the chip of a running turn is the one it is kept as, so it neither moves nor shuts as the turn ends.
  let chips = 0;
  /** What sending the edit in the box replaces. */
  let faint = false;
  const steps = (rows: StepsRow[], frames: (number | undefined)[], runs = false): void => void items.push(<TurnSteps key={`steps${seen}-${chips++}`} rows={rows} frames={frames} runs={runs} faint={faint} />);
  // What waits on the owner is on its card, and said once.
  const carded = chat.asks.length > 0 || chat.consent !== undefined || reads.length > 0;
  const waits = carded || chat.waiting !== undefined;
  const after = (n: number): void => {
    chat.stories.forEach((x, i) => {
      if (placed(x) !== n) return;
      const told = toldNow(chat, x);
      if (x.from) items.push(<p key={`from${i}-${n}`} className="from">{x.from}</p>);
      if (told.steps.length) steps(told.steps.map(storyRow), chat.live.find((l) => l.said === x.said)?.frames ?? [], true);
      if (told.words) items.push(<Saying key={`story${i}-${n}`} words={told.words} />);
    });
    chat.extras.forEach((x, i) => (placed(x) === n && !(x.waiting && waits) ? items.push(<Extra key={`x${i}`} extra={x} />) : undefined));
  };
  // The day where it changes and the time after a pause, over the line they are about.
  const times = chat.lines.map((line) => (line.role === "steps" ? undefined : line.at));
  // Worked out again only when a time changes, not on every step a turn tells.
  const timesKey = times.join(",");
  const marks = useMemo(() => timeMarks(times), [timesKey]);
  const marked = (id: string): Pick<LineProps, "id" | "ways" | "held" | "opened"> => ({ id, ways: menus.ways, held: menus.held === id, opened: menus.opened === id });
  chat.lines.forEach((line, i) => {
    faint = from >= 0 && i >= from;
    if (line.role === "you") {
      if (seen > 0 || i > 0) after(seen);
      seen++;
      chips = 0;
    }
    const mark = marks[i];
    if (mark) items.push(<m.div key={`m${i}`} className="mark" initial={false} animate={{ opacity: faintAt(faint) }}><TimeLine mark={mark} /></m.div>);
    if (line.role === "steps") return steps(line.steps.map(keptRow), line.steps.map((s) => s.frame));
    // By its id, it is the bubble that was on its way, in its place: never two while one fades.
    items.push(<LineView key={line.role === "you" && line.mid !== undefined ? `you-${line.mid}` : `l${i}`} line={line} faint={faint} {...(line.role === "note" ? {} : { ...marked(idOf(line, i)), ...standsAs(line, i) })} />);
  });
  chat.sending.forEach((key, i) => {
    const text = wordsOf(chat, key);
    after(seen);
    seen++;
    chips = 0;
    const was = replacedBy(told, key);
    const quoted = was?.quote ?? quotes.get(quoteKey(chat.conversation, key));
    items.push(<LineView key={chat.texts[key] !== undefined ? `you-${key}` : `s${i}-${text.slice(0, 16)}`} line={{ role: "you", text, ...(quoted ? { quote: quoted } : {}), ...(was?.files ? { files: was.files } : {}) }} waits={chat.queued.includes(key)} {...marked(key)} {...waitsAs(key)} />);
  });
  after(seen);
  return (
    <div
      className="thread"
      ref={scroll}
      {...menus.area}
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
    >
      <AnimatePresence mode="popLayout">
        {empty && <EmptyChat key="empty" link={link} said asks={paused || !read || chat.running ? [] : CHAT_ASKS.chrome} onAsk={ask} face={{ drawing: face }} mood={paused ? "asleep" : undefined} />}
      </AnimatePresence>
      {!empty && <AnimatePresence initial={false}>{items}</AnimatePresence>}
      {/* At the foot for as long as the turn runs, whatever came last: words
          after the steps are not the end of the work. Gone the moment it ends,
          as the dashboard's is, not faded out over the answer. */}
      {held ? (
        <Held say={say} />
      ) : (
        (chat.working || chat.waiting) && <Working stories={chat.stories} since={chat.taken?.at} waiting={waits} card={carded} />
      )}
      <AnimatePresence>
        {chat.asks.map((a) => (
          <Ask key={`ask${a.id}:${a.came ?? 0}`} approval={a} decide={(approved, remember, code, keyed) => answer({ type: "decide", approval: a.id, approved, ...(remember ? { remember: true } : {}), ...(code !== undefined ? { code } : {}), ...(keyed ? { keyed: true } : {}) })} />
        ))}
        {chat.consent && <ConsentCard key={`consent${chat.consent.id}`} request={chat.consent} answer={(allowed, minutes, always) => answer({ type: "consent.answer", id: chat.consent!.id, allowed, minutes, ...(always ? { always: true } : {}) })} />}
        {reads.map((r) => (
          <ReadCard key={`read${r.id}`} ask={r} answer={(granted) => answerRead(r.id, granted)} />
        ))}
      </AnimatePresence>
      {menus.menu}
    </div>
  );
}

const enter = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0 }, transition: spring };

type Said = Extract<Line, { role: "you" | "kos" }>;
type Stands = Pick<MenuMessage, "state" | "own" | "replaced">;
const menuOf = (line: Said, stands: Stands): MenuMessage => {
  const { role, text, at } = line;
  const files = "files" in line ? line.files?.map((name) => ({ name })) : undefined;
  return { ...stands, changed: false, wordless: !text, words: text, of: turnWords(role, at, text, files).of, ...(at ? { at } : {}) };
};
const faintAt = (faint: boolean): number => (faint ? MESSAGE_MENU_LOOK.replaced : 1);

interface LineProps {
  line: Exclude<Line, { role: "steps" }>;
  waits?: boolean;
  faint?: boolean;
  /** What the thread's menus know it by, and which of its menus is open; none for a note. */
  id?: string;
  ways?: MessageMenuWays;
  held?: boolean;
  opened?: boolean;
  state?: Stands["state"];
  own?: boolean;
}

/**
 * One line of the chat. Its mark (kit `MessageMark`) shows on hover or with
 * focus inside it, the owner's left of their bubble, KOS's under its words
 * with when they were said; a note's time stands after it. Drawn again only
 * when the line changes: a reply tells its words several times a second, and
 * the lines above it have not moved.
 */
const LineView = memo(function LineView({ line, waits, faint = false, id, ways, held = false, opened = false, state, own = false }: LineProps): ReactElement {
  const reveal = useTimeReveal();
  const at = line.at || undefined;
  const timed = reveal.shown ? " is-timed" : "";
  const { text } = line;
  const moves = { ...enter, animate: { opacity: faintAt(faint), y: 0 } };
  const mark = line.role !== "note" && id !== undefined && ways && state && (text || (line.role === "you" && line.files?.length)) ? <MessageMark id={id} message={menuOf(line, { state, own, replaced: faint })} opened={opened} ways={ways} /> : null;
  const holds = line.role !== "note" && id !== undefined ? holdWords(id, line.role === "you" ? "owner" : "kos", held, !text) : {};
  switch (line.role) {
    case "you":
      return (
        <m.div className={`said${timed}`} layout="position" {...moves} {...reveal.props}>
          <div className={`msg msg--you${waits ? " msg-waits" : ""}`} {...holds}>
            {line.quote && <QuoteLine text={line.quote.text} from={line.quote.from} />}
            {text && <Markdown text={text} />}
            {line.files?.length ? <FileNames names={line.files} /> : null}
          </div>
          {waits && <MessageWord state="queued" />}
          {mark}
        </m.div>
      );
    case "kos":
      return (
        <m.div className={`msg msg--kos${timed}`} layout="position" {...moves} {...reveal.props}>
          <div {...holds}>
            <Markdown text={text} />
          </div>
          <div className="msg-foot">
            {mark}
            {at && <MessageTime at={at} />}
          </div>
        </m.div>
      );
    case "note":
      return (
        <m.p className={`note${timed}`} layout="position" {...moves} {...reveal.props}>
          {text}
          {at && <MessageTime at={at} />}
        </m.p>
      );
  }
});

/** The files a message came with, by name. */
function FileNames({ names }: { names: string[] }): ReactElement {
  return (
    <div className="files">
      {names.map((f) => (
        <span key={f} className="file-chip">
          <PageIcon size={11} />
          {f}
        </span>
      ))}
    </div>
  );
}

/** The pictures the chat holds, and the sites the owner hid here, whose pictures are never drawn. */
const Pictures = createContext<{ cache: ReadonlyMap<number, Pictured>; hidden: readonly string[] }>({ cache: new Map(), hidden: [] });

/** What the steps saw, each small under them and larger on a press, as on the dashboard; none from a hidden site. */
function StepPictures({ frames }: { frames: (number | undefined)[] }): ReactElement | null {
  const { cache, hidden } = useContext(Pictures);
  const shown = frames.flatMap((id) => {
    const p = id !== undefined ? cache.get(id) : undefined;
    return showable(p, hidden) ? [{ id: id!, p }] : [];
  });
  if (!shown.length) return null;
  return (
    <div className="step-pictures">
      {shown.map(({ id, p }) => (
        <StepPicture key={id} src={pictureSrc(p)} />
      ))}
    </div>
  );
}

/** A kept step as its row. */
const keptRow = (s: Step, i: number): StepsRow => ({ key: String(i), what: s.summary, end: readStepEnd(s.end, s.failed), took: stepTime(s.ms) });

/** A step of the running story as its row. Its line says how long it had run when it was told; TurnSteps counts on from there. */
const storyRow = ({ soFar, time, ...s }: StoryStep, i: number): StepsRow => ({ ...s, key: String(i), ...(s.running ? { since: Date.now() - (soFar ?? 0) } : { took: time }) });

/** A turn's steps, the kit's chip and rows, and what they saw under it. */
function TurnSteps({ rows, frames, runs, faint }: { rows: StepsRow[]; frames: (number | undefined)[]; runs: boolean; faint: boolean }): ReactElement {
  const [open, setOpen] = useState(false);
  // A line is told again only when the turn does something: a step at work counts from when this first saw it.
  const began = useRef(new Map<string, number>()).current;
  const counted = rows.map((r) => {
    if (r.since === undefined) return r;
    const since = began.get(`${r.key}:${r.what}`) ?? r.since;
    began.set(`${r.key}:${r.what}`, since);
    return { ...r, since };
  });
  return (
    <m.div className="turn-steps" layout="position" {...enter} animate={{ opacity: faintAt(faint), y: 0 }}>
      <Steps rows={counted} runs={runs} open={open} onOpen={() => setOpen((v) => !v)}>
        <StepPictures frames={frames} />
      </Steps>
    </m.div>
  );
}

/** What the running turn is at, from its story: whether a step is at work, or it is saying something after its steps. */
function atWork(stories: Extra[]): { step: boolean; words: boolean } {
  const story = stories.at(-1)?.text ?? "";
  const last = story.split("\n").filter((l) => l.trim()).at(-1);
  return { step: storyParts(story).steps.some((s) => s.running && !s.held), words: last !== undefined && !last.startsWith(STEP_MARK) };
}

/** Stop was pressed in this panel and what was running has not ended: the foot says so, with no dots and no clock. */
const Stopped = createContext<Stopping | undefined>(undefined);
/** Told when any of the panel's Stops is said, as it is said and before the worker has it: the panel that draws the press, and answers false to one it has already drawn. */
const stopPresses = new Set<() => boolean>();

/**
 * The running turn's foot, the dashboard's: the dots, what it is at in a word, and for how long.
 * Counted from when its words were taken, or from when the foot came if that is later:
 * a take from a turn before this one is not when this one began.
 * Held on the owner, it says so, with no dots and no clock: the wait is theirs. With the ask's card in the thread, the card says it.
 * Out of KOS's reach both stand still (`workingLine`).
 */
function Working({ stories, since, waiting, card }: { stories: Extra[]; since: number | undefined; waiting: boolean; card: boolean }): ReactElement | null {
  const [shown] = useState(() => Date.now());
  const stopping = useContext(Stopped);
  const line = workingLine({ link: useContext(KosLink), waiting, stopping: stopping !== undefined });
  const what = stopping ? stoppingWords(stopping) : turnFoot({ ...atWork(stories), waiting, card });
  if (what === null) return null;
  return (
    <m.div className="working" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={ease}>
      {line === "words" ? (
        <span className="working-what">{what}</span>
      ) : (
        <>
          <WorkingDots still={line === "still"} />
          <span className="working-what">{what}</span>
          <Elapsed since={Math.max(since ?? 0, shown)} still={line === "still"} />
        </>
      )}
    </m.div>
  );
}

/** The chat's session in the owner's hands: KOS waits for them, and they hand it back or stop it here. */
function Held({ say }: { say: (m: Record<string, unknown>) => void }): ReactElement {
  return (
    <m.div className="working working--held" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={ease}>
      <HandIcon size={12} />
      <span className="working-what">Paused, you have control</span>
      <button type="button" className="btn btn--sm" onClick={() => say({ type: "handback" })}>
        Hand back
      </button>
      <button type="button" className="btn btn--sm btn--danger" onClick={() => say({ type: "stop", at: Date.now() })}>
        Stop
      </button>
    </m.div>
  );
}

/** What KOS is saying in the running turn, under its steps. */
function Saying({ words }: { words: string }): ReactElement {
  return (
    <m.div className="msg msg--kos" layout="position" {...enter}>
      <Markdown text={words} />
    </m.div>
  );
}

function Extra({ extra }: { extra: Extra }): ReactElement {
  return (
    <m.div className="msg msg--kos" layout="position" {...enter}>
      {extra.from && <p className="from">{extra.from}</p>}
      <Markdown text={extra.text} />
    </m.div>
  );
}

/** An approval, as the dashboard draws it: the kit's AskCard, laid out by the host. */
function Ask({ approval, decide }: { approval: Approval; decide: (approved: boolean, remember?: boolean, code?: string, keyed?: boolean) => void }): ReactElement {
  const view = askShown(approval);
  // Decided once: the card waits for KOS to settle it, so a held key or a second press sends nothing more.
  const [busy, setBusy] = useState(false);
  const once = (approved: boolean, remember?: boolean, code?: string, keyed?: boolean): void => {
    setBusy(true);
    decide(approved, remember, code, keyed);
  };
  return (
    <m.div layout {...enter}>
      <AskCard view={view} tool={approval.tool} args={approval.args} why={approval.why} asker={approval.asker} expiresAt={approval.expiresAt} refused={approval.refused} busy={busy} onDecide={once} />
    </m.div>
  );
}

/** KOS asked to read the page, and this Chrome has not let it read pages yet: the one press that can. */
function ReadCard({ ask: read, answer }: { ask: ReadAsk; answer: (granted: boolean) => void }): ReactElement {
  return (
    <m.section className="card ask-card ask-card--read" layout {...enter}>
      <p className="label">KOS wants to read this page</p>
      <strong>{read.host}</strong>
      <p className="hint">Chrome asks once whether KOS may read the pages you chat about. It reads one only when the chat asks, and never a site hidden from KOS.</p>
      <div className="row">
        <button type="button" className="btn" onClick={() => answer(false)}>
          Not now
        </button>
        <button
          type="button"
          className="btn btn--primary"
          autoFocus
          // Chrome grants this only from a press, so it is asked here and not by the worker.
          onClick={() => void chrome.permissions.request({ origins: ["<all_urls>"] }).then(answer, () => answer(false))}
        >
          Allow reading pages
        </button>
      </div>
    </m.section>
  );
}

/**
 * KOS asks to work in the tab beside the panel: for how long, and whether
 * this time or always. Either way its ordinary steps on this site are not
 * asked one by one; Always keeps the site as a standing grant, so the next
 * session on it starts without this card. Running script in a page and
 * the other strict tools ask either way.
 */
function ConsentCard({ request, answer }: { request: ConsentRequest; answer: (allowed: boolean, minutes: number, always: boolean) => void }): ReactElement {
  const [minutes, setMinutes] = useState(request.minutes);
  const choices = [...new Set([5, 15, 30, 60, 120].filter((v) => v <= Math.min(request.longest, Math.max(request.minutes, 5))).concat(request.minutes))].sort((a, b) => a - b);
  return (
    <m.section className="card ask-card ask-card--consent" layout {...enter}>
      <div className="ask-card-head">
        <p className="label">KOS wants to work in this tab</p>
        <Countdown until={request.expiresAt} />
      </div>
      <p className="quote">{request.task}</p>
      <Chips options={choices.map((v) => [v, minutesWords(v)])} selected={minutes} onChoose={setMinutes} />
      <p className="hint">It works in the tab beside this panel, with a border on it. Click or type there to take over; Stop ends it.</p>
      <div className="row">
        <button type="button" className="btn btn--primary" autoFocus onClick={() => answer(true, minutes, false)}>
          This time
        </button>
        {request.site && (
          <button type="button" className="btn" title={`${request.site} starts without asking from now on`} onClick={() => answer(true, minutes, true)}>
            Always allow
          </button>
        )}
        <button type="button" className="btn" onClick={() => answer(false, 0, false)}>
          No
        </button>
      </div>
    </m.section>
  );
}

/** The page of the extension's that asks Chrome for the microphone, which a side panel cannot. */
function allowMicrophone(): void {
  void chrome.tabs.create({ url: chrome.runtime.getURL("mic.html") });
}

/** How words with a mark were heard, for sending them from the box; none, typed. */
const howOf = ({ mark, byHand: edited }: Pick<Words, "mark" | "byHand">, byHand = true): HeardHow | undefined => mark && { ...mark, byHand, ...(edited ? { edited } : {}) };

function Composer({
  online,
  send,
  sayAgain,
  words,
  edits,
  anew,
  stopEdit,
  endEdit,
  busy,
  stop,
  stopSaid,
  turns,
  turned,
  chatLeft,
  stopping,
  models,
  chooseModel,
  mode,
  setMode,
  selection,
  mentions,
  askMentions,
  recognizer,
  talks,
  heldHeard,
  speaking,
  micOpen,
  hushes,
  warn,
  working,
  onlyStop,
}: {
  online: boolean;
  /** `heard` marks words the microphone heard, which KOS reads no command in, and whether KOS worked this Chrome meanwhile. */
  send: (t: string, selection?: Going, heard?: HeardHow, left?: string, givenBack?: number) => void;
  sayAgain: (of: Named, words: Words | undefined, copy: boolean) => number;
  /** The box of the chat its words are for, and the message edited in it. */
  words: HeardBox;
  edits: Editing<Reword>;
  /** It is said again in a copy of the chat. */
  anew: boolean;
  stopEdit: (of?: string) => void;
  endEdit: (chat?: string) => Edited<Reword> | undefined;
  /** A turn, a session or an ask is on the go: there is something to stop. */
  busy: boolean;
  /** KOS is working this Chrome, for this chat or another: what is heard meanwhile says so. */
  working: boolean;
  /** The owner's choice: hands-free takes only Stop while it does. */
  onlyStop: boolean;
  stop: () => void;
  /** Stop, heard by the microphone: this chat's turn, and a session at work in this Chrome whichever chat it is for. */
  stopSaid: () => void;
  /** What the boxes are to do, and that they did. */
  turns: BoxTurn[];
  turned: (done: BoxTurn[], inHand: number[]) => void;
  /** The chat of a box, where words can still go to it though another is shown. */
  chatLeft: (box: string) => string | undefined;
  /** Stop was pressed and what was going has not ended yet. */
  stopping: Stopping | undefined;
  models: Models | undefined;
  chooseModel: (model: string) => void;
  /** The chat's mode: Ask, or Auto within its bounds. */
  mode: ChatMode;
  setMode: (mode: ChatMode) => void;
  /** What the owner has selected on the page, sent along unless they put it aside. */
  selection: Quote;
  mentions: { q: string; list: Mention[] };
  askMentions: (q: string) => void;
  /** What listens for the microphone button; none, and there is no button. */
  recognizer: Recognizer | undefined;
  /** The talk shortcut's presses, each a press of the button. */
  talks: number;
  heldHeard: number;
  /** The owner began to speak to KOS, or their words went: a session at work pauses between the two. */
  speaking: (on: boolean, byHand: boolean) => void;
  /** The microphone opened or closed, hands-free between words included: the toolbar icon says so. */
  micOpen: (on: boolean) => void;
  /** Stops pressed out of the box: what is being heard is dropped, hands-free turned off too with `off`. */
  hushes: { times: number; off: boolean };
  warn: (why: string) => void;
}): ReactElement {
  const { chat, seat } = words;
  const editing = edits.now?.of;
  const rewording = editing && "of" in editing ? editing : undefined;
  /** Edits sent, by their place among all that went: one KOS refuses is an edit again. */
  const reworded = useRef(new Map<number, { box: string; was: Edited<Reword> }>());
  const chatNow = useRef(chat);
  chatNow.current = chat;
  const { draft, setText } = words;
  const text = draft.text;
  /** What KOS last gave back, for a screen reader, until the owner types or sends. */
  const [returned, setReturned] = useState("");
  const [caret, setCaret] = useState(0);
  const [picked, setPicked] = useState(0);
  /** The token the owner closed the menu on, so it stays closed until they type on. */
  const [closedAt, setClosedAt] = useState<string>();
  /** The selection the owner put aside, or sent: hidden until they select something else. */
  const [setAside, setSetAside] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  // A chat asked for in the panel's head puts the cursor in its box, as the dashboard does; not over something else that has the focus.
  useEffect(() => {
    const held = document.activeElement;
    if (!held || held === document.body || held.closest(".chat-head")) box.current?.focus({ preventScroll: true });
  }, [seat]);
  // An edited message keeps what it was said about.
  const quoting: Going | undefined = editing ? ("queued" in editing ? keptOf(editing.queued) : undefined) : (keptOf(draft) ?? (selection.text && selection.text !== setAside ? selection : undefined));
  /** The selection went with the words: it is over the box no more. */
  const chipWent = (about: Going | undefined): void => {
    if (about && !about.kept) setSetAside(about.text);
  };
  // The cursor goes after the words of a message as its edit opens.
  useEffect(() => {
    const el = box.current;
    if (!editing || !el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);
  const token = tokenAt(text, caret);
  const options = !token || token.raw === closedAt ? [] : token.kind === "command" ? (draft.mark || rewording ? [] : commandsFor(token.q)) : token.q === mentions.q ? mentions.list.map(mentionOption) : [];
  useEffect(() => {
    if (token?.kind !== "mention") return;
    const timer = setTimeout(() => askMentions(token.q), 120);
    return () => clearTimeout(timer);
  }, [token?.kind, token?.q]);
  useEffect(() => setPicked(0), [token?.raw]);
  const [given] = useState(() => new GivenBack(panelKept));
  // Kept as the owner changes them, until they are sent or cleared.
  useEffect(() => given.follow(edits.under), [edits.under.draft.text, chat]);
  useEffect(() => {
    if (!turns.length) return;
    const inHand: number[] = [];
    for (const t of turns) {
      if ("words" in t) {
        const refused = reworded.current.get(t.n);
        reworded.current.delete(t.n);
        if (refused?.box !== t.box || !edits.again(t.box, refused.was)) given.put(edits.under, t.box, t.n, t.words);
      } else if ("queued" in t) {
        stopEdit(t.box);
        const { words: text, mark, byHand } = t.queued;
        edits.start(t.box, { queued: t.queued, id: t.id }, { ...EMPTY_DRAFT, text, ...(mark ? { mark } : {}), ...(byHand ? { byHand } : {}) });
      } else if ("gone" in t) {
        const was = endEdit(t.gone);
        given.move(edits.under, t.gone, t.box);
        if (!was) continue;
        const { text, mark, byHand } = was.draft;
        const queued = "queued" in was.of ? was.of.queued : undefined;
        const words: Words | undefined = text.trim() ? { words: text, ...(queued?.quote ? { quote: queued.quote } : {}), ...(mark ? { mark } : {}), ...(byHand ? { byHand } : {}) } : queued;
        if (words) given.put(edits.under, t.box, t.n, words);
      }
      else if ("answered" in t) given.answered(edits.under, t.box, t.answered);
      else if (given.take(edits.under, t.box, t.had)) inHand.push(t.had);
    }
    const back = turns.flatMap((t) => ("words" in t ? [t.words.words] : []));
    if (back.length) setReturned(`Back in the box: ${back.join(", ")}`);
    turned(turns, inHand);
  }, [turns]);
  const go = (byHand = true): void => {
    // The box as it stands: words kept in it since it was last drawn go too, with their mark.
    const { text, mark, byHand: edited } = words.now();
    if (!online || !text.trim()) return;
    if (rewording) {
      const was = edits.stop()!;
      reworded.current.set(sayAgain(rewording.of, { words: text.trim(), ...(mark ? { mark } : {}), ...(edited ? { byHand: edited } : {}) }, anew), { box: chat, was });
      setReturned("");
      return setCaret(words.now().text.length);
    }
    // Heard words left in the box go as heard, though the owner sent them: never a command, and lifting no Stop.
    // A command is about the chat, not the page: it goes without the selection.
    const about = quoting && (mark || !isCommand(text)) ? quoting : undefined;
    // Words given back that nobody touched go as they first went, each its own message: KOS may have them yet.
    const back = editing ? [] : given.whole(edits.under);
    if (back.length && back.find((g) => g.words.quote)?.words.quote?.text === about?.text) for (const { n, words: was } of back) send(was.words, keptOf(was), howOf(was, byHand), undefined, n);
    else send(text, about, howOf({ ...(mark ? { mark } : {}), ...(edited ? { byHand: edited } : {}) }, byHand));
    setReturned("");
    chipWent(about);
    if (editing) endEdit();
    else setText("");
    setCaret(words.now().text.length);
  };
  const mic = useBoxVoice({
    recognizer,
    box: words,
    online,
    session: working,
    onlyStop,
    added: quoting !== undefined || editing !== undefined,
    stopping: stopping !== undefined,
    stoppable: busy || working,
    stopSaid,
    // What was said goes with the selection, as typed words take it.
    send: (heard, how) => {
      // Heard into an edit whose words were cleared, they are what it says.
      if (editing) return words.put(dictated(words.now(), heard, how.duringSession));
      send(heard, quoting, how);
      chipWent(quoting);
    },
    go,
    // Another chat is shown already: they go to theirs by its name, or wait in its box where KOS reads none.
    away: (said, how) => {
      const left = chatNow.current === chat ? undefined : chatLeft(chat);
      if (!online || editing || (chatNow.current !== chat && left === undefined)) return false;
      send(said, quoting, how, left);
      chipWent(quoting);
      return true;
    },
    speaking,
  });
  // Grows with what is typed, as the dashboard's composer does, then scrolls. Words kept while it was hidden are sized as it comes back.
  useAutoGrow(box, text, COMPOSER_ROWS, mic.covers);
  useEffect(() => micOpen(mic.open), [mic.open]);
  const hushed = useRef(hushes.times);
  useEffect(() => {
    if (hushes.times === hushed.current) return;
    hushed.current = hushes.times;
    mic.drop();
    if (hushes.off) mic.machine?.setHandsFree(false);
  }, [hushes]);
  const stopAll = (): void => {
    mic.drop();
    stop();
  };
  // The shortcut is a press of the main button: start, or send, with the box's words where it was adding to them. With nothing to listen with, it says so.
  // Said in the note under the box, where "Not sent" is said: neutral, and gone when the owner types.
  const told = useRef(heldHeard);
  useEffect(() => {
    if (heldHeard === told.current) return;
    told.current = heldHeard;
    mic.machine?.tell(VOICE_WORDS.heardHeld);
  }, [heldHeard, mic.machine]);
  const pressed = useRef(talks);
  useEffect(() => {
    if (talks === pressed.current) return;
    pressed.current = talks;
    if (!online) return;
    if (mic.machine) mic.press();
    else warn("No speech to text. Set one in KOS: Settings, Models.");
  }, [talks]);
  /** What was picked in the menu, in place of the token typed. */
  const take = (option: Option): void => {
    if (!token) return;
    const next = `${text.slice(0, token.start)}${option.insert}${text.slice(caret)}`;
    const at = token.start + option.insert.length;
    setText(next);
    setCaret(at);
    requestAnimationFrame(() => box.current?.setSelectionRange(at, at));
  };
  /** Words put in the box as if typed, and what they open opened. */
  const typeIn = (words: string): void => {
    const next = text.trim() ? `${text.replace(/\s+$/, "")} ${words}` : words;
    setText(next);
    setCaret(next.length);
    setClosedAt(undefined);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(next.length, next.length);
    });
  };
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (options.length && !e.nativeEvent.isComposing) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setPicked((p) => (p + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        take(options[picked] ?? options[0]!);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setClosedAt(token?.raw);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      go();
    }
    if (e.key === "Escape" && editing && !e.nativeEvent.isComposing) {
      e.preventDefault();
      stopEdit();
    }
  };
  return (
    <div className="composer">
      <MessageBox
        list={
          <AnimatePresence>
            {options.length > 0 && !mic.covers && (
              <m.ul className="ac-menu" role="listbox" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={ease}>
                {options.map((o, i) => (
                  <li key={`${o.insert}-${i}`} role="option" aria-selected={i === picked} onMouseDown={(e) => (e.preventDefault(), take(o))} onPointerMove={() => pointerMoved() && setPicked(i)}>
                    <span className="ac-label">{o.label}</span>
                    {o.hint && <span className="ac-hint">{o.hint}</span>}
                  </li>
                ))}
              </m.ul>
            )}
          </AnimatePresence>
        }
        over={
          <>
            {editing && <EditingLine anew={anew} onStop={() => stopEdit()} />}
            {rewording && rewording.files.length > 0 && <FileNames names={rewording.files} />}
            {quoting && (
              <div className="composer-quote">
                <QuoteLine text={quoting.text} from={quoting.from} label="Selected text" lines={2} {...(editing ? {} : { onRemove: () => (quoting.kept ? words.put(unquoted(words.now())) : setSetAside(quoting.text)) })} />
              </div>
            )}
            <VoiceNote view={mic.view} onAllow={mic.allow ?? allowMicrophone} />
          </>
        }
        words={wordsIn(draft)}
        sendable={online && text.trim() !== ""}
        usable={online}
        working={busy}
        stopDown={stopping === "pressed"}
        onStop={stopAll}
        onSend={() => go()}
        mode={mode}
        onMode={setMode}
        model={boxModel(models, chooseModel)}
        plus={[
          { label: "Commands", keys: "/", disabled: text.trim() !== "" || rewording !== undefined, act: () => typeIn("/") },
          { label: "Mention", keys: "@", act: () => typeIn("@") },
        ]}
        voice={mic.voice}
        hints={[mic.hint ?? (quoting ? "Ask about the selection" : "Message KOS"), "Message"]}
      >
        {(hint) => (
        <textarea
          ref={box}
          rows={1}
          value={text}
          placeholder={hint}
          aria-describedby={[!online && CHAT_LINE_ID, draft.mark && HEARD_MARK_ID].filter(Boolean).join(" ") || undefined}
          onChange={(e) => {
            mic.machine?.clearNote();
            setReturned("");
            warn("");
            setText(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setClosedAt(undefined);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onKeyDown={keys}
          autoFocus
        />
        )}
      </MessageBox>
      <span className="sr-only" role="status">
        {returned}
      </span>
    </div>
  );
}

/** One line of the / or @ menu: what goes in the box, how it reads, and a word about it. */
interface Option {
  insert: string;
  label: string;
  hint?: string;
}

/** The token being typed at the caret: a command at the start of the box, or an @ after a space. */
function tokenAt(text: string, caret: number): { kind: "command" | "mention"; q: string; start: number; raw: string } | undefined {
  const before = text.slice(0, caret);
  const command = /^\/([a-z]*)$/.exec(before);
  if (command) return { kind: "command", q: command[1]!, start: 0, raw: before };
  const mention = /(^|\s)@([^\s@]*)$/.exec(before);
  if (mention) return { kind: "mention", q: mention[2]!, start: before.length - mention[2]!.length - 1, raw: `@${mention[2]!}` };
  return undefined;
}

/** The commands a surface can run, by the start of their names; the dashboard's own left out. */
function commandsFor(q: string): Option[] {
  return PANEL_COMMANDS.filter((c) => c.name.startsWith(q))
    .slice(0, 8)
    .map((c) => ({ insert: `/${c.name} `, label: `/${c.name}${c.args ? ` ${c.args}` : ""}`, hint: c.description }));
}

/** A thing to name, written as the dashboard writes it: plain when its id allows, in brackets when not. */
function mentionOption(mn: Mention): Option {
  const insert = `${mn.kind === "channel" ? `#${mn.id}` : writeRef(mn.kind, mn.id)} `;
  return { insert, label: mn.label, hint: mn.hint ?? mn.kind };
}

/**
 * The model KOS answers with, as the dashboard's box sets it: for all of
 * KOS, or on the chat engine for this chat alone. With nothing to choose
 * between, the box says the mode alone.
 */
function boxModel(models: Models | undefined, choose: (model: string) => void): BoxModel | undefined {
  if (!models?.choices.length || (!models.labels && !models.current)) return undefined;
  const { labels, names, current, choices } = models;
  const called = (id: string): string => labels?.[id] ?? names?.[id] ?? id;
  // KOS names its default for what it runs, "Default: Opus": the menu's row has the two apart, and the chip what runs.
  const [, fallback] = /^Default: (.+)$/.exec(called("")) ?? [];
  const name = current === "" && fallback ? fallback : called(current);
  return {
    name,
    brief: briefModel(name),
    choices: [{ ...(labels ? { label: "This chat's model" } : { label: "The model for every chat", every: true }), value: current, options: choices.map((c) => (c === "" && fallback ? { value: c, label: "Default", note: fallback } : { value: c, label: called(c) })), onChange: choose }],
  };
}

createRoot(document.getElementById("root")!).render(
  <LazyMotion features={domMax} strict>
    <MotionConfig reducedMotion="user">
      <SameCode>
        <DeskMenus.Provider value={true}>
          <Panel />
        </DeskMenus.Provider>
      </SameCode>
    </MotionConfig>
  </LazyMotion>,
);
