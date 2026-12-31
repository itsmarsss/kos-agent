import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, pause } from "./chromepage.js";
import { PHONE, SAFE, box, frame, open, page, touch } from "./shell.fixture.js";

/**
 * A finger's swipes on the dashboard's frame, in a real Chrome
 * (shellgeometry.chrome.test.ts): the menu follows it out and back and stops
 * dead at open and at shut, no page pans sideways or goes Back under it, and
 * an installed app (said to the page as iOS says it, navigator.standalone)
 * takes its left edge from the system while the browser holds another entry. Skipped without Chrome.
 */

const { value, pass, until } = page;

/** Where the menu is: its left edge, whether it is open, what a finger holds it at, its and its dim's foot, and how far the page has panned sideways. */
interface MenuAt {
  left: number;
  width: number;
  open: boolean;
  held: string;
  /** The address of the document it was read in, and how the last touch in it ended. */
  page: string;
  ended: string | null;
  sideFoot: number;
  dimFoot: number | null;
  pan: number;
}
const MENU = `(() => { const s = document.querySelector(".side"), r = s.getBoundingClientRect(), dim = document.querySelector(".side-backdrop"); return { left: Math.round(r.left), width: Math.round(r.width), open: s.classList.contains("is-open"), held: s.style.transform, page: location.href, ended: window.ended, sideFoot: r.bottom, dimFoot: dim ? dim.getBoundingClientRect().bottom : null, pan: document.scrollingElement.scrollLeft + visualViewport.pageLeft }; })()`;

describe.skipIf(!CHROME)("the dashboard's frame, in a real Chrome", () => {
  beforeAll(async () => {
    await page.start();
  }, 90_000);
  afterAll(() => page.stop());

  /** A finger from `x0` across to `x1` at `y`, `fall` px down as it goes, the menu read at the end of the move, still held, and again once it has let go and settled. */
  const drag = async (x0: number, x1: number, end: "touchEnd" | "touchCancel" = "touchEnd", y = 420, fall = 0): Promise<{ held: MenuAt; after: MenuAt }> => {
    await touch("touchStart", x0, y);
    for (let i = 1; i <= 12; i++) {
      await touch("touchMove", x0 + ((x1 - x0) * i) / 12, y + (fall * i) / 12);
      await pause(16);
    }
    const held = await value<MenuAt>(MENU);
    await touch(end, x1, y + fall);
    // The browser's own Back, were the swipe its own, is no timer of the page's, so it is waited for in real time. Without
    // the page's overscroll-behavior-x Chrome has gone Back 30 ms after the finger lifts: ten times that is enough.
    await pause(300);
    await pass(500);
    return { held, after: await value<MenuAt>(MENU) };
  };

  it("an installed app takes its left edge from the system: the touch is prevented, and still opens the menu, pulls a pushed page back, taps a row and scrolls", async () => {
    await frame(PHONE, SAFE);
    await open("/chats", ".chats-list .list-row", "light", 2);
    const last = (): Promise<{ x: number; prevented: boolean }> => value(`starts().at(-1)`);

    // From the left edge across: the menu comes out with the finger, as in a tab.
    const out = await drag(5, 370);
    expect(await last()).toEqual({ x: 5, prevented: true });
    expect(out.held.left).toBe(0);
    expect(out.after).toMatchObject({ open: true, left: 0, held: "" });
    const back = await drag(250, -300);
    expect(back.after).toMatchObject({ open: false, held: "" });
    // Only the left edge: the right one, and the page's middle, stay the browser's.
    await drag(PHONE.width - 5, 200);
    expect(await last()).toEqual({ x: PHONE.width - 5, prevented: false });
    await drag(150, 160);
    expect(await last()).toEqual({ x: 150, prevented: false });

    // A tap that starts in the strip still presses what is under it: the browser sends no click for a prevented touch, so the page does.
    // At 20 px, where a row's own gutter has ended: nothing to press is drawn nearer the edge.
    const row = await value<{ y: number; hash: string }>(`(() => { for (let y = 120; y < innerHeight; y += 4) if (document.elementFromPoint(20, y)?.closest("[data-row-main], a[href]")) return { y: y + 8, hash: location.hash }; })()`);
    await touch("touchStart", 20, row.y);
    await touch("touchEnd", 20, row.y);
    expect(await last()).toEqual({ x: 20, prevented: true });
    await until(`location.hash !== ${JSON.stringify(row.hash)}`, "the row under the edge pressed");

    // A drag down from the strip scrolls the page by the finger's travel (the page's own, so with no glide after).
    await open("/home", ".panel", "light", 2);
    expect(await value<number>(`document.scrollingElement.scrollHeight - innerHeight`)).toBeGreaterThan(300);
    await touch("touchStart", 5, 600);
    for (let i = 1; i <= 10; i++) {
      await touch("touchMove", 5, 600 - 30 * i);
      await pause(16);
    }
    await touch("touchEnd", 5, 300);
    expect(await last()).toEqual({ x: 5, prevented: true });
    expect(await value<number>(`document.scrollingElement.scrollTop`)).toBeCloseTo(300, 0);
  }, 60_000);

  it("an installed app with nowhere to slide to leaves both edges to the page: the menu and a pushed page still come with the finger", async () => {
    await frame(PHONE, SAFE);
    await open("/chats", ".chats-list .list-row", "light", 1);
    const out = await drag(5, 370);
    expect(out.after).toMatchObject({ open: true, left: 0, held: "" });
    await drag(250, -300);
    await drag(PHONE.width - 5, 200);
    await open("/runs", '[data-row-id="13"] [data-row-main]', "light", 1);
    await value(`(document.querySelector('[data-row-id="13"] [data-row-main]').click(), true)`);
    await until(`location.hash !== "#/runs"`, "the run's page pushed");
    await pass(700);
    const pushed = await value<string>(`location.hash`);
    await drag(20, 370);
    await until(`location.hash !== ${JSON.stringify(pushed)}`, "the pushed page pulled back");
    expect(await value<boolean>(`starts().length > 0 && starts().every((s) => !s.prevented)`)).toBe(true);
  }, 60_000);

  it("an installed app's left edge on a pushed page: the touch is prevented though the page keeps it from going up, and the pull brings the list back", async () => {
    await frame(PHONE, SAFE);
    await open("/runs", '[data-row-id="13"] [data-row-main]', "light", 2);
    await value(`(document.querySelector('[data-row-id="13"] [data-row-main]').click(), true)`);
    await until(`location.hash !== "#/runs"`, "the run's page pushed");
    await pass(700);
    const pushed = await value<string>(`location.hash`);
    // From inside the page's own gutter, where the pushed page hears it and keeps it from the menu.
    const pull = await drag(20, 370);
    expect(await value<{ x: number; prevented: boolean }>(`starts().at(-1)`)).toEqual({ x: 20, prevented: true });
    // The page's own pull, not the menu's: the list is back and the menu shut.
    await until(`location.hash !== ${JSON.stringify(pushed)}`, "the pushed page pulled back");
    expect(pull.after.open).toBe(false);
  }, 60_000);

  it("an installed app's left edge under a long press: the row's menu stays open as the finger lifts, and nothing in it is chosen", async () => {
    await frame(PHONE, SAFE);
    await open("/home", ".panel:has(.chart-ticks) .list-rows > .list-row", "light", 2);
    const at = await value<{ x: number; y: number; left: number }>(`(() => { const row = document.querySelectorAll(".panel:has(.chart-ticks) .list-rows > .list-row")[1]; row.scrollIntoView({ block: "center" }); const r = row.getBoundingClientRect(); return { x: Math.max(r.left + 2, 20), y: r.top + r.height / 2, left: r.left }; })()`);
    // The row's left end is in the strip.
    expect(at.x).toBeLessThanOrEqual(24);
    const posted = await value<number>(`POSTED.length`);
    await touch("touchStart", at.x, at.y);
    await until(`!!document.querySelector('[role="menu"]')`, "the row's menu");
    expect(await value<{ x: number; prevented: boolean }>(`starts().at(-1)`)).toEqual({ x: at.x, prevented: true });
    await touch("touchEnd", at.x, at.y);
    await pass(300);
    expect(await value<string[]>(`[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((e) => e.textContent)`)).toEqual(["Open", "Put KOS on it", "Dismiss"]);
    expect(await value<string>(`location.hash`)).toBe("#/home");
    expect(await value<number>(`POSTED.length`)).toBe(posted);
  }, 60_000);

  it("a phone in a tab: a swipe across a list, a chat, the calendar's grid or a strip of chips is never the browser's Back; from the edge it opens the menu", async () => {
    await frame({ width: 375, height: 812 }, 0);
    // Each route, what says it is drawn, what is swiped where that is not the middle of the window, whether it is pushed over its list, and the page a swipe left turns to.
    const PAGES: Array<{ route: string; ready: string; on?: string; pushed?: true; turns?: string }> = [
      { route: "/home", ready: ".panel" },
      { route: "/chats", ready: ".chats-list .list-row" },
      { route: "/chats/primary%3Aowner", ready: ".composer-box", pushed: true },
      { route: "/project/bakery", ready: ".project-ov-ask" },
      { route: "/inbox", ready: ".list-row", turns: "/inbox/decided" },
      { route: "/settings/general", ready: ".settings-card", pushed: true },
      { route: "/files", ready: ".finder .list-row" },
      { route: "/calendar?view=week", ready: ".cal-grid-scroll", on: ".cal-grid-scroll" },
      { route: "/inbox", ready: ".list-filter-bar .chips", on: ".list-filter-bar .chips" },
    ];
    for (const { route, ready, on, pushed, turns } of PAGES) {
      // A page before it to go Back to.
      await open("/usage", ".page-bar");
      await open(route, ready);
      const page = await value<string>(`location.href`);
      const at = !on ? 420 : await value<number>(`(() => { const r = document.querySelector(${JSON.stringify(on)}).getBoundingClientRect(); return Math.round(r.top + Math.min(r.height, innerHeight - r.top) / 2); })()`);
      if (on) expect(await value<boolean>(`!!document.elementFromPoint(150, ${at})?.closest(${JSON.stringify(on)})`), `${on} under the finger`).toBe(true);
      // Across the middle both ways and on a slant, then in from the edge, where a page pushed over its list is pulled back instead (PagePush).
      for (const [x0, x1, fall] of [[150, 370, 0], [300, 10, 0], [150, 370, 60], ...(pushed ? [] : [[5, 370, 0]])] as Array<[number, number, number]>) {
        const swiped = await drag(x0, x1, "touchEnd", at, fall);
        const which = `${route}, ${x0} to ${x1}, ${fall} down`;
        // The page's own tab beside it (SubPager), and by the swipe the other way back again: never the entry before.
        expect(swiped.after.page, which).toBe(turns && x1 < x0 ? page.replace(route, turns) : page);
        expect(swiped.after.ended, which).toBe("touchend");
        expect(swiped.after.open, which).toBe(x0 === 5);
      }
    }
  }, 120_000);

  for (const [name, safe] of [["in a tab", 0], ["with a home indicator", SAFE]] as const) {
    it(`a phone ${name}: the app, the menu and its dim reach the window's foot; the menu stops at open and at shut; nothing pans sideways`, async () => {
      const size = { width: 375, height: 812 };
      await frame(size, safe);
      await open("/chats", ".chats-list .list-row");
      const foot = async (): Promise<{ app: number; view: number; wide: number; left: number }> => value(`({ app: document.querySelector(".app").getBoundingClientRect().bottom, view: visualViewport.offsetTop + visualViewport.height, wide: document.scrollingElement.scrollWidth - innerWidth, left: document.scrollingElement.scrollLeft + visualViewport.pageLeft })`);
      const shut = await foot();
      expect(shut.app).toBeCloseTo(shut.view, 0);
      expect(shut.view).toBe(size.height);
      expect(shut.wide).toBe(0);

      // In from the edge, far past open: it follows the finger to open and stops dead there.
      const out = await drag(5, 370);
      expect(out.held.left).toBe(0);
      // The swipe was the page's to the end: the browser neither took the touch nor went Back with it.
      expect({ page: out.after.page, ended: out.after.ended }).toEqual({ page: out.held.page, ended: "touchend" });
      expect(out.after).toMatchObject({ open: true, left: 0, held: "" });
      for (const m of [out.held, out.after]) expect(m.pan).toBe(0);
      expect(out.after.sideFoot).toBeCloseTo(size.height, 0);
      expect(out.after.dimFoot).toBeCloseTo(size.height, 0);
      // Its last line: the foot inset over the menu's own foot, the home indicator's inset adding nothing under it.
      const last = (await box(".side-foot > :last-child"))!;
      expect(size.height - (last.y + last.h)).toBeCloseTo(await value<number>("footInset()"), 0);

      // Open, a finger going on to the right moves nothing: from the edge again, on the menu, on the dim.
      for (const [x0, x1] of [[5, 370], [120, 360], [310, 372]] as const) {
        const more = await drag(x0, x1);
        if (x0 === 310) {
          // A tap's worth of travel on the dim is not a tap: the menu is as it was, or shut by the dim's own press, never moved aside.
          expect([0, -more.after.width]).toContain(more.after.left);
          if (!more.after.open) await drag(5, 370);
          continue;
        }
        expect(more.held.left).toBe(0);
        expect(more.after).toMatchObject({ open: true, left: 0, held: "" });
        expect(more.after.pan).toBe(0);
      }

      // Back to the edge, far past shut: it stops at its own width off the edge.
      const back = await drag(250, -300);
      expect(back.held.left).toBe(-back.held.width);
      expect(back.after).toMatchObject({ open: false, held: "" });
      expect(back.after.pan).toBe(0);

      // A swipe the browser takes for itself (iOS's Back from the same edge) opens nothing and leaves nothing held.
      const taken = await drag(5, 300, "touchCancel");
      expect(taken.after).toMatchObject({ open: false, held: "" });
      // In a tab the edge is the browser's: no touch that started there was prevented.
      expect(await value<boolean>("starts().length > 0 && starts().every((s) => !s.prevented)")).toBe(true);

      // And the page itself, swiped across its middle either way, does not move.
      for (const [x0, x1] of [[150, 370], [300, 10]] as const) {
        const page = await drag(x0, x1);
        expect(page.held.pan).toBe(0);
        expect(page.after.pan).toBe(0);
        expect(page.after.open).toBe(false);
      }
      expect((await foot()).wide).toBe(0);
    }, 60_000);
  }
});
