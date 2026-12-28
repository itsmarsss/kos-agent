import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, pause } from "./chromepage.js";
import { go, page, startPhone } from "./phone.fixture.js";

/**
 * Where a toast lies on a phone, in a real Chrome on the dashboard's own
 * pages (phone.fixture.ts): on every page 8 px under what heads it, its bar
 * and the row of controls under that, on none of them; over a sheet, on the
 * strip of page above it, and back under the head as the sheet goes; its
 * Undo a finger's 44, and gone by a swipe. With KOS_SNAPSHOT_DIR set, drawn
 * there in both themes. Skipped without Chrome.
 */

const { raw, value, pass, until } = page;
const HEADS = ".phonebar, .page-bar, .chat-head, .page-tabs, .list-filter-bar, .list-bulk";
const CHAT = "/chats/primary%3Aowner";
const CONFIGURE = `(async () => { document.querySelector(".chat-head .hold-more")?.click(); await window.__pass(300); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.includes("Configure"))?.click(); })()`;

interface Lies {
  top: number;
  /** The foot of the lowest row it stands under. */
  heads: number;
  /** What heads the page or is pressed there, that a finger cannot reach for the toast. */
  covered: string[];
}
const LIES = `(() => {
  const stack = document.querySelector(".kos-toasts"), box = stack.querySelector(".kos-toast").getBoundingClientRect();
  const rows = [...document.querySelectorAll(${JSON.stringify(HEADS)})].filter((e) => getComputedStyle(e).visibility !== "hidden" && e.getBoundingClientRect().height && e.getBoundingClientRect().top < box.bottom);
  const covered = rows.flatMap((row) => [...row.querySelectorAll("button, a[href], input")]).filter((e) => {
    const r = e.getBoundingClientRect(), y = r.top + r.height / 2;
    return r.width && y > 0 && stack.contains(document.elementFromPoint(Math.min(innerWidth - 1, r.left + r.width / 2), y));
  }).map((e) => e.getAttribute("aria-label") || e.textContent);
  return { top: Math.round(box.top), heads: Math.round(Math.max(...rows.map((e) => e.getBoundingClientRect().bottom))), covered };
})()`;

/** Files, with one of them chosen: its Move and Trash stand under the head. */
const CHOSEN = `(async () => { document.querySelector('.page-bar [aria-label="More"]')?.click(); await window.__pass(300); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.includes("Select"))?.click(); await window.__pass(300); const row = document.querySelector(".finder [data-row-id] [data-row-main]"); for (const type of ["pointerdown", "pointerup"]) row.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "touch" })); row.click(); await window.__pass(300); })()`;

/** Opens a page, does `press` on it and raises a toast with an Undo. */
async function raise(route: string, press?: string): Promise<void> {
  await go(route);
  await until(`!!document.querySelector("#root > *") && !!window.toast && !!document.querySelector(${JSON.stringify(HEADS)})`);
  await pass(900);
  if (press) await value(press);
  await pass(600);
  await value(`(window.undone = 0, window.toast.success("Archived the Lisbon trip", { duration: null, action: { label: "Undo", run: () => window.undone++ } }), true)`);
  await pass(600);
}
async function tap(x: number, y: number): Promise<void> {
  await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await raw("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
async function shoot(name: string): Promise<void> {
  const dir = process.env["KOS_SNAPSHOT_DIR"];
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  for (const theme of ["dark", "light"]) {
    await value(`(document.documentElement.dataset.theme = "${theme}", true)`);
    await pass(300);
    writeFileSync(join(dir, `${name}-${theme}.png`), Buffer.from(((await raw("Page.captureScreenshot", { format: "png" })) as { data: string }).data, "base64"));
  }
}

describe.skipIf(!CHROME)("a toast on a phone, in a real Chrome", () => {
  beforeAll(startPhone, 60_000);
  afterAll(() => page.stop());

  for (const width of [375, 390])
    it(`lies 8 under what heads every page and on none of it, at ${width}`, async () => {
      await raw("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 2, mobile: true });
      for (const route of [CHAT, "/chats", "/projects", "/project/bakery", "/settings", "/files", "/files/projects%2Fbakery", "/memory", "/runs", "/inbox", "/artifacts", "/blobs", "/blobs/recap", "/home", "/calendar", "/usage", "/secrets"]) {
        await raise(route);
        const lies = await value<Lies>(LIES);
        expect(lies, route).toEqual({ top: lies.heads + 8, heads: lies.heads, covered: [] });
        if ([CHAT, "/inbox", "/projects"].includes(route)) await shoot(`${route.split("/")[1]}-${width}`);
      }
    }, 120_000);

  it("covers no verb of what is chosen", async () => {
    await raise("/files/.", CHOSEN);
    expect(await value(`!!document.querySelector(".list-bulk")`)).toBe(true);
    const lies = await value<Lies>(LIES);
    expect(lies).toEqual({ top: lies.heads + 8, heads: lies.heads, covered: [] });
    await shoot("chosen-390");
  });

  it("follows a head that grows, as large text makes it", async () => {
    await raise("/projects");
    await value(`(document.querySelector(".page-bar").style.height = "90px", true)`);
    await pass(100);
    expect((await value<Lies>(LIES)).top).toBe(98);
  });

  it("lies over a sheet on the strip of page above it, and as the sheet goes the name is a finger's again", async () => {
    await raise(CHAT, CONFIGURE);
    const over = await value<{ foot: number; sheet: number }>(`({ foot: document.querySelector(".kos-toast").getBoundingClientRect().bottom, sheet: document.querySelector(".drawer.kos-sheet").getBoundingClientRect().top })`);
    expect(over.foot).toBeLessThanOrEqual(over.sheet);
    await shoot("sheet-390");
    await value(`(document.querySelector(".drawer .sheet-head button").click(), true)`);
    await until(`!!document.querySelector(".drawer-backdrop[data-leaving]")`);
    const { top, covered } = await value<Lies>(LIES);
    expect([top, covered]).toEqual([64, []]);
    expect(await value(`document.elementFromPoint(150, 28).className`)).toBe("chat-head-open");
  });

  it("gives Undo and its close a finger's 44, and Undo works", async () => {
    await raise(CHAT);
    const at = await value<{ x: number; y: number; reach: boolean[] }>(`(() => {
      const undo = document.querySelector(".kos-toast-act"), close = document.querySelector(".kos-toast-close");
      const mid = (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
      const u = mid(undo), c = mid(close);
      const on = (e, x, y) => e.contains(document.elementFromPoint(x, y));
      return { ...u, reach: [on(undo, u.x, u.y - 21), on(undo, u.x, u.y + 21), on(undo, u.x - 21, u.y), on(close, c.x, c.y - 21), on(close, c.x, c.y + 21)] };
    })()`);
    expect(at.reach).toEqual([true, true, true, true, true]);
    await tap(at.x, at.y);
    await until("window.undone === 1");
    await pass(600);
    expect(await value(`document.querySelectorAll(".kos-toast").length`)).toBe(0);
  });

  it("goes by a swipe, and a tap on its words is no press on what is under it", async () => {
    await raise("/projects");
    await tap(120, 80);
    await pass(300);
    expect(await value("location.hash")).toBe("#/projects");
    const touch = (type: string, x?: number): Promise<unknown> => raw("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y: 80 }] });
    await touch("touchStart", 100);
    for (let x = 120; x <= 280; x += 20) {
      await touch("touchMove", x);
      await pause(16);
      await pass(16);
    }
    await touch("touchEnd");
    await pass(800);
    expect(await value(`document.querySelectorAll(".kos-toast").length`)).toBe(0);
  });
});
