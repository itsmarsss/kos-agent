import { describe, expect, it } from "vitest";

import { sideSpec } from "./sideframe.js";

describe("how wide the sidebar may be", () => {
  it("reaches 17rem in every window it is a column in, and past it as far as leaves the page 677 px", () => {
    expect([861, 900, 949, 950, 1000, 1029, 1100, 1920].map((room) => sideSpec(room, 16).max)).toEqual([272, 272, 272, 273, 323, 352, 352, 352]);
  });

  it("starts at the width it always had, and follows the text's size", () => {
    expect(sideSpec(1280, 16)).toMatchObject({ min: 180, fallback: 184 });
    expect(sideSpec(1920, 20)).toMatchObject({ min: 225, fallback: 230, max: 440 });
  });
});
