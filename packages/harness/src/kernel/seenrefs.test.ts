import { describe, expect, it } from "vitest";

import { refsIn, SeenRefs } from "./seenrefs.js";

/** A look at a page, as the browser's snapshot lines read. */
const look = [
  "In the dialog \"New key\":",
  '  textbox "Key name" [focused] = "ci" @e12',
  '  button "Create key" @e370',
  'link "Docs \\"v2\\"" @e4 (+3 more like it)',
  "img @e9",
  'text "button \\"Pay\\" @e5"',
  'heading "Keys" [level 1]',
].join("\n");

describe("the elements a look names", () => {
  it("are read by ref, with their role and name, its quotes unescaped", () => {
    expect(Object.fromEntries(refsIn(look))).toEqual({
      e12: { role: "textbox", name: "Key name" },
      e370: { role: "button", name: "Create key" },
      e4: { role: "link", name: 'Docs "v2"' },
      e9: { role: "img" },
    });
  });

  it("never come from the page's own text, which only says a ref inside its quotes", () => {
    expect(refsIn(look).has("e5")).toBe(false);
    expect(refsIn('text "Click @e5"\nparagraph "x" @e6 more').size).toBe(0);
  });
});

describe("the refs a turn has seen", () => {
  it("name the elements a call points at, and only those it has seen", () => {
    const seen = new SeenRefs();
    seen.note(look);
    expect(seen.targetsOf({ actions: [{ click: "@e370" }, { fill: { target: "@e12", text: "@e4" } }, { click: "@e99" }] })).toEqual({
      e370: { role: "button", name: "Create key" },
      e12: { role: "textbox", name: "Key name" },
    });
    expect(seen.targetsOf({ actions: [{ click: "@e99" }] })).toBeUndefined();
  });

  it("keep earlier names while the page is the same, and drop them once a look names a ref as something else", () => {
    const seen = new SeenRefs();
    seen.note(look);
    seen.note('button "Save" @e400');
    expect(seen.targetsOf({ a: "@e370", b: "@e400" })).toEqual({ e370: { role: "button", name: "Create key" }, e400: { role: "button", name: "Save" } });
    // A new page numbers its refs from the start again: what the old one named is gone.
    seen.note('button "Delete account" @e12');
    expect(seen.targetsOf({ a: "@e370", b: "@e12" })).toEqual({ e12: { role: "button", name: "Delete account" } });
  });
});
