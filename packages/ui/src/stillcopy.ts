import { HOLDS_SECRET } from "@kos/kit";

/**
 * A still copy of a page or a layer as it is on screen, to be drawn while
 * the real one goes or comes: a chat sliding off a phone's stack, the page
 * a pull from the left edge goes back to (pagepull.ts). Only what is in the
 * window is copied whole: a box above or below it is copied empty at its own
 * size, so a chat of hundreds of messages costs what is seen of it.
 *
 * It never carries what was typed: a field is drawn empty, whatever it is
 * for. Of a page that holds a secret there is no copy at all.
 */

/** What is not copied, only its room: a frame would load its page again, a video play, a canvas come up blank. */
const HEAVY = "iframe, video, audio, canvas, object, embed";
/** What is typed into, and what draws the same words under it (HighlightedInput's mirror): copied empty. */
const TYPED = "input, textarea, [contenteditable]:not([contenteditable='false']), [data-typed]";
/** Inputs that are pressed, not typed into: their value is the page's. */
const CHOICES = new Set(["checkbox", "radio", "button", "submit", "reset"]);
/** A box that takes the size it is given. */
const BOX = /^(block|flex|grid|list-item|flow-root)$/;
/** Attributes that name another element by its id (`url(#…)`, `#…`): a drawing's gradients and masks. */
const REFERS = ["fill", "stroke", "mask", "clip-path", "filter", "href"];

export interface StillCopy {
  copy: HTMLElement;
  /** Where its scrollers were: set once it is in the page. */
  scrolls: Array<[Element, number]>;
}

export function stillCopy(el: HTMLElement, copies = "copy"): StillCopy | undefined {
  if (el.matches(HOLDS_SECRET) || el.querySelector(HOLDS_SECRET)) return undefined;
  const scrolls: StillCopy["scrolls"] = [];
  const height = window.innerHeight;

  const of = (e: Element): Element => {
    if (e.matches(HEAVY)) return roomOf(e);
    const twin = e.cloneNode(false) as Element;
    // Lit under a menu that a choice in it has shut.
    twin.classList.remove("is-held");
    const box = e.getBoundingClientRect();
    if (e.matches(TYPED)) {
      if (twin instanceof HTMLInputElement) {
        // Attributes too: React writes the value there as it is typed.
        if (!CHOICES.has(twin.type)) {
          twin.removeAttribute("value");
          twin.value = "";
        }
        // A radio in the copy has a group of its own, or checking it would uncheck the original.
        if (twin.type === "radio" && twin.name) twin.name = `${twin.name}-${copies}`;
        twin.checked = (e as HTMLInputElement).checked;
      } else {
        // A textarea's clone takes its words along.
        if (twin instanceof HTMLTextAreaElement) twin.value = "";
        if (twin instanceof HTMLElement && box.height > 0) Object.assign(twin.style, { boxSizing: "border-box", height: `${box.height}px` });
      }
      return twin;
    }
    if (e !== el && box.height > 0 && (box.bottom < 0 || box.top > height) && BOX.test(getComputedStyle(e).display)) {
      Object.assign((twin as HTMLElement).style, { boxSizing: "border-box", width: `${box.width}px`, height: `${box.height}px`, minHeight: "0", padding: "0", overflow: "hidden" });
      return twin;
    }
    for (const child of e.childNodes) twin.append(child instanceof Element ? of(child) : child.cloneNode(false));
    if (e.scrollTop > 0) scrolls.push([twin, e.scrollTop]);
    // Once its options are in it.
    if (e instanceof HTMLSelectElement) (twin as HTMLSelectElement).value = e.value;
    return twin;
  };

  const copy = of(el) as HTMLElement;
  for (const e of [copy, ...copy.querySelectorAll<HTMLElement>("[id], [for], [data-focus-home]")]) {
    // Never found in the original's place, by its id, its label or the focus coming home; a drawing's parts keep names of their own.
    if (e.closest("svg")) e.id = `${copies}-${e.id}`;
    else e.removeAttribute("id");
    e.removeAttribute("for");
    e.removeAttribute("data-focus-home");
  }
  for (const e of copy.querySelectorAll("svg *"))
    for (const name of REFERS) {
      const was = e.getAttribute(name);
      if (was?.includes("#")) e.setAttribute(name, was.replace("#", `#${copies}-`));
    }
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  return { copy, scrolls };
}

/** Its room, placed as it was: its classes, and where and how it sat. */
function roomOf(e: Element): HTMLElement {
  const r = e.getBoundingClientRect();
  const was = getComputedStyle(e);
  const room = document.createElement("div");
  room.className = e.getAttribute("class") ?? "";
  for (const p of ["position", "top", "right", "bottom", "left", "display", "margin"] as const) room.style[p] = was[p];
  room.style.width = `${r.width}px`;
  room.style.height = `${r.height}px`;
  return room;
}
