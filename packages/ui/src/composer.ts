import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";

import { arrivalCount, keepPlace, keptPlace } from "./navhistory.js";
import { holdPlace, placeIn, type Place } from "./scrollmemory.js";
import { isCoarse } from "./touch.js";

/**
 * Where a message that did not reach KOS is kept, in one place only so it
 * cannot be sent twice: under its own bubble, with Retry and Edit; back in
 * the composer when it has no bubble (a command, words sent mid-turn, a chat
 * no longer `seen`); and
 * nowhere when the server queued it all the same, where it shows as its row.
 */
export function unsentHome(sent: { reached: boolean; command: boolean; midTurn: boolean; seen: boolean }): "bubble" | "composer" | "none" {
  if (sent.reached) return "none";
  return sent.command || sent.midTurn || !sent.seen ? "composer" : "bubble";
}

/**
 * Enter sends, Shift+Enter starts a new line.
 *
 * This is what every chat surface does, so anything else is a small daily
 * surprise. IME composition is excluded: pressing Enter to accept a candidate
 * would otherwise fire off a half-typed message.
 *
 * Under a finger it is the other way about, as in every phone's messages:
 * the keyboard's Return starts a new line, which a phone's keyboard has no
 * Shift+Return for, and the Send button beside the box sends.
 */
export function composerKeyDown(
  event: KeyboardEvent<HTMLTextAreaElement>,
  send: () => void,
  newlineOnEnter: boolean = isCoarse(),
): void {
  if (event.key !== "Enter") return;
  if (event.shiftKey || newlineOnEnter) return;
  if (event.nativeEvent.isComposing) return;
  event.preventDefault();
  send();
}

/**
 * Keep a scroller pinned to the bottom while the reader is already there, and
 * leave it alone once they scroll up to read something.
 *
 * A one-shot scroll after render is not enough: transcripts grow taller after
 * first layout as code blocks, tool calls and markdown settle, so the scroll
 * lands partway up. Watching the content's size instead of guessing at timing
 * survives all of that.
 */
/** How long an opened card is kept in view as it grows: its opening's spring, and a little more. */
const REVEAL_MS = 600;

export function useStickToBottom<T extends HTMLElement>(
  ref: RefObject<T | null>,
  deps: unknown[],
  /**
   * What opening at the newest message is keyed on: the conversation, and
   * a message of the owner's going out. Keyed on everything watched, the
   * reset ran on every streamed delta, turned the following back on and
   * snapped the view down, so nobody could scroll up while a reply was
   * being written.
   */
  openOn: unknown = deps[0],
  /**
   * The thread's name in the tab's history: where the reader was in it is
   * kept per entry, and Back or Forward to it opens there, not at the newest.
   */
  memory?: string,
): void {
  const stick = useRef(true);
  /** The arrival a place was last put back for: once per Back, not again when a message goes out. */
  const putBack = useRef(-1);
  /** A place being put back: the thread's own scrolls then are not the reader's, and do not turn the following back on. */
  const restoring = useRef(false);
  /** The scroller last drawn, and how many there have been: a new one is watched as the old one was. */
  const drawn = useRef<T | null>(null);
  const [drawnCount, setDrawnCount] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const above = (): number => el.scrollHeight - el.scrollTop - el.clientHeight;

    /*
     * Only the reader's own scrolling decides whether to follow. A snap to
     * the bottom fires a scroll event of its own, which read as "at the
     * bottom, keep following"; and a streamed reply mutates every few
     * milliseconds, so a wheel tick upward was undone by the next snap
     * before the next tick arrived. The owner could not scroll up while a
     * reply was being written. A snap is marked and its event ignored, and
     * a wheel or touch upward lets go at once.
     */
    let snapping = false;
    /** Where the reader is, for Back to bring them to: "end" only when truly at the newest, which follows on; else the message at the top. */
    const keep = (): void => {
      if (!memory || restoring.current) return;
      keepPlace(memory, above() < 4 ? "end" : (placeIn(el) ?? "end"));
    };
    let top = el.scrollTop;
    const onScroll = (): void => {
      const down = el.scrollTop > top;
      top = el.scrollTop;
      if (restoring.current) return;
      if (snapping) {
        snapping = false;
        keep();
        return;
      }
      // Near the end and on the way to it is following again; a little way up from it stays as it was.
      if (above() >= 48) stick.current = false;
      else if (down || above() < 4) stick.current = true;
      keep();
    };
    const onWheel = (e: WheelEvent): void => {
      if (e.deltaY < 0) stick.current = false;
    };
    const onTouch = (): void => {
      stick.current = false;
    };
    // Opening something in the thread (a tool call, a reply's steps) is
    // reading it: it opens downward where it is. Followed, the box was
    // snapped to the bottom in steps as it grew, a stutter at each one.
    //
    // It is not left to open out of sight either: a card opened at the foot
    // grew under the composer, its words and KOS's after it hidden. While it
    // grows, the thread scrolls just enough to keep its foot in view, and
    // never so far that its head goes off the top.
    let reveal = 0;
    const onOpen = (e: MouseEvent): void => {
      const toggle = e.target instanceof Element ? e.target.closest("[aria-expanded]") : null;
      if (!toggle) return;
      stick.current = false;
      let row: Element | null = toggle;
      while (row && row.parentElement !== el) row = row.parentElement;
      if (!row) return;
      const opened = row;
      cancelAnimationFrame(reveal);
      const until = performance.now() + REVEAL_MS;
      const keep = (): void => {
        const box = el.getBoundingClientRect();
        const at = opened.getBoundingClientRect();
        const below = at.bottom - box.bottom;
        if (below > 0.5) {
          snapping = true;
          el.scrollTop += Math.min(below, Math.max(0, at.top - box.top));
        }
        if (performance.now() < until) reveal = requestAnimationFrame(keep);
      };
      reveal = requestAnimationFrame(keep);
    };
    el.addEventListener("click", onOpen, true);
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchmove", onTouch, { passive: true });

    const follow = (): void => {
      // To its very end: short of it, the working line and a waiting message's word were behind the box.
      if (restoring.current || !stick.current || above() < 1) return;
      snapping = true;
      el.scrollTop = el.scrollHeight;
    };
    const observer = new ResizeObserver(follow);
    // The box under it grew, a line or a file: the thread's foot is as far from what was read as it was, however little that is.
    let height = el.clientHeight;
    const room = new ResizeObserver(() => {
      const lost = height - el.clientHeight;
      height = el.clientHeight;
      const at = el.scrollTop;
      if (lost > 0 && stick.current && !restoring.current) el.scrollTop = at + lost;
      if (el.scrollTop !== at) snapping = true;
      follow();
    });
    room.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);

    // A streamed turn arrives as a child that did not exist when the observer
    // was set up, and a scroller of fixed height never changes size as its
    // content grows, so neither of the above notices it. Watching the subtree
    // does: without this the reply streamed in below the fold.
    const mutations = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of Array.from(record.addedNodes)) {
          if (node instanceof Element) observer.observe(node);
        }
      }
      follow();
    });
    mutations.observe(el, { childList: true, subtree: true, characterData: true });

    return () => {
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchmove", onTouch);
      el.removeEventListener("click", onOpen, true);
      cancelAnimationFrame(reveal);
      observer.disconnect();
      room.disconnect();
      mutations.disconnect();
    };
    // Re-observe when the children change, so new turns are watched too.
  }, [ref, drawnCount, ...deps]);

  // A conversation opens at its newest message, not its oldest; so does a
  // message the owner just sent.
  // Back or Forward to a thread read part way opens where it was left, as it loads in.
  useLayoutEffect(() => {
    const el = ref.current;
    const kept = memory && putBack.current !== arrivalCount() ? keptPlace<Place | "end">(memory) : undefined;
    putBack.current = arrivalCount();
    if (el && kept !== undefined && kept !== "end") {
      stick.current = false;
      restoring.current = true;
      const stop = holdPlace(el, kept, () => {
        restoring.current = false;
      });
      return stop;
    }
    stick.current = true;
    if (el) el.scrollTop = el.scrollHeight;
    return undefined;
  }, [ref, openOn, memory]);

  // Followed before the frame is painted when the scroller is new (its chat
  // read before the list that names it) or what it shows was read anew: first
  // seen at its newest, not at its top for a frame with Jump to latest under
  // it. Not on any other render (a keystroke, a streamed word): a streamed
  // reply is followed by the observers above, and a reader a little way up is
  // left where they are while they type.
  const shown = useRef<unknown>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    const fresh = el !== drawn.current;
    if (fresh) {
      drawn.current = el;
      // Watched from the start too: the observers above were set on the scroller there was before.
      if (el) setDrawnCount((n) => n + 1);
    }
    const read = deps[0] !== shown.current;
    shown.current = deps[0];
    if ((fresh || read) && el && stick.current && !restoring.current) el.scrollTop = el.scrollHeight;
  });
}

/** Something in a draft that looks like a secret, where it is, and what it would be kept as. */
export interface FoundSecret {
  kind: "login" | "card" | "apikey";
  field: "password" | "number" | "token";
  /** What it is, for the offer: "a card number". */
  what: string;
  value: string;
  /** The span of the draft it takes, to take it out. */
  start: number;
  end: number;
}

/** Whether a run of digits passes the Luhn check every card number does. */
export function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

const KEY_PATTERNS: readonly { re: RegExp; what: string }[] = [
  { re: /\bsk-[A-Za-z0-9_-]{16,}/g, what: "an API key" },
  { re: /\bghp_[A-Za-z0-9]{20,}/g, what: "a GitHub token" },
  { re: /\bxox[a-z]-[A-Za-z0-9-]{10,}/g, what: "a Slack token" },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, what: "an AWS key" },
];

/**
 * What in a draft looks like a secret, as it stands in it: a card number (13
 * to 19 digits, spaced or dashed, Luhn-valid), a key by its prefix, or a
 * "password: ..." line. The composer offers to keep it as a secret instead
 * of sending it; the host masks values it stores either way.
 */
export function secretsIn(text: string): FoundSecret[] {
  const found: FoundSecret[] = [];
  for (const m of text.matchAll(/(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/g)) {
    const digits = m[0].replace(/[ -]/g, "");
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) {
      found.push({ kind: "card", field: "number", what: "a card number", value: digits, start: m.index, end: m.index + m[0].length });
    }
  }
  for (const { re, what } of KEY_PATTERNS) {
    for (const m of text.matchAll(re)) found.push({ kind: "apikey", field: "token", what, value: m[0], start: m.index, end: m.index + m[0].length });
  }
  // A sentence's own punctuation after it ("password: hunter2.") is not the password's.
  for (const pw of text.matchAll(/\bpass(?:word|wd)\s*[:=]\s*(\S+?)[.,;:!?)\]"']*(?=\s|$)/gi)) found.push({ kind: "login", field: "password", what: "a password", value: pw[1]!, start: pw.index, end: pw.index + pw[0].lastIndexOf(pw[1]!) + pw[1]!.length });
  return found.sort((a, b) => a.start - b.start);
}

/** The draft with what was found taken out, the gap it leaves closed. */
export function withoutSecret(text: string, found: FoundSecret): string {
  const before = text.slice(0, found.start).replace(/[ \t]+$/, "");
  const after = text.slice(found.end).replace(/^[ \t]+/, "");
  return before && after && !/\n$/.test(before) && !/^\n/.test(after) ? `${before} ${after}` : `${before}${after}`;
}
