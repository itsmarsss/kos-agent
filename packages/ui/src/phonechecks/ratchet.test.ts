import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { needsChrome } from "./harness.js";
import { PARTS } from "./pages.js";
import type { PageFacts, SeenText } from "./probe.js";
import { compare, counted, judge, madeBy, modeOf, shrunk } from "./ratchet.js";
import { crept } from "./probe.js";
import { emptied, extraScrollers, lostText, misaligned, motionViolations } from "./scan.js";

describe("a ratchet", () => {
  const recorded = { a: 1, b: 2, c: 1 };

  it("passes on exactly what is recorded", () => {
    expect(judge("x", recorded, { a: 1, b: 2, c: 1 }, "check")).toEqual({});
  });

  it("fails on a new violation, and on one found more often than recorded", () => {
    expect(compare(recorded, { a: 1, b: 3, c: 1, d: 1 })).toEqual({ added: ["b (2 recorded, 3 found)", "d"], gone: [] });
    expect(judge("x", recorded, { a: 1, b: 2, c: 1, d: 1 }, "check").failure).toContain("new, not in the baseline");
  });

  it("fails on a recorded violation that has gone, and says to take it out", () => {
    const failure = judge("x", recorded, { a: 1, b: 1 }, "check").failure ?? "";
    expect(failure).toContain("Take these lines out");
    expect(failure).toContain("b (2 recorded, 1 found)");
    expect(failure).toContain("  c");
  });

  it("writes only a shorter list when it may only shrink, and still fails on what is new", () => {
    expect(shrunk(recorded, { a: 1, b: 1, d: 4 })).toEqual({ a: 1, b: 1 });
    const out = judge("x", recorded, { a: 1, b: 1, d: 4 }, "shrink");
    expect(out.write).toEqual({ a: 1, b: 1 });
    expect(out.failure).toContain("d");
    expect(judge("x", recorded, { a: 1 }, "shrink")).toEqual({ write: { a: 1 } });
  });

  it("writes whatever is found on a reset", () => {
    expect(judge("x", recorded, { z: 2 }, "reset")).toEqual({ write: { z: 2 } });
  });

  it("resets only the checks named, and takes no word for all of them", () => {
    const known = ["alignment", "lostText"];
    expect([modeOf("alignment", known, ""), modeOf("alignment", known, "shrink")]).toEqual(["check", "shrink"]);
    expect([modeOf("alignment", known, "reset:alignment"), modeOf("lostText", known, "reset:alignment"), modeOf("lostText", known, "reset:alignment,lostText")]).toEqual(["reset", "check", "reset"]);
    for (const asked of ["reset", "reset:", "reset:all", "yes"]) expect(() => modeOf("alignment", known, asked)).toThrow("checks by name");
  });

  it("names the Chrome the baseline was made by and the one here, and says when to make it again", () => {
    expect(madeBy("Chrome/1", "Chrome/1")).not.toContain("again");
    for (const said of [madeBy("Chrome/1", "Chrome/2"), madeBy(undefined, "Chrome/2")]) expect(said).toMatch(/this run is Chrome\/2.*make the baseline again/);
    expect(madeBy("Chrome/1", "Chrome/2")).toContain("made by Chrome/1");
  });

  it("counts a violation found twice as two", () => {
    expect(counted(["b", "a", "b"])).toEqual({ a: 1, b: 2 });
  });
});

describe("what the scan makes of a page", () => {
  const seen = (text: string, hidden?: SeenText["hidden"], region: SeenText["region"] = "page"): SeenText => ({ text, region, ...(hidden ? { hidden } : {}) });

  it("calls text lost when a desk shows it and every copy on the phone is hidden", () => {
    const desktop = [seen("Halted"), seen("Twice"), seen("Gone"), seen("Hidden at a desk too", "display-none"), seen("Runs", undefined, "shell")];
    const phone = [seen("Halted", "display-none"), seen("Twice", "display-none"), seen("Twice"), seen("Hidden at a desk too", "display-none"), seen("Runs", "off-screen", "shell")];
    expect(lostText(desktop, phone)).toEqual({ page: ['"Halted" (display-none)'], shell: ['"Runs" (off-screen)'], absent: 1 });
  });

  it("does not call lost the words that name a button showing an icon for them", () => {
    const named: SeenText = { ...seen("New blob", "clipped"), named: true };
    expect(lostText([seen("New blob")], [named]).page).toEqual([]);
    expect(lostText([seen("New blob")], [seen("New blob", "clipped")]).page).toEqual(['"New blob" (clipped)']);
  });

  it("names the x values off the gutter by more than a pixel", () => {
    expect(misaligned({ gutter: 10, rows: 4, left: 10, right: 380, lefts: { "10": 2, "11": 1, "54": 1 }, rights: { "380": 3, "372": 1 } })).toEqual(["left x=54", "right x=372"]);
  });

  it("names every scroller when a screen has more than one, and a page nothing scrolls", () => {
    const facts = (all: string[], rows: number): PageFacts => ({ scrollers: { all, now: [], deepest: all.length }, alignment: { rows } }) as unknown as PageFacts;
    expect(extraScrollers(facts(["document"], 3))).toEqual([]);
    expect(extraScrollers(facts(["div.cal-grid-scroll", "document"], 3))).toEqual(["scrolls: div.cal-grid-scroll", "scrolls: document"]);
    expect(extraScrollers(facts([], 3))).toEqual(["nothing scrolls its rows"]);
    expect(extraScrollers(facts([], 0))).toEqual([]);
  });

  it("tells a change of screen with no transition, and one that still moves under reduced motion, arriving or shut", () => {
    const motion = (over: Partial<{ kind: "sheet" | "nothing" | "content"; moved: boolean; slid: boolean; faded: boolean; ran: string[] }>, left: Partial<{ gone: boolean; moved: boolean; faded: boolean }> | null = null) => ({ arrived: { entered: ["div"], kind: "sheet" as const, ran: [], moved: false, slid: false, faded: false, ...over }, left: left && { what: "aside", gone: true, moved: false, faded: false, ...left } });
    expect(motionViolations("row", motion({}), null)).toEqual(["row: sheet arrives with no transition"]);
    expect(motionViolations("row", motion({ kind: "nothing" }), null)).toEqual(["row: the press changes nothing"]);
    expect(motionViolations("route", motion({ kind: "nothing" }), null)).toEqual([]);
    expect(motionViolations("row", motion({ moved: true }), motion({ faded: true }))).toEqual([]);
    expect(motionViolations("row", motion({ moved: true }), motion({ moved: true, slid: true }))).toEqual(["row: sheet still moves under reduced motion"]);
    // Reads landing apart lay it out again and again, and nothing slides.
    expect(motionViolations("route", motion({ moved: true }), motion({ moved: true }))).toEqual([]);
    // As it is shut, too.
    expect(motionViolations("row", motion({ moved: true }, {}), null)).toEqual(["row: aside is gone at once when shut"]);
    expect(motionViolations("row", motion({ moved: true }, { moved: true }), motion({}, {}))).toEqual([]);
    expect(motionViolations("row", motion({ moved: true }, { gone: false }), null)).toEqual([]);
    expect(motionViolations("row", motion({ moved: true }, { moved: true }), motion({}, { moved: true }))).toEqual(["row: aside still moves away under reduced motion"]);
  });

  it("tells a slide from reads that land one after another", () => {
    const tall = (...heights: number[]): number[][] => heights.map((h) => [0, 0, 390, h]);
    expect(crept(tall(0, 60, 120, 180, 240))).toBe(false);
    expect(crept(tall(0, 10, 10, 10, 10, 20, 20, 20, 20, 30, 30))).toBe(false);
    expect(crept(tall(0, 90, 130, 142, 147, 148))).toBe(true);
    expect(crept(tall(0, 8, 8, 16, 16, 24))).toBe(true);
  });

  it("tells a page that shows less than half of what it did, and one with no record", () => {
    const recorded = { "/runs": { rows: 12, words: 40 }, "/files": { rows: 6, words: 20 } };
    expect(emptied(recorded, { "/runs": { rows: 6, words: 20 }, "/files": { rows: 60, words: 200 } })).toEqual([]);
    expect(emptied(recorded, { "/runs": { rows: 12, words: 19 } })).toEqual(["/runs: 12 rows and 40 words recorded, 12 and 19 found"]);
    expect(emptied(recorded, { "/files": { rows: 0, words: 20 } })).toHaveLength(1);
    expect(emptied(recorded, { "/new": { rows: 3, words: 9 } })).toEqual(["/new: how much it shows is not recorded (3 rows, 9 words)"]);
  });
});

describe("what CI runs of the scan", () => {
  it("has a file for every part of the pages, no more and no fewer", () => {
    expect(readdirSync(import.meta.dirname).filter((f) => /^phonescan\d+\.chrome\.test\.ts$/.test(f)).sort()).toEqual(Array.from({ length: PARTS }, (_, i) => `phonescan${i + 1}.chrome.test.ts`));
  });

  it("fails on a runner with no Chrome rather than skip itself, and skips on a computer without one", () => {
    expect(() => needsChrome("", "true")).toThrow("No Chrome where CHROME looks");
    expect(() => needsChrome("/usr/bin/google-chrome", "true")).not.toThrow();
    expect(() => needsChrome("", "")).not.toThrow();
  });
});
