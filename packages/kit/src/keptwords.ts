import { newMessageId, secretsIn } from "@kos/shared";

import type { HeardMark, Words } from "./heardbox.js";

/**
 * The owner's words that KOS may not have, kept on this device until they are
 * sent or cleared: a message from Send until KOS answers for it, and a box
 * with words given back in it. A page that is closed or reloaded has them
 * again. What looks like a secret is never written here.
 */

/** A message on its way, by its id. */
export interface KeptMessage extends Words {
  /** The chat it is for, as the surface names it. */
  chat: string;
  /** When it was sent, epoch ms. */
  at: number;
  /** Its files are not kept: without them its words are the owner's to send again, from the box. */
  files?: true;
}

/** Each as the page that wrote it left it: two pages of one browser keep their own. */
type Paged<T> = T & { page: string };
interface Kept {
  messages: Record<string, Paged<KeptMessage>>;
  boxes: Record<string, Paged<Words> & { chat: string }>;
}

export interface KeptStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The part of the Web Locks a page says it is open by; none on a page read over a plain line. */
export interface PageLocks {
  request(name: string, work: () => Promise<unknown>): Promise<unknown>;
  query(): Promise<{ held?: { name?: string }[] }>;
}

/** What pages that are open no more left. */
export interface LeftWords {
  messages: [string, KeptMessage][];
  boxes: [string, Words][];
}

/** The most messages kept, the oldest going first. */
const MESSAGES_MAX = 50;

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

  constructor(
    private readonly key: string,
    private readonly store: KeptStore | undefined = pageStore(),
    private readonly locks: PageLocks | undefined = globalThis.navigator?.locks as PageLocks | undefined,
  ) {}

  /** A message on its way; none, once KOS has it or its words stand elsewhere. */
  message(id: string, message: KeptMessage | undefined): void {
    this.change((kept) => {
      delete kept.messages[id];
      if (message && message.words.trim() && !secretsIn(message.words).length) kept.messages[id] = { ...message, page: this.page };
      for (const old of Object.keys(kept.messages).slice(0, -MESSAGES_MAX)) delete kept.messages[old];
    });
  }

  /** A chat's box with words given back in it, as it stands. */
  box(chat: string, { words, mark, byHand }: Words): void {
    this.change((kept) => {
      const at = `${this.page}/${chat}`;
      delete kept.boxes[at];
      if (words.trim() && !secretsIn(words).length) kept.boxes[at] = { page: this.page, chat, words, ...(mark ? { mark } : {}), ...(byHand ? { byHand } : {}) };
    });
  }

  /** What pages closed since left here: this page's from now on, asked for once. Another that is open keeps its own. */
  async left(): Promise<LeftWords> {
    void this.locks?.request(this.page, () => new Promise(() => undefined)).catch(() => undefined);
    const take = async (): Promise<LeftWords> => {
      const open = new Set((await this.locks?.query().catch(() => undefined))?.held?.map((l) => l.name));
      const { messages, boxes } = this.read();
      const theirs = <T extends { page: string }>(all: Record<string, T>): [string, T][] => Object.entries(all).filter(([, x]) => x.page !== this.page && !open.has(x.page));
      const left: LeftWords = {
        messages: theirs(messages).map(([id, { page: _was, ...m }]) => [id, m]),
        boxes: theirs(boxes).map(([, { page: _was, chat, ...words }]) => [chat, words]),
      };
      this.change((kept) => {
        for (const [at] of theirs(kept.boxes)) delete kept.boxes[at];
      });
      for (const [id, m] of left.messages) this.message(id, m);
      for (const [chat, words] of left.boxes) this.box(chat, words);
      return left;
    };
    // One page at a time, or two that open at once would both take them.
    let left: LeftWords | undefined;
    await this.locks?.request(this.key, async () => (left = await take())).catch(() => undefined);
    return left ?? take();
  }

  /** Read afresh each time: another page keeps its own words here too. */
  private read(): Kept {
    const empty = { messages: {}, boxes: {} };
    try {
      const raw = JSON.parse(this.store?.getItem(this.key) ?? "null") as { messages?: unknown; boxes?: unknown } | null;
      return raw ? { messages: valid(raw.messages, isMessage), boxes: valid(raw.boxes, isBox) } : empty;
    } catch {
      return empty;
    }
  }

  private change(how: (kept: Kept) => void): void {
    const kept = this.read();
    how(kept);
    try {
      this.store?.setItem(this.key, JSON.stringify(kept));
    } catch {
      // A full or shut store: the words live as long as the page, as before.
    }
  }
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isMark = (x: unknown): x is HeardMark => isRecord(x) && typeof x["duringSession"] === "boolean" && Array.isArray(x["at"]);
const isWords = (x: unknown): x is Words => isRecord(x) && typeof x["words"] === "string" && (x["mark"] === undefined || isMark(x["mark"]));
const isPaged = (x: unknown): x is Paged<Words> => isWords(x) && "page" in x && typeof x.page === "string";
const isBox = (x: unknown): x is Kept["boxes"][string] => isPaged(x) && "chat" in x && typeof x.chat === "string";
const isMessage = (x: unknown): x is Paged<KeptMessage> => isPaged(x) && "at" in x && typeof x.at === "number" && "chat" in x && typeof x.chat === "string";
type Check<T> = (x: unknown) => x is T;
const valid = <T>(given: unknown, is: Check<T>): Record<string, T> => Object.fromEntries(Object.entries(isRecord(given) ? given : {}).filter((e): e is [string, T] => is(e[1])));
