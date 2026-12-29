import { backIn, becomes, besideQuote, changed, EMPTY_DRAFT, type HeardBox } from "./heardbox.js";
import type { GivenWords, KeptWords, LeftWords } from "./keptwords.js";

/**
 * The words given back that stand in each chat's box, at its head: in the
 * order they were said, ahead of what the owner typed since. Each can be
 * taken out again should KOS have had it after all, from a box nobody has
 * touched since.
 */

interface Given {
  /** Its place among the messages that went. */
  n: number;
  words: GivenWords;
}

/** `text`: the box as it was left with them, nothing touched since while it still reads so. */
interface Held {
  given: Given[];
  text: string;
}

export class GivenBack {
  private readonly held = new Map<string, Held>();
  /** The boxes with words given back in them still, by chat. */
  private readonly kept = new Set<string>();

  constructor(private readonly store?: KeptWords) {}

  /** The boxes an earlier page left, each into its chat's unless something is there by now. */
  restore(box: HeardBox, left: LeftWords["boxes"]): void {
    for (const [chat, words] of left) {
      box.put(backIn(box.now(chat), [words]), chat);
      this.write(box, chat);
    }
  }

  /** The box in sight changed: one with words given back is kept as it stands, until it is sent or cleared. */
  follow(box: HeardBox): void {
    this.named(box);
    if (this.kept.has(box.chat)) this.write(box, box.chat, true);
  }

  /** One given back, into the box named; "" is the one in sight, whatever its chat is called by now. */
  put(box: HeardBox, name: string, n: number, said: GivenWords): void {
    const at = name || box.chat;
    const words = besideQuote(box.now(at).quote, said);
    const { given } = this.standing(box, at);
    const before = given.filter((g) => g.n < n);
    box.put(backIn(box.now(at), [words], headOf(before)), at);
    this.keep(box, at, [...before, { n, words }, ...given.filter((g) => g.n >= n)]);
  }

  /** The box of a chat that is gone, into another: what was given back there among what was here, and what was typed under both. */
  move(box: HeardBox, from: string, to: string): void {
    const at = to || box.chat;
    const { given, typed } = this.standing(box, from);
    const { mark, byHand, quote } = box.now(from);
    box.put(EMPTY_DRAFT, from);
    this.write(box, from);
    this.held.delete(from);
    for (const { n, words } of given) this.put(box, at, n, words);
    if (!typed.trim()) return;
    const here = this.standing(box, at).given;
    box.put(backIn(box.now(at), [{ words: typed, ...(quote && !given.some((g) => g.words.quote) ? { quote } : {}), ...(mark ? { mark } : {}), ...(byHand ? { byHand } : {}) }], headOf(here)), at);
    this.keep(box, at, here);
  }

  /** KOS said how it stands, and it is the owner's still: sent again it is another message. */
  answered(box: HeardBox, name: string, n: number): void {
    const at = name || box.chat;
    this.named(box);
    const held = this.held.get(at);
    if (!held) return;
    this.held.set(at, { ...held, given: held.given.map((g) => (g.n === n ? { n, words: { ...g.words, id: undefined } } : g)) });
    this.write(box, at);
  }

  /** KOS had it: out of the box, unless the owner has touched the box since. Whether it is there still. */
  take(box: HeardBox, name: string, n: number): boolean {
    const at = name || box.chat;
    const { given, typed, touched } = this.standing(box, at);
    // A box touched since is theirs, these words in it or not: sent from it, they are not there.
    if (touched) return this.held.get(at)!.given.some((g) => g.n === n && box.now(at).text.includes(g.words.words));
    if (!given.some((g) => g.n === n)) return false;
    const rest = given.filter((g) => g.n !== n);
    const { quote, ...now } = box.now(at);
    const its = given.some((g) => g.n === n && g.words.quote && g.words.quote === quote);
    box.put(changed(quote && !its ? { ...now, quote } : now, [headOf(rest), typed].filter((t) => t !== "").join("\n")), at);
    this.keep(box, at, rest);
    return false;
  }

  /** What the box in sight holds where that is words given back and no more, untouched since: each as it came. */
  whole(box: HeardBox): readonly Given[] {
    const { given, typed, touched } = this.standing(box, box.chat);
    return touched || typed.trim() ? [] : given;
  }

  /** What of it stands at the head of a box still, untouched, and what follows. */
  private standing(box: HeardBox, at: string): { given: Given[]; typed: string; touched: boolean } {
    this.named(box);
    const { text } = box.now(at);
    const was = this.held.get(at);
    if (!was) return { given: [], typed: text, touched: false };
    let given = was.given;
    while (given.length && !(text === headOf(given) || text.startsWith(`${headOf(given)}\n`))) given = given.slice(0, -1);
    return { given, typed: given.length ? text.slice(headOf(given).length + 1) : text, touched: text !== was.text };
  }

  private keep(box: HeardBox, at: string, given: Given[]): void {
    this.held.set(at, { given, text: box.now(at).text });
    this.write(box, at);
  }

  private write(box: HeardBox, at: string, typed = false): void {
    const { text, mark, byHand, quote } = box.now(at);
    if (text.trim()) this.kept.add(at);
    else this.kept.delete(at);
    const given = this.held.get(at)?.given.map((g) => g.words) ?? [];
    const whole = given.some((g) => g.id !== undefined) && given.map((g) => g.words).join("\n") === text;
    this.store?.box(at, { words: text, ...(quote ? { quote } : {}), ...(mark ? { mark } : {}), ...(byHand ? { byHand } : {}), ...(whole ? { given } : {}) }, typed);
  }

  /** The box of no chat yet is the chat's once that is shown, as the box itself is. */
  private named(box: HeardBox): void {
    for (const [was, held] of this.held) {
      if (!becomes(was, box.chat)) continue;
      this.held.delete(was);
      this.held.set(box.chat, held);
      this.store?.box(was, { words: "" });
      this.kept.delete(was);
      this.write(box, box.chat);
    }
  }
}

const headOf = (given: Given[]): string => given.map((g) => g.words.words).join("\n");
