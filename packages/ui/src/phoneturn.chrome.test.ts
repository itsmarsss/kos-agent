import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, pause } from "./chromepage.js";
import { go, page, startPhone } from "./phone.fixture.js";

/**
 * A finger across the Inbox turns its tabs, in a real Chrome at a phone's
 * width (kit SubPager): the tabs and the bar stay where they are, both lists
 * are drawn as they move, nothing scrolls sideways, and the page left is
 * gone. Skipped without Chrome.
 */

const { raw, value, until } = page;

interface Drawn {
  bar: number;
  tabs: number;
  lists: number[];
  wide: number;
  sideways: number;
  hash: string;
}
const drawn = (): Promise<Drawn> =>
  value(`(() => {
    const at = (s) => document.querySelector(".sub-page:not(.is-over) " + s).getBoundingClientRect();
    window.scrollTo(50, scrollY);
    return { bar: at(".page-bar").top, tabs: at(".list-pages").left * 1000 + at(".list-pages").top, lists: [...document.querySelectorAll(".sub-page .list-split")].map((l) => Math.round(l.getBoundingClientRect().left)), wide: document.documentElement.scrollWidth - innerWidth, sideways: scrollX, hash: location.hash };
  })()`);
const finger = (type: "touchStart" | "touchMove" | "touchEnd", x?: number, y = 500): Promise<unknown> => raw("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y }] });

describe.skipIf(!CHROME)("the Inbox's tabs under a finger at 390 px, in a real Chrome", () => {
  beforeAll(startPhone, 90_000);
  afterAll(() => page.stop());

  const open = async (): Promise<Drawn> => {
    await go("/inbox");
    await until(`!!document.querySelector(".inbox .list-row")`);
    await pause(300);
    return drawn();
  };

  it("moves the lists under tabs that stay still, and lands on the other with one address", async () => {
    const rest = await open();
    const steps = await value<number>("history.length");
    await finger("touchStart", 330);
    for (const x of [310, 280, 240, 190, 150]) {
      await finger("touchMove", x);
      await pause(30);
    }
    const mid = await drawn();
    expect([mid.bar, mid.tabs, mid.wide, mid.sideways, mid.hash]).toEqual([rest.bar, rest.tabs, 0, 0, "#/inbox"]);
    expect(mid.lists).toEqual([rest.lists[0]! - 170, rest.lists[0]! + 390 - 170]);
    await finger("touchEnd");
    await until(`location.hash === "#/inbox/decided"`);
    await until(`document.querySelectorAll(".sub-page").length === 1 && !!document.querySelector(".sub-page .list-row")`);
    const after = await drawn();
    expect([after.bar, after.tabs, after.lists, after.wide]).toEqual([rest.bar, rest.tabs, rest.lists, 0]);
    // The same entry: Back leaves the Inbox, as it does after a tab.
    expect(await value<number>("history.length")).toBe(steps);
  }, 60_000);

  it("springs back from a short pull, and leaves a finger going down to the page", async () => {
    const rest = await open();
    await finger("touchStart", 330);
    for (const x of [315, 300, 290]) {
      await finger("touchMove", x);
      await pause(120);
    }
    await finger("touchEnd");
    await until(`document.querySelectorAll(".sub-page").length === 1`);
    expect(await drawn()).toEqual(rest);
    await finger("touchStart", 330, 600);
    for (const y of [580, 520, 440]) {
      await finger("touchMove", 320, y);
      await pause(30);
    }
    await finger("touchMove", 100, 430);
    expect((await drawn()).lists).toEqual(rest.lists);
    await finger("touchEnd");
  }, 60_000);

  it("holds a row's menu, not the page, when a finger rests before it moves", async () => {
    const rest = await open();
    const row = await value<number>(`(() => { const r = document.querySelector(".inbox .list-row").getBoundingClientRect(); return r.top + r.height / 2; })()`);
    await finger("touchStart", 330, row);
    await pause(700);
    for (const x of [300, 200, 120]) {
      await finger("touchMove", x, row);
      await pause(30);
    }
    expect((await drawn()).lists).toEqual(rest.lists);
    await finger("touchEnd");
    expect(await value<number>(`document.querySelectorAll('[role="menu"]').length`)).toBe(1);
    await value(`(document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), true)`);
  }, 60_000);
});
