import { describe, expect, it } from "vitest";

import { sideSpec } from "./sidewidth.js";

const max = (window: number, paneBeside: boolean): number => sideSpec(window, paneBeside, 16).max;

describe("how wide the sidebar may be", () => {
  it("never leaves the page less than its layout was drawn for at that window", () => {
    // The least a page has beside the sidebar: 677 px, and 916 once a list's pane stands beside the list.
    expect([861, 900, 1028, 1029, 1099].map((w) => max(w, false))).toEqual([184, 223, 351, 352, 352]);
    expect([1100, 1200, 1267, 1268, 1920].map((w) => max(w, true))).toEqual([184, 284, 351, 352, 352]);
  });

  it("starts at the width it always had, whole on the narrowest desk, and follows larger text", () => {
    expect(sideSpec(861, false, 16)).toMatchObject({ min: 180, fallback: 184, max: 184 });
    expect(sideSpec(700, false, 16).max).toBe(184);
    expect(sideSpec(1920, true, 20)).toMatchObject({ min: 225, fallback: 230, max: 440 });
  });
});
