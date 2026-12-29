import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COLOURS, LIGHT_COLOURS } from "@kos/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, chromePage, leap } from "../chromepage.js";
import { needsChrome } from "./harness.js";

/**
 * The strip at the window's top is what covers it (docs/design.md, The top
 * strip; kit topstrip.ts), in a real Chrome with a status bar's inset: for
 * each surface that reaches the top, what is drawn there and `theme-color`
 * are one colour, open and shut, in both themes. TOP_STRIP_SHOTS names a folder for a picture of each.
 */

const SAFE_TOP = 59;
const SHOTS = process.env.TOP_STRIP_SHOTS;

/** The dashboard as main.tsx draws it, and what no page of the made-up host opens, shown over it by name. */
const ENTRY = `
import { createElement as h, Fragment, useRef } from "react";
import { createRoot } from "react-dom/client";
import { AnimatePresence, LazyMotion, domMax } from "motion/react";
import { startTopStrip } from "@kos/kit";
import { App } from "./App.js";
import { AudienceWindow } from "./AudienceWindow.js";
import { DeckPresenter } from "./DeckPresenter.js";
import { startHistory } from "./navhistory.js";
import { applyTheme } from "./theme.js";
import { RecallPanel } from "./TurnRecall.js";
import kitCss from "@kos/kit/kit.css";
import barsCss from "@kos/kit/scrollbars.css";
import appCss from "./styles.css";
import touchCss from "./touch.css";
const style = document.createElement("style");
style.textContent = kitCss + barsCss + appCss + touchCss;
document.head.append(style);
const theme = new URLSearchParams(location.search).get("theme");
localStorage.setItem("kos.theme", theme);
const answers = window.ANSWERS;
Object.assign(answers["/api/status"], { theme, drawn: theme });
// What waits to be asked has a picture, in the chat and in the inbox.
const asks = answers["/api/inbox"].approvals;
for (const ask of asks) ask.picture = true;
answers["/api/approvals"] = asks;
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const key = url.pathname + url.search;
  const body = url.pathname === "/api/settings/theme" ? { theme } : key in answers ? answers[key] : byPath[url.pathname];
  return new Response(JSON.stringify(body ?? { error: "not found" }), { status: body ? 200 : 404, headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
applyTheme(theme);
startTopStrip();
startHistory();
const drawn = (el) => h(LazyMotion, { features: domMax, strict: true }, el);
createRoot(document.getElementById("root")).render(drawn(h(App)));

const deck = { id: "pitch", title: "Garden pitch", kind: "deck", html: "<main data-deck><section><h1>Garden</h1></section></main>" };
const record = { id: "pitch", projectSlug: null, title: "Garden pitch", path: "", updatedAt: 1, kind: "html", artifactKind: "deck" };
function Recall() {
  const anchor = useRef(null);
  return h(Fragment, null, h("i", { ref: anchor }), h(RecallPanel, { recalled: { at: 1, projectSlug: null, facts: [{ id: 1, key: "timezone", value: "UTC", scope: "global", pinned: false, trust: "owner" }], events: [] }, counts: "1 claim", anchor, onClose: hide, onLeave: hide }));
}
const over = {
  presenter: (on) => on && h(DeckPresenter, { record, page: deck, start: 0, count: 1, session: "0123456789abcdef01234567", audience: null, onEnd: hide }),
  audience: (on) => on && h(AudienceWindow, { id: "pitch", session: "0123456789abcdef01234567" }),
  recall: (on) => h(AnimatePresence, null, on && h(Recall, { key: "recall" })),
};
const box = document.createElement("div");
document.body.append(box);
const above = createRoot(box);
let shownNow = "presenter";
window.show = (name) => above.render(drawn(over[(shownNow = name)](true)));
const hide = (window.hide = () => above.render(drawn(over[shownNow](false))));

window.strip = () => document.querySelector('meta[name="theme-color"]').content;
/** The colours of a screenshot at the window's middle, down its top strip. */
window.pixels = async (png, ys) => {
  const image = await createImageBitmap(await (await window.realFetch("data:image/png;base64," + png)).blob());
  const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d");
  canvas.drawImage(image, 0, 0);
  return ys.map((y) => [...canvas.getImageData(Math.floor(image.width / 2), y, 1, 1).data].slice(0, 3));
};
`;

const here = import.meta.dirname;
const read = (path: string): object => JSON.parse(readFileSync(join(here, path), "utf8")) as object;
const answers = JSON.stringify({ ...read("../phonetaps.fixture.json"), ...read("answers.json") });
const page = chromePage({
  prefix: "kos-topstrip-chrome-",
  entry: ENTRY,
  head: () => `<meta name="theme-color" content="#0c0e12"><script>window.realFetch = window.fetch.bind(window); window.ANSWERS = ${answers};</script>`,
  time: { at: "2026-12-16T12:00:00Z" },
  args: ["--window-size=900,900", "--hide-scrollbars"],
});
const { raw, value, pass, during, until } = page;

const button = (words: string): string => `[...document.querySelectorAll("button, [role=button]")].find((b) => b.offsetWidth > 0 && (b.getAttribute("aria-label") ?? b.textContent).trim() === ${JSON.stringify(words)})`;
const press = (el: string): string => `${el}.click()`;
const back = "history.back()";
const CLOSE = `[...document.querySelectorAll('button[aria-label^="Close"]')].at(-1)`;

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
const README = `[...document.querySelectorAll("main [data-row-id]")].find((r) => r.textContent.includes("README"))`;
const PICTURE: Surface = { name: "a picture in a chat", shows: ".lightbox", route: "/chats/primary%3Aowner", ready: `document.querySelector(".step-picture")`, opens: press(`document.querySelector(".step-picture")`), shuts: press(CLOSE) };
const SURFACES: Surface[] = [
  // Where KOS has each of these, inside what scrolls and what is pushed, never drawn at the body for the test: a layer of its own there held a picture under the page's strip.
  PICTURE,
  { name: "a picture in the inbox", shows: ".lightbox", route: "/inbox", ready: `document.querySelector("main .list-row-main")`, by: [`document.querySelector("main .list-row-main")`], opens: press(`document.querySelector(".step-picture")`), shuts: press(CLOSE) },
  { name: "a menu's sheet", shows: ".kos-menu-dim", route: "/schedule", ready: `document.querySelector(".page-bar-more")`, opens: press(`document.querySelector(".page-bar-more")`), shuts: press(`document.querySelector(".kos-menu-dim")`) },
  { name: "the chats' sheet", shows: ".chats-backdrop", route: "/chats/primary%3Aowner", ready: CHATS, opens: press(CHATS), shuts: press(`document.querySelector(".chats-backdrop")`) },
  { name: "Quick Look", shows: ".preview", route: "/files", ready: README, by: [`${README}.querySelector(".list-row-more")`], opens: press(`[...document.querySelectorAll(".kos-menu [role=menuitem]")].find((i) => i.textContent.startsWith("Quick Look"))`), shuts: press(`document.querySelector(".preview-close")`) },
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
    expect(boxes.filter((b) => b.r - b.l < 20 || b.l < 0 || b.r > size.width).map((b) => b.what), "cut short or past the edge").toEqual([]);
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
