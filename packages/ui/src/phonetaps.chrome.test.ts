import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Plugin } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { stopChrome } from "./chrometest.js";

/**
 * The dashboard under a finger on a 390 px phone, in a real Chrome, page by
 * page with a scratch host's made-up answers (phonetaps.fixture.json): no
 * page is wider than the window (a finger's box past its edge made the page
 * pan), every control has its 44 px box, and no two controls' boxes overlap
 * (one would take the other's edge; a thread's links and chips among
 * them), every box hangs from its own
 * control (one hung from the row round it covered the row), and no list
 * or section on a page is drawn as a box (a phone's are flush). Skipped
 * without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 20_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Each page, and a pane or menu opened on it: [what it is, its address, what is pressed there]. */
/**
 * The fixture's day, noon in UTC, ticking from there: the calendar asks for
 * its span by date, so on another day its reads would find nothing.
 */
const CLOCK = `(() => {
  const start = Date.parse("2026-12-16T12:00:00Z") - performance.now();
  const Real = Date;
  class Pinned extends Real {
    constructor(...args) { if (args.length) super(...args); else super(start + performance.now()); }
    static now() { return start + performance.now(); }
  }
  globalThis.Date = Pinned;
})();`;

/** With `?ask=` in the address, the fixture's first ask waits in that conversation, so its chat draws the card. */
const ASKED = `(() => {
  const chat = new URLSearchParams(location.search).get("ask");
  if (chat) window.ANSWERS["/api/approvals"] = [{ ...window.ANSWERS["/api/inbox"].approvals[0], conversationId: chat }];
})();`;

/**
 * Opens a chat's Configure sheet from its ⋯ and does `then` in it. A sheet
 * scrolls, and a control its foot cuts through is a box under 44 by where
 * the scroll happens to stop, not by how it is drawn: the body is moved
 * (`way` 1 down, -1 up) until the foot cuts through none.
 */
const CONFIGURE = `async (then, way) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  document.querySelector('.page-bar [aria-label="More"]')?.click();
  await wait(300);
  [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.includes("Configure"))?.click();
  await wait(150);
  then();
  await wait(100);
  const body = document.querySelector(".chatcfg-drawer .drawer-body");
  const foot = body.getBoundingClientRect().bottom;
  const cut = [...body.querySelectorAll('button, [role="switch"]')].map((e) => e.getBoundingClientRect()).find((r) => r.top - 6 < foot && r.bottom + 6 > foot);
  if (cut) body.scrollTop += way > 0 ? cut.bottom + 8 - foot : cut.top - 8 - foot;
}`;

/**
 * On Files' workspace folder: a finger's tap on a row (a press scripted with
 * `click()` alone is a pointer's, which only points), then `then`.
 */
const FILES = `async (name, then) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const tap = (el) => { el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" })); el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" })); el.click(); };
  const row = (n) => [...document.querySelectorAll(".finder [data-row-id]")].find((r) => r.dataset.rowId === n)?.querySelector("[data-row-main]");
  const menu = async (bar, label) => { (document.querySelector(bar + ' [aria-label="More"]') ?? [...document.querySelectorAll(bar + " button")].find((b) => b.textContent === "More"))?.click(); await wait(300); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.includes(label))?.click(); await wait(200); };
  for (let i = 0; i < 50 && !row(name); i++) await wait(100);
  await then({ tap, row, menu, wait });
}`;

const ROUTES: Array<[string, string, string?]> = [
  ...["/chats/primary%3Aowner", "/chats", "/projects", "/project/bakery", "/settings", "/settings/general", "/settings/memory", "/settings/security", "/settings/models", "/files", "/memory", "/runs", "/schedule", "/builds", "/inbox", "/artifacts", "/blobs", "/blobs/recap", "/home", "/calendar", "/usage", "/secrets"].map((r): [string, string] => [r, r]),
  ["a project's chat", "/project/bakery/project%3Abakery"],
  // Scrolled to its foot, so its files are whole: a sheet at rest cuts the row at its edge, as any scroller does.
  ["a project's panel, a sheet", "/project/bakery/project%3Abakery", `(async () => { document.querySelector(".chats-panel-toggle")?.click(); await new Promise((r) => setTimeout(r, 900)); const p = document.querySelector(".project-panel"); p.scrollTop = p.scrollHeight; })()`],
  ["a project's menu", "/project/bakery", `document.querySelector('.page-bar [aria-label="More"]')?.click()`],
  ["a project's details", "/projects", `(async () => { document.querySelector('[aria-label="More for Bakery"]')?.click(); await new Promise((r) => setTimeout(r, 300)); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.trim() === "Details")?.click(); })()`],
  ["a project edited", "/project/bakery", `(async () => { document.querySelector('.page-bar [aria-label="More"]')?.click(); await new Promise((r) => setTimeout(r, 300)); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent === "Edit")?.click(); })()`],
  ["Files' workspace folder", "/files/."],
  ["a file's page", "/files/.", `(${FILES})("README.md", ({ tap, row }) => tap(row("README.md")))`],
  ["files chosen", "/files/.", `(${FILES})("README.md", async ({ tap, row, menu }) => { await menu(".page-bar", "Select"); tap(row("README.md")); tap(row("notes")); })`],
  ["a file renamed", "/files/.", `(${FILES})("README.md", async ({ tap, row, menu }) => { await menu(".page-bar", "Select"); tap(row("README.md")); await menu(".list-bulk", "Rename"); })`],
  ["a blob's pane", "/blobs", `document.querySelector('[data-row-id="recap"] [data-row-main]')?.click()`],
  ["a run's steps", "/runs", `document.querySelector('[data-row-id="14"] .list-row-fold-btn')?.click()`],
  ["a failed run's pane", "/runs", `document.querySelector('[data-row-id="13"] [data-row-main]')?.click()`],
  ["what was decided", "/inbox/decided"],
  ["a claim's page", "/memory", `document.querySelector(".mem-rows .list-row [data-row-main]")?.click()`],
  ["a secret's page", "/secrets", `document.querySelector('[data-row-id="rogers-mill-9xq1"] [data-row-main]')?.click()`],
  ["the vault's card", "/secrets", `document.querySelector(".page-bar .status-chip--opens")?.click()`],
  ["an ask's pane", "/inbox", `document.querySelector(".list-row [data-row-main]")?.click()`],
  ["the message box's plus", "/chats/primary%3Aowner", `document.querySelector(".composer-plus")?.click()`],
  ["the message box's menu", "/chats/primary%3Aowner", `(async () => { document.querySelector(".composer-plus")?.click(); await new Promise((r) => setTimeout(r, 300)); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.includes("Model and mode"))?.click(); })()`],
  ["a chat's Configure sheet", "/chats/primary%3Aowner", `(${CONFIGURE})(() => [...document.querySelectorAll(".chatcfg .chips button")].find((e) => e.textContent === "Auto")?.click(), 1)`],
  ["the sheet's tools", "/chats/primary%3Aowner", `(${CONFIGURE})(() => [...document.querySelectorAll(".chatcfg .list-pane-section")].find((e) => e.getAttribute("aria-label") === "Tools")?.scrollIntoView({ block: "start" }), -1)`],
  ["a panel's All over its first row", "/home", `document.querySelector('[aria-label="All of Chats"]')?.scrollIntoView({ block: "center" })`],
  ["the Overview's rows", "/home", `[...document.querySelectorAll(".panel-row")].at(-1)?.scrollIntoView({ block: "center" })`],
  ["a schedule's drawer", "/schedule/kos.backup"],
  ["a new blob's drawer", "/blobs/new"],
  ["the rates, as a page", "/usage", `(async () => { document.querySelector('.page-bar [aria-label="More"]')?.click(); await new Promise((r) => setTimeout(r, 300)); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.includes("Rates"))?.click(); })()`],
];

/** The dashboard as main.tsx draws it, its reads answered from the fixture: by path and query, else by path, else nothing. */
const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax } from "motion/react";
import { Row } from "@kos/kit";
import { App } from "./App.js";
import kitCss from "@kos/kit/kit.css";
import barsCss from "@kos/kit/scrollbars.css";
import appCss from "./styles.css";
import touchCss from "./touch.css";
const style = document.createElement("style");
style.textContent = kitCss + barsCss + appCss + touchCss;
document.head.append(style);
document.documentElement.dataset.theme = "light";
const answers = window.ANSWERS;
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const key = url.pathname + url.search;
  // A read of a path the fixture does not hold is answered as the host answers one it does not serve: 404, which each reader handles; never an empty 200 a page would take for its data.
  const known = key in answers || url.pathname in byPath;
  if (!known && (init?.method ?? "GET") === "GET" && !(input instanceof Request && input.method !== "GET")) return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
  const body = key in answers ? answers[key] : url.pathname in byPath ? byPath[url.pathname] : {};
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(App)));
// A row that opens and does not choose, as a blob's own chats are: its lead is words, not a control.
window.mountRow = () => {
  window.rowOpened = 0;
  const box = document.createElement("div");
  box.id = "lone-row";
  box.style.cssText = "position: fixed; inset: 200px 10px auto; z-index: 999; background: var(--bg)";
  document.body.append(box);
  createRoot(box).render(h("ul", { className: "list-rows" }, h(Row, { id: "own", title: "Its own chat", lead: h("span", null, "C"), onOpen: () => window.rowOpened++ })));
};
`;

/** A stylesheet or SVG imported `?raw` is its text, as Vite gives it. */
const rawText: Plugin = {
  name: "raw",
  setup(b) {
    b.onResolve({ filter: /\?raw$/ }, async (a) => {
      const found = await b.resolve(a.path.replace(/\?raw$/, ""), { resolveDir: a.resolveDir, kind: a.kind });
      return { path: found.path, namespace: "raw" };
    });
    b.onLoad({ filter: /.*/, namespace: "raw" }, (a) => ({ contents: readFileSync(a.path, "utf8"), loader: "text" }));
  },
};

/**
 * Every control's box on the page: itself, or the ::after round it, inside
 * whatever clips it, where a finger lands on it (what is under its middle
 * is it). Then the page's width, the boxes under 44, and two compact boxes
 * that overlap; a control drawn over a larger one (a card's menu, a row's
 * lead, the composer's row over its field) takes the strip they share.
 */
const MEASURE = `(() => {
  const TAP = 44, SLACK = 1.5;
  const sel = 'button, a[href], [role="button"], [role="tab"], [role="switch"], input:not([type="hidden"]), select, textarea, summary';
  const name = (e) => (e.getAttribute("aria-label") || e.textContent || e.className.toString() || e.tagName).trim().replace(/\\s+/g, " ").slice(0, 40);
  const clipOf = (e) => {
    let r = { l: -1e9, t: -1e9, r: 1e9, b: 1e9 };
    for (let p = e.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX !== "visible" || cs.overflowY !== "visible") {
        const q = p.getBoundingClientRect();
        // A strip that scrolls sideways (a list's filter chips) holds what does not fit a turn of a finger away: its sides cut what is
        // scrolled out of sight, not the control's box, which is whole once it is in view. Its top and bottom still clip.
        const sideways = (cs.overflowX === "auto" || cs.overflowX === "scroll") && p.scrollWidth > p.clientWidth;
        r = { l: sideways ? r.l : Math.max(r.l, q.left), t: Math.max(r.t, q.top), r: sideways ? r.r : Math.min(r.r, q.right), b: Math.min(r.b, q.bottom) };
      }
      if (cs.position === "fixed") break;
    }
    return r;
  };
  const boxes = [], loose = [];
  for (const e of document.querySelectorAll(sel)) {
    if (e.closest('[aria-hidden="true"], [inert]')) continue;
    if (e.matches('input[type="checkbox"]') && e.closest("label")) continue;
    const cs = getComputedStyle(e);
    if (cs.visibility === "hidden" || cs.pointerEvents === "none" || e.disabled) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
    const at = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, (r.left + r.right) / 2)), Math.min(innerHeight - 1, Math.max(0, (r.top + r.bottom) / 2)));
    if (!at || !(e.contains(at) || at.contains(e) || (e.labels && [...e.labels].some((l) => l.contains(at))))) continue;
    let l = r.left, t = r.top, rr = r.right, b = r.bottom;
    const a = getComputedStyle(e, "::after");
    if (a.content !== "none" && a.position === "absolute" && a.pointerEvents !== "none") {
      // A finger's box is centred on its control by a translate; one hung from the row round it covers the row. A row's whole-area press (inset 0, no translate) is the row's on purpose.
      if (cs.position === "static" && a.transform !== "none") loose.push(name(e));
      // Where it is drawn: its offsets in the control's padding box, then its translation.
      const w = parseFloat(a.width), hh = parseFloat(a.height);
      const m = a.transform.match(/matrix\(([^)]+)\)/)?.[1].split(",").map(Number) ?? [1, 0, 0, 1, 0, 0];
      const x = r.left + e.clientLeft + parseFloat(a.left) + m[4], y = r.top + e.clientTop + parseFloat(a.top) + m[5];
      l = Math.min(l, x); rr = Math.max(rr, x + w); t = Math.min(t, y); b = Math.max(b, y + hh);
    }
    const c = clipOf(e);
    const box = { e, n: name(e), c, l: Math.max(l, c.l), t: Math.max(t, c.t), r: Math.min(rr, c.r), b: Math.min(b, c.b) };
    if (box.r - box.l >= 1 && box.b - box.t >= 1) boxes.push(box);
  }
  const field = (x) => ["INPUT", "TEXTAREA", "SELECT"].includes(x.e.tagName);
  // Part of words: a plain link written in text (no look of its own, drawn inline), or a link or chip set in a line of words, is its words' size, with no box round it to overlap. A styled link (a setting's Open) or a chip standing alone is a control.
  const prose = (x) => {
    const display = getComputedStyle(x.e).display;
    if (!display.startsWith("inline")) return false;
    if (x.e.tagName === "A" && !x.e.getAttribute("class") && display === "inline") return true;
    return [...(x.e.parentElement?.childNodes ?? [])].some((n) => n.nodeType === 3 && n.textContent.trim() !== "");
  };
  const boxed = boxes.filter((x) => prose(x) && getComputedStyle(x.e, "::after").content !== "none").map((x) => x.n);
  const small = boxes.filter((x) => !field(x) && !prose(x) && (x.r - x.l < TAP - SLACK || x.b - x.t < TAP - SLACK)).map((x) => x.n + " " + Math.round(x.r - x.l) + "x" + Math.round(x.b - x.t));
  const compact = (x) => x.r - x.l <= 120 && x.b - x.t <= 60;
  const floats = (x) => x.e.closest(".kos-pop, [role='menu']");
  const over = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const A = boxes[i], B = boxes[j];
    if (A.e.contains(B.e) || B.e.contains(A.e) || prose(A) || prose(B)) continue;
    const w = Math.min(A.r, B.r) - Math.max(A.l, B.l), hh = Math.min(A.b, B.b) - Math.max(A.t, B.t);
    if (!(w > SLACK && hh > SLACK)) continue;
    // What floats over the page (a menu, a popover) takes what it covers: a control of the page under it shares nothing with a row of it.
    const fa = floats(A), fb = floats(B);
    if (fa !== fb) {
      const top = document.elementFromPoint((Math.max(A.l, B.l) + Math.min(A.r, B.r)) / 2, (Math.max(A.t, B.t) + Math.min(A.b, B.b)) / 2);
      if (top && (fa ?? fb).contains(top)) continue;
    }
    if (!(compact(A) && compact(B))) {
      const at = document.elementFromPoint((Math.max(A.l, B.l) + Math.min(A.r, B.r)) / 2, (Math.max(A.t, B.t) + Math.min(A.b, B.b)) / 2);
      const less = (A.r - A.l) * (A.b - A.t) <= (B.r - B.l) * (B.b - B.t) ? A : B;
      if (at && less.e.contains(at)) continue;
    }
    over.push(A.n + " x " + B.n);
  }
  // A box that reaches over a neighbour's drawn self takes the presses there: a press on what is seen goes to what is seen. A control drawn over a larger one (a card's menu) is meant to.
  const steal = [];
  for (const A of boxes) for (const B of boxes) {
    if (A === B || A.e.contains(B.e) || B.e.contains(A.e) || prose(A) || prose(B)) continue;
    // What of B is seen: its own box inside whatever clips it (a field scrolled under a sheet's foot is not seen there).
    const a = A.e.getBoundingClientRect(), d = B.e.getBoundingClientRect();
    const r = { left: Math.max(d.left, B.c.l), top: Math.max(d.top, B.c.t), right: Math.min(d.right, B.c.r), bottom: Math.min(d.bottom, B.c.b) };
    if (d.left <= a.left && d.right >= a.right && d.top <= a.top && d.bottom >= a.bottom) continue;
    const l = Math.max(A.l, r.left), t = Math.max(A.t, r.top), rr = Math.min(A.r, r.right), b = Math.min(A.b, r.bottom);
    if (!(rr - l > SLACK && b - t > SLACK)) continue;
    // Where A's box, past its drawn self, takes a press: B there, directly under A's box and nothing between, is B seen and pressed in vain.
    const x = (l + rr) / 2, y = (t + b) / 2;
    if (x >= a.left && x <= a.right && y >= a.top && y <= a.bottom) continue;
    const stack = document.elementsFromPoint(x, y);
    if (!stack[0] || !A.e.contains(stack[0])) continue;
    const under = stack.find((el) => !A.e.contains(el));
    if (under && B.e.contains(under)) steal.push(A.n + " over " + B.n);
  }
  // A phone's lists and sections run flush (kit.css): a group of rows, a settings card, a tab's facts, a card in the page's flow, an empty list draw no box.
  const flush = [...document.querySelectorAll(".ops-page :is(.list-rows:not(.list-rows--bare), .settings-card, .status-strip, .card, .empty, .panel, .cal-agenda-list)")].filter((e) => {
    if (e.closest(".drawer, .modal, .list-pane, .kos-pop")) return false;
    const cs = getComputedStyle(e);
    return e.getBoundingClientRect().width > 0 && (parseFloat(cs.borderLeftWidth) > 0 || parseFloat(cs.borderTopLeftRadius) > 0 || cs.backgroundColor !== "rgba(0, 0, 0, 0)");
  }).map((e) => e.className.toString().split(" ")[0]);
  return { wide: document.documentElement.scrollWidth - innerWidth, controls: boxes.length, small, over, loose, boxed, flush, steal };
})()`;

/**
 * A phone's two surfaces, read from the page: where its groups and tiles
 * start (the one gutter), a fill as wide as the window with square corners
 * (a slab), tiles and their gaps, rows that end in more than one thing, a ⋯
 * or a verb drawn in a row, and words in a row under 13 px.
 */
const GEOMETRY = `(() => {
  const seen = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 1 && r.height > 1 && cs.visibility !== "hidden" && cs.display !== "none" && !e.closest(".drawer, .modal, .list-pane, .kos-pop, .sr-only"); };
  const all = (sel) => [...document.querySelectorAll(sel)].filter(seen);
  const lefts = [...new Set(all(".ops-page :is(.tile, .group-head, .settings-card-title, .setting-row)").map((e) => Math.round(e.getBoundingClientRect().left)))];
  const filled = (cs) => cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent";
  const slabs = [];
  for (const e of all(".list-row, .tile, .panel-row, .chats-item, .setting-row")) {
    for (const pseudo of [null, "::before"]) {
      const cs = getComputedStyle(e, pseudo);
      if (pseudo && cs.content === "none") continue;
      const w = pseudo ? parseFloat(cs.width) : e.getBoundingClientRect().width;
      if (filled(cs) && w >= innerWidth - 1 && parseFloat(cs.borderTopLeftRadius) === 0) slabs.push(e.className.toString().split(" ")[0] + (pseudo ?? ""));
    }
  }
  const gaps = [];
  for (const list of all(".tiles")) {
    const tiles = [...list.children].filter(seen).map((e) => e.getBoundingClientRect());
    for (let i = 1; i < tiles.length; i++) gaps.push(Math.round(tiles[i].top - tiles[i - 1].bottom));
  }
  const tiles = all(".tile").map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(innerWidth - r.right), parseFloat(getComputedStyle(e).borderTopLeftRadius)].join("/"); });
  // A row's end is one stack: a state, a time under it, never two things side by side and never a third.
  const trailing = all(".list-rows > .list-row").filter((row) => {
    const ends = [...row.querySelectorAll(":scope > .list-row-trail > *")].filter(seen).map((e) => e.getBoundingClientRect());
    return ends.length > 2 || (ends.length === 2 && ends[1].top < ends[0].bottom - 1);
  }).map((row) => row.dataset.rowId);
  const more = all(":is(.list-row, .tile, .chats-row) button").filter((b) => !b.matches("[data-row-main], .list-row-lead, .list-row-fold-btn, .tile-open") && !b.closest(".list-row-edit, .list-row-fold, .kos-ask")).map((b) => b.getAttribute("aria-label") || b.textContent);
  const small = [];
  for (const row of all(".list-row, .tile")) {
    const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const el = node.parentElement;
      if (!node.textContent.trim() || !seen(el)) continue;
      const px = parseFloat(getComputedStyle(el).fontSize);
      if (px < 13 && !el.closest(".project-mark, .face, .list-row-lead, .tile-lead")) small.push(node.textContent.trim().slice(0, 20) + " " + px);
    }
  }
  // Two hairlines with nothing between them: a row's own under one its group draws.
  const doubled = all(".list-rows > .list-row").filter((row) => parseFloat(getComputedStyle(row).borderBottomWidth) > 0 && getComputedStyle(row).backgroundImage !== "none").map((row) => row.dataset.rowId);
  // A time is never what a long line cuts.
  const cutTimes = all(".list-rows > .list-row .list-row-time").filter(seen).filter((t) => t.scrollWidth > t.clientWidth + 1 || t.getBoundingClientRect().right > innerWidth - 15).map((t) => t.textContent);
  return { lefts, slabs, gaps: [...new Set(gaps)], tiles: [...new Set(tiles)], trailing, cutTimes, more: [...new Set(more)], small: [...new Set(small)], doubled, wide: document.documentElement.scrollWidth - innerWidth, rows: all(".list-row, .tile, .chats-row, .setting-row").length };
})()`;

interface Geometry {
  lefts: number[];
  slabs: string[];
  gaps: number[];
  tiles: string[];
  trailing: string[];
  cutTimes: string[];
  more: string[];
  small: string[];
  doubled: string[];
  wide: number;
  rows: number;
}

/**
 * What scrolls on the way from each row to the root: `two` names a row's path that holds more than one scroller (a box whose
 * overflow scrolls and whose content is taller than it, or the document), `doc` whether the document scrolls, `full` whether the
 * page is one the window's height, `rootThumb` whether the kit's own thumb for the document is drawn. A field and a block of
 * code scroll their own words and are not a screen's scroller.
 */
const SCROLLERS = `(() => {
  const root = document.documentElement;
  const held = (e) => /hidden|clip/.test(getComputedStyle(e).overflowY);
  const doc = root.scrollHeight > innerHeight + 1 && !held(root) && !held(document.body);
  const scrolls = (e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1;
  const name = (e) => e.tagName.toLowerCase() + (typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\\s+/)[0] : "");
  const two = new Set();
  for (const row of document.querySelectorAll(".list-row, .tile, .chats-row, .setting-row, .turn, .panel-row, .side-link, .kos-menu-row, .term-line, .drawer-row")) {
    const box = row.getBoundingClientRect();
    if (box.width === 0 || box.right <= 0 || box.left >= innerWidth) continue;
    const path = [];
    for (let e = row.parentElement; e && e !== document.body; e = e.parentElement) if (!e.matches("textarea, pre, code, .kos-input") && scrolls(e)) path.push(name(e));
    if (doc) path.push("the document");
    if (path.length > 1) two.add(path.join(" in "));
  }
  const thumb = document.querySelector(".kos-thumb--fixed");
  return { two: [...two], doc, rootHeld: getComputedStyle(root).overflowY, full: !!document.querySelector(".ops-page--full") && !document.querySelector(".ops-page--files .finder--phone"), rootThumb: !!thumb && getComputedStyle(thumb).display !== "none" };
})()`;

/** The list pages, and whether each is of tiles. */
const LISTS: Array<[string, string, boolean]> = [
  ["Projects", "/projects", true],
  ["a project", "/project/bakery", false],
  ["Builds", "/builds", true],
  ["Artifacts", "/artifacts", true],
  ["Inbox", "/inbox", false],
  ["Runs", "/runs", false],
  ["Schedules", "/schedule", false],
  ["Files' folder", "/files/.", false],
  ["Memory", "/memory", false],
  ["Blobs", "/blobs", false],
  ["Secrets", "/secrets", false],
  ["Settings, General", "/settings/general", false],
];

/** A row or tile a finger holds, what its menu starts with, and whether it offers Select. */
const HELD: Array<[string, string, string, boolean]> = [
  ["a project", "/projects", ".tile", false],
  ["a build", "/builds", ".tile", false],
  ["an artifact", "/artifacts", ".tile", false],
  ["an ask", "/inbox", ".list-rows > .list-row", true],
  ["a run", "/runs", '.list-rows > .list-row[data-row-hold]', false],
  ["a schedule", "/schedule", ".list-rows > .list-row", false],
  ["a file", "/files/.", ".finder .list-row", true],
  ["a claim", "/memory", ".mem-rows .list-row", true],
  ["a blob", "/blobs", ".list-rows > .list-row", true],
  ["a chat", "/chats", ".chats-row[data-hold-id]", false],
];

interface Taps {
  wide: number;
  controls: number;
  small: string[];
  over: string[];
  /** Controls whose box hangs from something round them, not from themselves. */
  loose: string[];
  /** Links and chips in words that took a finger's box over the lines round them. */
  boxed: string[];
  /** Lists and sections on the page still drawn as a box. */
  flush: string[];
  /** Boxes that reach over a neighbour's drawn self and take its presses. */
  steal: string[];
}

describe.skipIf(!CHROME)("the dashboard under a finger at 390 px, in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
  let base = "";
  let ws: WebSocket;
  let n = 0;
  let session = "";
  const wait = new Map<number, (m: { result?: Record<string, unknown>; error?: { message: string } }) => void>();
  const raw = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const id = ++n;
      const timer = setTimeout(() => (wait.delete(id), reject(new Error(`Chrome did not answer ${method}`))), BOUND_MS);
      wait.set(id, (m) => (clearTimeout(timer), wait.delete(id), m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result ?? {})));
      ws.send(JSON.stringify({ id, method, params, sessionId: session }));
    });
  const value = async <T>(expression: string): Promise<T> => {
    const out = (await raw("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? "the page threw");
    return out.result.value;
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", jsx: "automatic", loader: { ".css": "text", ".svg": "text", ".woff2": "empty", ".woff": "empty", ".ttf": "empty" }, define: { "process.env.NODE_ENV": '"production"' }, plugins: [rawText] })).outputFiles[0]!.text;
    const answers = readFileSync(join(here, "phonetaps.fixture.json"), "utf8");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script>${CLOCK}window.ANSWERS = ${answers};${ASKED}</script></head><body><div id="root" data-phone=""></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-phonetaps-chrome-"));
    const port = 9800 + Math.floor(Math.random() * 150);
    chrome = spawn(CHROME!, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=500,900", "--no-first-run", "--use-mock-keychain", "--hide-scrollbars", "about:blank"], { stdio: "ignore", detached: true });
    let version: { webSocketDebuggerUrl: string } | undefined;
    for (let i = 0; i < 300 && !version; i++) {
      version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json() as Promise<{ webSocketDebuggerUrl: string }>).catch(() => undefined);
      if (!version) await pause(100);
    }
    ws = new WebSocket(version!.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    // The fixture's zone: its owner's time zone is UTC too.
    await raw("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] });
  }, 90_000);

  afterAll(async () => {
    ws?.close();
    host?.close();
    // Its whole group gone first, then the profile: a helper writes it until it has gone.
    await stopChrome(chrome, profile);
  });

  it("opens a row that only opens from its lead's middle and edge: the lead takes no finger's box of its own", async () => {
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/inbox` });
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>("typeof window.mountRow === 'function'")) && Date.now() < end; await pause(100));
    await value("(window.mountRow(), true)");
    await pause(300);
    const lead = await value<{ x: number; y: number; right: number }>(`(() => { const r = document.querySelector("#lone-row span.list-row-lead").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, right: r.right }; })()`);
    for (const x of [lead.x, lead.right - 1, lead.right + 3]) {
      for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x, y: lead.y, button: "left", clickCount: 1 });
    }
    expect(await value<number>("window.rowOpened")).toBe(3);
  });

  for (const [what, route, press] of ROUTES) {
    it(`${what}: no wider than the window, every control a 44 px box of its own, no two boxes overlapping`, async () => {
      await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#${route}` });
      if (press) {
        for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`!!document.querySelector(".page-bar")`)) && Date.now() < end; await pause(100));
        await pause(600);
        // A press that takes several steps is waited for, so what is measured is where it ends.
        await value(`Promise.resolve(${press}).then(() => true)`);
      }
      let m: Taps | undefined;
      // Drawn once its reads are in: the same controls twice running.
      for (let last = -1, end = Date.now() + BOUND_MS; Date.now() < end; await pause(300)) {
        m = await value<Taps>(MEASURE).catch(() => undefined);
        if (m && m.controls > 0 && m.controls === last) break;
        last = m?.controls ?? -1;
      }
      expect(m).toBeDefined();
      expect(m!.wide).toBe(0);
      expect(m!.small).toEqual([]);
      expect(m!.over).toEqual([]);
      expect(m!.loose).toEqual([]);
      expect(m!.boxed).toEqual([]);
      expect(m!.flush).toEqual([]);
      expect(m!.steal).toEqual([]);
      // One scroller to a screen, seen in a window short enough that whatever can scroll does: from any row up to the root at
      // most one thing scrolls, the document counted, and under a page the window's height the document is not it.
      await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 420, deviceScaleFactor: 1, mobile: true });
      await pause(400);
      const scroll = await value<{ two: string[]; doc: boolean; rootHeld: string; full: boolean; rootThumb: boolean }>(SCROLLERS);
      await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      expect(scroll.two).toEqual([]);
      if (scroll.full) expect(scroll.doc).toBe(false);
      // Held by rule, not by the page happening to fit: an installed app's window is measured short of its screen, and a root left to scroll does.
      if (scroll.full) expect(scroll.rootHeld, "the root's overflow under a page the window's height").toBe("hidden");
      // And one indicator: the document's is the platform's under a finger, so ours is not drawn beside it.
      expect(scroll.rootThumb).toBe(false);
    }, 60_000);
  }
  // A held root cannot be scrolled to what hangs under it, so in a short window nothing of a chat may: seen at each size with a
  // six-line draft, and with the ask that waits in the chat brought to its buttons.
  for (const [route, chat] of [["/chats/primary%3Aowner", "primary:owner"], ["/project/bakery/project%3Abakery", "project:bakery"], ["/blobs/recap", "agent:recap"]] as const) {
    for (const [width, height] of [[390, 420], [390, 300], [600, 280], [700, 340], [860, 260], [844, 390]] as const) {
      it(`${route} at ${width} by ${height}: the bar, the thread and a six-line composer end inside the window`, async () => {
        await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
        await raw("Page.navigate", { url: `${base}/?n=${Math.random()}&ask=${encodeURIComponent(chat)}#${route}` });
        for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`!!document.querySelector(".chats-composer textarea") && !!document.querySelector(".chats-thread .kos-ask button")`)) && Date.now() < end; await pause(100));
        await value(`(() => { const t = document.querySelector(".chats-composer textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, "one\\ntwo\\nthree\\nfour\\nfive\\nsix"); t.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
        await pause(500);
        // The box is at its height, rather than on its way to it.
        await value(`Promise.allSettled(document.querySelector(".chats-composer").getAnimations({ subtree: true }).filter((a) => a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished)).then(() => true)`);
        const m = await value<{ window: number; root: string; doc: number; bar: number; thread: [number, number]; composer: [number, number]; send: number; lines: number; asks: Array<{ name: string; top: number; bottom: number }> }>(`(() => {
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          const thread = document.querySelector(".chats-thread");
          // Each of the ask's controls, brought into the thread's room in its turn.
          const asks = [...thread.querySelectorAll(".kos-ask button")].map((b) => {
            b.scrollIntoView({ block: "nearest" });
            const r = b.getBoundingClientRect();
            return { name: b.textContent.trim(), top: r.top, bottom: r.bottom };
          });
          const t = document.querySelector(".chats-composer textarea");
          const sends = [...document.querySelectorAll(".chats-composer button")].map((b) => b.getBoundingClientRect()).filter((r) => r.width > 0);
          return {
            window: innerHeight,
            root: getComputedStyle(document.documentElement).overflowY,
            doc: document.documentElement.scrollHeight,
            bar: box(".chats-view-head").bottom,
            thread: [thread.getBoundingClientRect().top, thread.getBoundingClientRect().bottom],
            composer: [box(".chats-composer").top, box(".chats-composer").bottom],
            send: Math.max(...sends.map((r) => r.bottom)),
            lines: t.clientHeight,
            asks,
          };
        })()`);
        await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        expect(m.root).toBe("hidden");
        expect(m.doc).toBeLessThanOrEqual(m.window);
        // Nothing under the foot, to the pixel: the composer's box and every button in it.
        expect(m.composer[1], "the composer's foot").toBeLessThanOrEqual(m.window + 0.01);
        expect(m.send, "the composer's buttons").toBeLessThanOrEqual(m.window + 0.01);
        // The draft really is several lines, and the thread keeps a finger's height between the bar and it.
        expect(m.lines).toBeGreaterThan(50);
        expect(m.thread[0]).toBeGreaterThanOrEqual(m.bar - 0.01);
        expect(m.thread[1]).toBeLessThanOrEqual(m.composer[0] + 0.01);
        expect(m.thread[1] - m.thread[0], "the thread's room").toBeGreaterThanOrEqual(44);
        // The ask's buttons come whole into that room.
        expect(m.asks.length, "the chat's ask").toBeGreaterThanOrEqual(2);
        expect(m.asks.filter((b) => b.top < m.thread[0] - 0.5 || b.bottom > m.thread[1] + 0.5)).toEqual([]);
      }, 60_000);
    }
  }
  it("a six-line draft typed upright still scrolls to its last line once the phone is turned", async () => {
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#/chats/primary%3Aowner` });
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`!!document.querySelector(".chats-composer textarea")`)) && Date.now() < end; await pause(100));
    await value(`(() => { const t = document.querySelector(".chats-composer textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, "one\\ntwo\\nthree\\nfour\\nfive\\nsix"); t.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await pause(300);
    const box = (): Promise<{ over: number; scrolls: string }> => value(`(() => { const t = document.querySelector(".chats-composer textarea"); return { over: t.scrollHeight - t.clientHeight, scrolls: getComputedStyle(t).overflowY }; })()`);
    expect(await box()).toEqual({ over: 0, scrolls: "hidden" });
    await raw("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
    await pause(400);
    const turned = await box();
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    expect(turned.over).toBeGreaterThan(20);
    expect(turned.scrolls).toBe("auto");
  }, 60_000);

  const show = async (route: string, width = 390): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: true });
    await raw("Page.navigate", { url: `${base}/?n=${Math.random()}#${route}` });
    for (let last = -1, end = Date.now() + BOUND_MS; Date.now() < end; await pause(300)) {
      const rows = await value<number>(`document.querySelectorAll(".list-row, .tile, .chats-row, .setting-row").length`).catch(() => -1);
      if (rows > 0 && rows === last) break;
      last = rows;
    }
    await pause(400);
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
    ["/settings/extensions/mcp", ["KOS asks before each of a server's tools runs, until you mark that tool safe."]],
    ["/settings/system", ["Stops every turn and scheduled job until you resume.", "Waits until no chat is mid-turn and no build is running."]],
    ["/settings/models", ["API key, billed by use", ", your subscription"]],
    ["/settings/devices", ["Asks before a session, unless you chose Always allow or Auto's Start sessions too. Click or type on it to pause."]],
    ["/settings/extensions", ["KOS's own start on; ones you install start off."]],
    ["/schedule/Weekend%20menu%20post", ["Kept when you edit the schedule.", "Posts without asking, even after reading what guests wrote. Where others read, other words or another place ask first."]],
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
    ["what clearing a schedule's saved yeses did", "/schedule/Weekend%20menu%20post", ["Clear saved permissions", ".confirm-pop .btn--danger"], ["There was nothing saved."]],
    ["that a blob's name is for good", "/blobs/new", [], ["Letters, digits, dashes; can't change later."]],
  ];
  for (const [what, route, presses, lines] of SAID_AFTER) {
    it(`${route}: a phone says ${what}`, async () => {
      await show(route);
      for (const words of presses) {
        for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`!!(${byWords(words)})`)) && Date.now() < end; await pause(100));
        // Brought into view first, and pressed once that scroll is over: a scroll shuts what a press opens.
        await value(`((${byWords(words)}).scrollIntoView({ block: "center" }), true)`);
        await pause(300);
        await value(`((${byWords(words)}).click(), true)`);
        await pause(400);
      }
      for (const line of lines) {
        for (const end = Date.now() + 3000; !(await seenText(line)) && Date.now() < end; await pause(100));
        expect(await seenText(line), line).toBe(true);
      }
    }, 30_000);
  }

  // A count is state: a phone shows it, and leaves out only one the page already says, beside its title or on the chosen chip.
  const counts = (selector: string): Promise<{ text: string; shown: boolean }[]> =>
    value(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((c) => ({ text: c.textContent.trim(), shown: c.getBoundingClientRect().width > 0 }))`);
  it("/inbox: each group says how many it holds, and what waits is counted from the Decided tab too", async () => {
    await show("/inbox");
    const bar = await counts(".page-bar-title .count");
    expect(bar.map((c) => c.shown)).toEqual([true]);
    const groups = await counts(".group-head .group-title > .count");
    expect(groups.length).toBeGreaterThan(0);
    // Said beside the title, so not again on the group that is the whole list, nor on the tab that is the page, nor on All while it is that same figure: the page says
    // which (Count's said), and a count it has not marked shows wherever it sits.
    expect((await counts('.list-pages .list-page[aria-current="page"] .count')).map((c) => c.shown)).toEqual([false]);
    expect(await counts(".list-filter-bar .chips > button:first-child > .count")).toEqual([{ text: bar[0]!.text, shown: false }]);
    expect((await counts(".count[data-said]")).length).toBe(3);
    expect(groups).toEqual([{ text: bar[0]!.text, shown: false }]);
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
      for (const end = Date.now() + 3000; !(await value<boolean>(`!!document.querySelector(".list-bulk")`)) && Date.now() < end; await pause(100));
      expect(await value<boolean>(`!!document.querySelector(".list-bulk")`)).toBe(true);
      const groups = await counts(".group-head .group-title > .count");
      expect(groups.length).toBeGreaterThan(0);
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
      const at = name.getBoundingClientRect(), label = name.parentElement.getBoundingClientRect(), ctl = r.querySelector(":scope > .setting-ctl").getBoundingClientRect(), row = r.getBoundingClientRect();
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
        for (const end = Date.now() + BOUND_MS; !(await places()).some((r) => r.box) && Date.now() < end; await pause(100));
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
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`!!${door}`)) && Date.now() < end; await pause(100));
    expect(await seenText("Past the limits the oldest messages drop off")).toBe(false);
    const hit = await value<{ w: number; h: number; sameLine: boolean }>(`(() => { const b = ${door}; const n = b.previousElementSibling.getBoundingClientRect(); const r = getComputedStyle(b, "::after"); const ink = b.querySelector("svg").getBoundingClientRect(); return { w: parseFloat(r.width), h: parseFloat(r.height), sameLine: ink.top >= n.top - 1 && ink.bottom <= n.bottom + 1 && n.height < 30 }; })()`);
    expect(hit.w).toBeGreaterThanOrEqual(43.5);
    expect(hit.h).toBeGreaterThanOrEqual(43.5);
    expect(hit.sameLine).toBe(true);
    await value(`(${door}.click(), true)`);
    await pause(700);
    expect(await seenText("Past the limits the oldest messages drop off")).toBe(true);
    expect(await value<string>(`${door}.getAttribute("aria-expanded")`)).toBe("true");
    // The whole row's width, as the line of fact has: not a column beside the control.
    expect(await value<number>(`Math.round(document.querySelector(".setting-desc--about").getBoundingClientRect().width)`)).toBe(390 - 32);
    // Shut again, its words go once they have closed.
    await value(`(${door}.click(), true)`);
    await pause(700);
    expect(await value<number>(`document.querySelectorAll(".setting-desc--about").length`)).toBe(0);
  });

  it("/settings/security: a card's state ends its heading's line, and the fact that waits on the owner leads the page", async () => {
    await show("/settings/security");
    const head = `[...document.querySelectorAll(".settings-card-head")].find((h) => h.querySelector(".settings-card-title").textContent === "Vault")`;
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`!!(${head})?.querySelector(".settings-card-action")`)) && Date.now() < end; await pause(100));
    const at = await value<{ title: number[]; pill: number[] }>(`(() => { const h = ${head}; const t = h.querySelector(".settings-card-title").getBoundingClientRect(); const a = h.querySelector(".settings-card-action").getBoundingClientRect(); return { title: [t.top, t.bottom], pill: [a.top, a.bottom, a.right] }; })()`);
    expect(Math.abs((at.title[0]! + at.title[1]!) / 2 - (at.pill[0]! + at.pill[1]!) / 2)).toBeLessThan(3);
    expect(Math.round(at.pill[2]!)).toBe(390 - 16);
    const tiles = await value<string[]>(`[...document.querySelectorAll(".status-tile")].filter((t) => t.getBoundingClientRect().height > 0).map((t) => t.querySelector("dt").textContent.trim())`);
    expect(tiles).toEqual(["Token"]);
  });

  it("/settings/general: a borderless button ends its word on the gutter the boxed controls end on", async () => {
    await show("/settings/general");
    const copy = `[...document.querySelectorAll('[data-field="Owner id"] .setting-ctl button')].find((b) => b.textContent.trim() === "Copy")`;
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`!!(${copy})`)) && Date.now() < end; await pause(100));
    const ink = await value<number>(`(() => { const b = ${copy}; const r = document.createRange(); r.selectNodeContents(b); return r.getBoundingClientRect().right; })()`);
    expect(Math.abs(ink - (390 - 16))).toBeLessThanOrEqual(1);
  });

  it("/settings/general: how a setting works is drawn at no width until its mark is pressed, a desk's included", async () => {
    const door = `document.querySelector('[data-field="Standing rules"] .setting-about')`;
    for (const width of [390, 1100]) {
      await show("/settings/general", width);
      for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`!!${door}`)) && Date.now() < end; await pause(100));
      expect(await value<number>(`document.querySelectorAll(".setting-desc--about, .setting-desc").length`)).toBe(0);
      await value(`(${door}.click(), true)`);
      await pause(200);
      expect(await value<number>(`document.querySelectorAll('[data-field="Standing rules"] .setting-desc--about').length`)).toBe(1);
    }
  });

  for (const [what, route, tiled] of LISTS) {
    it(`${what}: one gutter, no square slab, one stack at a row's end, no ⋯ in a row, nothing under 13 px`, async () => {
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
      if (tiled) {
        // A tile: the gutter each side, rounded, 12 from the next.
        expect(g.tiles).toEqual(["16/16/14"]);
        expect(g.gaps.every((gap) => gap === 12)).toBe(true);
      }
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
        await pause(500);
        expect(await items()).toEqual([]);
        expect(await value<number>(`document.querySelectorAll(".list-row.is-chosen, .list-bulk").length`)).toBeGreaterThan(0);
        // Chosen, not opened: the press went to the menu's row, not through it.
        expect(await value<string>("location.hash + '|' + document.querySelectorAll('.list-pane, .drawer, .term').length")).toBe(`${before}|0`);
        return;
      }
      await pause(340);
      // The page afresh, its menu gone: a tap on the same row opens it.
      await show(route);
      expect(await items()).toEqual([]);
      const again = (await middle(selector))!;
      await touch("touchStart", again.x, again.y);
      await pause(40);
      await touch("touchEnd", again.x, again.y);
      await pause(600);
      expect(await value<string>("location.hash + '|' + document.querySelectorAll('.list-pane, .drawer, .term').length")).not.toBe(`${before}|0`);
    }, 60_000);
  }
});
