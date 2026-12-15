// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { startHistory } from "./navhistory.js";
import { keepScroll, RESTORE_MS } from "./scrollmemory.js";

/** Lets the browser's queued work (a step's popstate, a hashchange) run. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

/** A window whose page is `height` tall: a scroll past its end is clamped, as a browser's is. The tab's history is jsdom's own. */
function fakeWindow() {
  const target = new EventTarget();
  const frames: (() => void)[] = [];
  let now = 0;
  const win = Object.assign(target, {
    scrollY: 0,
    height: 2000,
    performance: { now: () => now },
    scrollTo(_x: number, y: number) {
      win.scrollY = Math.max(0, Math.min(y, win.height));
    },
    requestAnimationFrame(fn: () => void) {
      frames.push(fn);
      return frames.length;
    },
    cancelAnimationFrame() {
      frames.length = 0;
    },
  });
  const scroll = (y: number): void => {
    win.scrollTo(0, y);
    win.dispatchEvent(new Event("scroll"));
  };
  /** A link to `hash` (or Back, by `back`), and the page that lands is `height` tall. */
  const go = async (hash: string | "back", height: number): Promise<void> => {
    if (hash === "back") history.back();
    else window.location.hash = hash;
    await settle();
    win.height = height;
    win.scrollTo(0, win.scrollY);
    // The browser's clamp as the page changes reaches the listener as a scroll too.
    win.dispatchEvent(new Event("scroll"));
  };
  /** Runs the waiting frames, `ms` apart. */
  const tick = (ms = 16): void => {
    now += ms;
    const due = frames.splice(0);
    for (const fn of due) fn();
  };
  return { win, scroll, go, tick };
}

let stopHistory: () => void;
beforeEach(async () => {
  sessionStorage.clear();
  history.replaceState(null, "", "#/inbox");
  await settle();
  stopHistory = startHistory(window);
});
afterEach(() => stopHistory());

describe("keepScroll", () => {
  it("puts a page back where it was once it has grown tall enough after Back", async () => {
    const { win, scroll, go, tick } = fakeWindow();
    const stop = keepScroll(win as unknown as Window);
    scroll(435);
    await go("#/chats/a", 300);
    await go("back", 100);
    tick();
    expect(win.scrollY).toBe(100);
    win.height = 2000;
    tick();
    expect(win.scrollY).toBe(435);
    stop();
  });

  it("leaves a page alone when the reader moves it during the restore", async () => {
    const { win, scroll, go, tick } = fakeWindow();
    const stop = keepScroll(win as unknown as Window);
    scroll(435);
    await go("#/chats/a", 300);
    await go("back", 100);
    win.dispatchEvent(new Event("touchstart"));
    win.height = 2000;
    tick();
    expect(win.scrollY).toBe(100);
    stop();
  });

  it("gives up once the page has had its time to load", async () => {
    const { win, scroll, go, tick } = fakeWindow();
    const stop = keepScroll(win as unknown as Window);
    scroll(435);
    await go("#/chats/a", 300);
    await go("back", 100);
    tick(RESTORE_MS + 1);
    win.height = 2000;
    tick();
    expect(win.scrollY).toBe(100);
    stop();
  });

  it("does nothing on a link to a page, only on Back or Forward", async () => {
    const { win, scroll, go, tick } = fakeWindow();
    const stop = keepScroll(win as unknown as Window);
    scroll(435);
    await go("#/chats/a", 2000);
    scroll(0);
    await go("#/inbox", 2000);
    tick();
    expect(win.scrollY).toBe(0);
    stop();
  });
});
