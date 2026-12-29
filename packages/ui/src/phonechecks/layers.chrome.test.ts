import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME } from "../chromepage.js";
import { needsChrome } from "./harness.js";
import { overPage, press } from "./overpage.js";

/**
 * What opened last lies on top, whatever it was opened from (kit layers.ts),
 * on a phone and at a desk: asked of what a finger in the middle of it meets.
 */

const page = overPage("kos-layers-chrome-");
const { raw, value, pass, during, until } = page;

const PANEL = `document.querySelector(".chats-panel-toggle")`;
const IN_PANEL = (words: string): string => `[...document.querySelectorAll(".project-panel button")].find((b) => b.offsetWidth > 0 && b.textContent.trim() === ${JSON.stringify(words)})`;

interface Step {
  opens: string;
  box: string;
}
interface Case {
  name: string;
  route: string;
  /** At a desk the panel stands beside the chat, with nothing to open. */
  deskFrom?: number;
  steps: Step[];
}
const PALETTE: Step = { opens: `({ click: () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true })) })`, box: ".pal" };
const QUICK_ASK: Step = { opens: `({ click: () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, shiftKey: true })) })`, box: ".quickask" };
const CASES: Case[] = [
  { name: "a blob's editor over its panel, and search over that", route: "/blobs/recap", deskFrom: 1, steps: [{ opens: PANEL, box: ".project-panel" }, { opens: IN_PANEL("Edit"), box: ".drawer" }, PALETTE] },
  { name: "a schedule's editor over a project's panel", route: "/project/bakery/project%3Abakery", deskFrom: 1, steps: [{ opens: PANEL, box: ".project-panel" }, { opens: IN_PANEL("New"), box: ".drawer" }] },
  { name: "a menu over a project's panel", route: "/project/bakery/project%3Abakery", deskFrom: 1, steps: [{ opens: PANEL, box: ".project-panel" }, { opens: `document.querySelector('.project-panel button[aria-label="More"]')`, box: ".kos-menu" }] },
  { name: "a picture over Quick ask", route: "/chats/primary%3Aowner", steps: [QUICK_ASK, { opens: `document.querySelector(".step-picture")`, box: ".lightbox" }] },
  { name: "a chat's tokens over Quick ask", route: "/chats/primary%3Aowner", steps: [QUICK_ASK, { opens: `document.querySelector(".chat-tokens")`, box: ".kos-menu" }] },
  { name: "a dialog over a drawer from a menu", route: "/project/bakery", steps: [{ opens: `document.querySelector(".page-bar-more")`, box: ".kos-menu" }, { opens: `[...document.querySelectorAll(".kos-menu [role=menuitem]")].find((i) => i.textContent.trim() === "Edit")`, box: ".drawer" }, { opens: `(() => { const f = document.querySelector(".drawer input"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(f, "Another"); f.dispatchEvent(new Event("input", { bubbles: true })); return document.querySelector('.drawer button[aria-label^="Close"]'); })()`, box: ".modal" }] },
];

needsChrome();
describe.skipIf(!CHROME)("what lies over the page, in a real Chrome", () => {
  beforeAll(() => page.start(), 90_000);
  afterAll(() => page.stop());

  const open = async (route: string, width: number): Promise<void> => {
    const phone = width < 641;
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: phone });
    await raw("Emulation.setTouchEmulationEnabled", phone ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
    await raw("Emulation.setEmulatedMedia", { features: phone ? [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] : [] });
    await raw("Page.navigate", { url: `${page.base()}/?theme=light&n=${Math.random()}#${route}` });
    await until(`!!window.show && !!document.querySelector("main")`, "the page");
    await pass(1500);
  };

  describe.each([390, 1280])("%i wide", (width) => {
    it.each(CASES)("$name", async ({ route, deskFrom = 0, steps }) => {
      await open(route, width);
      for (const step of steps.slice(width > 640 ? deskFrom : 0)) {
        await until(`!!(${/^\(/.test(step.opens) ? "true" : step.opens})`, `what opens ${step.box}`);
        await value(`(${press(step.opens)}, true)`);
        await until(`!!document.querySelector(${JSON.stringify(step.box)})`, step.box);
        await pass(1500);
        const met = await value<string>(`(() => { const r = document.querySelector(${JSON.stringify(step.box)}).getBoundingClientRect(); const at = document.elementFromPoint((Math.max(r.left, 0) + Math.min(r.right, innerWidth)) / 2, (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2); return at?.closest(${JSON.stringify(step.box)}) ? "it" : (at?.closest("[class]")?.className ?? "nothing"); })()`);
        expect(met, step.box).toBe("it");
      }
    }, 60_000);

    it("leaves a deck its keys while it is presented", async () => {
      await open("/chats", width);
      await value(`(show("presenter"), true)`);
      await until(`!!document.querySelector(".presenter")`, "the presenter");
      await pass(1500);
      const key = (init: string): Promise<unknown> => value(`((document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ${init} })), true)`);
      await key(`key: "k", metaKey: true`);
      await pass(500);
      await key(`key: "?", shiftKey: true`);
      await pass(500);
      expect(await value(`document.querySelectorAll(".pal, .modal").length`)).toBe(0);
      await key(`key: "ArrowRight"`);
      await pass(500);
      expect(await value(`document.querySelector(".presenter-count").textContent`)).toMatch(/^Slide 2 of/);
    }, 60_000);
  });

  it("keeps a phone's menu in its place until it has slid out", async () => {
    await open("/chats", 390);
    await value(`(${press('document.querySelector(".phonebar-menu")')}, true)`);
    await pass(1500);
    const seen = await during<{ left: number; over: string }>(press('document.querySelector(".side-backdrop")'), `(() => { const side = document.querySelector(".side"); return { left: side.getBoundingClientRect().left, over: side.style.getPropertyValue("--over") }; })()`);
    const sliding = seen.filter((s) => s.left < 0 && s.left > -250);
    expect(sliding.length).toBeGreaterThan(2);
    expect(sliding.filter((s) => s.over === "")).toEqual([]);
    await pass(1000);
    expect(await value(`document.querySelector(".side").style.getPropertyValue("--over")`)).toBe("");
  }, 60_000);
});
