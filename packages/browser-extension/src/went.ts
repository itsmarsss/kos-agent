import type { Words } from "@kos/kit";

/**
 * Every message that went from this panel, until the chat it is for has it:
 * so that words KOS did not take, refused, or could not run are given back
 * to the chat they were said in, whichever is shown by then. The chat as
 * drawn (chat.ts) holds only what is on its way to the one in sight.
 */

/** How long KOS has to say it took a message. */
export const TAKE_MS = 12_000;
/** How long after the line is back KOS is asked about what went before. */
const ASK_MS = 2_000;
/** The most of a message's words KOS keeps, and says back. */
const KOS_KEEPS = 20_000;
const KEPT = 50;
/** Counted for the panel, not each KOS: what went to one under two ids stands in the order it was said. */
let count = 0;

export interface Went {
  /** The chat it was said in; none for one still being made, or before any was shown. */
  chat: string | null;
  words: Words;
  /** What it went with, to a KOS that knows messages by their ids: that one is asked what became of it, and nothing is said of it till then. */
  id?: string;
  /** To be asked about though KOS said it took it: the line was out since. */
  ask?: boolean;
  /** KOS was asked what became of it, over the line that is up now. */
  asked?: boolean;
  /** Given back though KOS never said how it stands: it may have it. */
  unsaid?: true;
  /** When KOS began to be waited on for it. */
  at: number;
  /** KOS said it has it. */
  taken: boolean;
  /** Its chat has it: only what became of its turn is asked, where the line was out since. */
  there?: true;
  /** The chat has these words already, sent again as they are: they are never given back. */
  stays?: true;
  /** Its place among all that went, for those given back to stand in the order they were said. */
  n: number;
}

/** One of the owner's messages as a chat shows it, and when it was said; none for a line kept before lines kept their time. */
export interface Said {
  text: string;
  mid?: string;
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
  /** The words KOS gave back here, by its id for them, the latest last. */
  private backs: string[] = [];

  /** One that went: its place. */
  add(chat: string | null, words: Words, now = Date.now(), id?: string, stays = false): number {
    const n = this.place();
    this.all = [...this.all, { chat, words, ...(id !== undefined ? { id } : {}), at: now, taken: false, ...(stays ? { stays } : {}), n }].slice(-KEPT);
    return n;
  }

  /** The place of one that went from elsewhere: after all that did from here. */
  place(): number {
    return (count += 1);
  }

  /**
   * KOS has it, in this chat: one said before the chat had a name is that chat's from here on. One given back
   * already is answered, for the box to give up: KOS may yet fail it, so it is kept like the rest. `since`, when the
   * turn on these words began: one whose words the chat has already is told again, and is no other message's.
   */
  taken(chat: unknown, said: unknown, since?: unknown, mid?: unknown): Went | undefined {
    if (mid === undefined && typeof since === "number" && typeof chat === "string" && this.lines.get(chat)?.some((l) => l.text === said && (l.at ?? 0) >= since)) return undefined;
    const mine = this.all.find((w) => !w.taken && is(w, chat, said, mid));
    const late = mine ? undefined : this.lapsed.find((w) => is(w, chat, said, mid));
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
    const had = new Set(lines.flatMap((l) => l.mid ?? []));
    const byId = [...this.all, ...this.lapsed].filter((w) => w.id !== undefined && had.has(w.id));
    const back = (): Went[] => this.landed(new Set(byId));
    if (!before) return back();
    // Known by when it was said: an older one may go as this one lands. Lines with no time are counted. The first sent is the first there.
    const untimed = (of: Said[], words: string): number => of.filter((l) => l.text === words && l.mid === undefined && !l.at).length;
    const waiting = [...this.all, ...this.lapsed].filter((w) => w.id === undefined && w.chat === chat).sort((a, b) => a.n - b.n);
    const there = new Set<Went>(byId);
    for (const words of new Set(waiting.map((w) => w.words.words))) {
      const more = lines.filter((l) => l.text === words && l.mid === undefined && (l.at ?? 0) > newest).length + Math.max(0, untimed(lines, words) - untimed(before, words));
      for (const w of waiting.filter((x) => x.words.words === words).slice(0, more)) there.add(w);
    }
    return this.landed(there);
  }

  /** In the chat, and waited on no more; those of them given back already. */
  private landed(there: Set<Went>): Went[] {
    const has = (w: Went): boolean => there.has(w);
    const late = this.lapsed.filter(has);
    this.all = this.all.filter((w) => !has(w) || asks(w));
    for (const w of this.all) if (has(w)) Object.assign(w, { taken: true, there: true });
    this.lapsed = this.lapsed.filter((w) => !late.includes(w));
    return late;
  }

  /** One given back, the latest where they were said twice: it is here no more. */
  back(chat: unknown, said: unknown, mid?: unknown): Went | undefined {
    const mine = this.all.filter((w) => is(w, chat, said, mid)).at(-1);
    this.all = this.all.filter((w) => w !== mine);
    return mine;
  }

  /** Whether one KOS gives back is in the box already, put there as KOS never said it took it: waited on no more. */
  lapsedBack(chat: unknown, said: unknown, mid?: unknown): boolean {
    const mine = this.lapsed.filter((w) => is(w, chat, said, mid)).at(-1);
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

  /** Those KOS has not taken in its time, given back; one with an id only from a KOS that says nothing (`silent`), and once it was asked. */
  late(now = Date.now(), silent = false): Went[] {
    const late = this.all.filter((w) => !w.taken && (w.id === undefined || (silent && w.asked === true)) && now - w.at >= TAKE_MS);
    for (const w of late) w.unsaid = true;
    return this.lapse(late);
  }

  /** The ids of those KOS is not known to have, to ask it of them all before their time. */
  toAskEarly(): string[] {
    for (const w of this.all) if (w.id !== undefined && !w.taken) w.asked = true;
    return this.open();
  }

  /** The id for one given back with no word from KOS and sent again as it was: under the one it had, KOS runs it once. None where these are other words, for another chat, or KOS said it did not run. */
  again(n: number, words: Words, chat: string | null): string | undefined {
    const mine = this.lapsed.find((w) => w.n === n);
    if (!mine?.unsaid || (mine.chat !== null && mine.chat !== chat) || mine.words.words !== words.words || mine.words.quote?.text !== words.quote?.text) return undefined;
    this.lapsed = this.lapsed.filter((w) => w !== mine);
    return mine.id;
  }

  /** One a panel closed since gave back with no word from KOS, in a box still: its place. */
  left(chat: string | null, words: Words, id: string): number {
    const n = this.place();
    this.lapsed = [...this.lapsed, { chat, words, id, at: 0, taken: false, unsaid: true as const, n }].slice(-KEPT);
    return n;
  }

  /** KOS says how one given back already ended, by its id: it is the owner's still, and sent again another message. */
  ended(id: string): Went | undefined {
    const mine = this.lapsed.find((w) => w.id === id);
    this.lapsed = this.lapsed.filter((w) => w !== mine);
    return mine;
  }

  /** KOS has one given back already, by its id: the box gives it up. */
  hadAfterAll(id: string): Went | undefined {
    return this.lapsed.some((w) => w.id === id) ? this.taken(undefined, undefined, undefined, id) : undefined;
  }

  /** The ids KOS is to be asked about now, asked again if it does not say. */
  toAsk(now = Date.now()): string[] {
    const due = this.all.filter((w) => w.id !== undefined && waited(w) && now - w.at >= TAKE_MS);
    for (const w of due) Object.assign(w, { at: now, asked: true });
    return due.map((w) => w.id!);
  }

  /** What went to this KOS under the id it had before. */
  join(was: Wents): void {
    this.all = [...was.all, ...this.all].slice(-KEPT);
    this.lapsed = [...was.lapsed, ...this.lapsed].slice(-KEPT);
  }

  /** Whether KOS says these words of one that went with an id, without it: it knows none. */
  sentWithId(said: unknown): boolean {
    return this.all.some((w) => w.id !== undefined && w.words.words === said);
  }

  /** This KOS knows none by the ids they went with before it said so: they are their words alone. */
  noIds(): void {
    for (const w of this.all) delete w.id;
  }

  /** KOS said how one stands, and it is not over: asked no more. One its chat has is done with. */
  stands(mine: Went, chat?: string): void {
    Object.assign(mine, { taken: true, ask: false }, mine.chat === null && chat ? { chat } : {});
    if (mine.there) this.forget(mine.n);
  }

  /** One that went, by its id; given back already or settled, none. */
  byId(id: string): Went | undefined {
    return this.all.find((w) => w.id === id);
  }

  /** One that went without what it was to be about, the latest where its words were said twice: it is about nothing. */
  unquoted(said: unknown, mid?: unknown): Went | undefined {
    const mine = this.all.filter((w) => (mid === undefined ? w.id === undefined && w.words.words === said : w.id === mid)).at(-1);
    if (!mine) return undefined;
    const { quote: _quote, ...words } = mine.words;
    mine.words = words;
    return mine;
  }

  /** The ids of those KOS is not known to have. */
  open(): string[] {
    return this.all.flatMap((w) => (w.id !== undefined && !w.taken ? [w.id] : []));
  }

  /** Given back, though KOS may turn out to have them. */
  lapse(late: Went[]): Went[] {
    this.all = this.all.filter((w) => !late.includes(w));
    this.lapsed = [...this.lapsed, ...late].slice(-KEPT);
    return late;
  }

  /** When the next would be late; none while nothing is waited on. */
  next(): number | undefined {
    const due = this.all.filter(waited).map((w) => w.at + TAKE_MS);
    return due.length ? Math.min(...due) : undefined;
  }

  /** The line is back: KOS has its time from now to say what became of them, and is asked of those with an id once what was held for it has gone. */
  waitAgain(now = Date.now()): void {
    for (const w of this.all) Object.assign(w, w.id === undefined ? { at: now } : { at: now - TAKE_MS + ASK_MS, ask: true, asked: false });
  }
}

/** Whether KOS is to be asked of it though it may have it. */
const asks = (w: Went): boolean => w.id !== undefined && w.ask === true;
/** Whether KOS is still to say something of it. */
const waited = (w: Went): boolean => !w.taken || w.ask === true;

/** Whether what KOS says of a message is about this one: by its id, where it has one. */
function is(w: Went, chat: unknown, said: unknown, mid?: unknown): boolean {
  if (w.id !== undefined || mid !== undefined) return w.id === mid;
  const here = w.chat === null || typeof chat !== "string" || w.chat === chat;
  return here && typeof said === "string" && (w.words.words === said || (w.words.words.length > KOS_KEEPS && said !== "" && w.words.words.startsWith(said)));
}
