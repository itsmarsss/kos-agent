import type { Words } from "@kos/kit";

/**
 * Every message that went from this panel, until the chat it is for has it:
 * so that words KOS did not take, refused, or could not run are given back
 * to the chat they were said in, whichever is shown by then. The chat as
 * drawn (chat.ts) holds only what is on its way to the one in sight.
 */

/** How long KOS has to say it took a message. */
export const TAKE_MS = 12_000;
/** The most of a message's words KOS keeps, and says back. */
const KOS_KEEPS = 20_000;
const KEPT = 50;

export interface Went {
  /** The chat it was said in; none for one still being made, or before any was shown. */
  chat: string | null;
  words: Words;
  /** When KOS began to be waited on for it. */
  at: number;
  /** KOS said it has it. */
  taken: boolean;
  /** How many times its chat already had these words, on their way ones included. */
  had: number;
}

export class Wents {
  /** The latest last. */
  private all: Went[] = [];

  /** `lines`: the owner's words in the chat it is for, where that is the one shown. */
  add(chat: string | null, words: Words, lines: string[], now = Date.now()): void {
    const had = times(lines, words.words) + this.all.filter((w) => w.chat === chat && w.words.words === words.words).length;
    this.all = [...this.all, { chat, words, at: now, taken: false, had }].slice(-KEPT);
  }

  /** KOS has it, in this chat: one said before the chat had a name is that chat's from here on. */
  taken(chat: unknown, said: unknown): void {
    const mine = this.all.find((w) => !w.taken && is(w, chat, said));
    if (!mine) return;
    mine.taken = true;
    if (typeof chat === "string") mine.chat = chat;
  }

  /** A KOS that does not say which it took: anything it says of the chat shown is taken for all of them. */
  allTaken(): void {
    for (const w of this.all) w.taken = true;
  }

  /** A chat as KOS shows it: what it has now is kept there. */
  shown(chat: string | null, lines: string[]): void {
    this.all = this.all.filter((w) => w.chat !== chat || times(lines, w.words.words) <= w.had);
  }

  /** One given back, the latest where they were said twice: it is here no more. */
  back(chat: unknown, said: unknown): Went | undefined {
    const mine = this.all.filter((w) => is(w, chat, said)).at(-1);
    this.all = this.all.filter((w) => w !== mine);
    return mine;
  }

  /** Those of one chat, all given back at once. */
  allBack(chat: string | null): void {
    this.all = this.all.filter((w) => w.chat !== null && w.chat !== chat);
  }

  /** Those KOS has not taken in its time, given back. */
  late(now = Date.now()): Went[] {
    const late = this.all.filter((w) => !w.taken && now - w.at >= TAKE_MS);
    this.all = this.all.filter((w) => !late.includes(w));
    return late;
  }

  /** When the next would be late; none while nothing is waited on. */
  next(): number | undefined {
    const waited = this.all.filter((w) => !w.taken).map((w) => w.at + TAKE_MS);
    return waited.length ? Math.min(...waited) : undefined;
  }

  /** The line is back: KOS has its time from now to say what became of them. */
  waitAgain(now = Date.now()): void {
    for (const w of this.all) w.at = now;
  }

  /** Another KOS is talked to. */
  clear(): void {
    this.all = [];
  }
}

const times = (lines: string[], words: string): number => lines.filter((l) => l === words).length;

/** Whether what KOS says of a message is about this one. */
function is(w: Went, chat: unknown, said: unknown): boolean {
  const here = w.chat === null || typeof chat !== "string" || w.chat === chat;
  return here && typeof said === "string" && (w.words.words === said || (w.words.words.length > KOS_KEEPS && said !== "" && w.words.words.startsWith(said)));
}
