import { describe, expect, it } from "vitest";

import type { PageFacts, SeenText } from "./probe.js";
import { compare, counted, judge, shrunk } from "./ratchet.js";
import { extraScrollers, keeping, lostText, misaligned, motionViolations, violationKeys, type ScanReport } from "./scan.js";

describe("a ratchet", () => {
  const recorded = { a: 1, b: 2, c: 1 };

  it("passes on exactly what is recorded", () => {
    expect(judge("x", recorded, { a: 1, b: 2, c: 1 }, "check")).toEqual({});
  });

  it("fails on a new violation, and on one found more often than recorded", () => {
    expect(compare(recorded, { a: 1, b: 3, c: 1, d: 1 })).toEqual({ added: ["b (2 recorded, 3 found)", "d"], gone: [] });
    expect(judge("x", recorded, { a: 1, b: 2, c: 1, d: 1 }, "check").failure).toContain("new, not in the baseline");
  });

  it("fails on a recorded violation that has gone, and says to regenerate", () => {
    const failure = judge("x", recorded, { a: 1, b: 1 }, "check").failure ?? "";
    expect(failure).toContain("phone:baseline");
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

  it("tells a change of screen with no transition, and one that still moves under reduced motion", () => {
    const motion = (over: Partial<{ kind: "sheet" | "nothing" | "content"; moved: boolean; faded: boolean; ran: string[] }>) => ({ entered: ["div"], kind: "sheet" as const, ran: [], moved: false, faded: false, ...over });
    expect(motionViolations("row", motion({}), null)).toEqual(["row: sheet arrives with no transition"]);
    expect(motionViolations("row", motion({ kind: "nothing" }), null)).toEqual([]);
    expect(motionViolations("row", motion({ moved: true }), motion({ faded: true }))).toEqual([]);
    expect(motionViolations("row", motion({ moved: true }), motion({ moved: true }))).toEqual(["row: sheet still moves under reduced motion"]);
  });

  it("keeps a report's lines and can drop all but a set of them", () => {
    const page = (lost: string[]): ScanReport["pages"][string] => ({ violations: { lostText: lost, scrollers: [], hiddenFocusable: [], alignment: ["left x=54"], smallTaps: [], overflow: [], desktopOverflow: [], transitions: [] }, seen: { absentOnPhone: 0, rows: 0, gutter: 10, lefts: {}, rights: {}, scrollsNow: [], scrollsWhenLong: [], interactions: {} } });
    const report: ScanReport = { pages: { "/runs": page(['"A" (display-none)', '"B" (display-none)']) } };
    expect(violationKeys(report)).toEqual(['/runs | lostText | "A" (display-none)', '/runs | lostText | "B" (display-none)', "/runs | alignment | left x=54"]);
    expect(violationKeys(keeping(report, new Set(['/runs | lostText | "B" (display-none)'])))).toEqual(['/runs | lostText | "B" (display-none)']);
  });
});
