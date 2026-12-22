import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import { EASE } from "@kos/shared";

/**
 * A phone's chats are a stack of two: the list is the page, and an open chat
 * is a layer over it. Opening one pushes the layer in from the right over
 * the list, which never moves; Back slides it off to the right again,
 * showing the list where it was. Reduced motion does both at once.
 *
 * The leaving layer is a copy of the chat as it was (`leavingCopy`), taken
 * as the address changes, before the page draws what the address now names:
 * by the time the chat is gone from the page there is nothing left to slide.
 */

/** How long a push or a pop takes: the one ease's curve, over the width of the phone. */
export const STACK_MS = 280;

const still = (): boolean => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** A copy of what is on screen, to slide away: inert, unread, and scrolled where the original was. */
export function leavingCopy(el: HTMLElement): { copy: HTMLElement; scrolls: Array<[number, number]> } {
  const all = el.querySelectorAll("*");
  const scrolls: Array<[number, number]> = [];
  all.forEach((e, i) => {
    if (e.scrollTop > 0) scrolls.push([i, e.scrollTop]);
  });
  const copy = el.cloneNode(true) as HTMLElement;
  copy.classList.add("is-leaving");
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  return { copy, scrolls };
}

/**
 * Wires the stack: `layer` is the chat's element, `on` whether the window is
 * a phone's, `shown` whether a chat (or the landing) is open, `closes` whether
 * an address the page is about to go to shuts it.
 */
export function usePhoneStack(layer: RefObject<HTMLElement | null>, on: boolean, shown: boolean, closes: (hash: string) => boolean): void {
  const was = useRef(shown);
  const leaving = useRef<ReturnType<typeof leavingCopy> | null>(null);
  const closesNow = useRef(closes);
  closesNow.current = closes;

  // Taken first, in the capture phase, before anything that reads the new address has drawn it.
  useEffect(() => {
    if (!on) return undefined;
    const take = (): void => {
      const el = layer.current;
      leaving.current = el && was.current && !still() && closesNow.current(window.location.hash) ? leavingCopy(el) : null;
    };
    window.addEventListener("popstate", take, true);
    window.addEventListener("hashchange", take, true);
    return () => {
      window.removeEventListener("popstate", take, true);
      window.removeEventListener("hashchange", take, true);
    };
  }, [on, layer]);

  // Before the frame is painted: the layer starts off the edge, or the copy over the list.
  useLayoutEffect(() => {
    const before = was.current;
    was.current = shown;
    const gone = leaving.current;
    leaving.current = null;
    const el = layer.current;
    if (!on || before === shown || still() || !el) return undefined;
    const timing: KeyframeAnimationOptions = { duration: STACK_MS, easing: `cubic-bezier(${EASE.curve.join(", ")})` };
    if (shown) {
      el.animate([{ transform: "translateX(100%)" }, { transform: "none" }], timing);
      return undefined;
    }
    if (!gone || !el.parentElement) return undefined;
    el.parentElement.append(gone.copy);
    const all = gone.copy.querySelectorAll("*");
    for (const [i, top] of gone.scrolls) all[i]!.scrollTop = top;
    const drop = (): void => gone.copy.remove();
    gone.copy.animate([{ transform: "none" }, { transform: "translateX(100%)" }], { ...timing, fill: "forwards" }).finished.then(drop, drop);
    // Never left on screen by an animation that did not run (a hidden tab).
    const fallback = setTimeout(drop, STACK_MS + 200);
    return () => {
      clearTimeout(fallback);
      drop();
    };
  }, [shown, on, layer]);
}
