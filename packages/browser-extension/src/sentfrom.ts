/**
 * Which side panel each of the owner's messages went from, so that words KOS
 * gives back, read by nothing, go in the box they left. One Chrome is one
 * device to KOS, which does not know its panels apart. Kept by the worker,
 * and told to it again by each panel (its hello) when Chrome started it anew.
 */

interface Sent<P> {
  from: P;
  kos: string;
  /** The chat it was sent in; none while the panel showed none yet. */
  chat?: string;
  /** The message's id, or its words where it has none. */
  words: string;
}

const KEPT = 50;

export class SentFrom<P> {
  /** The latest last. */
  private sent: Sent<P>[] = [];
  /** The owner's words in the chat each KOS last showed: what is new in the next was one of these, and is waited on no more. */
  private readonly shown = new Map<string, { chat: string; words: string[] }>();

  went(from: P, kos: string, chat: string | undefined, words: string): void {
    this.sent = [...this.sent, { from, kos, ...(chat !== undefined ? { chat } : {}), words }].slice(-KEPT);
  }

  /** The panel closed. */
  gone(from: P): void {
    this.sent = this.sent.filter((s) => s.from !== from);
  }

  /** A chat as KOS shows it: words it has now and did not before have their turn, the first sent first. The first time, it cannot be told which are new. */
  show(kos: string, chat: string, words: string[]): void {
    const was = this.shown.get(kos);
    this.shown.set(kos, { chat, words });
    if (was?.chat !== chat) return;
    const had = [...was.words];
    for (const w of words) {
      const at = had.indexOf(w);
      if (at >= 0) had.splice(at, 1);
      else this.forget(this.sent.find((s) => this.is(s, kos, chat, w)));
    }
  }

  /** Whose words, given back, these are: the latest of these panels to say them in that chat. Taken once, so the same words from two panels go back to each. */
  take(kos: string, chat: string | undefined, words: string, among: P[]): P | undefined {
    const last = this.sent.filter((s) => among.includes(s.from) && this.is(s, kos, chat, words)).at(-1);
    this.forget(last);
    return last?.from;
  }

  private is(s: Sent<P>, kos: string, chat: string | undefined, words: string): boolean {
    return s.kos === kos && s.words === words && (chat === undefined || s.chat === undefined || s.chat === chat);
  }

  private forget(gone: Sent<P> | undefined): void {
    this.sent = this.sent.filter((s) => s !== gone);
  }
}
