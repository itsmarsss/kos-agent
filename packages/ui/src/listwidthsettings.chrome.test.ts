import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME } from "./chromepage.js";
import { type Box, GUTTER, ROOM, SHOTS, near, page, shoot, still } from "./listwidth.fixture.js";

/**
 * How wide Settings is, in a real Chrome (listwidth.chrome.test.ts): every
 * tab fills the frame the list pages have, and no field in one is squeezed
 * nor a button out of its field's line, a finger's window and a desk's. With
 * KOS_SNAPSHOT_DIR set, each tab is drawn into it. Skipped without Chrome.
 */

const { raw, value, until } = page;

describe.skipIf(!CHROME)("How wide a list page is, in a real Chrome", () => {
  beforeAll(async () => {
    await page.start();
  }, 90_000);
  afterAll(() => page.stop());

  const SETTINGS = ["general", "models", "connections", "connections/channels", "connections/calendars", "devices", "behaviour", "memory", "security", "extensions", "extensions/mcp", "extensions/modules", "system"];
  const settings = async (width: number, tab: string, query = ""): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: SHOTS ? 2 : 1, mobile: false });
    await raw("Page.navigate", { url: `${page.base()}/?n=${Math.random()}${query}#/settings/${tab}` });
    await until(`!!document.querySelector(".set-pane :is(.settings-card, .ops-card, .card, section)") && !document.querySelector(".set-pane[aria-busy]")`, `${tab} at ${width}`);
    await still();
  };

  it("fills the same frame with every tab of Settings", async () => {
    for (const tab of SETTINGS) {
      for (const width of [1280, 1512, 1700, 1920]) {
        // Opened at the narrowest and the widest, and resized between them.
        if (width === 1280 || width === 1920) await settings(width, tab);
        else await raw("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
        await still();
        const at = await value<{ bar: Box; rail: Box; room: Box; cards: Box[]; wide: number }>(`(() => {
          const box = (e) => e.getBoundingClientRect().toJSON();
          const q = (s) => box(document.querySelector(s));
          return { bar: q(".page-bar"), rail: q(".set-side"), room: q(".ops"), cards: [...document.querySelector(".set-pane").children].map(box).filter((b) => b.width > 0), wide: Math.max(...[...document.querySelectorAll(".set-pane, .set-pane-scroll, html")].map((e) => e.scrollWidth - e.clientWidth)) };
        })()`);
        const side = Math.max(GUTTER, (at.room.right - at.room.left - ROOM) / 2);
        near(at.bar.left, at.room.left + side, `${tab}'s bar at ${width}, left`);
        near(at.bar.right, at.room.right - side, `${tab}'s bar at ${width}, right`);
        near(at.rail.left, at.bar.left, `${tab}'s rail at ${width}`);
        near(Math.max(...at.cards.map((c) => c.right)), at.bar.right, `${tab}'s cards at ${width}`);
        expect(at.wide, `${tab} scrolls sideways at ${width}`).toBeLessThanOrEqual(0);
      }
    }
  }, 120_000);

  /** A tab as a finger (at 380) or a mouse has it, its forms open, in a window as tall as the page. */
  const opened = async (width: number, tab: string, choose = ""): Promise<void> => {
    const finger = width < 640;
    await raw("Emulation.setTouchEmulationEnabled", { enabled: finger, maxTouchPoints: finger ? 5 : 1 });
    await raw("Emulation.setEmulatedMedia", { features: finger ? [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] : [] });
    await settings(width, tab);
    await value(`(() => {
      for (const d of document.querySelectorAll(".set-pane details")) d.open = true;
      for (const b of document.querySelectorAll(".set-pane button")) if (b.matches(".howto-head") || ${JSON.stringify(["Set", ...(choose ? [choose] : [])])}.includes(b.textContent.trim())) b.click();
      document.activeElement?.blur();
    })()`);
    await still();
    const high = await value<number>(`Math.max(...[...document.querySelectorAll(".set-pane, .set-pane-scroll, .ops, html")].map((e) => e.scrollHeight)) + 160`);
    await raw("Emulation.setDeviceMetricsOverride", { width, height: Math.max(900, Math.min(high, 7000)), deviceScaleFactor: SHOTS ? 2 : 1, mobile: false });
    await still();
  };
  const FORMS = [...SETTINGS.map((tab) => [tab, ""]), ["extensions", "Search GitHub"], ["extensions", "From a URL"], ["extensions", "Other…"], ["extensions/mcp", "By hand"]] as const;

  it.each([380, 900, 1280, 1920])("squeezes no field and leaves no button out of line in Settings, %i wide", async (width) => {
    const wrong: string[] = [];
    let lines = 0;
    for (const [tab, choose] of FORMS) {
      await opened(width, tab, choose);
      const at = await value<{ lines: number; wrong: string[] }>(`(() => {
        const wrong = [];
        const fields = [...document.querySelectorAll(".set-pane .kos-input:not(.setting-num)")];
        for (const e of fields) {
          const name = e.getAttribute("aria-label") ?? e.placeholder;
          const f = e.getBoundingClientRect();
          if (f.width < 170) wrong.push(name + " is " + Math.round(f.width) + " wide");
          if (f.height < 28) wrong.push(name + " is " + Math.round(f.height) + " high");
          if (e.value && e.scrollWidth > e.clientWidth) wrong.push(name + " cuts what is in it");
          // A button is on its field's line, as tall as it, or starts a line of its own with every other there.
          const line = e.closest("form, .set-inline") ?? e.parentElement;
          if (line.querySelector(".kos-field")) continue;
          const last = [...line.querySelectorAll(".kos-input")].at(-1) === e;
          const btns = [...line.querySelectorAll(".btn")].map((b) => b.getBoundingClientRect());
          if (!last || !btns.length) continue;
          if (btns.some((b) => b.height < 28)) wrong.push(name + "'s buttons are cut short");
          const beside = btns.every((b) => Math.abs(b.top - f.top) <= 1 && Math.abs(b.bottom - f.bottom) <= 1);
          const under = btns.every((b) => b.top >= f.bottom && Math.abs(b.top - btns[0].top) <= 1);
          if (!beside && !under) wrong.push(name + "'s buttons are out of line");
          // Under it only where the line is too short, or something else is between them.
          if (under && btns.length === 1 && !line.querySelector(".set-toggle") && f.width + btns[0].width + 16 < line.getBoundingClientRect().width) wrong.push(name + "'s button is under it");
        }
        return { lines: fields.length, wrong };
      })()`);
      lines += at.lines;
      wrong.push(...at.wrong.map((w) => `${tab} ${choose}: ${w}`));
      await shoot(`${tab.replace("/", "-")}${choose ? `-${choose.replace(/\W+/g, "")}` : ""}-${width}`);
    }
    await raw("Emulation.setTouchEmulationEnabled", { enabled: false });
    await raw("Emulation.setEmulatedMedia", { features: [] });
    expect(wrong).toEqual([]);
    expect(lines).toBeGreaterThan(20);
  }, 120_000);

  it.each([320, 375])("keeps a setting's line with its name where it fits beside the control, and under both where it does not, %i wide", async (width) => {
    const wrong: string[] = [];
    let beside = 0;
    let under = 0;
    for (const tab of SETTINGS) {
      await opened(width, tab);
      const at = await value<{ beside: number; under: number; wrong: string[] }>(`(() => {
        const wrong = [];
        let beside = 0, under = 0;
        for (const row of document.querySelectorAll(".set-pane .setting-row:not(.setting-row--item, .setting-row--wide)")) {
          const [label, line, control] = [".setting-text > .setting-label", ".setting-text > .setting-desc", ".setting-ctl"].map((s) => row.querySelector(":scope > " + s));
          if (!line || !control || !control.getBoundingClientRect().height) continue;
          const name = row.dataset.field;
          const [l, d, c, r] = [label, line, control, row].map((e) => e.getBoundingClientRect());
          const words = document.createRange();
          words.selectNodeContents(line);
          const w = words.getBoundingClientRect();
          const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
          if (overlap(w, c)) wrong.push(name + "'s line is under its control");
          const fits = w.height < 1.5 * parseFloat(getComputedStyle(line).lineHeight) && w.width + 1 <= c.left - 12 - r.left;
          if (fits) {
            beside++;
            if (d.top - l.bottom > 4) wrong.push(name + "'s line is " + Math.round(d.top - l.bottom) + " under its name");
            if (Math.abs((c.top + c.bottom) / 2 - (l.top + d.bottom) / 2) > 2) wrong.push(name + "'s control is off the middle of its words");
          } else {
            under++;
            if (d.top < c.bottom - 0.5 || d.right < r.right - 1) wrong.push(name + "'s long line has not the row's width");
          }
        }
        return { beside, under, wrong };
      })()`);
      beside += at.beside;
      under += at.under;
      wrong.push(...at.wrong.map((w) => `${tab}: ${w}`));
    }
    expect(wrong).toEqual([]);
    expect(beside).toBeGreaterThan(5);
    expect(under).toBeGreaterThan(5);
  }, 120_000);

  it.each([320, 375])("cuts no button's words and breaks no word of a name in Settings, %i wide", async (width) => {
    const wrong: string[] = [];
    let buttons = 0;
    let names = 0;
    for (const [tab, choose] of FORMS) {
      await opened(width, tab, choose);
      const at = await value<{ buttons: number; names: number; wrong: string[] }>(`(() => {
        const wrong = [];
        const shown = (s) => [...document.querySelectorAll(".set-pane :is(" + s + ")")].filter((e) => e.getClientRects().length && e.textContent.trim());
        const buttons = shown(".btn"), names = shown(".setting-name, .settings-card-title");
        for (const b of buttons) {
          const words = document.createRange();
          words.selectNodeContents(b);
          const css = getComputedStyle(b), inside = b.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
          if (words.getBoundingClientRect().width > inside + 1) wrong.push(b.textContent.trim() + " is cut");
        }
        for (const name of names) {
          const walk = document.createTreeWalker(name, NodeFilter.SHOW_TEXT);
          for (let text = walk.nextNode(); text; text = walk.nextNode())
            for (const w of text.data.matchAll(/\\S+/g)) {
              const one = document.createRange();
              one.setStart(text, w.index);
              one.setEnd(text, w.index + w[0].length);
              if (new Set([...one.getClientRects()].map((q) => Math.round(q.top))).size > 1) wrong.push(name.textContent.trim() + " breaks in " + w[0]);
            }
        }
        return { buttons: buttons.length, names: names.length, wrong };
      })()`);
      buttons += at.buttons;
      names += at.names;
      wrong.push(...at.wrong.map((w) => `${tab} ${choose}: ${w}`));
    }
    expect(wrong).toEqual([]);
    expect(buttons).toBeGreaterThan(20);
    expect(names).toBeGreaterThan(40);
  }, 120_000);

  it.runIf(SHOTS)("draws every tab of Settings", async () => {
    for (const width of [1280, 1512, 1920])
      for (const tab of SETTINGS)
        for (const theme of ["dark", "light"]) {
          if (theme === "light" && tab !== "general") continue;
          await settings(width, tab, `&theme=${theme}`);
          await shoot(`settings-${tab.replace("/", "-")}-${width}-${theme}`);
        }
  }, 300_000);
});
