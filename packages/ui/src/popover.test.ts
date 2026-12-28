import { describe, expect, it, vi } from "vitest";

import { nudgeInside, panelMargin, place } from "./popover.js";

/**
 * Where the menu goes.
 *
 * It used to be an absolutely positioned child that always opened upward, so
 * in a scrolling card it came out clipped, covered, or over the control it
 * belonged to. Now it is placed against the viewport, which means the
 * arithmetic has to be right.
 */

function viewport(w: number, h: number): void {
  vi.stubGlobal("window", { innerWidth: w, innerHeight: h });
}

function rect(over: Partial<DOMRect>): DOMRect {
  return { top: 0, bottom: 0, left: 0, right: 0, width: 200, height: 30, ...over } as DOMRect;
}

describe("placing a dropdown", () => {
  it("opens below the control when there is room", () => {
    viewport(1200, 800);
    const at = place(rect({ top: 100, bottom: 130, left: 40 }));
    expect(at.top).toBe(136);
    expect(at.bottom).toBeUndefined();
    expect(at.left).toBe(40);
  });

  it("flips above when the control is near the bottom", () => {
    viewport(1200, 800);
    // 60px below and 700 above: opening downward would put the list off
    // the end of the window.
    const at = place(rect({ top: 700, bottom: 740, left: 40 }));
    expect(at.top).toBeUndefined();
    expect(at.bottom).toBe(800 - 700 + 6);
  });

  it("stays below when neither side has much room, if below is bigger", () => {
    viewport(1200, 400);
    const at = place(rect({ top: 150, bottom: 180, left: 0 }));
    expect(at.top).toBe(186);
  });

  it("goes over the control, up to the window's height, rather than be cut beside it", () => {
    viewport(1200, 600);
    // 254 under and 294 over: 280 fits over it, 500 on neither side, 900 not in the window.
    const control = rect({ top: 308, bottom: 332, left: 40 });
    expect(place(control, 200)).toMatchObject({ top: 338, maxHeight: 254 });
    expect(place(control, 280)).toMatchObject({ bottom: 298, maxHeight: 294 });
    expect(place(control, 500)).toMatchObject({ bottom: 92, maxHeight: 584 });
    expect(place(control, 900)).toMatchObject({ bottom: 8, maxHeight: 584 });
    expect(place(rect({ top: 100, bottom: 124 }), 500)).toMatchObject({ top: 92, maxHeight: 584 });
  });

  it("never runs off the right edge", () => {
    viewport(600, 800);
    // A control near the right of a narrow window: left-aligning the menu to
    // it would push the far side out of view.
    const at = place(rect({ top: 100, bottom: 130, left: 520, width: 200 }));
    expect(at.left).toBe(600 - 200 - 8);
  });

  it("never runs off the left edge either", () => {
    viewport(600, 800);
    const at = place(rect({ top: 100, bottom: 130, left: -50, width: 200 }));
    expect(at.left).toBe(8);
  });

  it("is at least as wide as the control it belongs to", () => {
    viewport(1200, 800);
    expect(place(rect({ top: 10, bottom: 40, width: 320 })).minWidth).toBe(320);
  });

  it("is bounded by the room it has, but never uselessly short", () => {
    viewport(1200, 800);
    const roomy = place(rect({ top: 100, bottom: 130 }));
    expect(roomy.maxHeight).toBe(800 - 130 - 8 - 6);

    // A control jammed against the bottom still gets a usable list rather
    // than a two-pixel sliver.
    const cramped = place(rect({ top: 780, bottom: 795 }));
    expect(cramped.maxHeight).toBeGreaterThanOrEqual(140);
  });
});

/**
 * A menu that animates in: moved by `translate` (the motion library writes
 * `left` back), measured by its laid-out width rather than the smaller one
 * it is drawn at while it scales up, and kept a phone's gutter from the edge.
 */
describe("nudging an animating panel inside the window", () => {
  function panel(left: number, drawn: number, laidOut: number): HTMLElement {
    return { style: {} as CSSStyleDeclaration, offsetWidth: laidOut, getBoundingClientRect: () => ({ left, right: left + drawn, width: drawn }) as DOMRect } as unknown as HTMLElement;
  }

  it("moves it by its laid-out width, by translate, to the margin it is given", () => {
    vi.stubGlobal("window", { innerWidth: 390, innerHeight: 844 });
    // Drawn 268 wide while it scales up, 275 laid out: 122 + 275 is 7 past 390, 17 past the gutter.
    const el = panel(122, 268, 275);
    nudgeInside(el, 10);
    expect(el.style.translate).toBe("-17px 0");
    expect(el.style.left).toBe(undefined);
  });

  it("leaves one that fits, and clears an old nudge", () => {
    vi.stubGlobal("window", { innerWidth: 390, innerHeight: 844 });
    const el = panel(20, 200, 200);
    el.style.translate = "-5px 0";
    nudgeInside(el, 10);
    expect(el.style.translate).toBe("");
  });

  it("takes the page's gutter on a phone, the desk's 8 elsewhere", () => {
    const at = (phone: boolean): Window => ({ matchMedia: () => ({ matches: phone }), document: { documentElement: {} }, getComputedStyle: () => ({ getPropertyValue: () => " 0.625rem", fontSize: "16px" }) }) as unknown as Window;
    expect(panelMargin(at(true))).toBe(10);
    expect(panelMargin(at(false))).toBe(8);
  });
});

