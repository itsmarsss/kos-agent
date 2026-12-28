/**
 * The pieces every surface draws a chat with, held as one table:
 * packages/shared/fixtures/chatpieces.json is the contract, read by the
 * TypeScript tests and by Swift's (`ChatPieces` in DeviceCore). The message
 * box has a table of its own (composerbox.ts). Here: the chat's header.
 */

/** Where the line to KOS stands. `off`: the owner disconnected it. `elsewhere`: what answers at its address is not KOS. `refused`: something answers that KOS cannot talk to (another version, a pairing gone, not the owner's KOS). `silent`: a KOS that never answers a chat here. */
export type ChatLink = "on" | "connecting" | "away" | "elsewhere" | "off" | "refused" | "unpaired" | "silent";
export const CHAT_LINKS: readonly ChatLink[] = ["on", "connecting", "away", "elsewhere", "off", "refused", "unpaired", "silent"];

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
