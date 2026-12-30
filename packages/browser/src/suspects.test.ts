import { describe, expect, it } from "vitest";

import type { FrameInfo } from "./frames.js";
import { domainOf, Suspects } from "./suspects.js";

const frame = (origin: string, loader: string, parent?: string): FrameInfo => ({ origin, loader, via: "", ...(parent ? { parent } : {}) });

describe("suspects", () => {
  it("knows a marked document by its loader, in any frame of the tab, for its own site only", () => {
    const s = new Suspects();
    s.mark("t", "inner", "site.test");
    expect(s.on("site.test")).toEqual(["t"]);
    expect(s.on("other.test")).toEqual([]);
    const page = [frame("https://other.test", "outer"), frame("https://login.site.test", "inner", "f")];
    expect(s.shows("t", page, "site.test")).toBe(true);
    expect(s.shows("t", page, "other.test")).toBe(false);
    expect(s.shows("t", [frame("https://login.site.test", "next")], "site.test")).toBe(false);
  });

  it("takes a tab within reach as one while it shows the site or is blank, and a popup of it too", () => {
    const s = new Suspects();
    s.mark("t", "l", "site.test");
    s.adopt("popup", "t");
    s.adopt("popup2", "popup");
    for (const tab of ["popup", "popup2"]) {
      expect(s.shows(tab, [frame("https://www.site.test", "x")], "site.test")).toBe(true);
      expect(s.shows(tab, [frame("https://other.test", "x"), frame("https://site.test", "y", "f")], "site.test")).toBe(true);
      expect(s.shows(tab, [frame("://", "x")], "site.test")).toBe(true);
      // A blank frame in another site's page is that site's.
      expect(s.shows(tab, [frame("https://other.test", "x"), frame("://", "y", "f")], "site.test")).toBe(false);
    }
  });

  it("keeps nothing of a site once it is clean, nor of a tab once it is gone", () => {
    const s = new Suspects();
    s.mark("t", "a", "site.test");
    s.mark("t", "b", "other.test");
    s.reach("u", "site.test");
    s.clean("site.test");
    expect(s.on("site.test")).toEqual([]);
    expect(s.on("other.test")).toEqual(["t"]);
    s.forget("t");
    expect(s.on("other.test")).toEqual([]);
  });

  it("reads a registrable domain from web addresses alone", () => {
    expect(domainOf("https://a.b.site.test/x")).toBe("site.test");
    for (const none of ["", "://", "about:blank", "chrome://newtab"]) expect(domainOf(none)).toBe("");
  });
});
