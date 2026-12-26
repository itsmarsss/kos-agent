import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { acrossAt, keyboardInset, swipedOpen, swipedShut, watchZoom } from "./touch.js";

describe("keyboardInset", () => {
  it("is what the keyboard covers when only the visible viewport shrinks, as on iOS", () => {
    expect(keyboardInset(844, 500, 0)).toBe(344);
  });
  it("counts the visible viewport scrolled down inside the layout one", () => {
    expect(keyboardInset(844, 500, 120)).toBe(224);
  });
  it("is nothing when the whole window shrank, as on Android, or with no keyboard", () => {
    expect(keyboardInset(500, 500, 0)).toBe(0);
    expect(keyboardInset(844, 844, 0)).toBe(0);
  });
  it("is nothing for a pinch zoom, whose visible viewport is smaller by the zoom and panned, not covered", () => {
    expect(keyboardInset(844, 422, 200, 2)).toBe(0);
    expect(keyboardInset(844, 250, 200, 2)).toBe(344);
  });
});

describe("swipedShut", () => {
  it("is a swipe far enough to the left and more across than down", () => {
    expect(swipedShut(-80, 10)).toBe(true);
    expect(swipedShut(-40, 0)).toBe(false);
    expect(swipedShut(80, 0)).toBe(false);
    // A scroll down the drawer that drifts left is a scroll.
    expect(swipedShut(-70, 90)).toBe(false);
  });
});

describe("swipedOpen", () => {
  it("is a swipe to the right that starts at the left edge", () => {
    expect(swipedOpen(4, 120, 10)).toBe(true);
    expect(swipedOpen(24, 56, 0)).toBe(true);
  });
  it("is not one that starts inside the page, falls short, or goes down more than across", () => {
    expect(swipedOpen(60, 200, 0)).toBe(false);
    expect(swipedOpen(4, 40, 0)).toBe(false);
    expect(swipedOpen(4, 80, 90)).toBe(false);
    expect(swipedOpen(4, -80, 0)).toBe(false);
  });
});

describe("acrossAt", () => {
  it("follows the finger between shut and open", () => {
    expect(acrossAt(-120.4, 300)).toBe(-120);
  });
  it("stops dead at open however far the finger goes on to the right", () => {
    expect(acrossAt(1, 300)).toBe(0);
    expect(acrossAt(900, 300)).toBe(0);
  });
  it("stops at shut, its own width off the edge, however far the finger goes on to the left", () => {
    expect(acrossAt(-300, 300)).toBe(-300);
    expect(acrossAt(-450, 300)).toBe(-300);
  });
});

describe("watchZoom", () => {
  it("says the page is pinched in while it is, so a finger may pan it across", () => {
    const vv = Object.assign(new EventTarget(), { scale: 1 });
    const said = new Set<string>();
    const root = { toggleAttribute: (name: string, on: boolean) => void (on ? said.add(name) : said.delete(name)) };
    const stop = watchZoom({ visualViewport: vv, document: { documentElement: root } } as unknown as Window);
    const at = (scale: number): boolean => {
      vv.scale = scale;
      vv.dispatchEvent(new Event("resize"));
      return said.has("data-zoomed");
    };
    expect([at(1), at(2), at(1)]).toEqual([false, true, false]);
    stop();
    expect(at(2)).toBe(false);
  });
});

describe("the home indicator's inset", () => {
  it("is read in one place: every sheet spaces by --safe-bottom, never by the system's whole zone", () => {
    const ui = join(import.meta.dirname, "..");
    const dirs = [join(ui, "src"), join(ui, "pagelib"), join(ui, "sw"), join(ui, "..", "kit", "src")];
    const sheets = dirs.flatMap((dir) => readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => /\.(css|css\.ts|html)$/.test(f)).map((f) => join(dir, f)));
    expect(sheets.length).toBeGreaterThan(4);
    const raw: string[] = [];
    for (const sheet of sheets) {
      for (const line of readFileSync(sheet, "utf8").split("\n")) {
        if (line.includes("safe-area-inset-bottom")) raw.push(`${sheet}: ${line.trim().slice(0, 120)}`);
      }
    }
    expect(raw).toEqual([]);
  });
});
