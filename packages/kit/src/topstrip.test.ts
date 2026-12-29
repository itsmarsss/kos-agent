// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { followTop, readColour, setPageGround, startTopStrip, topGround } from "./topstrip.js";

/** The strip at the window's top (topstrip.ts): what each thing handed in comes to there. In a real Chrome: phonechecks/topstrip.chrome.test.ts. */

const strip = (): string | undefined => document.querySelector("meta")?.content;
/** A box handed in, `width` of the window's 1024 wide from its left, with `top` over it. */
const cover = (style: string, { left = 0, width = 1024, top = 0 } = {}, into: HTMLElement = document.body): { el: HTMLElement; off: () => void } => {
  const el = document.createElement("div");
  el.style.cssText = style;
  el.getBoundingClientRect = () => ({ left, right: left + width, top, bottom: top + 700 }) as DOMRect;
  into.append(el);
  const off = topGround(el)!;
  return { el, off: () => (off(), el.remove()) };
};
const frames = (ms = 500): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

let stop: () => void;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  document.head.innerHTML = '<meta name="theme-color" content="#0c0e12">';
  stop = startTopStrip();
  document.documentElement.getBoundingClientRect = () => ({ width: 1024 }) as DOMRect;
  setPageGround("#ffffff");
});
afterEach(() => {
  stop();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("the strip at the window's top", () => {
  it("is the page's ground, told by theme-color", () => {
    expect(strip()).toBe("#ffffff");
    setPageGround("#0c0e12");
    expect(strip()).toBe("#0c0e12");
  });

  it("is a dim over the page as far as it has faded, and the page again once it has gone", async () => {
    const frame = document.createElement("div");
    document.body.append(frame);
    const dim = cover("background-color: rgba(0, 0, 0, 0.5)", {}, frame);
    await frames();
    expect(strip()).toBe("#808080");
    frame.style.opacity = "0.5";
    dim.el.ownerDocument.dispatchEvent(new Event("transitionrun"));
    await frames();
    expect(strip()).toBe("#bfbfbf");
    dim.off();
    await frames();
    expect(strip()).toBe("#ffffff");
  });

  it("follows a fade on past a frame that took a second, though the fade draws after it", async () => {
    const dim = cover("background-color: rgb(0, 0, 0); opacity: 0");
    await frames(32);
    const now = performance.now.bind(performance);
    const late = vi.spyOn(performance, "now").mockImplementation(() => now() + 1000);
    requestAnimationFrame(() => (dim.el.style.opacity = "1"));
    await frames();
    late.mockRestore();
    expect(strip()).toBe("#000000");
    dim.off();
  });

  it("waits for a fade that is slow to set off", async () => {
    const dim = cover("background-color: rgb(0, 0, 0); opacity: 0");
    let running = true;
    dim.el.getAnimations = () => (running ? [{ playState: "running" } as Animation] : []);
    await frames(2000);
    dim.el.style.opacity = "1";
    running = false;
    await frames();
    expect(strip()).toBe("#000000");
    dim.off();
  });

  it("is left alone by a row's hover and a finger's scroll, with a menu standing ready off the side", async () => {
    const menu = cover("background-color: rgb(0, 0, 0)", { left: -900, width: 800 });
    const row = document.createElement("div");
    document.body.append(row);
    await frames();
    const asked = vi.spyOn(globalThis, "requestAnimationFrame");
    row.dispatchEvent(new Event("transitionrun", { bubbles: true }));
    row.dispatchEvent(new Event("touchmove", { bubbles: true }));
    expect(asked).not.toHaveBeenCalled();
    menu.el.dispatchEvent(new Event("transitionrun", { bubbles: true }));
    expect(asked).toHaveBeenCalled();
    asked.mockRestore();
    menu.off();
  });

  it("lightens with a dim under a finger's pull", async () => {
    const dim = cover("background-color: rgb(0, 0, 0)");
    await frames();
    expect(strip()).toBe("#000000");
    dim.el.style.filter = "opacity(0.5)";
    followTop(dim.el);
    await frames();
    expect(strip()).toBe("#808080");
    dim.off();
  });

  it("is the topmost of two, by their layers and then by their place", async () => {
    const high = cover("position: fixed; z-index: 200; background-color: rgb(255, 0, 0)");
    const low = cover("position: fixed; z-index: 60; background-color: rgb(0, 0, 255)");
    await frames();
    expect(strip()).toBe("#ff0000");
    const later = cover("position: fixed; z-index: 200; background-color: rgb(0, 255, 0)");
    await frames();
    expect(strip()).toBe("#00ff00");
    later.off();
    high.off();
    await frames();
    expect(strip()).toBe("#0000ff");
    low.off();
  });

  it("is not what lies under the top, or along less than half of it", async () => {
    const black = "background-color: rgb(0, 0, 0)";
    const all = [cover(black, { top: 40 }), cover(black, { width: 500 }), cover(black, { left: 600 })];
    await frames();
    expect(strip()).toBe("#ffffff");
    const most = cover(black, { left: 400 });
    await frames();
    expect(strip()).toBe("#000000");
    for (const one of [...all, most]) one.off();
  });

  it("reads a colour as each browser writes a mix, and nothing it does not know", () => {
    expect(readColour("rgb(12, 14, 18)")).toEqual({ rgb: [12, 14, 18], alpha: 1 });
    expect(readColour("rgba(0, 0, 0, 0.45)")).toEqual({ rgb: [0, 0, 0], alpha: 0.45 });
    expect(readColour("color(srgb 0 0 0 / 0.78)")).toEqual({ rgb: [0, 0, 0], alpha: 0.78 });
    expect(readColour("color(srgb 1 0.5 0)")).toEqual({ rgb: [255, 127.5, 0], alpha: 1 });
    expect(readColour("transparent")).toBeUndefined();
  });
});
