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
  /** How many times its chat already had these words, on their way ones included; none where its lines are not known. */
  had?: number;
}

export class Wents {
  /** The latest last. */
  private all: Went[] = [];
  /** Those given back as KOS never said it took them, which it may say yet. */
  private lapsed: Went[] = [];
  /** The owner's words in each chat shown, as it was last. */
  private readonly lines = new Map<string, string[]>();
  private count = 0;

  add(chat: string | null, words: Words, now = Date.now()): void {
    this.all = [...this.all, { chat, words, at: now, taken: false, n: this.place(), ...this.had(chat, words) }].slice(-KEPT);
  }

  /** The place of one that went from elsewhere: after all that did from here. */
  place(): number {
    return (this.count += 1);
  }

  /**
   * KOS has it, in this chat: one said before the chat had a name is that chat's from here on. One given back
   * already is answered, for the box to give up: KOS may yet fail it, so it is kept like the rest.
   */
  taken(chat: unknown, said: unknown): Went | undefined {
    const mine = this.all.find((w) => !w.taken && is(w, chat, said));
    const late = mine ? undefined : this.lapsed.find((w) => is(w, chat, said));
    const went = mine ?? late;
    if (!went) return undefined;
    went.taken = true;
    if (typeof chat === "string" && went.chat === null) Object.assign(went, { chat, ...this.had(chat, went.words) });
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
  shown(chat: string | null, lines: string[]): Went[] {
    if (chat !== null) this.lines.set(chat, lines);
    // An older line with the same words is not this one: where it is not known whether there was any, only KOS's word counts.
    const has = (w: Went): boolean => w.chat === chat && w.had !== undefined && times(lines, w.words.words) > w.had;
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

  /** Another KOS is talked to. */
  clear(): void {
    this.all = [];
    this.lapsed = [];
    this.lines.clear();
  }

  private had(chat: string | null, { words }: Words): { had?: number } {
    const lines = chat === null ? undefined : this.lines.get(chat);
    return lines ? { had: times(lines, words) + this.all.filter((w) => w.chat === chat && w.words.words === words).length } : {};
  }
}

const times = (lines: string[], words: string): number => lines.filter((l) => l === words).length;

/** Whether what KOS says of a message is about this one. */
function is(w: Went, chat: unknown, said: unknown): boolean {
  const here = w.chat === null || typeof chat !== "string" || w.chat === chat;
  return here && typeof said === "string" && (w.words.words === said || (w.words.words.length > KOS_KEEPS && said !== "" && w.words.words.startsWith(said)));
}
