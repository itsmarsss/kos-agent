import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, leap } from "./chromepage.js";
import { type Box, GUTTER, ROOM, SHOTS, boxes, nameOf, near, open, page, press, rowTop, shoot, still } from "./listwidth.fixture.js";

/**
 * How wide a list page is, in a real Chrome: the dashboard as main.tsx draws
 * it, over phonetaps' made-up answers with many rows laid over them. On every
 * page on the kit's ListLayout the bar, the filter row and the list share
 * both edges with no pane open; with one, the pane takes the right edge and
 * the list gives way, the row pressed where it was; a very wide window keeps
 * the page at one width in its middle. The projects' cards fill that width
 * with their feet in line, none cut by the bar. With KOS_SNAPSHOT_DIR set,
 * each page is drawn into it, its pane shut and open. Skipped without Chrome.
 */


const { raw, value, pass, during, until } = page;

/** Every page on the ListLayout: its name, its address, and how a row of it is opened (`n` from the top); Usage opens its rates, and a schedule a drawer. */
const row = (n: number): string => `document.querySelectorAll(".list-col [data-row-main]")[${n}]`;
const PAGES: { name: string; route: string; opens?: (n: number) => string }[] = [
  { name: "inbox", route: "/inbox", opens: row },
  { name: "decided", route: "/inbox/decided", opens: row },
  { name: "runs", route: "/runs", opens: row },
  { name: "schedule", route: "/schedule" },
  { name: "memory", route: "/memory", opens: row },
  { name: "notes", route: "/memory?tab=pages", opens: row },
  { name: "log", route: "/memory?tab=log", opens: row },
  { name: "blobs", route: "/blobs", opens: row },
  { name: "secrets", route: "/secrets", opens: row },
  { name: "usage", route: "/usage", opens: () => `[...document.querySelectorAll(".page-bar button")].find((b) => b.textContent === "Rates")` },
  { name: "projects", route: "/projects", opens: (n) => `document.querySelectorAll(".project-card-details")[${n}]` },
];

describe.skipIf(!CHROME)("How wide a list page is, in a real Chrome", () => {
  beforeAll(async () => {
    await page.start();
  }, 90_000);
  afterAll(() => page.stop());

  for (const width of [1280, 1512, 1920])
    it(`keeps the bar, the filter row, the list and its pane on the same two edges on every list page at ${width}`, async () => {
      for (const p of PAGES) {
        await open(width, p.route);
        const shut = await boxes();
        const side = Math.max(GUTTER, (shut.room.right - shut.room.left - ROOM) / 2);
        const [left, right] = [shut.room.left + side, shut.room.right - side];
        for (const [name, box] of [["bar", shut.bar], ["filter", shut.filter], ["list", shut.list]] as const) {
          if (!box) continue;
          near(box.left, left, `${p.name}'s ${name}, left`);
          near(box.right, right, `${p.name}'s ${name}, right`);
        }
        // The first row whole, 12 px clear of what is over it.
        expect(shut.list.top - (shut.filter ?? shut.bar).bottom, `${p.name}'s first row`).toBeGreaterThanOrEqual(p.name === "inbox" ? 0 : 12);
        expect(shut.scroll, `${p.name} scrolls sideways`).toBeLessThanOrEqual(0);
        if (!p.opens) continue;
        const id = await nameOf(p.opens(2));
        const before = id && (await rowTop(id));
        await press(p.opens(2));
        await still();
        const wide = await boxes();
        near(wide.bar.right, right, `${p.name}'s bar with a pane, right`);
        near(wide.list.left, left, `${p.name}'s list with a pane, left`);
        near(wide.pane!.right, right, `${p.name}'s pane, right`);
        near(wide.list.right, wide.pane!.left - 20, `${p.name}'s list beside its pane`);
        expect(wide.scroll, `${p.name} scrolls sideways with a pane`).toBeLessThanOrEqual(0);
        // A card whose column goes takes the next line, which a page at its top cannot scroll back up: it is still in view.
        const now = before === "" ? null : await rowTop(id);
        if (p.name === "projects") expect(now! > 48 && now! < 900, "the pressed card in view").toBe(true);
        else if (now !== null) near(now, before as number, `${p.name}'s pressed row`);
        // At the page's end too the pane is whole: under the bar, over the window's foot.
        const room = await value<number>(`scrollY`);
        await value(`(scrollTo(0, 99999), true)`);
        await pass(80);
        const end = await boxes();
        expect(Math.round(end.pane!.top), `${p.name}'s pane at the page's end`).toBeGreaterThanOrEqual(end.bar.bottom + 8);
        near(end.pane!.bottom, 888, `${p.name}'s pane's foot at the page's end`);
        await value(`(scrollTo(0, ${room}), true)`);
        await pass(80);
        await press(`document.querySelector(".list-pane--beside .pane-head-close")`);
        await until(`!document.querySelector(".list-pane")`, `${p.name}'s pane shut`);
        await still();
        near((await boxes()).list.right, right, `${p.name}'s list again, right`);
        if (before !== "") near(await rowTop(id), before, `${p.name}'s row again`);
      }
    }, 120_000);

  it("gives way in one move, the pressed row still under the pointer far down the page, and swaps panes without one", async () => {
    for (const p of PAGES.filter((each) => ["runs", "log", "projects"].includes(each.name))) {
      await open(1512, p.route, "", 420);
      await value(`(scrollTo(0, 220), true)`);
      await still();
      // Of the cards, one that goes down a line as a column goes: only a scroll holds it.
      const at = p.name === "projects" ? 9 : 6;
      const id = await nameOf(p.opens!(at));
      const from = await rowTop(id);
      const read = `[document.querySelector(".list-col").getBoundingClientRect().width, document.querySelector('.list-col [data-row-id=${JSON.stringify(id)}]').getBoundingClientRect().top]`;
      const frames = await during<[number, number]>(`${p.opens!(at)}.click()`, read);
      const widths = frames.map(([w]) => Math.round(w));
      expect(leap(widths), `${p.name}'s list's longest step: ${widths.join()}`).toBeLessThan(0.25);
      expect([...widths].sort((a, b) => b - a), `${p.name}'s list only narrows`).toEqual(widths);
      for (const [, top] of frames) expect(Math.abs(top - from), `${p.name}'s row moved to ${top} from ${from}`).toBeLessThanOrEqual(1.5);
      const other = await during<[number, number]>(`${p.opens!(at + 1)}.click()`, read);
      expect(new Set(other.map(([w]) => Math.round(w))).size, `${p.name}'s list at a swap`).toBe(1);
      expect(new Set(other.map(([, top]) => Math.round(top))).size, `${p.name}'s row at a swap`).toBe(1);
    }
  }, 60_000);

  it("moves nothing by degrees under Reduce Motion", async () => {
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    try {
      await open(1512, "/runs");
      const width = `Math.round(document.querySelector(".list-col").getBoundingClientRect().width)`;
      expect(new Set((await during<number>(`${row(2)}.click()`, width)).slice(1))).toEqual(new Set([880]));
      const shut = await during<[number, number]>(`document.querySelector(".pane-head-close").click()`, `[${width}, document.querySelectorAll(".list-pane").length]`);
      expect(new Set(shut.slice(1).map(String))).toEqual(new Set(["1280,0"]));
    } finally {
      await raw("Emulation.setEmulatedMedia", { features: [] });
    }
  }, 60_000);

  it("runs a pane's rules to both its edges, keeps its head's icons on one line, and fades what goes on under its foot", async () => {
    await open(1512, "/secrets", "", 700);
    // A key: its MCP servers are boxes to tick.
    await press(row(3));
    await still();
    const pane = await value<{ sections: number[]; inner: number; icons: number[]; more: string | null; checks: string[]; foot: number }>(`(() => {
      const pane = document.querySelector(".list-pane--beside"), body = pane.querySelector(".list-pane-body");
      return {
        inner: pane.clientWidth,
        sections: [...body.children].map((s) => s.getBoundingClientRect().width),
        icons: [...pane.querySelectorAll(".pane-head-tools button")].map((b) => { const r = b.querySelector("svg").getBoundingClientRect(); return r.top + r.height / 2; }),
        more: body.dataset.moreY ?? null,
        checks: [...pane.querySelectorAll("input[type=checkbox]")].map((c) => getComputedStyle(c).appearance),
        foot: pane.getBoundingClientRect().bottom - pane.lastElementChild.getBoundingClientRect().bottom,
      };
    })()`);
    for (const width of pane.sections) near(width, pane.inner, "a section's rule");
    expect(pane.icons.length).toBe(2);
    near(pane.icons[0]!, pane.icons[1]!, "the pencil and the ×");
    expect(pane.more).toBe("end");
    expect(new Set(pane.checks)).toEqual(new Set(["none"]));
    near(pane.foot, 1, "the danger line at the pane's foot");
    await value(`(document.querySelector(".list-pane-body").scrollTo(0, 9999), true)`);
    await still();
    expect(await value(`document.querySelector(".list-pane-body").dataset.moreY`)).toBe("start");
  }, 60_000);

  it("lays every project's card on one grid that fills the width, one height and one gap, whatever each says", async () => {
    for (const width of [1100, 1180, 1280, 1400, 1512, 1700, 1920]) {
      await open(width, "/projects");
      const [bar, grids] = await value<[Box, (Box & { foot: number })[][]]>(`[document.querySelector(".page-bar").getBoundingClientRect().toJSON(), [...document.querySelectorAll(".project-grid")].map((g) => [...g.children].map((c) => ({ ...c.getBoundingClientRect().toJSON(), foot: c.querySelector(".project-card-foot").getBoundingClientRect().top })))]`);
      const cards = grids[0]!;
      const line = cards.filter((c) => c.top === cards[0]!.top);
      near(line.at(-1)!.right, bar.right, `the last card of the first row at ${width}`);
      expect(new Set(grids.flat().map((c) => Math.round(c.bottom - c.top))).size, `one height at ${width}`).toBe(1);
      expect(new Set(line.map((c) => Math.round(c.foot))).size, `the feet at ${width}`).toBe(1);
      for (let i = 1; i < line.length; i++) near(line[i]!.left - line[i - 1]!.right, 12, `the gap at ${width}`);
      const next = cards.find((c) => c.top > cards[0]!.top);
      if (next) near(next.top - cards[0]!.bottom, 12, `the gap between rows at ${width}`);
      // KOS's upkeep on the same grid.
      near(grids[1]![0]!.right, cards[0]!.right, `the upkeep at ${width}`);
    }
  }, 60_000);

  /** A real key, as the keyboard sends it. */
  const key = async (name: string, code = name, text?: string): Promise<void> => {
    const vk = { Enter: 13, PageDown: 34, Tab: 9, Escape: 27, j: 74, " ": 32 }[name]!;
    const all = { key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
    await raw("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...all, ...(text ? { text } : {}) });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", ...all });
  };
  const resize = async (width: number): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 700, deviceScaleFactor: 1, mobile: false });
    await still();
  };
  /** Marks `field`, types into it, and says what of it is left later: the element itself, its words, its caret, the focus. */
  const typeInto = async (field: string, words: string): Promise<void> => {
    await value(`(() => { const f = ${field}; f.focus(); f.select?.(); window.FIELD = f; return true; })()`);
    await raw("Input.insertText", { text: words });
    await value(`(window.FIELD.setSelectionRange(1, 2), true)`);
  };
  const left = (): Promise<{ same: boolean; words: string; focus: boolean; caret: number[] }> => value(`(() => { const f = window.FIELD; return { same: f.isConnected && !!f.closest(".list-pane"), words: f.value, focus: document.activeElement === f, caret: [f.selectionStart, f.selectionEnd] }; })()`);
  const RATES = `[...document.querySelectorAll(".page-bar button")].find((b) => b.textContent === "Rates")`;

  // Without moveBefore (Safari), the pane is moved by hand.
  for (const by of ["moveBefore", "hand"])
    it(`keeps what is typed in a pane, and where, as the window crosses 1100 and 640 px either way, moved by ${by}`, async () => {
      const cases = [
        { route: "/usage", opens: RATES, edit: null, field: `document.querySelector(".usage-rate-fields input")`, words: "4.25" },
        { route: "/secrets", opens: row(3), edit: `document.querySelector(".list-pane button[aria-label='Edit its label and values']")`, field: `document.querySelector(".list-pane .secret-form input")`, words: "Mill, new key" },
      ];
      for (const c of cases) {
        await open(1512, c.route, "", 700);
        if (by === "hand") await value(`(delete Element.prototype.moveBefore, delete DocumentFragment.prototype.moveBefore, delete Document.prototype.moveBefore, true)`);
        await until(`!!${c.opens}`, `${c.route}'s rows`);
        await press(c.opens);
        await still();
        if (c.edit) await press(c.edit);
        await until(`!!${c.field}`, `${c.route}'s field`);
        await typeInto(c.field, c.words);
        const kept = { same: true, words: c.words, focus: true, caret: [1, 2] };
        expect(await left(), `${c.route} as typed`).toEqual(kept);
        for (const width of [1000, 1512, 756, 1100, 1099, 641, 640, 600, 756, 640, 1512]) {
          await resize(width);
          expect(await left(), `${c.route} at ${width}`).toEqual(kept);
          expect(await value(`document.querySelectorAll(".list-pane").length`), `${c.route}'s panes at ${width}`).toBe(1);
          expect(await value(`!!document.querySelector("body > .list-pane-seat .list-pane--sheet")`), `${c.route}, over the page at ${width}`).toBe(width < 1100 && width > 640);
        }
      }
    }, 90_000);

  it("keeps the list's place, and the pane's as a page, as the window crosses 640 px with a pane open", async () => {
    await open(1000, "/runs", "", 420);
    await value(`(scrollTo(0, 220), true)`);
    await still();
    await press(row(6));
    await still();
    expect(await value(`scrollY`)).toBe(220);
    await resize(600);
    expect(await value(`[scrollY, !!document.querySelector(".list-col")]`), "the pane as a new page").toEqual([0, false]);
    await resize(1000);
    expect(await value(`scrollY`), "the list again").toBe(220);
    await resize(600);
    await press(`document.querySelector(".page-bar-back, .list-pane button[aria-label^='Back']")`);
    await until(`!document.querySelector(".list-pane")`, "the page shut");
    await still();
    expect(await value(`scrollY`), "the list on a phone").toBe(220);
  }, 60_000);

  it("keeps a page's search, and what is typed in it, as the window crosses 640 px", async () => {
    for (const route of ["/runs", "/memory", "/blobs", "/secrets"]) {
      await open(700, route);
      await typeInto(`document.querySelector(".page-bar input")`, "mill");
      for (const width of [640, 700, 600]) {
        await resize(width);
        expect(await value(`window.FIELD.isConnected && window.FIELD.value`), `${route} at ${width}`).toBe("mill");
      }
    }
  }, 60_000);

  it("keeps the focus on the button that makes one as its bar narrows to a + and widens again", async () => {
    await open(1000, "/artifacts");
    await value(`(window.MAKE = [...document.querySelectorAll(".page-bar-acts button")].find((b) => b.textContent === "New artifact"), MAKE.focus(), true)`);
    for (const [width, plus] of [[375, true], [1000, false]] as const) {
      await resize(width);
      expect(await value(`({ held: document.activeElement === MAKE, name: MAKE.textContent, plus: MAKE.getBoundingClientRect().width < 50 })`), `at ${width}`).toEqual({ held: true, name: "New artifact", plus });
    }
  });

  it("gives each part of a row's second line whole, with four letters to read, or not at all, and no hole", async () => {
    let bits = 0;
    let cut = 0;
    for (const theme of ["dark", "light"])
      for (const width of [320, 375, 1280])
        for (const route of ["artifacts", "projects", "blobs", "runs", "schedule", "memory", "inbox", "secrets"]) {
          await open(width, `/${route}`, `&theme=${theme}`, 700);
          await shoot(`meta-${route}-${width}-${theme}`);
          const seen = await value<{ said: string; whole: boolean; start: boolean }[]>(`[...document.querySelectorAll(".list-row-meta, .tile-bits")].flatMap((line) => [...line.children].flatMap((b) => {
            const at = b.getBoundingClientRect();
            if (!at.width || at.top >= line.getBoundingClientRect().bottom - 1) return [];
            const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT), mark = b.querySelector(".project-mark");
            let t, n = 0, right = at.left;
            while (n < 4 && (t = walk.nextNode())) { if (mark?.contains(t)) continue; const r = document.createRange(), take = Math.min(4 - n, t.length); r.setStart(t, 0); r.setEnd(t, take); right = r.getBoundingClientRect().right; n += take; }
            const whole = b.scrollWidth <= b.clientWidth + 1;
            return [{ said: b.textContent, whole, start: whole || right <= at.right - 6 }];
          }))`);
          bits += seen.length;
          cut += seen.filter((b) => !b.whole).length;
          expect(seen.filter((b) => !b.start), `${route} at ${width}`).toEqual([]);
          expect(await value<number>(`Math.max(0, ...[...document.querySelectorAll(".tile-meta")].map((m) => m.getBoundingClientRect().right - m.lastElementChild.getBoundingClientRect().right))`), `${route}'s times at ${width}`).toBeLessThanOrEqual(0.5);
          // As far in from the tile's edge as its lead is from the other.
          expect(await value<number>(`Math.max(0, ...[...document.querySelectorAll(".tile")].map((t) => { const at = t.getBoundingClientRect(); return Math.abs(at.right - t.querySelector(".tile-words").getBoundingClientRect().right - (t.querySelector(".tile-lead").getBoundingClientRect().left - at.left)); }))`), `${route}'s tiles at ${width}`).toBeLessThanOrEqual(1);
        }
    // Some were met, and some that had to be cut.
    expect([bits > 100, cut > 0]).toEqual([true, true]);
  }, 180_000);

  it("cuts no page's title beside the button that makes one, down to 320", async () => {
    for (const theme of ["dark", "light"])
      for (const width of [375, 320])
        for (const [name, make] of [["artifacts", "New artifact"], ["blobs", "New blob"], ["schedule", "New schedule"], ["projects", "New project"], ["builds", "New build"]] as const) {
          await open(width, `/${name}`, `&theme=${theme}`, 700);
          const cut = await value<number>(`(() => { const t = document.querySelector(".page-bar-title-text"); return t.scrollWidth - t.clientWidth; })()`);
          expect(cut, `${name}'s title at ${width}`).toBeLessThanOrEqual(0);
          expect(await value(`[...document.querySelectorAll(".page-bar .icon-btn")].some((b) => b.textContent === ${JSON.stringify(make)})`), `${name}'s + at ${width}`).toBe(true);
          await shoot(`${name}-${width}-${theme}`);
        }
  }, 120_000);

  it("draws a sheet over the page and dimmed list, holds the focus in it, and gives it back to the row", async () => {
    await open(900, "/runs", "", 700);
    const id = await nameOf(row(2));
    await value(`(${row(2)}.focus(), true)`);
    await key("Enter", "Enter", "\r");
    await still();
    const at = await value<{ sheet: Box; dim: Box; list: Box; over: boolean }>(`(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect().toJSON();
      return { sheet: box(".list-pane--sheet"), dim: box(".list-pane-backdrop"), list: box(".list-col"), over: !!document.elementFromPoint(20, 300).closest(".list-pane-backdrop") };
    })()`);
    near(at.sheet.right, 900, "the sheet, right");
    near(at.sheet.right - at.sheet.left, 420, "the sheet's width");
    near(at.sheet.bottom - at.sheet.top, 700, "the sheet's height");
    near(at.dim.right - at.dim.left, 900, "the dim, all the window");
    expect(at.over, "the menu under it").toBe(true);
    near(at.list.right, 900 - GUTTER, "the list, as wide as before");
    for (let i = 0; i < 12; i++) {
      await key("Tab");
      expect(await value(`!!document.activeElement.closest(".list-pane--sheet")`), `Tab ${i}`).toBe(true);
    }
    await key("Escape");
    await until(`!document.querySelector(".list-pane")`, "the sheet shut");
    await until(`document.activeElement?.closest("[data-row-id]")?.dataset.rowId === ${JSON.stringify(id)}`, "the focus on the row");
  }, 60_000);

  it("gives the focus back to what opened the pane, however it shuts", async () => {
    for (const width of [1512, 900]) {
      for (const shut of ["x", "back"]) {
        await open(width, "/usage");
        await value(`(${RATES}.focus(), true)`);
        await press(RATES);
        await still();
        await value(`(document.querySelector(".usage-rate-fields input").focus(), true)`);
        await value(shut === "x" ? `(document.querySelector(".list-pane .pane-head-close").click(), true)` : `(history.back(), true)`);
        await until(`!document.querySelector(".list-pane")`, "the rates shut");
        expect(await value(`document.activeElement === ${RATES}`), `the Rates button, ${shut} at ${width}`).toBe(true);
      }
    }
    await open(1512, "/runs");
    const id = await nameOf(row(2));
    await press(row(2));
    await still();
    await value(`(() => { const x = document.querySelector(".list-pane .pane-head-close"); x.focus(); x.click(); return true; })()`);
    await until(`!document.querySelector(".list-pane")`, "the pane shut");
    expect(await value(`document.activeElement.closest("[data-row-id]")?.dataset.rowId`)).toBe(id);
  }, 60_000);

  it("leaves the page to the owner's keys while the list gives way", async () => {
    // PageDown, a moment after the pane opens.
    await open(1512, "/runs", "", 500);
    await value(`(${row(1)}.focus({ preventScroll: true }), true)`);
    await key("Enter", "Enter", "\r");
    await key("PageDown");
    await still();
    expect(await value(`scrollY`), "PageDown while the pane comes").toBeGreaterThan(200);
    // The script's own scroll, as a drag of the scrollbar is to the page: no key, no wheel.
    await open(1512, "/runs", "", 500);
    await press(row(1));
    await value(`new Promise((r) => requestAnimationFrame(() => { scrollTo({ top: 300, behavior: "instant" }); r(true); }))`);
    await still();
    expect(await value(`scrollY`), "a scroll that is no key's").toBe(300);
    // The keys that walk the list, faster than it moves, on rows and on cards whose lines change.
    for (const [route, opens] of [["/runs", "Enter"], ["/projects", " "]] as const) {
      await open(1512, route, "", 500);
      const at = route === "/runs" ? 5 : 14;
      await value(`(${row(at)}.focus(), ${row(at)}.scrollIntoView({ block: "end" }), true)`);
      await pass(80);
      // As in Safari, which keeps no row in its place by itself; and all of them before a column has gone.
      await value(`(document.head.insertAdjacentHTML("beforeend", "<style>* { overflow-anchor: none !important; }</style>"), true)`);
      await value(`(async () => { for (const key of [${JSON.stringify(opens)}, "j", "j", "j", "j"]) { const on = document.activeElement; if (on.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })) && key === "Enter") on.click(); await new Promise((r) => setTimeout(r)); } })()`);
      await still();
      const seen = await value<{ top: number; bottom: number; bar: number }>(`(() => { const r = document.activeElement.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, bar: document.querySelector(".page-bar").getBoundingClientRect().bottom }; })()`);
      expect(seen.bottom, `${route}'s focused row over the foot`).toBeLessThanOrEqual(501);
      expect(seen.top, `${route}'s focused row under the bar`).toBeGreaterThanOrEqual(seen.bar - 1);
    }
  }, 60_000);

  it("keeps the pane until its room has shut, the toasts moving with it, never over it", async () => {
    await open(1512, "/runs");
    await value(`(() => { const t = document.querySelector(".kos-toasts") ?? document.body.appendChild(Object.assign(document.createElement("div"), { className: "kos-toasts" })); window.TOASTS = t; return true; })()`);
    const read = `[Math.round(document.querySelector(".list-aside").getBoundingClientRect().width), document.querySelectorAll(".list-pane").length, TOASTS.getBoundingClientRect().right, document.querySelector(".list-aside").getBoundingClientRect().left]`;
    const moves = { open: `${row(2)}.click()`, shut: `document.querySelector(".pane-head-close").click()` };
    for (const [name, act] of Object.entries(moves)) {
      const frames = await during<number[]>(act, read);
      const partly = frames.filter(([w]) => w! > 0 && w! < 400);
      expect(leap(frames.map(([w]) => w!)), `${name}: the room's longest step: ${frames.map(([w]) => w).join()}`).toBeLessThan(0.25);
      for (const [w, panes, toast, room] of partly) {
        expect(panes, `${name}: the pane while its room is ${w}`).toBe(1);
        expect(toast! - room!, `${name}: the toasts over the pane's room at ${w}`).toBeLessThanOrEqual(24);
      }
      const rights = frames.map(([, , right]) => right!);
      expect(leap(rights), `${name}: the toasts' longest step: ${rights.map(Math.round).join()}`).toBeLessThan(0.25);
      if (name === "open") expect(rights.at(-1)!).toBeLessThanOrEqual((await boxes()).pane!.left);
      else expect(frames.at(-1)!.slice(0, 2)).toEqual([0, 0]);
    }
  }, 60_000);

  it("fades the list under its bar, and lets few projects fill their row", async () => {
    await open(1512, "/runs", "", 500);
    await value(`(scrollTo(0, 210), true)`);
    await still();
    const fade = await value<{ content: string; top: number; height: number; image: string }>(`(() => { const s = getComputedStyle(document.querySelector(".list-col"), "::before"); return { content: s.content, top: parseFloat(s.top), height: parseFloat(s.height), image: s.backgroundImage, position: s.position }; })()`);
    expect(fade).toMatchObject({ content: '""', height: 12, position: "sticky" });
    near(fade.top, (await boxes()).bar.bottom, "the fade under the bar");
    expect(fade.image).toContain("linear-gradient");
    await open(1512, "/projects", "&rows=one");
    const [bar, card] = await value<[Box, Box]>(`[document.querySelector(".page-bar").getBoundingClientRect().toJSON(), document.querySelector(".project-card").getBoundingClientRect().toJSON()]`);
    near(card.right - card.left, (bar.right - bar.left - 12) / 2, "one card, half the row");
  }, 60_000);

  it("keeps a page's pencil at a phone's own edge", async () => {
    await open(390, "/secrets", "", 844);
    await press(row(3));
    await until(`!!document.querySelector(".list-pane--page") && !document.querySelector(".list-over.is-floating")`, "the secret's page");
    const [tools, head] = await value<[Box, Box]>(`[".pane-head-tools", ".pane-head-top"].map((s) => document.querySelector(".list-pane--page " + s).getBoundingClientRect().toJSON())`);
    near(tools.right, head.right, "the pencil's right");
  }, 60_000);

  it.runIf(SHOTS)("draws each page, its pane shut and open", async () => {
    const said: string[] = [];
    for (const width of [1280, 1512, 1920])
      for (const theme of ["dark", "light"])
        for (const p of PAGES) {
          if (theme === "light" && !["secrets", "projects"].includes(p.name)) continue;
          await open(width, p.route, `&theme=${theme}`);
          const shut = await boxes();
          await shoot(`${p.name}-${width}-shut-${theme}`);
          const at = JSON.stringify(shut, (_, v: unknown) => (typeof v === "number" ? Math.round(v) : v));
          said.push(`${p.name} ${width} shut ${at}`);
          if (!p.opens) continue;
          await value(`(${p.opens(2)}.click(), true)`);
          await still();
          await shoot(`${p.name}-${width}-open-${theme}`);
          said.push(`${p.name} ${width} open ${JSON.stringify(await boxes(), (_, v: unknown) => (typeof v === "number" ? Math.round(v) : v))}`);
        }
    for (const rows of ["one", "none"])
      for (const p of PAGES) {
        await open(1512, p.route, `&rows=${rows}`);
        await shoot(`${p.name}-1512-${rows}-dark`);
      }
    for (const theme of ["dark", "light"]) {
      await open(1512, "/secrets", `&theme=${theme}`, 700);
      await press(row(3));
      await still();
      await shoot(`secrets-1512-short-${theme}`);
      await open(1512, "/projects", `&theme=${theme}`, 420);
      await value(`(scrollTo(0, 60), true)`);
      await still();
      await shoot(`projects-1512-scrolled-${theme}`);
    }
    writeFileSync(join(SHOTS!, "boxes.txt"), said.join("\n"));
  }, 600_000);
});
