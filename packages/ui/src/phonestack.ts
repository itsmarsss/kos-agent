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

/** What is not copied into the leaving layer, only its room: a frame would load its page again, a video play, a canvas come up blank. */
const HEAVY = "iframe, video, audio, canvas, object, embed";

/**
 * A copy of what is on screen, to slide away: inert, unread, without ids, a
 * box in place of anything heavy, its fields' words and its scrollers where
 * the original's were (`scrolls`, set once it is in the page).
 */
export function leavingCopy(el: HTMLElement): { copy: HTMLElement; scrolls: Array<[Element, number]> } {
  const from = el.querySelectorAll("*");
  const copy = el.cloneNode(true) as HTMLElement;
  const to = copy.querySelectorAll("*");
  const scrolls: Array<[Element, number]> = [];
  from.forEach((e, i) => {
    const twin = to[i]!;
    if (e.scrollTop > 0) scrolls.push([twin, e.scrollTop]);
    if (e instanceof HTMLInputElement && twin instanceof HTMLInputElement) {
      // A radio in the copy has a group of its own, or checking it would uncheck the original.
      if (twin.type === "radio" && twin.name) twin.name = `${twin.name}-leaving`;
      if (twin.type === "checkbox" || twin.type === "radio") twin.checked = e.checked;
      // A file field's value is the browser's to set, and not one to copy.
      else if (twin.type !== "file") twin.value = e.value;
    } else if (e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement) {
      (twin as HTMLTextAreaElement | HTMLSelectElement).value = e.value;
    }
    if (e.matches(HEAVY)) {
      // Its room, placed as it was: its classes, and where and how it sat.
      const r = e.getBoundingClientRect();
      const was = getComputedStyle(e);
      const room = document.createElement("div");
      room.className = e.getAttribute("class") ?? "";
      for (const p of ["position", "top", "right", "bottom", "left", "display", "margin"] as const) room.style[p] = was[p];
      room.style.width = `${r.width}px`;
      room.style.height = `${r.height}px`;
      twin.replaceWith(room);
    }
  });
  for (const e of [copy, ...copy.querySelectorAll("[id]")]) e.removeAttribute("id");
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

  // Taken first, in the capture phase, before anything that reads the new
  // address has drawn it: once a step, at its popstate, or at its hashchange
  // where no popstate came. Not where the browser slides the page itself
  // (Safari's swipe back), which would be a second slide over its own.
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
      const theirs = (e as PopStateEvent).hasUAVisualTransition === true;
      leaving.current = el && was.current && !theirs && !still() && closesNow.current(hash) ? leavingCopy(el) : null;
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
