import { secretsIn } from "@kos/shared";

import type { HeardMark, Words } from "./heardbox.js";

/**
 * The owner's words that KOS may not have, kept on this device until they are
 * sent or cleared: a message from Send until KOS answers for it, and a box
 * with words given back in it. A page that is closed or reloaded has them
 * again. What looks like a secret is never written here.
 */

/** A message on its way, by its id. */
export interface KeptMessage extends Words {
  /** The chat it is for; none for one that had no name yet. */
  chat: string | null;
  /** When it was sent, epoch ms. */
  at: number;
  /** Its files are not kept: without them its words are the owner's to send again, from the box. */
  files?: true;
}

interface Kept {
  messages: Record<string, KeptMessage>;
  boxes: Record<string, Words>;
}

export interface KeptStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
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
  constructor(
    private readonly key: string,
    private readonly store: KeptStore | undefined = pageStore(),
  ) {}

  /** A message on its way; none, once KOS has it or its words stand elsewhere. */
  message(id: string, message: KeptMessage | undefined): void {
    this.change((kept) => {
      delete kept.messages[id];
      if (message && message.words.trim() && !secretsIn(message.words).length) kept.messages[id] = message;
      for (const old of Object.keys(kept.messages).slice(0, -MESSAGES_MAX)) delete kept.messages[old];
    });
  }

  messages(): [string, KeptMessage][] {
    return Object.entries(this.read().messages);
  }

  /** A chat's box with words given back in it, as it stands. */
  box(chat: string, { words, mark, byHand }: Words): void {
    this.change((kept) => {
      delete kept.boxes[chat];
      if (words.trim() && !secretsIn(words).length) kept.boxes[chat] = { words, ...(mark ? { mark } : {}), ...(byHand ? { byHand } : {}) };
    });
  }

  boxes(): [string, Words][] {
    return Object.entries(this.read().boxes);
  }

  /** Read afresh each time: another tab keeps its own words here too. */
  private read(): Kept {
    const empty = { messages: {}, boxes: {} };
    try {
      const raw = JSON.parse(this.store?.getItem(this.key) ?? "null") as { messages?: unknown; boxes?: unknown } | null;
      return raw ? { messages: valid(raw.messages, isMessage), boxes: valid(raw.boxes, isWords) } : empty;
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
const isMessage = (x: unknown): x is KeptMessage => isWords(x) && "at" in x && typeof x.at === "number" && "chat" in x && (x.chat === null || typeof x.chat === "string");
const valid = <T>(given: unknown, is: (x: unknown) => x is T): Record<string, T> => Object.fromEntries(Object.entries(isRecord(given) ? given : {}).filter((e): e is [string, T] => is(e[1])));
