import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, leap } from "./chromepage.js";
import { near, open, page, shoot, still } from "./listwidth.fixture.js";

/**
 * The sidebar's edge, in a real Chrome with a real mouse: dragged, pushed
 * shut to the rail and pulled out, reset, moved by the keys, kept over a
 * reload, and apart from the chats rail's handle beside it. With
 * KOS_SNAPSHOT_DIR set, each state is drawn into it. Skipped without Chrome.
 */

const { raw, value, during, until } = page;

const SIDE = `document.querySelector(".side").getBoundingClientRect().right`;
const RAIL = `document.querySelector(".chats-list").getBoundingClientRect().width`;
const HANDLE = `document.querySelector(".side-handle")`;
const RAIL_HANDLE = `document.querySelector(".chats-gutter--rail")`;
const side = (): Promise<number> => value(SIDE);
const mouse = (type: "mouseMoved" | "mousePressed" | "mouseReleased", x: number, buttons = 1, clickCount = 1): Promise<unknown> =>
  raw("Input.dispatchMouseEvent", { type, x, y: 400, button: type === "mouseMoved" && buttons === 0 ? "none" : "left", buttons, clickCount });
/** The middle of a handle, where its line is. */
const lineOf = (handle: string): Promise<number> => value(`(() => { const r = ${handle}.getBoundingClientRect(); return r.left + (r.width === 9 ? 4.5 : r.width / 2); })()`);
const down = async (handle: string): Promise<number> => {
  const x = await lineOf(handle);
  await mouse("mouseMoved", x, 0);
  await mouse("mousePressed", x);
  return x;
};
const drag = async (to: number, handle = HANDLE): Promise<void> => {
  const x = await down(handle);
  await mouse("mouseMoved", (x + to) / 2);
  await mouse("mouseMoved", to);
  await mouse("mouseReleased", to, 0);
  await still();
  await still();
};
const doubleClick = async (): Promise<void> => {
  const x = await lineOf(HANDLE);
  for (const n of [1, 2]) {
    await mouse("mousePressed", x, 1, n);
    await mouse("mouseReleased", x, 0, n);
  }
  await still();
  await still();
};
const key = (name: string): Promise<boolean> => value(`(${HANDLE}.focus(), ${HANDLE}.dispatchEvent(new KeyboardEvent("keydown", { key: "${name}", bubbles: true, cancelable: true })), true)`);
const railedNow = `document.documentElement.dataset.sidebar === "rail"`;
const railed = (): Promise<boolean> => value(railedNow);
const fresh = async (width: number, route: string, query = ""): Promise<void> => {
  await open(width, route, query);
  await value(`(localStorage.removeItem("kos.sidebar"), localStorage.removeItem("kos.sidebar.w"), localStorage.removeItem("kos.chats.rail"), true)`);
  await open(width, route, query);
};
/** The entries whose words are cut, and the page's own sideways scroll. */
const cut = (): Promise<string[]> =>
  value(`[...document.querySelectorAll(".side-label, .side-brand > span:not(.blob), .side .rail-group-title")].filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth).map((e) => `+"`${e.textContent}: ${e.scrollWidth} in ${e.clientWidth}`"+`)`);
const spill = (): Promise<number> => value(`document.documentElement.scrollWidth - innerWidth`);

describe.skipIf(!CHROME)("The sidebar's edge, in a real Chrome", () => {
  beforeAll(async () => {
    await page.start();
  }, 90_000);
  afterAll(() => page.stop());

  it("follows the pointer with nothing eased, selects no text, and is kept over a reload from its first frame", async () => {
    await fresh(1280, "/overview");
    expect(await side()).toBe(184);
    const x = await down(HANDLE);
    for (const to of [210, 260, 300]) {
      await mouse("mouseMoved", to);
      // The next frame, not one after an ease.
      near(await value(`new Promise((r) => requestAnimationFrame(() => r(${SIDE})))`), 184 + to - x, `the pointer at ${to}`);
    }
    expect(await value(`getSelection().toString()`)).toBe("");
    await mouse("mouseReleased", 300, 0);
    const kept = await side();
    expect(await value(`document.querySelector(".ops").getBoundingClientRect().left`)).toBe(kept);
    await raw("Page.addScriptToEvaluateOnNewDocument", { source: `window.SEEN = []; new MutationObserver(() => { const s = document.querySelector(".side"); if (s) SEEN.push(s.getBoundingClientRect().right); }).observe(document, { subtree: true, childList: true, attributes: true });` });
    await open(1280, "/overview");
    expect([...new Set(await value<number[]>("SEEN"))]).toEqual([kept]);
  }, 60_000);

  it("stops at its narrowest with every entry whole, and at its widest, the page's own frame following", async () => {
    await fresh(1280, "/inbox");
    await drag(130);
    expect(await side()).toBe(180);
    // The longest entry there is: KOS's browser, with its dot.
    await value(`(() => { const row = document.querySelector(".side-search").cloneNode(true); row.classList.add("is-live"); row.querySelector(".side-label").textContent = "KOS's browser"; row.querySelector("kbd").outerHTML = '<span class="side-live"></span>'; document.querySelector(".side-foot").prepend(row); })()`);
    expect(await cut()).toEqual([]);
    await drag(700);
    expect(await side()).toBe(352);
    expect(await spill()).toBeLessThanOrEqual(0);
    near(await value(`document.querySelector(".list-layout .page-bar").getBoundingClientRect().left`), 352 + 24, "the page's bar");
    // Wide enough for the page's margins, which are the window's less the sidebar.
    await open(2000, "/inbox");
    near(await value(`document.querySelector(".list-layout .page-bar").getBoundingClientRect().left`), 352 + (2000 - 352 - 1400) / 2, "the page's bar in its middle");
    // A smaller window holds it back and does not forget it.
    await raw("Emulation.setDeviceMetricsOverride", { width: 900, height: 900, deviceScaleFactor: 1, mobile: false });
    await until(`${SIDE} === 272`, "held to what the page needs");
    // A press that does not move, there, keeps the width it had.
    await down(HANDLE);
    await mouse("mouseReleased", await lineOf(HANDLE), 0);
    // Nor does a key with no room to widen it.
    await key("ArrowRight");
    await value(`(${HANDLE}.blur(), true)`);
    await raw("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await until(`${SIDE} === 352`, "as wide as it was");
  }, 60_000);

  it("folds to the rail pushed past its narrowest, as by its button, and opens dragged back", async () => {
    await fresh(1280, "/overview");
    await drag(260);
    const wide = await side();
    const x = await down(HANDLE);
    // 60 px past the narrowest it folds: not at 130, and by 100.
    await mouse("mouseMoved", x - (wide - 130));
    expect([await railed(), await side()]).toEqual([false, 180]);
    const frames = await during<number>(`${HANDLE}.dispatchEvent(new PointerEvent("pointermove", { clientX: ${x - (wide - 100)}, bubbles: true }))`, SIDE);
    expect(await railed()).toBe(true);
    expect(Math.round(frames.at(-1)!)).toBe(54);
    expect(leap(frames), "the fold is eased").toBeLessThan(0.5);
    await mouse("mouseReleased", x - (wide - 100), 0);
    await still();
    expect(await value(`document.querySelector(".side-collapse").getAttribute("aria-label")`)).toBe("Expand sidebar");
    // The button opens the same fold, at the width it had.
    await value(`(document.querySelector(".side-collapse").click(), true)`);
    await until(`${SIDE} === ${wide}`, "open at the width it had");
    await value(`(document.querySelector(".side-collapse").click(), true)`);
    await until(`Math.round(${SIDE}) === 54`, "folded by the button");
    await open(1280, "/overview");
    expect([await railed(), Math.round(await side())]).toEqual([true, 54]);
    const at = await lineOf(HANDLE);
    await drag(at + 240);
    expect([await railed(), Math.round(await side())]).toEqual([false, 240]);
  }, 60_000);

  it("resets by a double click, open or folded, and moves by the arrow keys", async () => {
    await fresh(1280, "/overview");
    await drag(300);
    await doubleClick();
    expect(await side()).toBe(184);
    await key("ArrowRight");
    await until(`${SIDE} === 200`, "16 px wider");
    await key("ArrowLeft");
    await key("ArrowLeft");
    await until(`${SIDE} === 180`, "at its narrowest");
    await key("ArrowLeft");
    await until(`Math.round(${SIDE}) === 54`, "folded by the key");
    await key("ArrowRight");
    await until(`${SIDE} === 180`, "opened by the key");
    await value(`(document.querySelector(".side-collapse").click(), true)`);
    await until(`Math.round(${SIDE}) === 54`, "folded");
    await doubleClick();
    expect([await railed(), await side()]).toEqual([false, 184]);
  }, 60_000);

  it("moves its own column alone beside the chats rail's handle, the rail open or shut", async () => {
    await fresh(1280, "/chats");
    await drag(260);
    const wide = await side();
    expect(await value(RAIL)).toBe(240);
    await drag((await lineOf(RAIL_HANDLE)) + 40, RAIL_HANDLE);
    expect([await side(), await value(RAIL)]).toEqual([wide, 280]);
    await value(`(document.querySelector(".chats-toggle").click(), true)`);
    await still();
    await still();
    // Every pixel of the seam is one handle's or the other's, and both have some.
    const owners = await value<string[]>(`Array.from({ length: 18 }, (_, i) => { const e = document.elementFromPoint(${wide} - 6 + i, 400); return e.closest(".side-handle") ? "side" : e.closest(".chats-gutter--rail") ? "rail" : "-"; })`);
    expect(owners.filter((o) => o === "side").length, owners.join()).toBeGreaterThanOrEqual(8);
    expect(owners.filter((o) => o === "rail").length, owners.join()).toBeGreaterThanOrEqual(6);
    await drag(220);
    expect([await side() < wide, await value(`document.querySelector(".chats").classList.contains("is-collapsed")`)]).toEqual([true, true]);
    const now = await side();
    const from = await value<number>(`${RAIL_HANDLE}.getBoundingClientRect().left + 4`);
    await mouse("mouseMoved", from, 0);
    await mouse("mousePressed", from);
    await mouse("mouseMoved", from + 200);
    await mouse("mouseReleased", from + 200, 0);
    await still();
    expect([await side(), await value(RAIL)]).toEqual([now, 200]);
  }, 60_000);

  it("follows the text's size until it is dragged", async () => {
    await fresh(1280, "/overview");
    const rems = `${SIDE} / parseFloat(getComputedStyle(document.documentElement).fontSize)`;
    for (const density of ["comfortable", "compact"]) {
      await value(`(document.documentElement.dataset.density = "${density}", true)`);
      await still();
      await still();
      expect(await value(rems), density).toBeCloseTo(11.5, 1);
    }
    // And its reset is to the default at this size.
    await drag(300);
    await doubleClick();
    expect(await value(rems)).toBeCloseTo(11.5, 1);
    expect(await value(`[localStorage.getItem("kos.sidebar.w"), document.documentElement.style.getPropertyValue("--side-wide")]`)).toEqual([null, ""]);
  }, 60_000);

  it("reaches 272 px in every window it is a column in, the page never spilling", async () => {
    for (const width of [861, 900, 1100, 1140])
      for (const route of ["/chats", "/inbox", "/overview"]) {
        await fresh(width, route);
        await drag(272.5);
        expect(await side(), `${route} at ${width}`).toBeGreaterThanOrEqual(272);
        expect(await spill(), `${route} at ${width}`).toBeLessThanOrEqual(0);
      }
  }, 90_000);

  it("puts a list's pane over the list once the page has no room for both, as the drag ends", async () => {
    const MODE = `document.querySelector(".list-pane--beside") ? "beside" : document.querySelector(".list-pane--sheet") ? "over" : "shut"`;
    const openRow = async (): Promise<void> => {
      await value(`(document.querySelectorAll(".list-col [data-row-main]")[2].click(), true)`);
      await still();
    };
    await fresh(1140, "/inbox", "&theme=light");
    await openRow();
    expect(await value(MODE)).toBe("beside");
    await shoot("pane-1140-light-default");
    const x = await down(HANDLE);
    await mouse("mouseMoved", x + 20);
    await mouse("mouseMoved", x + 80);
    // Under the pointer it stands; let go, it goes over.
    expect(await value(MODE)).toBe("beside");
    await mouse("mouseReleased", x + 80, 0);
    await until(`(${MODE}) === "over"`, "the pane over the list");
    await still();
    await still();
    await shoot("pane-1140-light-widened");
    // 224 px is the most that leaves the page 916.
    await value(`(localStorage.setItem("kos.sidebar.w", "224"), true)`);
    await open(1140, "/inbox");
    await openRow();
    expect(await value(MODE)).toBe("beside");
    await value(`(localStorage.setItem("kos.sidebar.w", "225"), true)`);
    await open(1140, "/inbox");
    await openRow();
    expect(await value(MODE)).toBe("over");
  }, 60_000);

  it("keeps the handle under the keys until they are done, and only then moves the pane", async () => {
    const MODE = `document.querySelector(".list-pane--beside") ? "beside" : document.querySelector(".list-pane--sheet") ? "over" : "shut"`;
    await fresh(1140, "/inbox");
    await value(`(document.querySelectorAll(".list-col [data-row-main]")[2].click(), true)`);
    await still();
    await value(`(${HANDLE}.focus(), true)`);
    // 184 to 248: past the 224 the pane has room beside.
    for (let i = 0; i < 4; i++) await raw("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    await until(`${SIDE} === 248`, "four steps wider");
    expect(await value(`[${MODE}, document.activeElement === ${HANDLE}]`)).toEqual(["beside", true]);
    await until(`(${MODE}) === "over"`, "the pane over the list");
    expect(await value(`localStorage.getItem("kos.sidebar.w")`)).toBe("248");
  }, 60_000);

  it("undoes a drag taken away, a fold with it", async () => {
    await fresh(1280, "/overview");
    await drag(300);
    const wide = await side();
    const x = await down(HANDLE);
    await mouse("mouseMoved", x - 100);
    await mouse("mouseMoved", 40);
    await until(railedNow, "folded under the pointer");
    await value(`(${HANDLE}.releasePointerCapture([...Array(20).keys()].find((id) => ${HANDLE}.hasPointerCapture(id))), true)`);
    await mouse("mouseMoved", 41);
    await until(`${SIDE} === ${wide}`, "as it was");
    await mouse("mouseReleased", 41, 0);
    expect([await railed(), await side(), await value(`localStorage.getItem("kos.sidebar.w")`)]).toEqual([false, wide, String(wide)]);
  }, 60_000);

  it("is not there where the sidebar is a drawer", async () => {
    await fresh(1280, "/overview");
    await drag(300);
    await open(860, "/overview");
    expect(await value(`getComputedStyle(${HANDLE}).display`)).toBe("none");
    expect(await value(`document.querySelector(".ops").getBoundingClientRect().left`)).toBe(0);
  }, 60_000);

  it.runIf(process.env["KOS_SNAPSHOT_DIR"])("is drawn in each state", async () => {
    for (const theme of ["light", "dark"])
      for (const [name, route] of [["home", "/overview"], ["chats", "/chats"]] as const)
        for (const width of theme === "light" ? [1280, 900] : [1280]) {
          const shot = (state: string): Promise<void> => shoot(`${name}-${width}-${theme}-${state}`);
          await fresh(width, route, `&theme=${theme}`);
          await shot("default");
          await mouse("mouseMoved", await lineOf(HANDLE), 0);
          await still();
          await still();
          await shot("hovered");
          await drag(140);
          await mouse("mouseMoved", 700, 0);
          await still();
          await shot("narrowest");
          await drag(700);
          await mouse("mouseMoved", 700, 0);
          await still();
          await shot("widest");
          await drag(20);
          await mouse("mouseMoved", 700, 0);
          await still();
          await shot("folded");
        }
  }, 120_000);
});
