import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";

import { type BarPress, motionStill, movedAlready, pageMoved, placePull, slide, watchPull } from "@kos/kit";

import { onUnauthorized } from "./api.js";
import { entryKey, onArrive, overPage, sender, type Sender } from "./navhistory.js";
import { stillCopy, type StillCopy } from "./stillcopy.js";

/**
 * A whole page pulled back to the one that sent you to it, on a phone: the
 * finger from the left edge has the page, on the motion a row's page has
 * (kit, PagePush), over a still copy of the page before, taken as that was
 * left. Let go far enough, the page's own Back is pressed, whatever it asks
 * first, and the real page is drawn before the copy goes.
 *
 * With no copy (a reload, further back than KEPT, a page that shows a
 * secret) the ground and the page's name are under it. Asked to move less,
 * nothing slides: letting go is the press.
 */

/** Copies kept: the pages before this one, the nearest first to be needed. */
const KEPT = 3;
/** A Back that has gone nowhere in this long was refused: the page is put back. One asked first has as long to answer before the page goes back to wait. */
const REFUSED_MS = 300;
/** The longest the copy stays over the real page as that arrives. */
const ARRIVED_MS = 600;

interface Kept extends StillCopy {
  scroll: number;
  top: number;
}

/** By the entry each was left on, the last taken last. */
const kept = new Map<string, Kept>();

/** Every copy gone: signed out, or the window or the theme is not the one they were drawn in. */
export function dropCopies(): void {
  kept.clear();
}

const pageIn = (home: HTMLElement): HTMLElement | null => home.querySelector<HTMLElement>(":scope > .ops-page:not([aria-hidden])");

/** The page as it is left by a link, kept for the way back to it. */
function keepCopy(home: HTMLElement, from: Sender): void {
  const page = pageIn(home);
  const key = entryKey(from.at);
  kept.delete(key);
  const still = page && !/^#\/secrets\b/.test(from.hash) ? stillCopy(page) : undefined;
  if (!page || !still) return;
  kept.set(key, { ...still, scroll: window.scrollY, top: Math.max(0, page.getBoundingClientRect().top + window.scrollY) });
  for (const old of [...kept.keys()].slice(0, -KEPT)) kept.delete(old);
}

/** The page that sent you here, followed as the entry shown changes. */
export function useSender(): Sender | undefined {
  const key = useSyncExternalStore(onArrive, () => {
    const from = sender();
    return from ? `${from.at} ${from.hash}` : "";
  });
  return key ? sender() : undefined;
}

export interface PagePullOptions {
  /** What holds the page: the shell's main. */
  home: RefObject<HTMLElement | null>;
  /** The window is a phone's: nowhere else is there an edge to pull from. */
  phone: boolean;
  /** What the page's bars' Backs do, while they show: the last is the one on top. */
  press: RefObject<BarPress[]>;
  /** The page it goes back to, by name. */
  name: string;
}

export function usePagePull({ home, phone, press, name }: PagePullOptions): void {
  const latest = useRef({ press, name });
  latest.current = { press, name };

  useEffect(() => {
    const el = home.current;
    if (!el || !phone) return undefined;
    let width = el.offsetWidth;
    // The toolbar coming and going changes the height alone.
    const resized = (): void => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      dropCopies();
    };
    window.addEventListener("resize", resized);
    const theme = new MutationObserver(dropCopies);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const signedOut = onUnauthorized(dropCopies);
    // Told before the page draws the address it is going to, so what is there is the page being left.
    const arrivals = onArrive((a) => {
      if (a.pos <= a.from || overPage()) return;
      const from = sender();
      if (from?.at === a.from) keepCopy(el, from);
    });

    /** The shell's main while a finger has it, the page in it: main has no padding, which would hold a sticky bar that far down. */
    let page: HTMLElement | null = null;
    const shell = el.parentElement ?? el;
    let under: HTMLElement | null = null;
    let scroll = 0;
    let at = 0;
    let runs: Animation[] | undefined;
    /** The page's own word is waited for, before it goes. */
    let asking = false;
    const bar = (): BarPress | undefined => latest.current.press.current.at(-1);

    /** The page at rest again, where it was. */
    const rest = (): void => {
      runs?.forEach((r) => r.cancel());
      runs = undefined;
      page?.classList.remove("is-pulled");
      page?.style.removeProperty("transform");
      page?.style.removeProperty("--pulled-top");
      page = null;
    };
    const put = (): void => {
      const was = page;
      rest();
      under?.remove();
      under = null;
      shell.style.minHeight = "";
      if (was && window.scrollY !== scroll) window.scrollTo(0, scroll);
    };
    const back = (speed: number): void => go(0, -speed, put);
    const go = (to: 0 | 1, speed: number, then: () => void): void => {
      // Turned round on its way: from where it is drawn.
      if (runs && page) at = Math.max(0, page.getBoundingClientRect().left / page.offsetWidth);
      runs?.forEach((r) => r.cancel());
      const mine = (runs = slide(page, under, at, to, speed / Math.max(0.05, Math.abs(to - at))));
      if (!mine) {
        at = to;
        return then();
      }
      mine[0]!.finished.then(
        () => {
          if (runs !== mine) return;
          at = to;
          placePull(page, under, to);
          mine.forEach((r) => r.cancel());
          runs = undefined;
          then();
        },
        () => undefined,
      );
    };

    /** Off to the right: the page's own Back is pressed, and the copy stays over the real page until that is drawn. */
    const leave = (): void => {
      let gone = false;
      // An entry come to, or this one made another place (`replaceHash`).
      const arrived = (): void => {
        if (gone) return;
        gone = true;
        stop();
        window.removeEventListener("hashchange", arrived);
        clearTimeout(refused);
        under?.classList.add("is-landing");
        rest();
        placePull(null, under, 1);
        landed();
      };
      const stop = onArrive(arrived);
      window.addEventListener("hashchange", arrived);
      const refused = setTimeout(() => {
        stop();
        window.removeEventListener("hashchange", arrived);
        back(0);
      }, REFUSED_MS);
      pageMoved();
      bar()?.go();
    };
    const landed = (): void => {
      const cover = under;
      const since = performance.now();
      let frames = 0;
      const look = (): void => {
        const arriving = pageIn(el)?.getAnimations?.().some((a) => a.playState === "running") ?? false;
        frames += 1;
        if ((frames < 4 || arriving) && performance.now() - since < ARRIVED_MS) return void requestAnimationFrame(look);
        cover?.remove();
        if (under === cover) {
          under = null;
          shell.style.minHeight = "";
        }
      };
      requestAnimationFrame(look);
    };

    /**
     * Let go far enough. A page with a word to say first (an edit being
     * saved, or one refused) says it where it was let go, or back where it
     * lay once that takes a moment: what it asks is drawn on it.
     */
    const over = (speed: number): void => {
      const ask = bar()?.ask;
      if (!ask) return go(1, speed, leave);
      asking = true;
      const wait = setTimeout(() => back(0), REFUSED_MS);
      const said = (goes: boolean): void => {
        asking = false;
        clearTimeout(wait);
        if (goes) {
          if (!page) lift();
          go(1, 0, leave);
        } else if (page) back(0);
      };
      ask(() => said(true)).then(
        (goes) => {
          if (!goes) said(false);
        },
        () => said(false),
      );
    };

    /** The page taken off the ground, what it goes back to under it. */
    const lift = (): void => {
      if (motionStill()) return;
      page = el;
      scroll = window.scrollY;
      at = 0;
      const from = bar()?.toSender ? sender() : undefined;
      const shot = from && kept.get(entryKey(from.at));
      const top = Math.max(0, el.getBoundingClientRect().top + scroll);
      // The document keeps its height, so the window stays where it is scrolled to.
      shell.style.minHeight = `${shell.offsetHeight}px`;
      under = document.createElement("div");
      under.className = "page-under";
      under.setAttribute("aria-hidden", "true");
      under.inert = true;
      if (shot) {
        shot.copy.style.marginTop = `${shot.top}px`;
        under.append(shot.copy);
      } else under.append(Object.assign(document.createElement("p"), { className: "page-under-name", textContent: from ? latest.current.name : "" }));
      // After the page: what looks for the page's own parts (its heading, for the focus) finds the real one first.
      page.after(under);
      if (shot) {
        under.scrollTop = shot.scroll;
        for (const [e, y] of shot.scrolls) e.scrollTop = y;
      }
      page.style.setProperty("--pulled-top", `${top}px`);
      page.classList.add("is-pulled");
      page.scrollTop = scroll;
      placePull(page, under, 0);
    };

    const theirs = (): boolean => sender() !== undefined || overPage();
    // The root, not the page: while that is off to the side, a touch at the edge meets nothing else.
    const stopPull = watchPull(document.documentElement, {
      ready: () => page === null && under === null && !asking && bar() !== undefined && theirs(),
      // One on its way, or its copy still over the page come to: a second pull is not the menu's.
      holds: () => page !== null || under !== null || asking || theirs(),
      start: lift,
      move: (to) => {
        at = to;
        placePull(page, under, to);
      },
      end: (far, speed) => {
        if (!page) {
          // Asked to move less: letting go is the press.
          const to = bar();
          if (far && to) void (to.ask ? to.ask(to.go) : to.go());
          return;
        }
        if (far) over(speed);
        else back(speed);
      },
      // Before a pull began as well: Safari's own swipe takes the finger so, and slides the page itself.
      taken: (pulling) => {
        pageMoved();
        if (pulling) put();
      },
    });
    return () => {
      stopPull();
      put();
      arrivals();
      signedOut();
      theme.disconnect();
      window.removeEventListener("resize", resized);
      dropCopies();
    };
  }, [home, phone]);
}
