/**
 * The pieces every surface draws a chat with, held as one table:
 * packages/shared/fixtures/chatpieces.json is the contract, read by the
 * TypeScript tests and by Swift's (`ChatPieces` in DeviceCore). The message
 * box has a table of its own (composerbox.ts). Here: a chat in the list of
 * them, the empty chat, the chat's header, what is said of a message the
 * owner sent, and the line of a turn that runs.
 */

/** Where the line to KOS stands. `off`: the owner disconnected it. `elsewhere`: what answers at its address is not KOS. `refused`: something answers that KOS cannot talk to (another version, a pairing gone, not the owner's KOS). `silent`: a KOS that never answers a chat here. */
export type ChatLink = "on" | "connecting" | "away" | "elsewhere" | "off" | "refused" | "unpaired" | "silent";
export const CHAT_LINKS: readonly ChatLink[] = ["on", "connecting", "away", "elsewhere", "off", "refused", "unpaired", "silent"];

/** CSS px or points at the standard text size: a chat's row (its height and its name's type) under a pointer in a page's side list, in the list a small window drops from its header, and under a finger, where the rows run edge to edge with a hairline between them; and its age's type. */
export const CHAT_ROW_LOOK = {
  side: { height: 32, name: 14 },
  drop: { height: 36, name: 14 },
  finger: { height: 52, name: 16 },
  age: { size: 12, finger: 13 },
} as const;

const AGES = [
  ["y", 365 * 86_400_000],
  ["w", 7 * 86_400_000],
  ["d", 86_400_000],
  ["h", 3_600_000],
  ["m", 60_000],
] as const;

/** How old a chat is, as its row says it, in whole units gone by: "now", "5m", "3h", "2d", "6w", "1y". No "ago": the room is its name's. A clock ahead of this one says "now". */
export function chatAge(at: number, now = Date.now()): string {
  const age = now - at;
  const unit = AGES.find(([, ms]) => age >= ms);
  return unit ? `${Math.floor(age / unit[1])}${unit[0]}` : "now";
}

/** The same age as a screen reader hears it: the number drawn, in words that stand without the row ("5m ago", "just now"). */
export function chatAgeSaid(at: number, now = Date.now()): string {
  const age = chatAge(at, now);
  return age === "now" ? "just now" : `${age} ago`;
}

/** The things to ask an empty chat, by where it is: about the day, or what the owner has in front of them. Each is sent as it reads, at one press: it only asks, so it changes nothing and names nobody. */
export const CHAT_ASKS = {
  dashboard: ["What needs me today?", "What ran overnight?", "Plan my week"],
  chrome: ["Summarize this page", "What should I know here?", "Find the important parts"],
  mac: ["What am I looking at?", "Summarize this window", "What can you do here?"],
  iphone: ["What's on today?", "What are you working on?", "Plan my week"],
} as const satisfies Record<string, readonly string[]>;

/** CSS px or points at the standard text size: KOS's face, the room under it, the line's type, and what may be asked: its type under a pointer and under a finger, in a capsule of `height` that a press of `tap` finds, `gap` apart. */
export const CHAT_EMPTY_LOOK = { face: 72, gap: 20, line: 15, ask: { size: 14, finger: 15, height: 32, pad: 14, gap: 12, tap: 44 } } as const;

export interface ChatEmptyRow {
  face: ChatHeadFace;
  /** Why KOS cannot be asked, where nothing else on the screen says it; null says nothing. */
  line: string | null;
  tone: ChatHeadTone;
  /** The things to ask are offered. */
  asks: boolean;
}

/** What a chat with nothing in it shows: the face and the things to ask, or the face asleep. Why it sleeps is said once: under it only where nothing else on the screen (`said`: a header or a bar) says it. */
export function chatEmpty(link: ChatLink, said: boolean): ChatEmptyRow {
  const { line, tone, under, face } = chatHead({ link, working: false, waiting: 0, held: false, outside: false });
  return link === "on" ? { face, line: null, tone, asks: true } : { face, line: said ? null : (under ?? line), tone, asks: false };
}

/** The command that starts a new chat, and its short form, as KOS reads them: in any case. */
export const NEW_CHAT_COMMANDS: readonly string[] = ["new", "n"];

/** Whether words are the command that starts a new chat. Its answer is that chat, empty: what KOS says beside it is not drawn there. */
export function startsChat(words: string): boolean {
  const word = /^\s*\/(\S*)/.exec(words)?.[1];
  return word !== undefined && NEW_CHAT_COMMANDS.includes(word.toLowerCase());
}

export interface ChatHeadState {
  link: ChatLink;
  /** A turn runs in this chat. */
  working: boolean;
  /** How many asks wait on the owner in this chat. */
  waiting: number;
  /** The owner has the session KOS works in: it waits for them, with nothing to decide. */
  held: boolean;
  /** The chat read text the owner did not write. */
  outside: boolean;
}

export type ChatHeadTone = "text" | "warn" | "muted";
export type ChatHeadFace = "idle" | "working" | "needs-you" | "asleep";

export interface ChatHeadRow {
  /** Line one: who is on the other end, or why they are not. */
  line: string;
  tone: ChatHeadTone;
  face: ChatHeadFace;
  /** The count beside the amber hand; 0 draws none. */
  hand: number;
  /** The amber globe. */
  globe: boolean;
  /** Line two where there is no chat to name; null is the chat's name. */
  under: string | null;
}

export const CHAT_HEAD_WORDS = {
  kos: "KOS",
  away: "Can't reach KOS",
  connecting: "Connecting",
  elsewhere: "Wrong address",
  off: "Disconnected",
  refused: "Not connected",
  unpaired: "Not paired yet",
  silent: "Cannot talk here yet",
  newChat: "New chat",
  outside: "Read outside text",
  waiting: "waiting on you",
  trust: "Trust this chat again",
  noChats: "None yet",
  loadingChats: "Loading your chats",
} as const;

/** CSS px or points at the standard text size: the bar, KOS's face, the two lines (size over line height), the gap between face and words, a mark's icon, its count, what a finger presses, and the marks' menu (its words; a row under a pointer, `tap` on a phone; the air round the rows, in a row and over the heading; its corner). */
export const CHAT_HEAD_LOOK = {
  height: 56,
  face: 32,
  gap: 10,
  line: { size: 15, height: 20 },
  name: { size: 13, height: 18 },
  mark: 14,
  count: 13,
  chevron: 13,
  tap: 44,
  menu: { size: 13, row: 30, pad: 3, inset: 9, head: 6, corner: 10 },
} as const;

const LINES: Record<ChatLink, { line: string; tone: ChatHeadTone; under: string | null }> = {
  on: { line: CHAT_HEAD_WORDS.kos, tone: "text", under: null },
  connecting: { line: CHAT_HEAD_WORDS.connecting, tone: "muted", under: null },
  away: { line: CHAT_HEAD_WORDS.away, tone: "warn", under: null },
  elsewhere: { line: CHAT_HEAD_WORDS.elsewhere, tone: "warn", under: null },
  off: { line: CHAT_HEAD_WORDS.off, tone: "muted", under: null },
  refused: { line: CHAT_HEAD_WORDS.refused, tone: "warn", under: null },
  unpaired: { line: CHAT_HEAD_WORDS.kos, tone: "text", under: CHAT_HEAD_WORDS.unpaired },
  silent: { line: CHAT_HEAD_WORDS.kos, tone: "text", under: CHAT_HEAD_WORDS.silent },
};

/** What a chat's header says and shows. Out of KOS's reach it says that alone: what waited or was read may not be so any more. */
export function chatHead({ link, working, waiting, held, outside }: ChatHeadState): ChatHeadRow {
  const on = link === "on";
  return {
    ...LINES[link],
    face: !on ? "asleep" : waiting > 0 || held ? "needs-you" : working ? "working" : "idle",
    hand: on ? waiting : 0,
    globe: on && outside,
  };
}

/**
 * Where a message the owner sent stands. `going`: on its way. `queued`: KOS
 * has it, behind the turn that runs. `sent`: KOS has it. `unsent`: KOS has
 * not, and the words stay in the thread.
 */
export type MessageState = "going" | "queued" | "sent" | "unsent";
export const MESSAGE_STATES: readonly MessageState[] = ["going", "queued", "sent", "unsent"];

export interface MessageRow {
  /** The one word under the bubble; null says nothing. */
  word: string | null;
  /** The bubble is drawn faint: KOS has yet to read it. */
  dim: boolean;
  /** Edit and Retry stand beside the word. */
  again: boolean;
}

export const MESSAGE_WORDS = { queued: "Queued", unsent: "Not sent", edit: "Edit", retry: "Retry", took: "KOS took that after all.", files: "Not sent. Attach the files again" } as const;

/** CSS px or points at the standard text size: the word (size over line height), the gap to the bubble, what a finger presses, and how faint a waiting bubble is. */
export const MESSAGE_LOOK = { size: 12, height: 16, gap: 4, tap: 44, dim: 0.6 } as const;

const MESSAGE_ROWS: Record<MessageState, MessageRow> = {
  going: { word: null, dim: false, again: false },
  queued: { word: MESSAGE_WORDS.queued, dim: true, again: false },
  sent: { word: null, dim: false, again: false },
  unsent: { word: MESSAGE_WORDS.unsent, dim: false, again: true },
};

/** What is said and shown of a message in each state. Where its words are back in the box there is no bubble, and `MESSAGE_WORDS.unsent` is the line over the box until the owner types. */
export const messageRow = (state: MessageState): MessageRow => MESSAGE_ROWS[state];

/** What the turn's story is to a message that waits behind another: a surface that draws the thread says `queued` for it, and draws no story. */
export const QUEUED_STORY = "-# KOS is mid-turn and will take this in";

/** What stands at the end of a chat, from the top down: the running turn, the messages that wait behind it, the working line, and what it asks the owner, just over the box. The working line keeps its place there as the thread grows. */
export const CHAT_END = ["story", "queued", "working", "asks"] as const;

/** The working line: it `runs`, its dots moving and its clock counting; it stands `still` as it was, KOS out of reach and nobody knowing; or it is its `words` alone. */
export type WorkingLine = "runs" | "still" | "words";

export interface WorkingState {
  link: ChatLink;
  /** The turn waits on the owner: the time is theirs. */
  waiting: boolean;
  /** Stop was pressed. */
  stopping: boolean;
}

/** How a running turn's line stands. Out of reach it goes on, or gives way, once KOS answers again. */
export function workingLine({ link, waiting, stopping }: WorkingState): WorkingLine {
  if (waiting || stopping) return "words";
  return link === "on" ? "runs" : "still";
}
