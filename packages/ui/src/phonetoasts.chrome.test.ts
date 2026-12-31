import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, pause } from "./chromepage.js";
import { go, page, PAGES, startPhone } from "./phone.fixture.js";

/**
 * Where a toast lies on a phone, in a real Chrome on the dashboard's own
 * pages (phone.fixture.ts): on every page 8 px under what heads it, its bar
 * and the row of controls under that, on none of them; over a sheet, on the
 * strip of page above it, and back under the head as the sheet goes; its
 * Undo a finger's 44, and gone by a swipe. With KOS_SNAPSHOT_DIR set, drawn
 * there in both themes. Skipped without Chrome.
 */

const { raw, value, pass, until } = page;
const CHAT = "/chats/primary%3Aowner";
const CONFIGURE = `(async () => { document.querySelector(".chat-head .hold-more")?.click(); await window.__pass(300); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.includes("Configure"))?.click(); })()`;

/** Where a page's own content begins: its first row, card, message, section or heading. */
const CONTENT = "[data-row-id], [data-row-main], .list-rows, article, section, h2, .group-head, .turn, .settings-card, .chats-streams, .cal-allday";

interface Lies {
  top: number;
  /** The foot of what heads the page. */
  heads: number;
  /** What is pressed or typed in above the page's content, or in what heads it, that a finger cannot reach for the toast. */
  covered: string[];
}
const LIES = `(() => {
  const stack = document.querySelector(".kos-toasts"), box = stack.querySelector(".kos-toast").getBoundingClientRect();
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.right > 0 && r.left < innerWidth && getComputedStyle(e).visibility !== "hidden"; };
  const content = [...document.querySelectorAll(${JSON.stringify(CONTENT)})].filter((e) => seen(e) && e.checkVisibility() && !e.closest(".kos-toasts, [data-heads]") && !e.querySelector("[data-heads]"));
  const covered = [...document.querySelectorAll("button, a[href], input, select, textarea, [role=button], [role=tab], [role=switch]")].filter((e) => {
    if (stack.contains(e) || !seen(e) || content.some((c) => c.contains(e) || c.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
    // What is over it with no toast there.
    const r = e.getBoundingClientRect(), x = Math.min(innerWidth - 1, r.left + r.width / 2), y = r.top + r.height / 2;
    if (y < 0 || !stack.contains(document.elementFromPoint(x, y))) return false;
    stack.style.visibility = "hidden";
    const under = document.elementFromPoint(x, y);
    stack.style.visibility = "";
    return e.contains(under) || under?.contains(e);
  }).map((e) => e.getAttribute("aria-label") || e.textContent || e.tagName);
  const heads = [...document.querySelectorAll("[data-heads]")].filter((e) => seen(e) && e.getBoundingClientRect().top < box.top).map((e) => e.getBoundingClientRect().bottom);
  return { top: Math.round(box.top), heads: Math.round(Math.max(...heads)), covered };
})()`;

/** Files, with one of them chosen: its Move and Trash stand under the head. */
const CHOSEN = `(async () => { document.querySelector('.page-bar [aria-label="More"]')?.click(); await window.__pass(300); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.includes("Select"))?.click(); await window.__pass(300); const row = document.querySelector(".finder [data-row-id] [data-row-main]"); for (const type of ["pointerdown", "pointerup"]) row.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "touch" })); row.click(); await window.__pass(300); })()`;

/** Opens a page, does `press` on it and raises a toast with an Undo. */
async function raise(route: string, press?: string): Promise<void> {
  await go(route);
  await until(`!!document.querySelector("#root > *") && !!window.toast && !!document.querySelector("[data-heads]")`);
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
      for (const route of PAGES) {
        await raise(route);
        const lies = await value<Lies>(LIES);
        expect.soft(lies, route).toEqual({ top: lies.heads + 8, heads: lies.heads, covered: [] });
        if ([CHAT, "/inbox", "/projects", "/artifacts"].includes(route)) await shoot(`${route.split("/")[1]}-${width}`);
      }
    }, 120_000);

  it("covers no verb of what is chosen", async () => {
    await raise("/files/.", CHOSEN);
    expect(await value(`!!document.querySelector(".list-bulk")`)).toBe(true);
    const lies = await value<Lies>(LIES);
    expect(lies).toEqual({ top: lies.heads + 8, heads: lies.heads, covered: [] });
    await shoot("chosen-390");
  });

  it("covers no control of either trash", async () => {
    for (const [route, press, bar] of [["/files", `[...document.querySelectorAll(".finder a, .finder button")].find((e) => e.textContent.includes("Trash"))?.click()`, ".finder-trash-bar"], ["/artifacts", `(async () => { document.querySelector('.page-bar [aria-label="More"]').click(); await window.__pass(300); [...document.querySelectorAll(".kos-menu-row")].find((e) => /^Trash/.test(e.textContent)).click(); await window.__pass(300); })()`, ".artifacts.is-trash"]] as const) {
      await raise(route, press);
      expect.soft(await value(`!!document.querySelector("${bar}")?.checkVisibility()`), `${route}, in its trash`).toBe(true);
      const lies = await value<Lies>(LIES);
      expect.soft(lies, `${route}, its trash`).toEqual({ top: lies.heads + 8, heads: lies.heads, covered: [] });
    }
  });

  it("stays under the head as a row from further down goes by it", async () => {
    await raise("/projects");
    const by = await value(`(() => {
      const page = document.querySelector(".page-bar").parentElement;
      page.insertAdjacentHTML("beforeend", '<div style="height: 3000px"><div data-heads style="height: 40px">A filter of its own</div></div>');
      const row = page.lastElementChild.firstElementChild;
      scrollTo(0, row.getBoundingClientRect().top - 60);
      return Math.round(row.getBoundingClientRect().top) === 60;
    })()`);
    expect(by).toBe(true);
    await pass(100);
    expect(await value(`Math.round(document.querySelector(".kos-toast").getBoundingClientRect().top)`)).toBe(56);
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
    await value(`(document.querySelector(".drawer .sheet-head [aria-label=Close]").click(), true)`);
    await until(`!!document.querySelector("[data-leaving] > .drawer-backdrop")`);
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
