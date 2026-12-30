import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME } from "./chromepage.js";
import { go, page, PAGES, startPhone } from "./phone.fixture.js";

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

const { raw, value, pass, until } = page;

/**
 * Opens a chat's Configure sheet from its name, held, and does `then` in it,
 * given what opens a row of its by the row's name. A sheet
 * scrolls, and a control its foot cuts through is a box under 44 by where
 * the scroll happens to stop, not by how it is drawn: the body is made
 * shorter until its foot cuts through none.
 */
const CONFIGURE = `async (then) => {
  const wait = (ms) => window.__pass(ms);
  document.querySelector('.chat-head .hold-more')?.click();
  await wait(300);
  [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.includes("Configure"))?.click();
  await wait(600);
  const head = (name) => [...document.querySelectorAll(".draft-drawer button.value-row-head")].find((e) => e.querySelector(".value-row-name").textContent === name);
  await then(async (name) => {
    if (!head(name)) head("More")?.click();
    await wait(600);
    head(name).click();
    await wait(600);
  });
  await wait(600);
  const body = document.querySelector(".draft-drawer .drawer-body");
  // The row opened is brought into view by a smooth scroll, which the browser times itself and __pass does not put
  // forward: still running, it left the body a pixel down from here. Held at the top until it has stayed there.
  for (let since = document.timeline.currentTime; document.timeline.currentTime - since < 400; await new Promise(requestAnimationFrame)) {
    if (body.scrollTop === 0) continue;
    body.scrollTop = 0;
    since = document.timeline.currentTime;
  }
  for (let i = 0; i < 6; i++) {
    const { top, bottom } = body.getBoundingClientRect();
    const cut = [...body.querySelectorAll('button, [role="switch"]')].filter((e) => !e.closest("[inert]")).map((e) => e.getBoundingClientRect()).map((r) => ({ y: (r.top + r.bottom) / 2, half: Math.max(22, r.height / 2) })).find((r) => r.y - r.half < bottom - 1 && r.y + r.half > bottom + 1);
    if (!cut) break;
    body.style.flex = "none";
    body.style.height = cut.y - cut.half - top + "px";
    await wait(100);
  }
}`;

/**
 * On Files' workspace folder: a finger's tap on a row (a press scripted with
 * `click()` alone is a pointer's, which only points), then `then`.
 */
const FILES = `async (name, then) => {
  const wait = (ms) => window.__pass(ms);
  const tap = (el) => { el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" })); el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" })); el.click(); };
  const row = (n) => [...document.querySelectorAll(".finder [data-row-id]")].find((r) => r.dataset.rowId === n)?.querySelector("[data-row-main]");
  const menu = async (bar, label) => { (document.querySelector(bar + ' [aria-label="More"]') ?? [...document.querySelectorAll(bar + " button")].find((b) => b.textContent === "More"))?.click(); await wait(300); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.includes(label))?.click(); await wait(200); };
  for (let i = 0; i < 50 && !row(name); i++) await wait(100);
  await then({ tap, row, menu, wait });
}`;

/** Each page, and a pane or menu opened on it: [what it is, its address, what is pressed there]. */
const ROUTES: Array<[string, string, string?]> = [
  ...PAGES.map((r): [string, string] => [r, r]),
  ["a project's chat", "/project/bakery/project%3Abakery"],
  // Scrolled to its foot, so its files are whole: a sheet at rest cuts the row at its edge, as any scroller does.
  ["a project's panel, a sheet", "/project/bakery/project%3Abakery", `(async () => { document.querySelector(".chats-panel-toggle")?.click(); await window.__pass(900); const p = document.querySelector(".project-panel"); p.scrollTop = p.scrollHeight; })()`],
  ["a project's menu", "/project/bakery", `document.querySelector('.page-bar [aria-label="More"]')?.click()`],
  ["a project's details", "/projects", `(async () => { document.querySelector('[aria-label="More for Bakery"]')?.click(); await window.__pass(300); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.trim() === "Details")?.click(); })()`],
  ["a project edited", "/project/bakery", `(async () => { document.querySelector('.page-bar [aria-label="More"]')?.click(); await window.__pass(300); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent === "Edit")?.click(); })()`],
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
  ["the message box's menu", "/chats/primary%3Aowner", `(async () => { document.querySelector(".composer-plus")?.click(); await window.__pass(300); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.includes("Model and mode"))?.click(); })()`],
  ["a chat's Configure sheet", "/chats/primary%3Aowner", `(${CONFIGURE})(async (open) => { await open("Mode"); [...document.querySelectorAll(".draft-drawer .chips button")].find((e) => e.textContent === "Auto").click(); })`],
  ["the sheet's tools", "/chats/primary%3Aowner", `(${CONFIGURE})((open) => open("Tools"))`],
  ["a new secret's sheet", "/secrets", `(async () => { document.querySelector(".page-bar-acts > .icon-btn:last-child").click(); await window.__pass(600); [...document.querySelectorAll(".draft-drawer button.value-row-head")].at(-1).click(); await window.__pass(600); })()`],
  ["a panel's All over its first row", "/home", `document.querySelector('[aria-label="All of Chats"]')?.scrollIntoView({ block: "center" })`],
  ["the Overview's rows", "/home", `[...document.querySelectorAll(".panel-row")].at(-1)?.scrollIntoView({ block: "center" })`],
  ["a schedule's drawer", "/schedule/kos.backup"],
  ["a new blob's drawer", "/blobs/new"],
  ["the rates, as a page", "/usage", `(async () => { document.querySelector('.page-bar [aria-label="More"]')?.click(); await window.__pass(300); [...document.querySelectorAll(".kos-menu-row")].find((e) => e.textContent.includes("Rates"))?.click(); })()`],
];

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
  beforeAll(startPhone, 90_000);
  afterAll(() => page.stop());

  it("opens a row that only opens from its lead's middle and edge: the lead takes no finger's box of its own", async () => {
    await go("/inbox");
    await until("typeof window.mountRow === 'function'");
    await value("(window.mountRow(), true)");
    await pass(300);
    const lead = await value<{ x: number; y: number; right: number }>(`(() => { const r = document.querySelector("#lone-row span.list-row-lead").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, right: r.right }; })()`);
    for (const x of [lead.x, lead.right - 1, lead.right + 3]) {
      for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x, y: lead.y, button: "left", clickCount: 1 });
    }
    expect(await value<number>("window.rowOpened")).toBe(3);
  });

  for (const [what, route, press] of ROUTES) {
    it(`${what}: no wider than the window, every control a 44 px box of its own, no two boxes overlapping`, async () => {
      await go(route);
      await until(`!!document.querySelector(".page-bar, .chat-head")`);
      await pass(600);
      // A press that takes several steps is waited for, so what is measured is where it ends.
      if (press) await value(`Promise.resolve(${press}).then(() => window.__pass(300))`);
      const m = await value<Taps>(MEASURE);
      expect(m.controls).toBeGreaterThan(0);
      expect(m.wide).toBe(0);
      expect(m.small).toEqual([]);
      expect(m.over).toEqual([]);
      expect(m.loose).toEqual([]);
      expect(m.boxed).toEqual([]);
      expect(m.flush).toEqual([]);
      expect(m.steal).toEqual([]);
      // One scroller to a screen, seen in a window short enough that whatever can scroll does: from any row up to the root at
      // most one thing scrolls, the document counted, and under a page the window's height the document is not it.
      await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 420, deviceScaleFactor: 1, mobile: true });
      await pass(400);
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
        await go(route, `&ask=${encodeURIComponent(chat)}`);
        await until(`!!document.querySelector(".chats-composer textarea") && !!document.querySelector(".chats-thread .kos-ask button")`);
        await value(`(() => { const t = document.querySelector(".chats-composer textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, "one\\ntwo\\nthree\\nfour\\nfive\\nsix"); t.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
        await pass(500);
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
            bar: box(".chat-head").bottom,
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
    await go("/chats/primary%3Aowner");
    await until(`!!document.querySelector(".chats-composer textarea")`);
    await value(`(() => { const t = document.querySelector(".chats-composer textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, "one\\ntwo\\nthree\\nfour\\nfive\\nsix"); t.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await pass(300);
    const box = (): Promise<{ over: number; scrolls: string }> => value(`(() => { const t = document.querySelector(".chats-composer textarea"); return { over: t.scrollHeight - t.clientHeight, scrolls: getComputedStyle(t).overflowY }; })()`);
    expect(await box()).toEqual({ over: 0, scrolls: "hidden" });
    await raw("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
    await pass(400);
    const turned = await box();
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    expect(turned.over).toBeGreaterThan(20);
    expect(turned.scrolls).toBe("auto");
  }, 60_000);
});
