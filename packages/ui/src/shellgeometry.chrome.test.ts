import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, leap } from "./chromepage.js";
import { type Box, DESK, PHONE, SAFE, WIDE, box, frame, open, page, touch } from "./shell.fixture.js";

/**
 * Where the dashboard's own frame puts things, read from the page in a real
 * Chrome: the whole app as main.tsx draws it, its reads answered from
 * phonetaps.fixture.json (a read can be held, to see what waits for it, or
 * changed, to give a page something to show).
 *
 * - What is docked at a window's foot (a rail's foot row, the sidebar's
 *   status, a composer, Files' Trash) ends one foot inset over the window's
 *   edge, the same room as over it in its row, and a home indicator's
 *   inset adds nothing to that (--safe-bottom is 0: the owner's call).
 * - Settings holds its place while it is read: the bar, the rail and the
 *   pane's strip and cards are where the read page has them.
 * - The Overview's Failed card: its rows, its strip and its foot share the
 *   card's edges, the row's action under the head's link, the trail's gap
 *   between how long and what to do.
 * - Usage draws its series in the Overview's spend card's colours.
 * - The window's height. Chrome cannot be an installed app (its display mode
 *   is not emulated), so what an installed app is given is read from the
 *   sheet's own cascade.
 *
 * A finger's swipes are in shelledges.chrome.test.ts.
 *
 * Nothing here leans on hover: every figure is read from boxes, with the
 * pointer wherever the last test left it. Skipped without Chrome.
 */


const { value, pass, until } = page;

/** The first card of a Settings tab's pane, where it is drawn. */
const WAITS = `document.querySelector('.set-pane [role="status"][aria-label="Loading"]')`;
const FIRST_CARD = `(() => { const r = document.querySelector(".set-pane .settings-card").getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`;

describe.skipIf(!CHROME)("the dashboard's frame, in a real Chrome", () => {
  beforeAll(async () => {
    await page.start();
  }, 90_000);
  afterAll(() => page.stop());

  /**
   * A foot: the page it is on, its last control, the row that holds it, and
   * what it is docked in when that is not the window. `over` is the room
   * over the control in its row, when the row is the control's alone.
   */
  const FEET: Array<{ what: string; route: string; last: string; row?: string; dock?: string; phone?: "menu" | false }> = [
    { what: "the chats rail's foot row", route: "/chats", last: ".chats-foot-btn", row: ".chats-foot", phone: false },
    { what: "the sidebar's status", route: "/chats", last: ".side-foot > :last-child", dock: ".side", phone: "menu" },
    { what: "a chat's composer", route: "/chats/primary%3Aowner", last: ".composer-box", row: ".chats-composer" },
    // A project's chat: its composer, or under it in a narrow window the strip of what the project made, folded to its one row (a phone's is in the panel its header opens).
    { what: "a project chat's last row", route: "/project/bakery/project%3Abakery", last: ".chats-view .composer-box, .chats-view .artifact-strip > .drawer-row, .chats-view .artifact-strip .collapse-body" },
    { what: "Files' Trash", route: "/files", last: ".finder-side-foot .finder-side-item", phone: false },
  ];
  for (const [name, size, safe] of [["a desk", DESK, 0], ["a phone", PHONE, 0], ["a phone with a home indicator", PHONE, SAFE], ["a wide window with a home indicator", WIDE, 20]] as const) {
    for (const foot of FEET) {
      if (size === PHONE && foot.phone === false) continue;
      it(`${foot.what} on ${name}: its foot inset over the window's edge${safe ? ", the home indicator's inset not added" : ""}`, async () => {
        await frame(size, safe);
        await open(foot.route, foot.last);
        if (size === PHONE && foot.phone === "menu") {
          await value(`(document.querySelector('[aria-controls="side-drawer"]').click(), true)`);
          await until(`document.querySelector(".side").classList.contains("is-open") && Math.abs(boxOf(".side").x) < 0.5`, "the menu out");
        }
        const inset = await value<number>("footInset()");
        expect(inset).toBeGreaterThan(0);
        const last = (await box(foot.last))!;
        // A message box has the gutter's room under it but on a phone, where it is a foot as any other.
        const under = (await value<boolean>(`[...document.querySelectorAll(${JSON.stringify(foot.last)})].filter((x) => x.getBoundingClientRect().height > 0).at(-1).matches(".composer-box")`)) ? await value<number>("boxFoot()") : inset;
        if (size === PHONE) expect(under).toBe(inset);
        else if (foot.row === ".chats-composer") expect(under).toBe(16);
        const dock = foot.dock ? (await box(foot.dock))! : { x: 0, y: 0, w: size.width, h: size.height };
        // What it is docked in reaches the window's foot.
        expect(dock.y + dock.h).toBeCloseTo(size.height, 0);
        expect(dock.y + dock.h - (last.y + last.h), "under the last control").toBeCloseTo(under, 0);
        if (foot.row) {
          // The same room over it, inside its row's own edge (a hairline, when it draws one).
          const over = await value<number>(`(() => { const row = [...document.querySelectorAll(${JSON.stringify(foot.row)})].filter((x) => x.getBoundingClientRect().height > 0).at(-1); const top = row.getBoundingClientRect().top + parseFloat(getComputedStyle(row).borderTopWidth); return boxOf(${JSON.stringify(foot.last)}).y - top; })()`);
          expect(over, "over the last control").toBeCloseTo(inset, 0);
        }
      }, 60_000);
    }
  }

  for (const [name, size] of [["a desk", DESK], ["a phone", PHONE]] as const) {
    it(`Settings on ${name} holds its place while it is read: the bar, the rail and the pane's strip where the read page has them`, async () => {
      await frame(size);
      await open("/chats", ".chats-list :is(.chats-item, .list-row)");
      // Every read of Settings waits: the page is drawn with none of them in.
      await value(`(window.HOLD = "^/api/(settings|secrets|connections|devices)", location.hash = "#/settings/models", true)`);
      await until(`!!document.querySelector('.set-pane [role="status"][aria-label="Loading"]')`, "the pane's skeleton");
      await pass(300);
      const waiting = { bar: await box(".page-bar"), side: await box(".set-side"), strip: await box(".set-pane > .status-strip"), card: await value<Box>(FIRST_CARD), title: await value<string>(`document.querySelector(".page-bar").textContent`) };
      // Nothing that waits is in the rail's column or over the whole window: it is the pane's.
      expect(await value<boolean>(`[...document.querySelectorAll(".skeleton")].every((s) => !!s.closest(".set-pane"))`)).toBe(true);
      // Where the first card is, waiting and read, from the reads' coming to where it rests.
      const way = await page.during<{ y: number; waits: boolean }>("window.HOLD = null", `{ y: ${FIRST_CARD}.y, waits: !!${WAITS} }`, `!${WAITS} && !!document.querySelector(".set-pane .status-strip")`);
      await pass(900);
      const read = { bar: await box(".page-bar"), side: await box(".set-side"), strip: await box(".set-pane > .status-strip"), card: await value<Box>(FIRST_CARD), title: await value<string>(`document.querySelector(".page-bar").textContent`) };
      expect(waiting.title).toBe(read.title);
      for (const part of ["bar", "side", "strip"] as const) {
        // A phone draws neither the rail beside the pane nor the strip of facts over it.
        if (size === PHONE && (part === "side" || part === "strip")) continue;
        for (const k of ["x", "y", "w", "h"] as const) expect(waiting[part]![k], `${part} ${k}`).toBeCloseTo(read[part]![k], 0);
      }
      // The first card starts where the read one does, as wide; how tall is its rows'.
      for (const k of ["x", "w"] as const) expect(waiting.card![k], `card ${k}`).toBeCloseTo(read.card![k], 0);
      if (size !== PHONE) {
        expect(waiting.card!.y, "card y").toBeCloseTo(read.card!.y, 0);
        return;
      }
      // A phone keeps of the strip only a fact that waits on the owner, known once read (here, no provider key). It never
      // moves the cards at once. Read for the first time, it opens to its height from where the first card waited: the card
      // is first drawn where it waited, and is seen on its way down before it rests under the strip.
      const kept = (await box(".set-pane .status-kept"))!;
      expect(kept.h).toBeGreaterThan(20);
      expect(kept.y).toBeCloseTo(waiting.card!.y, 0);
      expect(read.card!.y).toBeCloseTo(kept.y + kept.h, 0);
      expect(way.find((at) => !at.waits)!.y, "the card's first frame").toBeLessThan(waiting.card!.y + 8);
      expect(leap(way.map((at) => at.y)), `the card's longest step: ${way.map((at) => Math.round(at.y)).join()}`).toBeLessThan(0.4);
      // Opened again, the page is drawn from what it kept: the strip is there with the first frame, before KOS answers, and nothing moves when it does.
      await value(`(location.hash = "#/chats", true)`);
      await until(`!document.querySelector(".set-pane")`, "Settings left");
      await value(`(window.HOLD = "^/api/(settings|secrets|connections|devices)", location.hash = "#/settings/models", true)`);
      await until(`!!document.querySelector(".set-pane .settings-card")`, "the kept page");
      // The strip is in the page as it is first drawn; where things rest is read once the page's own arrival is over, the reads still held.
      // Its whole height in that same first look: a strip opening from nothing on a second visit would be caught here.
      const drawn = await value<{ kept: number; loading: boolean }>(`({ kept: document.querySelector(".set-pane .status-kept")?.offsetHeight ?? 0, loading: !!document.querySelector('.set-pane [role="status"][aria-label="Loading"]') })`);
      expect(drawn.loading).toBe(false);
      expect(drawn.kept, "the kept strip, in the first frame").toBeCloseTo(kept.h, 0);
      await pass(600);
      const first = await value<{ kept: number; card: number }>(`({ kept: document.querySelector(".set-pane .status-kept")?.getBoundingClientRect().height ?? 0, card: ${FIRST_CARD}.y })`);
      expect(first.kept, "the kept strip, before the read").toBeCloseTo(kept.h, 0);
      expect(first.card).toBeCloseTo(read.card!.y, 0);
      await value(`(window.HOLD = null, true)`);
      await pass(600);
      expect((await value<Box>(FIRST_CARD)).y, "card y, once read again").toBeCloseTo(read.card!.y, 0);
    }, 60_000);

    it(`Settings on ${name}: a tab's own late reads hold their place too (Devices, Connections' accounts, System's version)`, async () => {
      await frame(size);
      // From another page, so Settings reads its devices as the tab opens: once the page has them the tab draws them at once, with nothing to wait for.
      await open("/chats", ".chats-list :is(.chats-item, .list-row)");
      for (const [tab, hold, waitingSel, readSel] of [
        // A phone draws no strip where nothing waits on the owner (no device is behind): its first card is what holds its place.
        size === PHONE
          ? ["devices", "^/api/devices", ".set-pane .settings-card[aria-hidden]", ".set-pane .settings-card:not([role]):not([aria-hidden])"]
          : ["devices", "^/api/devices", '.set-pane > .status-strip[role="status"]', ".set-pane > .status-strip:not([role])"],
        ["connections", "^/api/connections", '.set-pane .settings-card[role="status"]', ".set-pane .settings-card:not([role]):not([aria-hidden])"],
      ] as const) {
        await value(`(window.HOLD = ${JSON.stringify(hold)}, location.hash = "#/settings/${tab}", true)`);
        await until(`!!document.querySelector(${JSON.stringify(waitingSel)})`, `${tab}'s skeleton`);
        await pass(300);
        const waiting = await value<Box>(`(() => { const r = document.querySelector(${JSON.stringify(waitingSel)}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
        await value(`(window.HOLD = null, true)`);
        await until(`!document.querySelector('.set-pane [role="status"][aria-label="Loading"]') && !!document.querySelector(${JSON.stringify(readSel)})`, `${tab} read`);
        await pass(300);
        const read = await value<Box>(`(() => { const r = document.querySelector(${JSON.stringify(readSel)}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
        for (const k of ["x", "y", "w"] as const) expect(waiting[k], `${tab} ${k}`).toBeCloseTo(read[k], 0);
        // A strip is the same tiles: as tall too.
        if (tab === "devices" && size !== PHONE) expect(waiting.h).toBeCloseTo(read.h, 0);
      }
      // System: the Version card keeps its frame, so the Restart card under it does not move as it is read.
      const restartTop = `(() => { const c = [...document.querySelectorAll(".set-pane .settings-card")].find((x) => x.querySelector(".settings-card-title")?.textContent === "Restart"); return c ? c.getBoundingClientRect().top + document.querySelector(".set-pane-scroll").scrollTop + scrollY : null; })()`;
      await value(`(window.HOLD = "^/api/update", location.hash = "#/settings/system", true)`);
      await until(`${restartTop} !== null && !!document.querySelector(".set-pane .settings-card > .setting-row[aria-hidden]")`, "System waiting on its version");
      await pass(300);
      const waiting = await value<number>(restartTop);
      await value(`(window.HOLD = null, true)`);
      await until(`!document.querySelector(".set-pane .settings-card > .setting-row[aria-hidden]")`, "the version read");
      await pass(300);
      expect(await value<number>(restartTop)).toBeCloseTo(waiting, 0);
    }, 60_000);
  }

  for (const [name, size] of [["a desk", DESK], ["a phone", PHONE]] as const) {
    it(`the Overview's Failed card on ${name}: rows, strip and foot on the card's edges, the action under the head's link, the trail's gap before it`, async () => {
      await frame(size);
      await open("/home", ".panel .list-rows--bare > .list-row");
      const m = await value<{ inner: [number, number]; link: number; rows: Array<{ words: number; action: number; gap: number; trail: number; line: [number, number] | null; acts: number }>; ticks: [number, number]; foot: [number, number]; footWords: string }>(`(() => {
        const panel = document.querySelector(".panel .list-rows--bare").closest(".panel");
        panel.scrollIntoView({ block: "center" });
        const cs = getComputedStyle(panel), p = panel.getBoundingClientRect();
        const ends = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.right]; };
        const rows = [...panel.querySelectorAll(".list-rows--bare > .list-row")].map((row) => {
          const trail = row.querySelector(".list-row-trail"), end = row.querySelector(".list-row-end"), action = row.querySelector(".list-row-action"), acts = row.querySelector(".list-row-acts");
          const line = getComputedStyle(row, "::after");
          const r = row.getBoundingClientRect();
          return { words: row.querySelector(".list-row-title").getBoundingClientRect().left, action: action ? action.getBoundingClientRect().right : 0, gap: action ? action.getBoundingClientRect().left - end.getBoundingClientRect().right : 0, trail: parseFloat(getComputedStyle(trail).columnGap), line: line.content === "none" ? null : [r.left + parseFloat(line.left), r.right - parseFloat(line.right)], acts: acts && getComputedStyle(acts).display !== "none" && getComputedStyle(acts).visibility !== "hidden" ? acts.getBoundingClientRect().width : 0 };
        });
        const foot = panel.querySelector(".panel-foot"), footCs = getComputedStyle(foot), f = foot.getBoundingClientRect();
        return { inner: [p.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft), p.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight)], link: panel.querySelector(".panel-more").getBoundingClientRect().right, rows, ticks: ends(panel.querySelector(".chart-ticks")), foot: [f.left + parseFloat(footCs.paddingLeft), f.right - parseFloat(footCs.paddingRight)], footWords: foot.textContent };
      })()`);
      const [left, right] = m.inner;
      expect(m.link).toBeCloseTo(right, 0);
      expect(m.rows).toHaveLength(3);
      for (const row of m.rows) {
        expect(row.words, "a row's words").toBeCloseTo(left, 0);
        // A phone's row draws no button: what to do is in its long press menu (kit.css, a phone's rows).
        if (size === PHONE) expect(row.action, "a row's action, not drawn").toBe(0);
        else {
          expect(row.action, "a row's action").toBeCloseTo(right, 0);
          // How long, then the kit's gap, then what to do: never butted together.
          expect(row.trail).toBeGreaterThan(0);
          expect(row.gap).toBeCloseTo(row.trail, 0);
        }
        if (row.line) {
          expect(row.line[0]).toBeCloseTo(left, 0);
          expect(row.line[1]).toBeCloseTo(right, 0);
        }
      }
      // No finger, no column kept for a pointer's Dismiss.
      if (size === PHONE) expect(m.rows.every((r) => r.acts === 0)).toBe(true);
      // The strip is the card's width, its ticks packed from the start: a bad patch reads as one.
      expect(m.ticks[0]).toBeCloseTo(left, 0);
      expect(m.ticks[1]).toBeCloseTo(right, 0);
      const strip = `document.querySelector(".panel .list-rows--bare").closest(".panel")`;
      expect(await value<number>(`${strip}.querySelector(".chart-tick").getBoundingClientRect().left`)).toBeCloseTo(left, 0);
      expect(await value<string>(`getComputedStyle(${strip}.querySelector(".chart-ticks")).justifyContent`)).toBe("normal");
      // Under a finger the foot's Runs is a finger's box.
      if (size === PHONE) {
        const runs = await value<{ w: number; h: number }>(`(() => { const r = ${strip}.querySelector(".panel-foot .link").getBoundingClientRect(); return { w: r.width, h: r.height }; })()`);
        expect(runs.w).toBeGreaterThanOrEqual(44);
        expect(runs.h).toBeGreaterThanOrEqual(43.5);
      }
      expect(m.foot[0]).toBeCloseTo(left, 0);
      expect(m.foot[1]).toBeCloseTo(right, 0);
      expect(m.footWords).toMatch(/^7 of last 100 runs failed( · \d+ of \d+ steps, 24h)? · Runs$/);
    }, 60_000);
  }

  it("a finger dismisses a failure from the card: a long press on its row opens the row's menu, Dismiss in it", async () => {
    await frame(PHONE);
    await open("/home", ".panel .list-rows--bare > .list-row");
    const at = await value<{ x: number; y: number }>(`(() => { const row = document.querySelectorAll(".panel .list-rows--bare > .list-row")[1]; row.scrollIntoView({ block: "center" }); const r = row.querySelector(".list-row-title").getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
    // No control for it is drawn on the row: a phone's row keeps no column of icons.
    expect(await value<number>(`[...document.querySelectorAll(".panel .list-row-acts")].filter((e) => getComputedStyle(e).display !== "none").length`)).toBe(0);
    await touch("touchStart", at.x, at.y);
    await until(`!!document.querySelector('[role="menu"]')`, "the row's menu");
    await touch("touchEnd", at.x, at.y);
    await pass(200);
    // Still open once the finger lifts, the page where it was, and its rows a finger's height.
    const menu = await value<{ rows: string[]; least: number; hash: string }>(`({ rows: [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((e) => e.textContent), least: Math.min(...[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((e) => e.getBoundingClientRect().height)), hash: location.hash })`);
    expect(menu.rows).toEqual(["Open", "Put KOS on it", "Dismiss"]);
    expect(menu.least).toBeGreaterThanOrEqual(44);
    expect(menu.hash).toBe("#/home");
    const dismiss = await value<{ x: number; y: number }>(`(() => { const r = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((e) => e.textContent === "Dismiss").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await touch("touchStart", dismiss.x, dismiss.y);
    await touch("touchEnd", dismiss.x, dismiss.y);
    await until(`window.POSTED.some(([path, body]) => path === "/api/health/dismiss" && body.key === "cron:8")`, "the failure dismissed");
    await until(`!document.querySelector('[role="menu"]')`, "the menu shut");
  }, 60_000);

  for (const theme of ["light", "dark"] as const) {
    it(`Usage draws its series in the Overview's spend card's colours, ${theme}: the same tokens, in the same order, Other last`, async () => {
      await frame(DESK);
      await open("/home", ".chart-share .chart-dot", theme);
      const home = await value<{ series: string[]; lead: string; tokens: string[] }>(`(() => { const root = getComputedStyle(document.documentElement); const probe = document.createElement("i"); document.body.append(probe); const tokens = ["--series-1", "--series-2", "--series-3", "--series-other"].map((t) => { probe.style.background = "var(" + t + ")"; return getComputedStyle(probe).backgroundColor; }); probe.remove(); return { series: [...document.querySelectorAll(".chart-share .chart-legend .chart-dot")].map((d) => getComputedStyle(d).backgroundColor), lead: getComputedStyle(document.querySelector(".panel-stat--lead")).color, tokens }; })()`);
      // Five models: three series, and the tail as Other.
      expect(home.series).toEqual(home.tokens);
      expect(home.lead).toBe(home.tokens[0]);
      await open("/usage", ".usage-chart svg .mark", theme);
      const usage = await value<{ swatches: string[]; marks: string[]; meters: string[]; lead: string }>(`(() => { const uniq = (a) => [...new Set(a)]; const paint = (e) => { const f = getComputedStyle(e).fill; return f; }; return { swatches: uniq([...document.querySelectorAll(".usage-swatch:not(.usage-swatch--none)")].map((s) => getComputedStyle(s).backgroundColor)), marks: uniq([...document.querySelectorAll(".usage-chart svg .mark")].map(paint)), meters: uniq([...document.querySelectorAll(".usage-meter > span")].map((s) => getComputedStyle(s).backgroundColor)), lead: getComputedStyle(document.querySelector(".usage-figures .stat--lead .stat-value")).color }; })()`);
      expect(usage.lead).toBe(home.tokens[0]);
      // Every colour Usage draws a series in is one of the card's, and all four are drawn.
      for (const drawn of [usage.swatches, usage.marks, usage.meters]) {
        expect(drawn.length).toBeGreaterThan(0);
        for (const c of drawn) expect(home.tokens, c).toContain(c);
      }
      expect([...usage.marks].sort()).toEqual([...home.tokens].sort());
    }, 60_000);
  }

  it("the window's height is the dynamic viewport in a tab, and an installed app's large one wins the cascade over it", async () => {
    await frame({ width: 375, height: 812 });
    await open("/chats", ".chats-list :is(.chats-item, .list-row)");
    // As computed here, in a tab.
    expect(await value<string>(`getComputedStyle(document.documentElement).getPropertyValue("--window-h").trim()`)).toBe("100dvh");
    // Chrome cannot be told it is an installed app, so the cascade is walked as the browser walks it with that one
    // query taken as true: every rule that declares the token, in the sheet's order, the last of equal weight kept.
    // A rule for the installed app set before the tokens' own block is there and loses, and reads here as the tab's.
    const installed = await value<{ selectors: string[]; last: string }>(`(() => {
      const found = [];
      const walk = (rules) => { for (const r of rules) {
        if (r instanceof CSSMediaRule) { if (/display-mode:\\s*standalone/.test(r.conditionText) || matchMedia(r.conditionText).matches) walk(r.cssRules); }
        else if (r instanceof CSSSupportsRule) { if (CSS.supports(r.conditionText)) walk(r.cssRules); }
        else if (r instanceof CSSStyleRule && [...r.style].includes("--window-h")) found.push([r.selectorText, r.style.getPropertyValue("--window-h").trim()]);
        else if (r.cssRules && !(r instanceof CSSStyleRule)) walk(r.cssRules);
      } };
      for (const sheet of document.styleSheets) walk(sheet.cssRules);
      return { selectors: [...new Set(found.map((f) => f[0]))], last: found.at(-1)?.[1] ?? "" };
    })()`);
    // One selector declares it everywhere, so the order alone decides.
    expect(installed.selectors).toEqual([":root"]);
    expect(installed.last).toBe("100lvh");
  }, 60_000);

  it("a phone's sheet ends above the keyboard on screen: its foot over what the keyboard covers, not under it", async () => {
    await frame(PHONE, SAFE);
    await open("/schedule/kos.backup", ".drawer-backdrop .drawer");
    const at = `(() => { const b = document.querySelector(".drawer-backdrop").getBoundingClientRect(), d = document.querySelector(".drawer-backdrop .drawer").getBoundingClientRect(); return { hold: b.bottom, sheet: d.bottom, top: d.top }; })()`;
    const rest = await value<{ hold: number; sheet: number; top: number }>(at);
    expect(rest.hold).toBeCloseTo(PHONE.height, 0);
    expect(rest.sheet).toBeCloseTo(PHONE.height, 0);
    // The keyboard up, as watchKeyboard says it (iOS shrinks only the visible viewport, which Chrome's window cannot).
    const keyboard = 300;
    await value(`(document.documentElement.style.setProperty("--kb-inset", "${keyboard}px"), true)`);
    await pass(300);
    const typing = await value<{ hold: number; sheet: number; top: number }>(at);
    expect(typing.hold).toBeCloseTo(PHONE.height - keyboard, 0);
    expect(typing.sheet).toBeLessThanOrEqual(PHONE.height - keyboard + 0.5);
    // Still on screen, under the status bar's strip.
    expect(typing.top).toBeGreaterThanOrEqual(0);
    await value(`(document.documentElement.style.removeProperty("--kb-inset"), true)`);
  }, 60_000);

  for (const [what, route, ready, page] of [["the Overview", "/home", ".panel", ".ops-page"], ["Settings", "/settings/general", ".set-pane .settings-card", ".ops-page"], ["Files", "/files/.", ".finder [data-row-id]", ".ops-page"]] as const) {
    it(`a phone's page ends 0.75rem under its last line, the home indicator's inset or none: ${what}`, async () => {
      await frame(PHONE, SAFE);
      await open(route, ready);
      // Long enough to scroll, whatever the fixture holds: the end is read with the page scrolled to it.
      await value(`(document.querySelector(${JSON.stringify(page)}).style.minHeight = "1400px", document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight, true)`);
      await pass(200);
      const end = await value<{ page: number; last: number; whole: number }>(`(() => { const el = document.querySelector(${JSON.stringify(page)}), p = el.getBoundingClientRect(), cs = getComputedStyle(el); const kids = [...el.querySelectorAll("*")].filter((e) => getComputedStyle(e).position !== "fixed").map((e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return r.height > 0 ? r.bottom + parseFloat(c.marginBottom) : 0; }); return { page: p.bottom, last: p.bottom - parseFloat(cs.paddingBottom), whole: Math.max(...kids) }; })()`);
      expect(end.page).toBeCloseTo(PHONE.height, 0);
      expect(PHONE.height - end.last, "the page's own end").toBeCloseTo(12, 0);
      // Nothing in it adds to that: no box's own deep foot under its last line.
      expect(end.whole).toBeLessThanOrEqual(end.last + 0.5);
    }, 60_000);
  }
});
