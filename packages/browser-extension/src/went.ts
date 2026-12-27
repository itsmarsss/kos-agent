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
  /** Its place among all that went, for those given back to stand in the order they were said. */
  n: number;
}

/** One of the owner's messages as a chat shows it, and when it was said; none for a line kept before lines kept their time. */
export interface Said {
  text: string;
  at?: number;
}

export class Wents {
  /** The latest last. */
  private all: Went[] = [];
  /** Those given back as KOS never said it took them, which it may say yet. */
  private lapsed: Went[] = [];
  /** The owner's words in each chat shown, as it was last. */
  private readonly lines = new Map<string, Said[]>();
  /** The latest any of them was said, by chat, whether it still stands there or not. */
  private readonly newest = new Map<string, number>();
  private count = 0;
  /** The words KOS gave back here, by its id for them, the latest last. */
  private backs: string[] = [];

  add(chat: string | null, words: Words, now = Date.now()): void {
    this.all = [...this.all, { chat, words, at: now, taken: false, n: this.place() }].slice(-KEPT);
  }

  /** The place of one that went from elsewhere: after all that did from here. */
  place(): number {
    return (this.count += 1);
  }

  /**
   * KOS has it, in this chat: one said before the chat had a name is that chat's from here on. One given back
   * already is answered, for the box to give up: KOS may yet fail it, so it is kept like the rest. `since`, when the
   * turn on these words began: one whose words the chat has already is told again, and is no other message's.
   */
  taken(chat: unknown, said: unknown, since?: unknown): Went | undefined {
    if (typeof since === "number" && typeof chat === "string" && this.lines.get(chat)?.some((l) => l.text === said && (l.at ?? 0) >= since)) return undefined;
    const mine = this.all.find((w) => !w.taken && is(w, chat, said));
    const late = mine ? undefined : this.lapsed.find((w) => is(w, chat, said));
    const went = mine ?? late;
    if (!went) return undefined;
    went.taken = true;
    if (typeof chat === "string" && went.chat === null) went.chat = chat;
    if (!late) return undefined;
    this.lapsed = this.lapsed.filter((w) => w !== late);
    this.all = [...this.all, late];
    return late;
  }

  /** No longer this panel's to give back: the owner has it in hand. */
  forget(n: number): void {
    this.all = this.all.filter((w) => w.n !== n);
  }

  /** A KOS that does not say which it took: anything it says of the chat shown is taken for all of them. */
  allTaken(): void {
    for (const w of this.all) w.taken = true;
  }

  /** A chat as KOS shows it: what it has now is kept there. Those given back already that it has after all. */
  shown(chat: string | null, lines: Said[]): Went[] {
    if (chat === null) return [];
    const before = this.lines.get(chat);
    const newest = this.newest.get(chat) ?? 0;
    this.lines.set(chat, lines);
    this.newest.set(chat, Math.max(newest, ...lines.map((l) => l.at ?? 0)));
    // An older line with the same words is not this one: where it is not known whether there was any, only KOS's word counts.
    if (!before) return [];
    // Known by when it was said: an older one may go as this one lands. Lines with no time are counted. The first sent is the first there.
    const untimed = (of: Said[], words: string): number => of.filter((l) => l.text === words && !l.at).length;
    const waiting = [...this.all, ...this.lapsed].filter((w) => w.chat === chat).sort((a, b) => a.n - b.n);
    const there = new Set<Went>();
    for (const words of new Set(waiting.map((w) => w.words.words))) {
      const more = lines.filter((l) => l.text === words && (l.at ?? 0) > newest).length + Math.max(0, untimed(lines, words) - untimed(before, words));
      for (const w of waiting.filter((x) => x.words.words === words).slice(0, more)) there.add(w);
    }
    const has = (w: Went): boolean => there.has(w);
    const late = this.lapsed.filter(has);
    this.all = this.all.filter((w) => !has(w));
    this.lapsed = this.lapsed.filter((w) => !late.includes(w));
    return late;
  }

  /** One given back, the latest where they were said twice: it is here no more. */
  back(chat: unknown, said: unknown): Went | undefined {
    const mine = this.all.filter((w) => is(w, chat, said)).at(-1);
    this.all = this.all.filter((w) => w !== mine);
    return mine;
  }

  /** Whether one KOS gives back is in the box already, put there as KOS never said it took it: waited on no more. */
  lapsedBack(chat: unknown, said: unknown): boolean {
    const mine = this.lapsed.filter((w) => is(w, chat, said)).at(-1);
    this.lapsed = this.lapsed.filter((w) => w !== mine);
    return mine !== undefined;
  }

  /** Whether KOS says this give-back for the first time: one whose answer it did not hear is said again. */
  first(id: string): boolean {
    if (this.backs.includes(id)) return false;
    this.backs = [...this.backs, id].slice(-KEPT);
    return true;
  }

  /** Those of one chat, all given back at once. */
  allBack(chat: string | null): Went[] {
    const back = this.all.filter((w) => w.chat === null || w.chat === chat);
    this.all = this.all.filter((w) => !back.includes(w));
    return back;
  }

  /** Those KOS has not taken in its time, given back. */
  late(now = Date.now()): Went[] {
    const late = this.all.filter((w) => !w.taken && now - w.at >= TAKE_MS);
    this.all = this.all.filter((w) => !late.includes(w));
    this.lapsed = [...this.lapsed, ...late].slice(-KEPT);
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
}

/** Whether what KOS says of a message is about this one. */
function is(w: Went, chat: unknown, said: unknown): boolean {
  const here = w.chat === null || typeof chat !== "string" || w.chat === chat;
  return here && typeof said === "string" && (w.words.words === said || (w.words.words.length > KOS_KEEPS && said !== "" && w.words.words.startsWith(said)));
}
