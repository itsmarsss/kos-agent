// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { takeEdges } from "./touch.js";

/** A touch event as the browser sends it, one finger at `x`, `y` (or `fingers` of them). */
function touch(type: string, on: Element, x: number, y: number, fingers = 1): Event {
  const at = { clientX: x, clientY: y } as Touch;
  const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: type === "touchend" ? [] : Array<Touch>(fingers).fill(at), changedTouches: [at] });
  on.dispatchEvent(e);
  return e;
}

/** A box `shown` px high holding `whole` px, which scrolls if its overflow says so. */
function sized(el: Element, shown: number, whole: number): void {
  Object.defineProperty(el, "clientHeight", { configurable: true, value: shown });
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: whole });
}

describe("takeEdges", () => {
  let phone = true;
  let more = true;
  let under: Element | null = null;
  let stop: () => void;
  let row: HTMLButtonElement;
  const clicks: Array<{ on: EventTarget | null; by: string }> = [];
  const heard = (e: Event): void => void clicks.push({ on: e.target, by: (e as PointerEvent).pointerType });

  beforeEach(() => {
    phone = true;
    more = true;
    vi.stubGlobal("matchMedia", () => ({ matches: phone }));
    document.elementFromPoint = () => under;
    Object.defineProperty(document, "scrollingElement", { configurable: true, value: document.documentElement });
    document.body.innerHTML = `<div id="box" style="overflow-y: auto"><button id="row"><span id="words">Row</span></button><input id="field" /></div><div id="menu"></div>`;
    row = document.querySelector<HTMLButtonElement>("#row")!;
    under = row;
    clicks.length = 0;
    document.addEventListener("click", heard);
    stop = takeEdges(() => more);
  });
  afterEach(() => {
    stop();
    document.removeEventListener("click", heard);
    document.documentElement.removeAttribute("data-scroll-lock");
    document.documentElement.scrollTop = 0;
    vi.unstubAllGlobals();
  });

  it("prevents one finger's touch that starts at the left edge of a phone's window, and no other", () => {
    expect(touch("touchstart", row, 5, 300).defaultPrevented).toBe(true);
    expect(touch("touchstart", row, 24, 300).defaultPrevented).toBe(true);
    expect(touch("touchstart", row, 25, 300).defaultPrevented).toBe(false);
    expect(touch("touchstart", row, window.innerWidth - 5, 300).defaultPrevented).toBe(false);
    expect(touch("touchstart", row, 5, 300, 2).defaultPrevented).toBe(false);
    phone = false;
    expect(touch("touchstart", row, 5, 300).defaultPrevented).toBe(false);
  });

  it("leaves the edge to the page while the browser has no entry to slide to", () => {
    more = false;
    expect(touch("touchstart", row, 5, 300).defaultPrevented).toBe(false);
    touch("touchend", row, 5, 300);
    expect(clicks).toEqual([]);
    more = true;
    expect(touch("touchstart", row, 5, 300).defaultPrevented).toBe(true);
  });

  it("hears the touch though what is under it stops it going up (a pushed page's own pull)", () => {
    row.addEventListener("touchstart", (e) => e.stopPropagation());
    expect(touch("touchstart", row, 5, 300).defaultPrevented).toBe(true);
  });

  it("clicks what was pressed when the finger lifts where it came down, as a finger's click", () => {
    under = document.querySelector("#words");
    touch("touchstart", row, 5, 300);
    touch("touchend", row, 6, 301);
    expect(clicks).toEqual([{ on: under, by: "touch" }]);
  });

  it("clicks nothing when something else is under the finger as it lifts: a menu a long press opened", () => {
    touch("touchstart", row, 5, 300);
    under = document.querySelector("#menu");
    touch("touchend", row, 5, 300);
    expect(clicks).toEqual([]);
  });

  it("clicks nothing after a drag, nor for a touch it did not take", () => {
    touch("touchstart", row, 5, 300);
    touch("touchmove", row, 40, 300);
    touch("touchend", row, 40, 300);
    touch("touchstart", row, 100, 300);
    touch("touchend", row, 100, 300);
    expect(clicks).toEqual([]);
  });

  it("puts the focus in a field tapped at the edge", () => {
    const field = document.querySelector<HTMLInputElement>("#field")!;
    under = field;
    touch("touchstart", field, 5, 300);
    touch("touchend", field, 5, 300);
    expect(document.activeElement).toBe(field);
  });

  it("scrolls the box under a drag down by the finger's travel, then the page once the box is at its end, and not a page held still", () => {
    const box = document.querySelector("#box")!;
    const page = document.documentElement;
    sized(box, 200, 500);
    sized(page, 800, 2000);
    touch("touchstart", row, 5, 600);
    touch("touchmove", row, 5, 500);
    expect(box.scrollTop).toBe(100);
    expect(page.scrollTop).toBe(0);
    // At its end, the page takes the rest.
    box.scrollTop = 300;
    touch("touchmove", row, 5, 450);
    expect(box.scrollTop).toBe(300);
    expect(page.scrollTop).toBe(50);
    // A sheet's lock holds the page.
    page.setAttribute("data-scroll-lock", "");
    touch("touchmove", row, 5, 400);
    expect(page.scrollTop).toBe(50);
    touch("touchend", row, 5, 400);
    expect(clicks).toEqual([]);
  });

  it("leaves a drag across to the menu and the pushed page: nothing scrolls", () => {
    const box = document.querySelector("#box")!;
    sized(box, 200, 500);
    touch("touchstart", row, 5, 600);
    touch("touchmove", row, 80, 590);
    touch("touchmove", row, 80, 400);
    expect(box.scrollTop).toBe(0);
  });
});
