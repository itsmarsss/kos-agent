import { mayBeginSecret, mayKeep, newMessageId } from "@kos/shared";

import type { HeardMark, Quoted, Words } from "./heardbox.js";

/**
 * The owner's words that KOS may not have, kept on this device until they are
 * sent or cleared: a message from Send until KOS answers for it, and a box
 * with words given back in it. A page that is closed or reloaded has them
 * again. Each is a KOS's: only those of the ones this surface is with stay
 * (`only`). What may hold a secret is never written, nor a box
 * that ends as one may begin; and none stay past a week.
 */

/** A message on its way, by its id. */
export interface KeptMessage extends Words {
  /** The chat it is for, as the surface names it. */
  chat: string;
  /** When it was sent, epoch ms. */
  at: number;
  /** Its files are not kept: without them its words are the owner's to send again, from the box. */
  files?: true;
  /** KOS had it, waiting, and was asked for it back: the owner's again once KOS says it was dropped. */
  asked?: true;
}

/** Words given back to a box; `id`, what they went with, where KOS never said how they stand and may have them yet. */
export type GivenWords = Words & { id?: string };
/** A box's words, and while they are words given back and no more, each as it came. */
export type BoxWords = Words & { given?: readonly GivenWords[] };

export interface KeptBox extends BoxWords {
  chat: string;
  /** When it was last changed, epoch ms. */
  at: number;
}

/** What it was written for, and by which page: two pages of one browser keep their own. */
type Stored<T> = T & { page: string; kos: string };
interface Kept {
  messages: Record<string, Stored<KeptMessage>>;
  boxes: Record<string, Stored<KeptBox>>;
}

export interface KeptStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The part of the Web Locks a page says it is open by; none on a page read over a plain line. */
export interface PageLocks {
  request(name: string, work: () => Promise<unknown>): Promise<unknown>;
  query(): Promise<{ held?: { name?: string }[] }>;
}

/** What pages that are open no more left, and the KOS each is for. */
export interface LeftWords {
  messages: [string, KeptMessage & { kos: string }][];
  boxes: [string, BoxWords & { kos: string }][];
}

/** A KOS the surface is with, and what it went by before it was paired again. */
export interface KeptFor {
  id: string;
  was?: readonly string[];
}

/** The most kept, the oldest going first, and how long. */
const MESSAGES_MAX = 50;
const BOXES_MAX = 20;
const CHARS_MAX = 200_000;
export const KEPT_MS = 7 * 24 * 60 * 60_000;
/** How long the owner has to have stopped typing before a box is written. */
export const TYPED_MS = 700;

/** This page's own storage; none where the browser gives none. */
export function pageStore(): KeptStore | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export class KeptWords {
  private readonly page = newMessageId();
  /** This page's own, written or not: `kos` once it is known whose. */
  private readonly messages = new Map<string, KeptMessage & { kos?: string }>();
  private readonly boxes = new Map<string, KeptBox & { kos?: string }>();
  private kos: readonly KeptFor[] | undefined;
  /** Written as the owner leaves. */
  private readonly over: string;
  private pause: ReturnType<typeof setTimeout> | undefined;

  /** `ownerOf`: the KOS a chat's words are for; none while it is not known, and nothing is written of them till it is. */
  constructor(
    private readonly key: string,
    private readonly ownerOf: (chat: string) => string | undefined,
    private readonly store: KeptStore | undefined = pageStore(),
    private readonly locks: PageLocks | undefined = globalThis.navigator?.locks as PageLocks | undefined,
    private readonly now: () => number = Date.now,
  ) {
    this.over = `${key}.over`;
    if (typeof window === "undefined") return;
    // The owner has left, in another page: this one keeps none of it either.
    window.addEventListener("storage", (e) => {
      if (e.key !== this.over || e.newValue === null) return;
      clearTimeout(this.pause);
      this.messages.clear();
      this.boxes.clear();
      this.write();
    });
    // Closed before the pause in typing.
    window.addEventListener("pagehide", () => {
      clearTimeout(this.pause);
      this.write();
    });
  }

  /** The KOS this surface is with: what is kept for any other goes, and what was for one of them under an older name is under its new one. The boxes of this page renamed so. */
  only(kos: readonly KeptFor[]): [from: string, to: string][] {
    this.kos = kos;
    const moved: [string, string][] = [];
    for (const [id, m] of this.messages) {
      const now = this.theirs(m);
      if (now) this.messages.set(id, now);
      else this.messages.delete(id);
    }
    for (const [chat, b] of [...this.boxes]) {
      const now = this.theirs(b);
      if (now?.chat === chat) continue;
      this.boxes.delete(chat);
      if (!now) continue;
      this.boxes.set(now.chat, now);
      moved.push([chat, now.chat]);
    }
    this.write();
    return moved;
  }

  /** A message on its way, or out of KOS's queue and in the owner's hands; none, once KOS has it or its words stand elsewhere. `typed` as for a box. */
  message(id: string, message: KeptMessage | undefined, typed = false): void {
    clearTimeout(this.pause);
    if (message) this.messages.set(id, message);
    else this.messages.delete(id);
    if (typed) this.pause = setTimeout(() => this.write([id]), TYPED_MS);
    else this.write([id]);
  }

  /** A chat's box with words given back in it, as it stands; `typed`, as the owner types in it: written once they pause. */
  box(chat: string, { words, quote, mark, byHand, given }: BoxWords, typed = false): void {
    if (this.boxes.get(chat)?.words === words && typed) return;
    clearTimeout(this.pause);
    // Whose it is now: another KOS may answer here before it is written.
    const kos = this.ownerOf(chat);
    if (words.trim()) this.boxes.set(chat, { chat, words, at: this.now(), ...(kos !== undefined ? { kos } : {}), ...(quote ? { quote } : {}), ...(mark ? { mark } : {}), ...(byHand ? { byHand } : {}), ...(given ? { given } : {}) });
    else this.boxes.delete(chat);
    if (typed && words.trim() && mayKeep(words)) this.pause = setTimeout(() => this.write(), TYPED_MS);
    else this.write();
  }

  /** The owner has left: nothing of theirs stays, of any page. */
  clear(): void {
    clearTimeout(this.pause);
    this.messages.clear();
    this.boxes.clear();
    this.put({ messages: {}, boxes: {} });
    // Told to the pages that are open: an emptied store alone says only that nothing was left to keep.
    try {
      this.store?.setItem(this.over, String(this.now()));
      this.store?.removeItem(this.over);
    } catch {
      // Shut: no other page has it either.
    }
  }

  /** What pages closed since left here: this page's from now on, asked for once. Another that is open keeps its own. */
  async left(): Promise<LeftWords> {
    void this.locks?.request(this.page, () => new Promise(() => undefined)).catch(() => undefined);
    const take = async (): Promise<LeftWords> => {
      const open = new Set((await this.locks?.query().catch(() => undefined))?.held?.map((l) => l.name));
      const kept = this.read();
      const gone = (x: { page: string }): boolean => x.page !== this.page && !open.has(x.page);
      const left: LeftWords = { messages: [], boxes: [] };
      for (const [id, { page, ...m }] of Object.entries(kept.messages)) {
        if (!gone({ page })) continue;
        this.messages.set(id, m);
        delete kept.messages[id];
        left.messages.push([id, m]);
      }
      for (const [at, { page, ...b }] of Object.entries(kept.boxes)) {
        if (!gone({ page })) continue;
        const had = this.boxes.get(b.chat);
        this.boxes.set(b.chat, had ? { ...b, ...had, words: `${b.words}\n${had.words}`, given: undefined } : b);
        delete kept.boxes[at];
        left.boxes.push([b.chat, b]);
      }
      this.put(this.withMine(kept));
      return left;
    };
    // One page at a time, or two that open at once would both take them.
    let left: LeftWords | undefined;
    await this.locks?.request(this.key, async () => (left = await take())).catch(() => undefined);
    return left ?? take();
  }

  /** One of the KOS this surface is with, by its name now; none, of another. */
  private theirs<T extends { chat: string; kos?: string }>(x: T): T | undefined {
    if (!this.kos || x.kos === undefined) return x;
    const kos = this.kos.find((k) => k.id === x.kos || k.was?.includes(x.kos!));
    if (!kos || kos.id === x.kos) return kos && x;
    return { ...x, kos: kos.id, chat: x.chat.startsWith(`${x.kos}/`) ? kos.id + x.chat.slice(x.kos.length) : x.chat };
  }

  private lasts(x: { at: number }): boolean {
    return this.now() - x.at < KEPT_MS;
  }

  private write(over: readonly string[] = []): void {
    const kept = this.read();
    // Another page may have had it: it is over for them all.
    for (const id of over) delete kept.messages[id];
    this.put(this.withMine(kept));
  }

  /** What is kept, with this page's as it may be written now. */
  private withMine(kept: Kept): Kept {
    const others = <T extends { page: string }>(all: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([, x]) => x.page !== this.page));
    const next: Kept = { messages: others(kept.messages), boxes: others(kept.boxes) };
    for (const [id, m] of this.messages) {
      const kos = (m.kos ??= this.ownerOf(m.chat));
      if (kos !== undefined && this.lasts(m) && (m.words.trim() || m.files) && mayKeep(m.words)) next.messages[id] = { ...quotable(m), kos, page: this.page };
    }
    for (const [chat, b] of this.boxes) {
      const kos = (b.kos ??= this.ownerOf(chat));
      // One that ends in what may be the start of a card or a key is not there at all, nor as it was before that.
      if (kos === undefined || !this.lasts(b) || !mayKeep(b.words) || mayBeginSecret(b.words)) continue;
      next.boxes[`${this.page}/${chat}`] = { ...quotable(b), kos, page: this.page };
    }
    return next;
  }

  /** Read afresh each time: another page keeps its own words here too. None too old, nor of a KOS this surface is not with. */
  private read(): Kept {
    try {
      const raw = JSON.parse(this.store?.getItem(this.key) ?? "null") as { messages?: unknown; boxes?: unknown } | null;
      const mine = <T extends Stored<KeptBox>>(all: Record<string, T>): Record<string, T> =>
        Object.fromEntries(Object.entries(all).flatMap(([at, x]) => (this.lasts(x) ? [this.theirs(x)].flatMap((now) => (now ? [[at, now] as const] : [])) : [])));
      return { messages: mine(valid(raw?.messages, isMessage)), boxes: mine(valid(raw?.boxes, isBox)) };
    } catch {
      return { messages: {}, boxes: {} };
    }
  }

  /** Written, as much of it as may be; where it cannot be, what was there before does not stay. */
  private put(kept: Kept): void {
    const all = capped(kept);
    const empty = !Object.keys(all.messages).length && !Object.keys(all.boxes).length;
    try {
      if (!empty) return this.store?.setItem(this.key, JSON.stringify(all));
    } catch {
      // Full or shut: the words live as long as the page.
    }
    try {
      this.store?.removeItem(this.key);
    } catch {
      // Shut: there is nothing in it either.
    }
  }
}

/** Without what it is said about, where that may hold a secret; nor is it then what KOS was sent. */
function quotable<T extends BoxWords>(x: T): T {
  const { quote, given, ...rest } = x;
  const may = (q?: Quoted): boolean => !q || (mayKeep(q.text) && mayKeep(q.from));
  return { ...rest, ...(quote && may(quote) ? { quote } : {}), ...(given?.every((g) => mayKeep(g.words) && may(g.quote)) ? { given } : {}) } as T;
}

const size = (x: BoxWords): number => x.words.length + (x.quote?.text.length ?? 0) + (x.given ?? []).reduce((all, g) => all + size(g), 0);

/** The newest, no more of them than are kept. */
function capped({ messages, boxes }: Kept): Kept {
  let left = CHARS_MAX;
  const newest = <T extends KeptBox>(all: Record<string, T>, most: number): Record<string, T> =>
    Object.fromEntries(
      Object.entries(all)
        .sort(([, a], [, b]) => b.at - a.at)
        .slice(0, most)
        .filter(([, x]) => {
          // One that does not fit is left out alone.
          if (size(x) > left) return false;
          left -= size(x);
          return true;
        }),
    );
  return { messages: newest(messages, MESSAGES_MAX), boxes: newest(boxes, BOXES_MAX) };
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isMark = (x: unknown): x is HeardMark => isRecord(x) && typeof x["duringSession"] === "boolean" && Array.isArray(x["at"]);
const isQuote = (x: unknown): x is Quoted => isRecord(x) && typeof x["text"] === "string" && typeof x["from"] === "string";
const isWords = (x: unknown): x is Words => isRecord(x) && typeof x["words"] === "string" && (x["quote"] === undefined || isQuote(x["quote"])) && (x["mark"] === undefined || isMark(x["mark"]));
const isBox = (x: unknown): x is Stored<KeptBox> => isWords(x) && ["page", "kos", "chat"].every((of) => typeof (x as unknown as Record<string, unknown>)[of] === "string") && "at" in x && typeof x.at === "number" && (!("given" in x) || (Array.isArray(x.given) && x.given.every((g: unknown) => isWords(g) && ["undefined", "string"].includes(typeof (g as GivenWords).id))));
const isMessage = (x: unknown): x is Stored<KeptMessage> => isBox(x);
type Check<T> = (x: unknown) => x is T;
const valid = <T>(given: unknown, is: Check<T>): Record<string, T> => Object.fromEntries(Object.entries(isRecord(given) ? given : {}).filter((e): e is [string, T] => is(e[1])));
