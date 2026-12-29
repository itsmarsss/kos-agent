import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COLOURS, LIGHT_COLOURS } from "@kos/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, leap } from "../chromepage.js";
import { needsChrome } from "./harness.js";
import { back, button, CLOSE, overPage, press } from "./overpage.js";

/**
 * The strip at the window's top is what covers it (docs/design.md, The top
 * strip; kit topstrip.ts), in a real Chrome with a status bar's inset: for
 * each surface that reaches the top, what is drawn there and `theme-color`
 * are one colour, open and shut, in both themes. TOP_STRIP_SHOTS names a folder for a picture of each.
 */

const SAFE_TOP = 59;
const SHOTS = process.env.TOP_STRIP_SHOTS;

const page = overPage("kos-topstrip-chrome-");
const { raw, value, pass, during, until } = page;

interface Surface {
  name: string;
  /** What it adds to the top: how the page's ground must differ once it is up. */
  shows: string;
  width?: number;
  route: string;
  /** What has to be there before it can be opened. */
  ready: string;
  /** Presses that come before, each waited for: a row, a menu. */
  by?: string[];
  opens: string;
  shuts: string;
}

/** What shows the chats from an open one. */
const CHATS = `document.querySelector(".chat-head-open")`;
const README = `[...document.querySelectorAll("main .list-row")].find((r) => r.textContent.includes("README"))`;
const PICTURE: Surface = { name: "a picture in a chat", shows: ".lightbox", route: "/chats/primary%3Aowner", ready: `document.querySelector(".step-picture")`, opens: press(`document.querySelector(".step-picture")`), shuts: press(CLOSE) };
const SURFACES: Surface[] = [
  // Where KOS has each of these, inside what scrolls and what is pushed, never drawn at the body for the test: a layer of its own there held a picture under the page's strip.
  PICTURE,
  { name: "a picture in the inbox", shows: ".lightbox", route: "/inbox", ready: `document.querySelector("main .list-row-main")`, by: [`document.querySelector("main .list-row-main")`], opens: press(`document.querySelector(".step-picture")`), shuts: press(CLOSE) },
  { name: "a menu's sheet", shows: ".kos-menu-dim", route: "/schedule", ready: `document.querySelector(".page-bar-more")`, opens: press(`document.querySelector(".page-bar-more")`), shuts: press(`document.querySelector(".kos-menu-dim")`) },
  { name: "the chats' sheet", shows: ".chats-backdrop", route: "/chats/primary%3Aowner", ready: CHATS, opens: press(CHATS), shuts: press(`document.querySelector(".chats-backdrop")`) },
  { name: "Quick Look", shows: ".preview", route: "/files/.", ready: README, by: [`${README}.querySelector(".list-row-more")`], opens: press(`[...document.querySelectorAll(".kos-menu [role=menuitem]")].find((i) => i.textContent.startsWith("Quick Look"))`), shuts: press(`document.querySelector(".preview-close")`) },
  { name: "a setting's sheet", shows: ".drawer", route: "/settings/models", ready: button("Edit"), opens: press(button("Edit")), shuts: press(CLOSE) },
  { name: "the presenter", shows: ".presenter", route: "/chats", ready: "true", opens: `show("presenter")`, shuts: "hide()" },
  { name: "a deck's audience window", shows: ".audience", route: "/chats", ready: "true", opens: `show("audience")`, shuts: "hide()" },
  { name: "what a turn recalled", shows: ".recall-scrim", route: "/chats", ready: "true", opens: `show("recall")`, shuts: "hide()" },
  { name: "the menu", shows: ".side.is-open", route: "/chats", ready: `document.querySelector(".phonebar-menu")`, opens: press(`document.querySelector(".phonebar-menu")`), shuts: press(`document.querySelector(".side-backdrop")`) },
  { name: "search", shows: ".pal", route: "/chats", ready: `document.querySelector(".page-bar")`, opens: `document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, ctrlKey: true, bubbles: true }))`, shuts: press(`document.querySelector(".modal-backdrop")`) },
  { name: "a sheet from the foot", shows: ".drawer.kos-sheet", route: "/schedule", ready: button("New schedule"), opens: press(button("New schedule")), shuts: press(CLOSE) },
  { name: "a drawer from the side", shows: ".drawer:not(.kos-sheet)", width: 820, route: "/schedule", ready: button("New schedule"), opens: press(button("New schedule")), shuts: press(CLOSE) },
  { name: "a dialog", shows: ".modal", width: 820, route: "/files", ready: button("New folder"), opens: press(button("New folder")), shuts: press(CLOSE) },
  { name: "a project's panel", shows: ".chats-panel-backdrop", route: "/project/bakery/project%3Abakery", ready: `document.querySelector(".chats-panel-toggle")`, opens: press(`document.querySelector(".chats-panel-toggle")`), shuts: press(`document.querySelector(".chats-panel-backdrop")`) },
  { name: "a list's sheet", shows: ".list-pane--sheet", width: 820, route: "/blobs", ready: `document.querySelector("main [data-row-id] .list-row-main")`, opens: press(`document.querySelector("main [data-row-id] .list-row-main")`), shuts: press(CLOSE) },
  { name: "a build's log", shows: ".term", width: 820, route: "/builds", ready: `document.querySelector("main .agent")`, opens: press(`document.querySelector("main .agent")`), shuts: press(`document.querySelector(".term-close")`) },
];

const rgb = (hex: string): number[] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const apart = (a: readonly number[], b: readonly number[]): number => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));

needsChrome();
describe.skipIf(!CHROME)("the strip at the window's top, in a real Chrome", () => {
  beforeAll(() => page.start(), 90_000);
  afterAll(() => page.stop());

  const open = async (surface: Pick<Surface, "route" | "ready" | "width"> & { height?: number }, theme: string): Promise<void> => {
    const width = surface.width ?? 390;
    await raw("Emulation.setDeviceMetricsOverride", { width, height: surface.height ?? 844, deviceScaleFactor: 1, mobile: true });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await raw("Emulation.setSafeAreaInsetsOverride", { insets: { top: SAFE_TOP } });
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] });
    await raw("Page.navigate", { url: `${page.base()}/?theme=${theme}&n=${Math.random()}#${surface.route}` });
    await until(`!!window.show && !!document.querySelector("main") && !!(${surface.ready})`, "the page and what opens it");
    await pass(1000);
  };
  /** What `theme-color` says, which is what is drawn at the top. */
  const strip = async (shot?: string): Promise<number[]> => {
    const said = await value<string>("strip()");
    const { data } = (await raw("Page.captureScreenshot", { format: "png" })) as { data: string };
    if (SHOTS && shot) {
      mkdirSync(SHOTS, { recursive: true });
      writeFileSync(join(SHOTS, `${shot.replace(/\W+/g, "-")}.png`), Buffer.from(data, "base64"));
    }
    // Down the strip, past the line of a focus ring round the whole surface.
    for (const drawn of await value<number[][]>(`pixels(${JSON.stringify(data)}, [4, 10, ${SAFE_TOP - 20}])`)) expect(apart(drawn, rgb(said)), `drawn ${drawn.join()}, said ${rgb(said).join()}`).toBeLessThanOrEqual(2);
    return rgb(said);
  };

  describe.each([
    { theme: "dark", ground: rgb(COLOURS.bg) },
    { theme: "light", ground: rgb(LIGHT_COLOURS.bg) },
  ])("in the $theme theme", ({ theme, ground }) => {
    it.each(SURFACES)("$name has it while it is up, and the page again after", async (surface) => {
      await open(surface, theme);
      for (const step of surface.by ?? []) {
        await until(`!!(${step})`, "the press before");
        await value(`(${press(step)}, true)`);
        await pass(1500);
      }
      if (!surface.by) expect(await strip()).toEqual(ground);
      await value(`(${surface.opens}, true)`);
      await until(`!!document.querySelector(${JSON.stringify(surface.shows)})`, surface.name);
      await pass(1500);
      expect(apart(await strip(`${surface.name} ${theme}`), ground), "it has the strip").toBeGreaterThan(2);
      await value(`(${surface.shuts}, true)`);
      await until(`!document.querySelector(${JSON.stringify(surface.shows)})`, `${surface.name} gone`);
      await pass(1500);
      expect(await strip()).toEqual(ground);
    }, 60_000);

    it("fades with a picture, in and out, and never jumps", async () => {
      await open(PICTURE, theme);
      for (const act of [`(${PICTURE.opens}, true)`, `(${PICTURE.shuts}, true)`]) {
        const said = await during<string>(act, "strip()");
        const way = said.map((hex) => rgb(hex)[0]!);
        expect(Math.abs(way.at(-1)! - way[0]!)).toBeGreaterThan(5);
        // Of some 12 levels in the dark theme a step is a twelfth; a jump is all of them.
        expect(leap(way)).toBeLessThan(0.6);
      }
    }, 60_000);

    it("goes by the topmost of two, and back to the one under it", async () => {
      await open(SURFACES.find((s) => s.name === "a sheet from the foot")!, theme);
      await value(`(${press(button("New schedule"))}, true)`);
      await pass(1500);
      const sheet = await strip();
      await value(`(show("presenter"), true)`);
      await pass(1500);
      const presenter = await strip(`two ${theme}`);
      expect(apart(presenter, sheet)).toBeGreaterThan(5);
      await value("(hide(), true)");
      await pass(1500);
      expect(await strip()).toEqual(sheet);
      await value(`(${back}, true)`);
      await pass(1500);
      expect(await strip()).toEqual(ground);
    }, 60_000);
  });

  it.each([
    { width: 375, height: 667 },
    { width: 667, height: 375 },
    { width: 932, height: 430 },
  ])("lays no word of the presenter's head over another, $width by $height", async (size) => {
    await open({ route: "/chats", ready: "true", ...size }, "light");
    await value(`(show("presenter"), true)`);
    await until(`!!document.querySelector(".presenter-acts .btn--ghost")`, "the way to the audience's window");
    await pass(1500);
    const boxes = await value<Array<{ what: string; l: number; t: number; r: number; b: number }>>(`[...document.querySelectorAll(".presenter-head :is(.label, h2, .presenter-time, .pill, button)")].map((e) => { const r = e.getBoundingClientRect(); return { what: e.getAttribute("aria-label") ?? e.textContent, l: r.left, t: r.top, r: r.right, b: r.bottom }; })`);
    expect(boxes.map((b) => b.what)).toEqual(expect.arrayContaining(["End", "Open audience window", expect.stringMatching(/^\d+:\d\d$/)]));
    expect(boxes.filter((b) => b.r - b.l < 10 || b.l < 0 || b.r > size.width).map((b) => b.what), "cut short or past the edge").toEqual([]);
    expect(boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1).map((b) => `${a.what} / ${b.what}`))).toEqual([]);
  }, 60_000);

  it.each(["dark", "light"])("says what a picture that does not load is, in words that show on the black, %s", async (theme) => {
    await open(PICTURE, theme);
    await value(`(${PICTURE.opens}, true)`);
    await until(`document.querySelector(".lightbox-img")?.complete && document.querySelector(".lightbox-img").naturalWidth === 0`, "the picture not loaded");
    const [r = 0, g = 0, b = 0] = (await value<string>(`getComputedStyle(document.querySelector(".lightbox-img")).color`)).match(/\d+/g)!.map(Number);
    expect(Math.min(r, g, b)).toBeGreaterThan(180);
  }, 60_000);
});
