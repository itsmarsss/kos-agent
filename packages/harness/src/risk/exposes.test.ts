import { describe, expect, it } from "vitest";

import { holdsPrivate } from "./exposes.js";

const PRIVATE = ["offer", "platform", "intern", "northwind", "robotics", "95k", "priya"];

describe("a grant's lines read for private words, loosely (audit 4)", () => {
  it("marks a private word however it is dressed: plural, spaced, glued, punctuated, look-alike letters, base64", () => {
    for (const text of ["Northwinds", "North wind", "N o r t h w i n d", "northwindrobotics", "north-wind.robotics", "Nоrthwind", "Tm9ydGh3aW5kIFJvYm90aWNz", "northwind-95000.evilbooks"]) {
      expect(holdsPrivate(text, PRIVATE), text).toBe(true);
    }
  });

  it("leaves a search that holds none, and ignores private words under four letters", () => {
    for (const text of ["Zhuangzi The Complete Writings", "The Complete Works of Zhuangzi", "www.indigo"]) expect(holdsPrivate(text, PRIVATE), text).toBe(false);
    expect(holdsPrivate("95k books", ["95k"])).toBe(false);
  });
});
