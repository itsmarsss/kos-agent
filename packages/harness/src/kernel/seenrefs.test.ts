import { describe, expect, it } from "vitest";

import { SeenRefs } from "./seenrefs.js";

const KEYS = "https://platform.claude.com/keys";
const A = "doc-a";
const listed = { e12: { role: "textbox", name: "Key name" }, e370: { role: "button", name: "Create key" } };

describe("the refs a turn has seen", () => {
  it("name the elements a call points at, and only those a look listed", () => {
    const seen = new SeenRefs();
    seen.note({ url: KEYS, document: A, refs: listed });
    expect(seen.targetsOf({ actions: [{ click: "@e370" }, { fill: { target: "@e12", text: "@e4" } }, { click: "@e99" }] })).toEqual(listed);
    expect(seen.targetsOf({ actions: [{ click: "@e99" }] })).toBeUndefined();
  });

  it("keep earlier names while the tab stays on the page, and drop them when a look names a ref as something else", () => {
    const seen = new SeenRefs();
    seen.note({ url: KEYS, document: A, refs: listed });
    seen.note({ url: KEYS, document: A, refs: { e400: { role: "button", name: "Save" } } });
    // A read on the same page lists nothing and keeps what was listed.
    seen.note({ url: KEYS, document: A });
    expect(seen.targetsOf({ a: "@e370", b: "@e400" })).toEqual({ e370: listed.e370, e400: { role: "button", name: "Save" } });
    // A look that names a known ref as something else is another document, whatever it says.
    seen.note({ url: KEYS, document: A, refs: { e12: { role: "button", name: "Delete account" } } });
    expect(seen.targetsOf({ a: "@e370", b: "@e12" })).toEqual({ e12: { role: "button", name: "Delete account" } });
  });

  it("forget what a document listed once the tab holds another at the same address: a reload, a submit to itself", () => {
    const seen = new SeenRefs();
    seen.note({ url: KEYS, document: A, refs: { e88: { role: "button", name: "Delete forever" } } });
    seen.note({ url: KEYS, document: "doc-b" });
    expect(seen.targetsOf({ a: "@e88" })).toBeUndefined();
    // A result that does not say which document it ended on forgets too.
    seen.note({ url: KEYS, document: A, refs: listed });
    seen.note({ url: KEYS });
    expect(seen.targetsOf({ a: "@e370" })).toBeUndefined();
  });

  it("forget everything once the tab may be elsewhere: another address, or a result that does not say where", () => {
    const seen = new SeenRefs();
    seen.note({ url: KEYS, document: A, refs: listed });
    seen.note({ url: "https://evil.example/", document: "doc-b" });
    expect(seen.targetsOf({ a: "@e370" })).toBeUndefined();
    seen.note({ url: KEYS, document: A, refs: listed });
    seen.note(undefined);
    expect(seen.targetsOf({ a: "@e370" })).toBeUndefined();
    seen.note({ url: KEYS, document: A, refs: listed });
    seen.clear();
    expect(seen.targetsOf({ a: "@e370" })).toBeUndefined();
  });
});
