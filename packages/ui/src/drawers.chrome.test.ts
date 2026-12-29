import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, chromeDriver, needsChrome, startHost, type Driver, type Host } from "./phonechecks/harness.js";

/**
 * What is over the page moves both ways (docs/design.md, Motion), in a real
 * Chrome against the phone checks' made-up host: each is drawn between open
 * and shut as it comes and as it goes, with the title it had, and nothing
 * beside the window scrolls to it.
 */

/** One frame of it: where its left edge and its top are, how solid it is, its title, and how far past the window's right edge the page reaches. */
interface Frame {
  x: number;
  y: number;
  opacity: number;
  title: string;
  past: number;
}

const FILM = `window.film = async (selector, act) => {
  const frames = [];
  act();
  let was = false;
  for (const end = performance.now() + 900; performance.now() < end; await new Promise(requestAnimationFrame)) {
    const box = document.querySelector(selector);
    const seen = !!box && getComputedStyle(box).display !== "none";
    if (was && !seen) break;
    if (!seen) continue;
    was = true;
    const r = box.getBoundingClientRect();
    frames.push({ x: Math.round(r.left), y: Math.round(r.top), opacity: Number(getComputedStyle(box).opacity), title: (box.getAttribute("aria-label") ? box : box.closest("[aria-label]"))?.getAttribute("aria-label") ?? "", past: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.scrollingElement.scrollLeft, ...[...document.querySelectorAll(".chats, .ops-page, .drawer-backdrop")].map((e) => e.scrollLeft)) });
  }
  return frames;
};`;

const press = (words: string): string => `[...document.querySelectorAll("main button, main [role=button]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent).trim() === ${JSON.stringify(words)})`;
const PANEL = ".chats .project-panel[role=dialog], .chats.is-panel-drawer .project-panel";

interface Over {
  name: string;
  width: number;
  page: string;
  /** The control that opens it. */
  opens: string;
  box: string;
  shuts: string;
  /** How it moves: along the window's width, up from its foot, or only a fade. */
  way: "x" | "y" | "fade";
}

const CLOSE = (box: string): string => `document.querySelector(${JSON.stringify(box)}).querySelector('button[aria-label^="Close"]')`;
const DRAWER = ".drawer";
/** Get Info by its keys, once the folder is read. */
const INFO = `document.querySelector(".finder-main [data-path], .finder-main [data-row-id]") && ({ click: () => document.querySelector(".finder-main").dispatchEvent(new KeyboardEvent("keydown", { key: "i", metaKey: true, bubbles: true, cancelable: true })) })`;
const EVERY: Over[] = [
  { name: "a task's model, in Settings", width: 1280, page: "/settings/models", opens: press("Edit"), box: DRAWER, shuts: CLOSE(DRAWER), way: "x" },
  { name: "a task's model, on a phone", width: 375, page: "/settings/models", opens: press("Edit"), box: DRAWER, shuts: CLOSE(DRAWER), way: "y" },
  { name: "a new project", width: 1280, page: "/projects", opens: press("New project"), box: DRAWER, shuts: CLOSE(DRAWER), way: "x" },
  { name: "a new schedule", width: 1280, page: "/schedule", opens: press("New schedule"), box: DRAWER, shuts: CLOSE(DRAWER), way: "x" },
  { name: "a new blob, by its address", width: 1280, page: "/blobs", opens: `({ click: () => (location.hash = "#/blobs/new") })`, box: DRAWER, shuts: CLOSE(DRAWER), way: "x" },
  { name: "a build's log", width: 1280, page: "/builds", opens: `document.querySelector("main .agent")`, box: ".term", shuts: `document.querySelector(".term-close")`, way: "x" },
  { name: "a project's panel over its chat", width: 820, page: "/project/bakery/project%3Abakery", opens: `document.querySelector(".chats-panel-toggle")`, box: PANEL, shuts: `document.querySelector(".chats-panel-backdrop")`, way: "x" },
  { name: "a project's panel, on a phone", width: 390, page: "/project/bakery/project%3Abakery", opens: `document.querySelector(".chats-panel-toggle")`, box: PANEL, shuts: `document.querySelector(".chats-panel-backdrop")`, way: "y" },
  { name: "a blob's own pane, over its list", width: 820, page: "/blobs", opens: `document.querySelector("main [data-row-id] .list-row-main")`, box: ".list-pane--sheet", shuts: CLOSE(".list-pane--sheet"), way: "x" },
  { name: "a file's own pane, over its folder", width: 820, page: "/files", opens: INFO, box: ".list-pane--sheet", shuts: CLOSE(".list-pane--sheet"), way: "x" },
  { name: "a new folder's name", width: 1280, page: "/files", opens: press("New folder"), box: ".modal", shuts: CLOSE(".modal"), way: "fade" },
];

const distinct = (frames: Frame[], way: Over["way"]): number => new Set(frames.map((f) => (way === "fade" ? f.opacity : f[way]))).size;

needsChrome();
describe.skipIf(!CHROME)("what is over the page, coming and going, in a real Chrome", () => {
  let host: Host;
  let driver: Driver;
  beforeAll(async () => {
    host = await startHost();
    driver = await chromeDriver();
  }, 60_000);
  afterAll(async () => {
    host?.close();
    await driver?.close();
  });

  const open = async ({ width, page, opens }: Over): Promise<void> => {
    await driver.viewport({ name: width < 640 ? "phone" : "desktop", width, height: 844 });
    await driver.open(`${host.base}/?n=${Math.random()}#${page}`);
    const ready = `(async () => { for (let i = 0; i < 300; i++) { if (document.querySelector("main") && window.phoneProbe && ${opens}) return true; await new Promise((r) => setTimeout(r, 40)); } return false; })()`;
    expect(await driver.evaluate<boolean>(ready), "the control that opens it").toBe(true);
    await driver.evaluate(`new Promise((r) => setTimeout(r, 400)).then(() => { ${FILM} return true; })`);
  };
  const film = (over: Over, control: string): Promise<Frame[]> => driver.evaluate(`film(${JSON.stringify(over.box)}, () => (${control}).click())`);

  it.each(EVERY)("$name is drawn on its way in and on its way out", async (over) => {
    await open(over);
    const coming = await film(over, over.opens);
    const rest = coming.at(-1)!;
    expect(distinct(coming, over.way), "places on its way in").toBeGreaterThanOrEqual(4);
    const going = await film(over, over.shuts);
    expect(distinct(going, over.way), "places on its way out").toBeGreaterThanOrEqual(4);
    // Gone: the film ends as it is taken out, not at its limit.
    expect(await driver.evaluate<boolean>(`(() => { const e = document.querySelector(${JSON.stringify(over.box)}); return !e || getComputedStyle(e).display === "none"; })()`)).toBe(true);
    expect(new Set(going.map((f) => f.title))).toEqual(new Set([rest.title]));
    expect(rest.title).not.toBe("");
    expect(Math.max(...coming.map((f) => f.past), ...going.map((f) => f.past)), "the page scrolls sideways").toBe(0);
    if (over.way === "x") {
      expect(Math.max(...coming.map((f) => f.x))).toBeGreaterThan(rest.x + 100);
      expect(new Set([...coming, ...going].map((f) => f.opacity)), "it does not fade").toEqual(new Set([1]));
    }
  }, 60_000);

  it.each(EVERY.filter((o) => o.name === "a task's model, in Settings" || o.width === 820))("$name turns round from where it is when shut part way in", async (over) => {
    await open(over);
    // All in the page: a word to it and back takes as long as the drawer does to arrive.
    const turn = await driver.evaluate<{ from: number; to: number; ms: number; end: number }>(`(async () => {
      const box = () => document.querySelector(${JSON.stringify(over.box)});
      const at = () => box().getBoundingClientRect().left;
      const frame = () => new Promise(requestAnimationFrame);
      (${over.opens}).click();
      while (!box() || at() > innerWidth - 60) await frame();
      const from = at(), then = performance.now();
      (${over.shuts}).click();
      await frame();
      await frame();
      const to = at(), ms = performance.now() - then;
      let end = to;
      while (box() && getComputedStyle(box()).display !== "none") { end = at(); await frame(); }
      return { from, to, ms, end };
    })()`);
    // No faster than the spring ever goes (its peak is some 5 px a ms for the widest).
    expect(Math.abs(turn.to - turn.from), "a jump as it turns").toBeLessThan(40 + 6 * turn.ms);
    expect(turn.end, "it goes back out").toBeGreaterThan(turn.from);
  }, 60_000);

  it.each(EVERY)("$name takes no press and no key on its way out", async (over) => {
    await open(over);
    await film(over, over.opens);
    const left = await driver.evaluate<{ drawn: boolean; under: boolean; focus: boolean }>(`(async () => {
      const box = document.querySelector(${JSON.stringify(over.box)});
      [...box.querySelectorAll("button, input, select, textarea")].at(-1)?.focus();
      (${over.shuts}).click();
      await new Promise(requestAnimationFrame);
      const r = box.getBoundingClientRect();
      // Where it still is, in the window.
      const x = Math.min(innerWidth, r.right) - Math.min(40, (innerWidth - r.left) / 2), y = Math.min(r.top + 30, innerHeight - 5);
      const at = document.elementFromPoint(x, y);
      return { drawn: box.isConnected && getComputedStyle(box).display !== "none", under: !!at && !box.contains(at) && !at.closest("[data-leaving], [class*=backdrop]"), focus: box.contains(document.activeElement) };
    })()`);
    expect(left).toEqual({ drawn: true, under: true, focus: false });
  }, 60_000);

  it("gives a menu opened again before it had gone the focus, so its keys work", async () => {
    await driver.viewport({ name: "desktop", width: 1280, height: 844 });
    await driver.open(`${host.base}/?n=${Math.random()}#/files`);
    const rows = await driver.evaluate<{ leaving: boolean; first: boolean; second: boolean; shut: boolean }>(`(async () => {
      const frames = async (n) => { for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame); };
      const opener = () => document.querySelector("main button[aria-label^='More']");
      for (let i = 0; i < 300 && !opener(); i++) await new Promise((r) => setTimeout(r, 40));
      const key = (key) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      const rows = () => [...document.querySelectorAll(".kos-menu [role^=menuitem]:not(:disabled)")];
      opener().focus();
      opener().click();
      await frames(20);
      key("Escape");
      await frames(2);
      const leaving = !!document.querySelector("[data-leaving] > .kos-menu");
      opener().click();
      await frames(3);
      const first = document.activeElement === rows()[0];
      key("ArrowDown");
      const second = document.activeElement === rows()[1];
      key("Escape");
      await frames(1);
      return { leaving, first, second, shut: !document.querySelector(".kos-leaves:not([data-leaving]) > .kos-menu") };
    })()`);
    expect(rows).toEqual({ leaving: true, first: true, second: true, shut: true });
  }, 60_000);

  it("a pane that takes another's place in the sheet stands where that one did", async () => {
    await driver.viewport({ name: "desktop", width: 820, height: 844 });
    await driver.open(`${host.base}/?n=${Math.random()}#/inbox`);
    const seen = await driver.evaluate<{ titles: number; made: boolean; lefts: number[]; rest: number }>(`(async () => {
      const until = async (f) => { for (let i = 0; i < 300; i++) { const e = f(); if (e) return e; await new Promise((r) => setTimeout(r, 40)); } return null; };
      const rows = () => [...document.querySelectorAll("main [data-row-id] .list-row-main")];
      const pane = () => document.querySelector(".list-pane--sheet");
      await until(() => rows().length > 1);
      rows()[0].click();
      await until(() => pane() && Math.round(pane().getBoundingClientRect().right) === innerWidth);
      await new Promise((r) => setTimeout(r, 300));
      const first = pane(), rest = Math.round(first.getBoundingClientRect().left), titles = new Set([first.getAttribute("aria-label")]), lefts = new Set();
      rows()[1].click();
      for (let i = 0; i < 30; i++) {
        await new Promise(requestAnimationFrame);
        lefts.add(pane() ? Math.round(pane().getBoundingClientRect().left) : -1);
        if (pane()) titles.add(pane().getAttribute("aria-label"));
      }
      return { titles: titles.size, made: pane() !== first, lefts: [...lefts], rest };
    })()`);
    // Another element, so it had an arrival of its own to make.
    expect(seen).toEqual({ titles: 2, made: true, lefts: [seen.rest], rest: seen.rest });
  }, 60_000);

  it("is there and gone at once when asked to move less", async () => {
    await driver.reducedMotion(true);
    try {
      for (const over of EVERY.filter((o) => o.way !== "fade")) {
        await open(over);
        const way = over.way as "x" | "y";
        const coming = await film(over, over.opens);
        // Past its first frame, where motion draws a start it does not animate from.
        expect(new Set(coming.slice(1).map((f) => f[way])).size, `${over.name}, in`).toBeLessThanOrEqual(1);
        expect(distinct(await film(over, over.shuts), way), `${over.name}, out`).toBeLessThanOrEqual(2);
      }
    } finally {
      await driver.reducedMotion(false);
    }
  }, 180_000);
});
