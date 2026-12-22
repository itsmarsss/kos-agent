// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { openLayer } from "./layers.js";
import { lockScroll } from "./scrollLock.js";

const root = (): HTMLElement => document.documentElement;
const scrollLocked = (): boolean => root().hasAttribute("data-scroll-lock");

/** Where the window is scrolled, as the test says it is. */
const scrolledTo = (y: number): void => void Object.defineProperty(window, "scrollY", { configurable: true, value: y });

afterEach(() => {
  vi.restoreAllMocks();
  scrolledTo(0);
});

describe("the page's scroll lock", () => {
  it("holds the page while any holder does, and lets go with the last", () => {
    const drawer = lockScroll();
    const dialog = lockScroll();
    expect(root().dataset["scrollLock"]).toBe("");
    dialog();
    // The drawer under the dialog is still open.
    expect(scrollLocked()).toBe(true);
    expect(root().hasAttribute("data-scroll-lock")).toBe(true);
    drawer();
    expect(scrollLocked()).toBe(false);
    expect(root().hasAttribute("data-scroll-lock")).toBe(false);
  });

  it("counts a release once, however often it is called", () => {
    const one = lockScroll();
    const two = lockScroll();
    one();
    one();
    expect(scrollLocked()).toBe(true);
    two();
    expect(scrollLocked()).toBe(false);
  });

  it("puts the page back exactly where it was, if it moved while held", () => {
    const to = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    scrolledTo(640);
    const release = lockScroll();
    // iOS scrolls the document to a focused field even while it cannot scroll.
    scrolledTo(900);
    release();
    expect(to).toHaveBeenCalledWith(0, 640);
  });

  it("leaves a page that did not move alone", () => {
    const to = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    lockScroll()();
    expect(to).not.toHaveBeenCalled();
  });

  it("is held by every sheet that opens a layer, until it shuts", () => {
    const sheet = openLayer(() => null);
    expect(scrollLocked()).toBe(true);
    sheet.close();
    expect(scrollLocked()).toBe(false);
  });
});
