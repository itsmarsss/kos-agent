import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, pause } from "./chromepage.js";
import { go, page, startPhone } from "./phone.fixture.js";

/**
 * What a phone's lists and settings say and how their rows are set, in a
 * real Chrome (phonetaps.chrome.test.ts): the lines an owner decides by and
 * the counts are drawn, a setting's name, its mark and its control keep their
 * places, the lists share one gutter, and a long press opens a row's menu.
 * Skipped without Chrome.
 */

const { raw, value, pass, until } = page;

/**
 * A phone's two surfaces, read from the page: where its groups and tiles
 * start (the one gutter), a fill as wide as the window with square corners
 * (a slab), tiles and their gaps, rows that end in more than one thing, a ⋯
 * or a verb drawn in a row, and words in a row under 13 px.
 */
const GEOMETRY = `(() => {
  const seen = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 1 && r.height > 1 && cs.visibility !== "hidden" && cs.display !== "none" && !e.closest(".drawer, .modal, .list-pane, .kos-pop, .sr-only"); };
  const all = (sel) => [...document.querySelectorAll(sel)].filter(seen);
  const lefts = [...new Set(all(".ops-page :is(.group-head, .settings-card-title, .setting-row)").map((e) => Math.round(e.getBoundingClientRect().left)))];
  const filled = (cs) => cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent";
  const slabs = [];
  for (const e of all(".list-row, .panel-row, .chats-item, .setting-row")) {
    for (const pseudo of [null, "::before"]) {
      const cs = getComputedStyle(e, pseudo);
      if (pseudo && cs.content === "none") continue;
      const w = pseudo ? parseFloat(cs.width) : e.getBoundingClientRect().width;
      if (filled(cs) && w >= innerWidth - 1 && parseFloat(cs.borderTopLeftRadius) === 0) slabs.push(e.className.toString().split(" ")[0] + (pseudo ?? ""));
    }
  }
  // A row's end is one thing, or in a row of one line its state and its time side by side; never a third.
  const trailing = all(".list-rows > .list-row").filter((row) => {
    const ends = [...row.querySelectorAll(":scope > .list-row-trail > *")].filter(seen).map((e) => e.getBoundingClientRect());
    return ends.length > (row.matches(".list-row--one") ? 2 : 1);
  }).map((row) => row.dataset.rowId);
  const more = all(":is(.list-row, .chats-row) button").filter((b) => !b.matches("[data-row-main], .list-row-lead, .list-row-fold-btn") && !b.closest(".list-row-edit, .list-row-fold, .kos-ask")).map((b) => b.getAttribute("aria-label") || b.textContent);
  const small = [];
  for (const row of all(".list-row")) {
    const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const el = node.parentElement;
      if (!node.textContent.trim() || !seen(el)) continue;
      const px = parseFloat(getComputedStyle(el).fontSize);
      if (px < 13 && !el.closest(".project-mark, .face, .list-row-lead")) small.push(node.textContent.trim().slice(0, 20) + " " + px);
    }
  }
  // Two hairlines with nothing between them: a row's own under one its group draws.
  const doubled = all(".list-rows > .list-row").filter((row) => parseFloat(getComputedStyle(row).borderBottomWidth) > 0 && getComputedStyle(row).backgroundImage !== "none").map((row) => row.dataset.rowId);
  // A time is never what a long line cuts.
  const cutTimes = all(".list-rows > .list-row .list-row-time").filter(seen).filter((t) => t.scrollWidth > t.clientWidth + 1 || t.getBoundingClientRect().right > innerWidth - 15).map((t) => t.textContent);
  return { lefts, slabs, trailing, cutTimes, more: [...new Set(more)], small: [...new Set(small)], doubled, wide: document.documentElement.scrollWidth - innerWidth, rows: all(".list-row, .chats-row, .setting-row").length };
})()`;

interface Geometry {
  lefts: number[];
  slabs: string[];
  trailing: string[];
  cutTimes: string[];
  more: string[];
  small: string[];
  doubled: string[];
  wide: number;
  rows: number;
}

/** The list pages. */
const LISTS: Array<[string, string]> = [
  ["Projects", "/projects"],
  ["a project", "/project/bakery"],
  ["Builds", "/builds"],
  ["Artifacts", "/artifacts"],
  ["Inbox", "/inbox"],
  ["Runs", "/runs"],
  ["Schedules", "/schedule"],
  ["Files' folder", "/files/."],
  ["Memory", "/memory"],
  ["Blobs", "/blobs"],
  ["Secrets", "/secrets"],
  ["Settings, General", "/settings/general"],
];

/** A row a finger holds, what its menu starts with, and whether it offers Select. */
const HELD: Array<[string, string, string, boolean]> = [
  ["a project", "/projects", ".list-rows > .list-row", false],
  ["a build", "/builds", ".list-rows > .list-row", false],
  ["an artifact", "/artifacts", ".list-rows > .list-row", false],
  ["an ask", "/inbox", ".list-rows > .list-row", true],
  ["a run", "/runs", '.list-rows > .list-row[data-row-hold]', false],
  ["a schedule", "/schedule", ".list-rows > .list-row", false],
  ["a file", "/files/.", ".finder .list-row", true],
  ["a claim", "/memory", ".mem-rows .list-row", true],
  ["a blob", "/blobs", ".list-rows > .list-row", true],
  ["a secret", "/secrets", ".secret-rows .list-row", false],
  ["a place in Files", "/files", ".finder-places .list-row[data-row-hold]", false],
  ["an artifact on a project's page", "/project/bakery", ".list-rows > .list-row[data-row-hold]", false],
  ["an event", "/calendar", ".cal-agenda .list-row[data-row-hold]", false],
  ["a chat", "/chats", ".chats-list .list-row[data-row-hold]", false],
];

describe.skipIf(!CHROME)("the dashboard under a finger at 390 px, in a real Chrome", () => {
  beforeAll(startPhone, 90_000);
  afterAll(() => page.stop());

  const show = async (route: string, width = 390): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: true });
    await go(route);
    const rows = `document.querySelectorAll(".list-row, .chats-row, .setting-row").length`;
    await until(`${rows} > 0`);
    await pass(700);
  };
  const touch = async (type: string, x: number, y: number): Promise<void> => void (await raw("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] }));
  const middle = (selector: string): Promise<{ x: number; y: number } | null> =>
    value(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: "center" }); const r = (e.querySelector("[data-row-main]") ?? e).getBoundingClientRect(); return { x: Math.round(r.left + Math.min(r.width / 2, 120)), y: Math.round(r.top + r.height / 2) }; })()`);
  const items = (): Promise<string[]> => value(`[...document.querySelectorAll(".kos-menu [role^=menuitem], .kos-menu .kos-menu-row")].map((e) => e.textContent.trim())`);

  // What an owner decides or acts by is drawn at every width: only how a thing works waits behind a row's info mark.
  const SAID: readonly (readonly [string, readonly string[]])[] = [
    ["/settings/behaviour", ["One try when a schedule starts failing; anything risky asks.", "Spends on a timer. 0 is off.", "0 stops them.", "0 is never. Rarer than daily, it runs however late.", "then no answer counts as no."]],
    ["/settings/memory", ["0 is no limit.", "The cheap model reads your new messages.", "It sees what KOS knows about you only under the tags you allow"]],
    ["/settings/security", ["Sending anything to a site always asks.", "Revoke one and KOS asks again.", "Anyone on this computer can open KOS"]],
    ["/settings/connections/channels", ["Post without asking to you and channels only you can see. Anywhere others read always asks."]],
    ["/settings/system", ["Stops every turn and scheduled job until you resume.", "Waits until no chat is mid-turn and no build is running."]],
    ["/settings/models", ["API key, billed by use", ", your subscription"]],
    ["/settings/devices", ["Asks before a session, unless you chose Always allow or Auto's Start sessions too. Click or type on it to pause."]],
    ["/settings/extensions", ["KOS's own start on; ones you install start off."]],
  ];
  const seenText = (text: string): Promise<boolean> =>
    value(`(() => { const want = ${JSON.stringify(text)}; for (const e of document.querySelectorAll("p, span, div, dd, button")) { if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.includes(want)) && e.textContent.trim() !== want) continue; const r = e.getBoundingClientRect(); if (r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden") return true; } return false; })()`);
  for (const [route, lines] of SAID) {
    it(`${route}: a phone still says what is decided by`, async () => {
      await show(route);
      for (const line of lines) expect(await seenText(line), line).toBe(true);
    });
  }

  // State, and what to type or expect once a thing is pressed: a row's fact, a sheet's hint, a field's line after its button.
  const byWords = (words: string): string => (/^[.[]/.test(words) ? `document.querySelector(${JSON.stringify(words)})` : `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(words)} && b.getBoundingClientRect().width > 0)`);
  const SAID_AFTER: readonly (readonly [string, string, readonly string[], readonly string[]])[] = [
    ["the last update", "/settings/system", [], ["Last update", "Updated to 2e6884f,"]],
    ["what opens the vault", "/settings/security", [], ["Opens", "By passphrase"]],
    ["what wiping the vault asks to be typed", "/settings/security", ["Wipe vault"], ["Type wipe and the passphrase."]],
    ["that a schedule's fixed post does not ask", "/schedule/Weekend%20menu%20post", [".value-rows > .kos-leaves:last-child .value-row-head", "[data-value-row=post] .value-row-head"], ["Posts without asking, even after reading what guests wrote."]],
    ["what clearing a schedule's saved yeses did", "/schedule/Weekend%20menu%20post", ['.drawer [aria-haspopup="menu"]', "Clear saved permissions…", ".modal .btn--primary"], ["There was nothing saved"]],
    ["that a blob's name is for good", "/blobs/new", [], ["Letters, digits, dashes; can't change later."]],
  ];
  for (const [what, route, presses, lines] of SAID_AFTER) {
    it(`${route}: a phone says ${what}`, async () => {
      await show(route);
      for (const words of presses) {
        await until(`!!(${byWords(words)})`);
        // Brought into view first, and pressed once that scroll is over: a scroll shuts what a press opens.
        await value(`((${byWords(words)}).scrollIntoView({ block: "center" }), true)`);
        await pass(300);
        await value(`((${byWords(words)}).click(), true)`);
        await pass(400);
      }
      for (const line of lines) {
        for (let looks = 0; looks < 100 && !(await seenText(line)); looks++) await pause(30);
        expect(await seenText(line), line).toBe(true);
      }
    }, 30_000);
  }

  // A count is state: a phone shows it, and leaves out only one the page already says, beside its title or on the chosen chip.
  const counts = (selector: string): Promise<{ text: string; shown: boolean }[]> =>
    value(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((c) => ({ text: c.textContent.trim(), shown: c.getBoundingClientRect().width > 0 }))`);
  it("/inbox: its one list has no head of its own, and what waits is counted once, and from the Decided tab too", async () => {
    await show("/inbox");
    const bar = await counts(".page-bar-title .count");
    expect(bar.map((c) => c.shown)).toEqual([true]);
    expect(await counts(".group-head .group-title > .count")).toEqual([]);
    // Said beside the title, so not again on the tab that is the page, nor on All while it is that same figure: the page says
    // which (Count's said), and a count it has not marked shows wherever it sits.
    expect((await counts('.list-pages .list-page[aria-current="page"] .count')).map((c) => c.shown)).toEqual([false]);
    expect(await counts(".list-filter-bar .chips > button:first-child > .count")).toEqual([{ text: bar[0]!.text, shown: false }]);
    expect((await counts(".count[data-said]")).length).toBe(2);
    expect((await counts(".count:not([data-said])")).filter((c) => !c.shown)).toEqual([]);
    await show("/inbox/decided");
    expect(await counts(".page-bar-title .count")).toEqual([]);
    expect(await counts(".list-pages .list-page:not([aria-current]) .count")).toEqual([{ text: bar[0]!.text, shown: true }]);
  });

  for (const [route, drawsGroups] of [["/runs", true], ["/schedule", true], ["/secrets", true], ["/blobs", true], ["/memory", true], ["/projects", true], ["/artifacts", false]] as const) {
    it(`${route}: a group's count shows, unless it is the figure the page already says`, async () => {
      await show(route);
      // The bar's figure, or where the bar has none the chosen chip's: said once, above whatever groups there are.
      const told = await value<string>(`(document.querySelector(".page-bar-title .count") ?? document.querySelector('.list-filter-bar .chips > button[aria-pressed="true"] > .count'))?.textContent.trim() ?? ""`);
      const groups = await counts(".group-head .group-title > .count");
      if (drawsGroups) expect(groups.length).toBeGreaterThan(0);
      expect(groups.filter((c) => c.shown === (c.text === told)), `${told} is said`).toEqual([]);
    });
  }

  for (const route of ["/inbox", "/blobs", "/memory"]) {
    it(`${route}: while rows are chosen, the bulk bar in the chips' place, every group says its count`, async () => {
      await show(route);
      expect(await value<boolean>(`(() => { const box = document.querySelector('.list-row-lead[role="checkbox"]'); box?.click(); return !!box; })()`)).toBe(true);
      await until(`!!document.querySelector(".list-bulk")`);
      expect(await value<boolean>(`!!document.querySelector(".list-bulk")`)).toBe(true);
      const groups = await counts(".group-head .group-title > .count");
      // The Inbox is one list, with no group's head to count under.
      if (route === "/inbox") expect(groups).toEqual([]);
      else expect(groups.length).toBeGreaterThan(0);
      expect(groups.filter((c) => !c.shown)).toEqual([]);
    });
  }

  // Placement on a settings page: where a row's door, its control's edge and a card's state sit.
  interface RowPlace { name: string; lines: number; needs: number; room: number; share: number; split: string[]; under: boolean; wide: boolean; loose: number; end: number | null; box: boolean; open: boolean; about: boolean }
  const places = (): Promise<RowPlace[]> =>
    value(`[...document.querySelectorAll(".setting-row")].filter((r) => r.querySelector(":scope > .setting-ctl")).map((r) => {
      const name = r.querySelector(".setting-name");
      const last = [...r.querySelectorAll(":scope > .setting-ctl > *")].filter((k) => k.getBoundingClientRect().width > 0).sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0];
      // A borderless button and a switch end their drawing inside their finger's box: the edge is where the ink ends.
      const ink = !last ? null : last.matches(".btn--ghost, .switch") ? null : Math.round(last.getBoundingClientRect().right);
      const at = name.getBoundingClientRect(), label = name.closest(".setting-label").getBoundingClientRect(), ctl = r.querySelector(":scope > .setting-ctl").getBoundingClientRect(), row = r.getBoundingClientRect();
      const door = r.querySelector(".setting-about");
      // What the name would take on one line, and the room its line has beside its door and its control.
      const words = document.createRange();
      words.selectNodeContents(name);
      const white = name.style.whiteSpace;
      name.style.whiteSpace = "nowrap";
      const needs = words.getBoundingClientRect().width;
      name.style.whiteSpace = white;
      const room = label.width - (door ? door.getBoundingClientRect().width + parseFloat(getComputedStyle(name.parentElement).columnGap || 0) : 0);
      const text = [...name.childNodes].find((k) => k.nodeType === 3);
      const split = !text ? [] : [...text.data.matchAll(/\\S+/g)].filter((w) => { const one = document.createRange(); one.setStart(text, w.index); one.setEnd(text, w.index + w[0].length); return new Set([...one.getClientRects()].map((q) => Math.round(q.top))).size > 1; }).map((w) => w[0]);
      const drawn = words.getBoundingClientRect();
      // How far the control is wider than what it is made of: its parts and their gaps, a number box its field (4.75rem), its unit's
      // word and 0.65rem past it, the door its 1.1rem. By rem and by the word itself, so no font moves it.
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const kids = [...r.querySelectorAll(":scope > .setting-ctl > *")].map((k) => k.getBoundingClientRect().width).filter((w) => w > 0);
      const box = r.querySelector(".setting-numbox");
      const word = document.createRange();
      if (box) word.selectNodeContents(box.querySelector(".setting-unit"));
      const loose = Math.max(
        ctl.width - kids.reduce((a, b) => a + b, 0) - (kids.length - 1) * 0.45 * rem,
        box ? box.getBoundingClientRect().width - 5.4 * rem - 2 - word.getBoundingClientRect().width : 0,
        door ? door.getBoundingClientRect().width - 1.1 * rem : 0,
      );
      return { name: name.textContent.trim(), lines: Math.round(at.height / parseFloat(getComputedStyle(name).lineHeight)), needs, room, share: label.width / row.width, split, under: drawn.right > ctl.left + 0.5 && drawn.bottom > ctl.top && drawn.top < ctl.bottom, wide: r.matches(".setting-row--wide, .setting-row--item"), loose, end: ink, box: !!r.querySelector(".setting-numbox"), open: !!r.querySelector(".setting-desc--about"), about: !!r.querySelector(".setting-about") };
    })`);
  // Whatever the phone's own font is, and however large the owner has its words: a name takes one line wherever it fits beside its
  // control, and wraps between words, whole and clear of the control, only where it does not. How wide one font draws a name is no
  // rule of ours.
  const WORDS: Array<[string, string]> = [
    ["its own font", ""],
    ["a wide font", ".app { letter-spacing: 0.08em; }"],
    ["larger words", ":root { font-size: 125%; }"],
  ];
  for (const route of ["/settings/memory", "/settings/behaviour"]) {
    for (const [what, css] of WORDS) {
      it(`${route} in ${what}: no explanation is drawn until its mark is pressed, every number box ends on the gutter, and a name wraps only where it must`, async () => {
        await show(route);
        await value(`(() => { const s = document.createElement("style"); s.textContent = ${JSON.stringify(css)}; document.head.append(s); return true; })()`);
        await until(`!!document.querySelector(".setting-row > .setting-ctl .setting-numbox")`);
        const rows = await places();
        const boxes = rows.filter((r) => r.box);
        expect(boxes.length).toBeGreaterThan(3);
        expect(rows.filter((r) => r.open).map((r) => r.name)).toEqual([]);
        expect(rows.some((r) => r.about)).toBe(true);
        const gutter = await value<number>(`Math.round(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--page-gutter")) * parseFloat(getComputedStyle(document.documentElement).fontSize))`);
        expect([...new Set(boxes.map((r) => r.end))]).toEqual([390 - gutter]);
        expect(rows.filter((r) => r.lines > 1 && r.needs <= r.room - 1), "wrapped with room to spare").toEqual([]);
        expect(rows.filter((r) => r.split.length > 0 || r.under), "split in a word, or under its control").toEqual([]);
        // Nor is the room short for a control grown past what it is made of, and what wraps is two lines, never a column.
        expect(rows.filter((r) => !r.wide && r.loose > 1).map((r) => [r.name, r.loose]), "a control wider than its parts").toEqual([]);
        expect(rows.filter((r) => !r.wide && r.lines > 2)).toEqual([]);
        expect(boxes.filter((r) => r.share < 0.45)).toEqual([]);
      });
    }
  }

  it("/settings/memory: the mark beside a name opens how the setting works, under the name", async () => {
    await show("/settings/memory");
    const door = `document.querySelector('[data-field="Drop old messages"] .setting-about')`;
    await until(`!!${door}`);
    expect(await seenText("Past the limits the oldest messages drop off")).toBe(false);
    const hit = await value<{ w: number; h: number; sameLine: boolean }>(`(() => { const b = ${door}; const n = b.previousElementSibling.getBoundingClientRect(); const r = getComputedStyle(b, "::after"); const ink = b.querySelector("svg").getBoundingClientRect(); return { w: parseFloat(r.width), h: parseFloat(r.height), sameLine: ink.top >= n.top - 1 && ink.bottom <= n.bottom + 1 && n.height < 30 }; })()`);
    expect(hit.w).toBeGreaterThanOrEqual(43.5);
    expect(hit.h).toBeGreaterThanOrEqual(43.5);
    expect(hit.sameLine).toBe(true);
    await value(`(${door}.click(), true)`);
    await pass(700);
    expect(await seenText("Past the limits the oldest messages drop off")).toBe(true);
    expect(await value<string>(`${door}.getAttribute("aria-expanded")`)).toBe("true");
    // The whole row's width, as the line of fact has: not a column beside the control.
    expect(await value<number>(`Math.round(document.querySelector(".setting-desc--about").getBoundingClientRect().width)`)).toBe(390 - 32);
    // Shut again, its words go once they have closed.
    await value(`(${door}.click(), true)`);
    await pass(700);
    expect(await value<number>(`document.querySelectorAll(".setting-desc--about").length`)).toBe(0);
  });

  it("/settings/security: a card's state ends its heading's line, and the fact that waits on the owner leads the page", async () => {
    await show("/settings/security");
    const head = `[...document.querySelectorAll(".settings-card-head")].find((h) => h.querySelector(".settings-card-title").textContent === "Vault")`;
    await until(`!!(${head})?.querySelector(".settings-card-action")`);
    const at = await value<{ title: number[]; pill: number[] }>(`(() => { const h = ${head}; const t = h.querySelector(".settings-card-title").getBoundingClientRect(); const a = h.querySelector(".settings-card-action").getBoundingClientRect(); return { title: [t.top, t.bottom], pill: [a.top, a.bottom, a.right] }; })()`);
    expect(Math.abs((at.title[0]! + at.title[1]!) / 2 - (at.pill[0]! + at.pill[1]!) / 2)).toBeLessThan(3);
    expect(Math.round(at.pill[2]!)).toBe(390 - 16);
    const tiles = await value<string[]>(`[...document.querySelectorAll(".status-tile")].filter((t) => t.getBoundingClientRect().height > 0).map((t) => t.querySelector("dt").textContent.trim())`);
    expect(tiles).toEqual(["Token"]);
  });

  it("/settings/general: a borderless button ends its word on the gutter the boxed controls end on", async () => {
    await show("/settings/general");
    const copy = `[...document.querySelectorAll('[data-field="Owner id"] .setting-ctl button')].find((b) => b.textContent.trim() === "Copy")`;
    await until(`!!(${copy})`);
    const ink = await value<number>(`(() => { const b = ${copy}; const r = document.createRange(); r.selectNodeContents(b); return r.getBoundingClientRect().right; })()`);
    expect(Math.abs(ink - (390 - 16))).toBeLessThanOrEqual(1);
  });

  it("/settings/general: how a setting works is drawn at no width until its mark is pressed, a desk's included", async () => {
    const door = `document.querySelector('[data-field="Standing rules"] .setting-about')`;
    for (const width of [390, 1100]) {
      await show("/settings/general", width);
      await until(`!!${door}`);
      expect(await value<number>(`document.querySelectorAll(".setting-desc--about, .setting-desc").length`)).toBe(0);
      await value(`(${door}.click(), true)`);
      await pass(200);
      expect(await value<number>(`document.querySelectorAll('[data-field="Standing rules"] .setting-desc--about').length`)).toBe(1);
    }
  });

  for (const [what, route] of LISTS) {
    it(`${what}: one gutter, no square slab, nothing piled at a row's end, no ⋯ in a row, nothing under 13 px`, async () => {
      await show(route);
      const g = await value<Geometry>(GEOMETRY);
      expect(g.rows).toBeGreaterThan(0);
      expect(g.lefts.filter((left) => left !== 16)).toEqual([]);
      expect(g.slabs).toEqual([]);
      expect(g.trailing).toEqual([]);
      expect(g.cutTimes).toEqual([]);
      expect(g.more).toEqual([]);
      expect(g.small).toEqual([]);
      expect(g.doubled).toEqual([]);
      await show(route, 360);
      expect((await value<Geometry>(GEOMETRY)).wide).toBe(0);
    }, 60_000);
  }

  for (const [what, route, selector, selects] of HELD) {
    it(`${what}: a long press opens its menu, Open first, and a tap still opens it`, async () => {
      await show(route);
      const at = await middle(selector);
      expect(at).not.toBeNull();
      const before = await value<string>("location.hash");
      await touch("touchStart", at!.x, at!.y);
      // Real: Chrome's own long press comes meanwhile, so the lift makes no click.
      await pause(700);
      await touch("touchEnd", at!.x, at!.y);
      // Read at once, and pressed at once: a finger that taps a row of the menu a moment after it lifts chooses that row. It is
      // never let through to the row under the menu, and never taken for the lift's own click.
      await pause(60);
      const menu = await items();
      expect(menu[0]).toMatch(/^Open/);
      expect(menu.length).toBeGreaterThan(1);
      // The press that held it opened nothing and pressed no row of the menu.
      expect(await value<string>("location.hash")).toBe(before);
      expect(menu.includes("Select")).toBe(selects);
      if (selects) {
        const row = await value<{ x: number; y: number }>(`(() => { const r = [...document.querySelectorAll(".kos-menu [role^=menuitem]")].find((e) => e.textContent.trim() === "Select").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
        await touch("touchStart", row.x, row.y);
        await pause(40);
        await touch("touchEnd", row.x, row.y);
        await pass(500);
        expect(await items()).toEqual([]);
        expect(await value<number>(`document.querySelectorAll(".list-row.is-chosen, .list-bulk").length`)).toBeGreaterThan(0);
        // Chosen, not opened: the press went to the menu's row, not through it.
        expect(await value<string>("location.hash + '|' + document.querySelectorAll('.list-pane, .drawer, .term').length")).toBe(`${before}|0`);
        // Its long press is over: the next tap on the same row is not held back, and unticks it.
        const held = (await middle(selector))!;
        await touch("touchStart", held.x, held.y);
        await pause(40);
        await touch("touchEnd", held.x, held.y);
        await pass(500);
        expect(await value<number>(`document.querySelectorAll(".list-row.is-chosen").length`)).toBe(0);
        return;
      }
      // Its menu put away by the key it has the focus for once the finger is up, on the same page: a tap on the same row opens it.
      await pass(500);
      await raw("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await raw("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await pass(500);
      expect(await items()).toEqual([]);
      // Escape opened nothing: what opens next is the tap's doing.
      expect(await value<string>("location.hash + '|' + document.querySelectorAll('.list-pane, .drawer, .term').length")).toBe(`${before}|0`);
      const again = (await middle(selector))!;
      await touch("touchStart", again.x, again.y);
      await pause(40);
      await touch("touchEnd", again.x, again.y);
      await pass(600);
      expect(await value<string>("location.hash + '|' + document.querySelectorAll('.list-pane, .drawer, .term').length")).not.toBe(`${before}|0`);
    }, 60_000);
  }

  // The calendar's hours and its month are the page: from the bar to the window's foot, edge to edge, scrolled in themselves.
  const AREA = `(() => { const box = document.querySelector(".cal-grid-scroll, .cal-month-grid"); const r = box.getBoundingClientRect(); const heads = document.querySelector(".cal-grid-head, .cal-month-head").getBoundingClientRect(); const bar = document.querySelector(".page-bar").getBoundingClientRect(); const root = document.scrollingElement; return { left: r.left, right: innerWidth - r.right, foot: innerHeight - r.bottom, under: Math.round(heads.top - bar.bottom), heads: heads.top, room: box.scrollHeight - box.clientHeight, page: root.scrollHeight - root.clientHeight, top: Math.round(bar.top) }; })()`;
  type Area = { left: number; right: number; foot: number; under: number; heads: number; room: number; page: number; top: number };
  for (const width of [390, 320])
    for (const view of ["day", "week", "month"])
      it(`/calendar?view=${view} at ${width} px fills the window under the bar, and only the grid scrolls, its heads staying`, async () => {
        await raw("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: true });
        await go(`/calendar?view=${view}`);
        await until(`!!document.querySelector(".cal-grid-scroll, .cal-month-grid")`);
        await pass(700);
        const before = await value<Area>(AREA);
        expect(before).toMatchObject({ left: 0, right: 0, foot: 0, page: 0, top: 0 });
        expect(before.under).toBeLessThanOrEqual(9);
        // To its end, where the day's last hour is drawn clear of the home bar's strip; the heads are where they were.
        const after = await value<Area & { last: number }>(`(() => { const box = document.querySelector(".cal-grid-scroll, .cal-month-grid"); box.scrollTop = box.scrollHeight; const last = [...box.querySelectorAll(".cal-col, .cal-month-cell")].at(-1).getBoundingClientRect(); return { ...${AREA}, last: innerHeight - last.bottom }; })()`);
        expect(after.heads).toBe(before.heads);
        if (view !== "month") {
          expect(before.room).toBeGreaterThan(200);
          const midnight = await value<number>(`(() => { const box = document.querySelector(".cal-grid-scroll"); const col = box.querySelector(".cal-col").getBoundingClientRect(); const hour = parseFloat(getComputedStyle(box.querySelector(".cal-grid-body")).paddingBottom); return innerHeight - (col.bottom - hour); })()`);
          expect(midnight).toBeGreaterThanOrEqual(34);
        } else expect(after.last).toBeGreaterThanOrEqual(0);
      });

  // Chips and tabs are one distance under every page's bar, by their own box.
  it("one gap under the bar on every page with chips or tabs", async () => {
    const gaps: Record<string, number> = {};
    for (const route of ["/chats", "/inbox", "/blobs", "/runs", "/builds", "/schedule", "/artifacts", "/memory", "/secrets", "/usage", "/settings/connections/accounts"]) {
      await go(route);
      await until(`!!document.querySelector(".page-bar") && !!document.querySelector(".chips > button, .list-pages")`, route);
      await pass(700);
      gaps[route] = await value<number>(`(() => { const bar = document.querySelector(".page-bar").getBoundingClientRect().bottom; const tops = [...document.querySelectorAll(".chips > button, .list-pages")].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect().top - bar).filter((y) => y >= 0); return Math.round(Math.min(...tops)); })()`);
    }
    expect(gaps).toEqual(Object.fromEntries(Object.keys(gaps).map((route) => [route, 8])));
  }, 120_000);

  it("/chats: a filled row has no hairline on either side, open, chosen or held, and the rest keep theirs", async () => {
    await go("/chats");
    await until(`document.querySelectorAll(".list-rows > .list-row").length > 1`);
    const lines = (cls: string) => value<string[]>(`(() => { const rows = [...document.querySelectorAll(".list-rows")].map((l) => [...l.children]).sort((a, b) => b.length - a.length)[0]; const add = rows.length > 3 ? [] : [1, 2, 3].map(() => rows[0].parentElement.appendChild(rows[0].cloneNode(true))); const all = [...rows, ...add]; if (${JSON.stringify(cls)}) all[1].classList.add(${JSON.stringify(cls)}); for (const r of all) r.style.transition = "none"; const said = all.slice(1, 4).map((r) => getComputedStyle(r).backgroundSize.split(" ").at(-1)); if (${JSON.stringify(cls)}) all[1].classList.remove(${JSON.stringify(cls)}); add.forEach((r) => r.remove()); return said; })()`);
    expect(await lines("")).toEqual(["1px", "1px", "1px"]);
    for (const cls of ["is-open", "is-chosen", "is-held", "is-editing"]) expect(await lines(cls), cls).toEqual(["0px", "0px", "1px"]);
  });

  /** Chats in every state at once, in the list and in a project: what the fixture's quiet ones never show. */
  const BUSY = `{ let kept; Object.defineProperty(window, "ANSWERS", { configurable: true, get: () => kept, set: (a) => {
    kept = a;
    const list = a["/api/conversations"], one = list.find((c) => c.id === "bakery:weekend-menu"), T = one.updatedAt;
    const states = [{ activity: "needs-you", unread: true }, { activity: "working", queued: 2 }, { activity: "error", unread: true, title: "A very long name for a chat that no phone can fit on a line" }, { activity: "working", updatedAt: T - 9e5 }, { unread: true }];
    // A blob with a run that failed among ones that did not, and one never timed; and chats asked of it.
    const run = (id, status, error, durationMs) => ({ id, kind: "cron", status, error, startedAt: T - id * 864e5, durationMs });
    a["/api/crons"].find((c) => c.agent === "recap").lastRuns = [run(1, "ok", null, 42000), run(2, "error", "The supplier's page did not answer", 9000), run(3, "ok", null, null)];
    states.slice(0, 3).forEach((s, i) => list.push({ ...one, id: "asked-" + i, title: "Asked " + i, blob: "recap", projectSlug: "bakery", activity: s.activity, unread: !!s.unread }));
    states.forEach((s, i) => list.push({ ...one, id: "busy-" + i, title: "Chat " + i, projectSlug: null, ...s }, { ...one, id: "bakery:busy-" + i, title: "Chat " + i, ...s }));
  } }); }`;
  for (const width of [390, 320])
    it(`at ${width} px, rows of one list are of one height, each name on the same line, its state and its time each in one place`, async () => {
      await raw("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: true });
      const { identifier } = (await raw("Page.addScriptToEvaluateOnNewDocument", { source: BUSY })) as { identifier: string };
      try {
        for (const route of ["/chats", "/project/bakery", "/history", "/schedule", "/inbox", "/inbox/decided", "/blobs", "/memory", "/secrets", "/files", "/blobs?open=recap", "/blobs/recap"]) {
          await go(route);
          if (route === "/blobs/recap") {
            await until(`!!document.querySelector('[aria-label="Show the workspace panel"]')`);
            await value(`document.querySelector('[aria-label="Show the workspace panel"]').click()`);
          }
          await until(`document.querySelectorAll(".list-row[data-row-id]").length > 1`);
          await pass(400);
          if (route === "/blobs?open=recap") expect(await value(`[...document.querySelectorAll(".list-pane .list-row-title")].map((e) => Math.round(e.getBoundingClientRect().left - document.querySelector(".list-pane-section").getBoundingClientRect().left - parseFloat(getComputedStyle(document.querySelector(".list-pane-section")).paddingLeft)))`), "runs start on the pane's edge").toEqual([0, 0, 0]);
          const uneven = await value<string[]>(`[...document.querySelectorAll("ul.list-rows")].flatMap((list) => {
            const rows = [...list.children].filter((r) => r.matches(".list-row:not(.list-row--empty)") && r.getBoundingClientRect().height > 1);
            // Half a pixel is the hairline over every row but the first, where a list draws it as a border.
            const at = (what, of, give = 0) => { const seen = [...new Set(rows.map(of).filter((x) => x !== null))]; return Math.max(...seen) - Math.min(...seen) > give ? [what + " " + seen.join(", ") + " in " + rows.map((r) => r.dataset.rowId).join(" ")] : []; };
            const box = (r, sel) => { const e = r.querySelector(sel); return e && e.textContent.trim() ? e.getBoundingClientRect() : null; };
            const half = (n) => Math.round(n * 2) / 2;
            return [
              ...at("heights", (r) => half(r.getBoundingClientRect().height)),
              ...at("names", (r) => { const b = box(r, ".list-row-title"); return b && half(b.top + b.height / 2 - r.getBoundingClientRect().top); }, 0.5),
              ...at("times", (r) => { const b = box(r, ".list-row-time .when"); return b && Math.round(b.right); }),
              ...at("states", (r) => { const b = box(r, ":is(.list-row-state, .list-row-trail) > .status-chip"); return b && Math.round(b.right); }),
              ...rows.filter((r) => r.querySelector(".list-row-title").getBoundingClientRect().width < 80 && r.querySelector(".list-row-title").scrollWidth > r.querySelector(".list-row-title").clientWidth).map((r) => "a name cut short in " + r.dataset.rowId),
            ];
          })`);
          expect(uneven, route).toEqual([]);
        }
      } finally {
        await raw("Page.removeScriptToEvaluateOnNewDocument", { identifier });
        await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      }
    }, 120_000);
});
