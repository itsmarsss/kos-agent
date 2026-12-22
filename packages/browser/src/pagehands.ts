import * as inpage from "./inpage.js";
import type { KeyPress } from "./keys.js";

/**
 * Steps that watch the page rather than press on it, kept out of page.ts: a
 * wait that ends when the page has changed and gone still, and a scroll to
 * the bottom of a page that grows. Each works through the hands a Page
 * lends it for one step (`PageHands`), so a Stop, the owner's hold on the
 * tab and the world KOS looks from are the page's own.
 */

/** An element of the page: its backend node, and the part of the tab that holds it ("" for the tab's own session, else the frame of another process whose session does; frames.ts). */
export interface Spot {
  node: number;
  via: string;
}

/** An argument to a page-side function: a value, or an object of the page by its id. */
export type CallArg = { value: unknown } | { objectId: string };

/** What a step in a module of its own may do on the page. */
export interface PageHands {
  now(): number;
  /** The document the tab holds, as its loader names it. */
  loader(): string;
  /**
   * A page-side function run on an element in KOS's own world of its frame,
   * its answer by value: what it reads is the browser's, whatever the page's
   * scripts have redefined in theirs.
   */
  own<T>(spot: Spot, fn: (this: Element, ...args: never[]) => unknown, args?: CallArg[]): Promise<T>;
  /** Why an element is not to be written or read back, when it may hold a secret KOS filled; nothing when it does not. */
  held(spot: Spot): string | undefined;
  /** Text cleaned of every secret KOS filled or keeps. */
  clean(text: string): string;
  /** The page given `ms` to begin changing, then until its document has gone still for a moment. */
  quiet(ms: number): Promise<void>;
  /** A key, `times` over. */
  key(press: KeyPress, times?: number): Promise<void>;
  /** An action, then the page given time to answer it. */
  acting(action: () => Promise<void>, floor?: number): Promise<void>;
  /** A press and release on an element, at a place given as fractions of its box; refused, naming it, when something else is on top there. */
  pressAt(spot: Spot, label: string, x: number, y: number): Promise<void>;
  /** A turn of the wheel at the middle of the view. */
  wheel(deltaY: number): Promise<void>;
  /** An expression in KOS's own world of the page: its answer, nothing when it could not be asked just now, "blind" when KOS has no world to ask from. */
  watch<T>(expression: string, timeoutMs: number): Promise<T | "blind" | undefined>;
  /** A pause a Stop cuts short. */
  pause(ms: number): Promise<void>;
  /** Whether a request the page's answer waits on is open. */
  requesting(since: number): boolean;
  /** Until none is, or `ms` has gone. */
  untilQuiet(since: number, ms: number): Promise<void>;
}

/** The most one look into the page for a watching step may take beyond what it watches for. */
const PROBE_MS = 3_000;
/**
 * A wait of some milliseconds ends early once the page has changed and then
 * gone still, with nothing it waits on still coming. Still is the most of
 * these, longer than a counter that ticks each second, until the page has
 * changed three times since the wait began; then half as long again as its
 * longest pause between changes (inpage.changedThenStill), the least of
 * these at least. So a job that reports its progress is waited out to its
 * end, and little longer.
 */
const CHANGED_STILL_MS = { least: 300, most: 1_200 } as const;
/** How long the page is watched for that in one go, before the tab is asked again. */
const WATCH_MS = 2_000;
/** How far past its time a wait goes for the page's last answer about itself. */
const LAST_WORD_MS = 100;
/** A wheel turn that reaches either end of any page. */
const END_WHEEL = 1_000_000;
/** How long a page at its bottom is given to grow before it is taken to have ended. */
const END_GROW_MS = 1_200;
/** A scroll to the bottom follows a growing page this many times, and for this long, at most. */
const END_ROUNDS = 40;
const END_MS = 20_000;

/** A length of time as a step says it: "1.4s". */
export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * A wait of at most `capMs`, over as soon as the page has changed and gone
 * still (CHANGED_STILL_MS) with no request it waits on open: what the wait
 * was for has come, and the rest of the time is the owner's. A new document
 * is a change. Says which it was: changed and still, still changing at the
 * end, or never changed. Where KOS has no world of its own to watch from,
 * the time is waited out. Never longer than `capMs` and a moment
 * (LAST_WORD_MS): a tab slow to answer is not waited for past that.
 */
export async function waitForChange(page: PageHands, capMs: number): Promise<string> {
  const began = page.now();
  const end = began + capMs;
  let loader = page.loader();
  let from: number | null = null;
  let changed = false;
  let moved = false;
  while (page.now() < end) {
    if (page.loader() !== loader) {
      loader = page.loader();
      from = null;
      changed = moved = true;
    }
    const watch = Math.max(1, Math.min(WATCH_MS, end - page.now()));
    type Watched = Awaited<ReturnType<typeof inpage.changedThenStill>>;
    const watching: Promise<Watched | "blind" | undefined> = page.watch<Watched>(`(${inpage.changedThenStill.toString()})(${String(from)}, ${String(changed)}, ${CHANGED_STILL_MS.least}, ${CHANGED_STILL_MS.most}, ${watch})`, watch + PROBE_MS);
    // The wait is over when its time is: a tab slow to answer is given a moment past it for its last word, and no more.
    watching.catch(() => undefined);
    const seen: Watched | "blind" | undefined = await Promise.race([watching, page.pause(Math.max(0, end - page.now()) + LAST_WORD_MS).then(() => undefined)]);
    if (seen === "blind") {
      await page.pause(Math.max(0, end - page.now()));
      return `waited ${capMs}ms`;
    }
    if (!seen) {
      await page.pause(Math.min(200, Math.max(0, end - page.now())));
      continue;
    }
    from = seen.from;
    changed ||= seen.changed;
    if (changed && seen.still && page.loader() === loader) {
      if (!page.requesting(began)) return `waited ${seconds(page.now() - began)}: ${moved ? "a new page loaded" : "the page changed"} and went still`;
      await page.untilQuiet(began, Math.max(0, Math.min(end - page.now(), WATCH_MS)));
    }
  }
  return `waited ${seconds(capMs)}: ${changed ? "the page was still changing at the end" : "nothing on the page changed"}`;
}

/**
 * To the top of the page, or to its bottom and on again while the page
 * grows under it: a list that loads more as its end comes into view is
 * followed to its end in one step, a few rounds and seconds at most.
 */
export async function scrollToEnd(page: PageHands, where: "top" | "bottom"): Promise<string> {
  const far = (where === "bottom" ? 1 : -1) * END_WHEEL;
  if (where === "top") {
    await page.wheel(far);
    await page.pause(250);
    return "scrolled to the top";
  }
  const until = page.now() + END_MS;
  const tall = async (expression: string, timeoutMs: number, or: number): Promise<number> => {
    const got = await page.watch<number>(expression, timeoutMs);
    return typeof got === "number" ? got : or;
  };
  let height = await tall("document.documentElement.scrollHeight", PROBE_MS, 0);
  let grew = 0;
  for (let round = 0; round < END_ROUNDS && page.now() < until; round++) {
    await page.wheel(far);
    const now = await tall(`(${inpage.grownPast.toString()})(${height}, ${END_GROW_MS})`, END_GROW_MS + PROBE_MS, height);
    if (now <= height) return `scrolled to the bottom${grew ? `; the page grew ${grew === 1 ? "once" : `${grew} times`} on the way and then stopped` : ""}`;
    height = now;
    grew++;
  }
  return `scrolled down ${grew} times and the page was still growing; scroll to the bottom again for more`;
}
