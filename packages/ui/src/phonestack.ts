import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import { movedAlready } from "@kos/kit";
import { EASE } from "@kos/shared";

import { stillCopy, type StillCopy } from "./stillcopy.js";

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

/** The chat as it was, to slide away; none of one that holds a secret, which goes at once. */
export function leavingCopy(el: HTMLElement): StillCopy | undefined {
  const still = stillCopy(el, "leaving");
  still?.copy.classList.add("is-leaving");
  return still;
}

/**
 * Wires the stack: `layer` is the chat's element, `on` whether the window is
 * a phone's, `shown` whether a chat (or the landing) is open, `closes` whether
 * an address the page is about to go to shuts it.
 */
export function usePhoneStack(layer: RefObject<HTMLElement | null>, on: boolean, shown: boolean, closes: (hash: string) => boolean): void {
  const was = useRef(shown);
  const leaving = useRef<StillCopy | undefined>(undefined);
  const closesNow = useRef(closes);
  closesNow.current = closes;

  // Taken first, in the capture phase, before anything that reads the new
  // address has drawn it: once a step, at its popstate, or at its hashchange
  // where no popstate came. Not where the browser slides the page itself
  // (Safari's swipe back) or a finger has pulled it off already (pagepull.ts), which would be a second slide over that one.
  useEffect(() => {
    if (!on) return undefined;
    /** The address a popstate already answered for: its hashchange, after it, takes nothing. */
    let answered: string | null = null;
    const take = (e: Event): void => {
      const hash = window.location.hash;
      if (e.type === "hashchange" && answered === hash) {
        answered = null;
        return;
      }
      answered = e.type === "popstate" ? hash : null;
      const el = layer.current;
      const theirs = (e as PopStateEvent).hasUAVisualTransition === true || movedAlready();
      leaving.current = el && was.current && !theirs && !still() && closesNow.current(hash) ? leavingCopy(el) : undefined;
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
    leaving.current = undefined;
    const el = layer.current;
    if (!on || before === shown || still() || !el) return undefined;
    const timing: KeyframeAnimationOptions = { duration: STACK_MS, easing: `cubic-bezier(${EASE.curve.join(", ")})` };
    if (shown) {
      el.animate([{ transform: "translateX(100%)" }, { transform: "none" }], timing);
      return undefined;
    }
    if (!gone || !el.parentElement) return undefined;
    el.parentElement.append(gone.copy);
    for (const [e, top] of gone.scrolls) e.scrollTop = top;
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
