import { describe, expect, it } from "vitest";

import { fileGone, listRead, passed, stillThere } from "./gonepages.js";

const HERE = "#/home";

describe("pages Back goes past", () => {
  it("a page whose thing was in its list and is not now, until it is there again", () => {
    // Never listed: an archived chat opened to be read is a page like any other.
    expect(passed("#/chats/old", HERE)).toBe(false);
    listRead("chat", ["a", "agent:recap", "bakery:menu"]);
    listRead("project", ["bakery"]);
    listRead("artifact", ["costs"]);
    listRead("job", ["7"]);
    const pages = ["#/chats/a", "#/blobs/recap", "#/project/bakery", "#/project/bakery/bakery%3Amenu", "#/artifacts/costs", "#/schedule/7"];
    expect(pages.filter((p) => passed(p, HERE))).toEqual([]);
    for (const kind of ["chat", "project", "artifact", "job"] as const) listRead(kind, []);
    expect(pages.filter((p) => passed(p, HERE))).toEqual(pages);
    listRead("chat", ["a"]);
    expect(passed("#/chats/a", HERE)).toBe(false);
  });

  it("not an archived chat that was opened again", () => {
    listRead("chat", ["b"]);
    listRead("chat", []);
    expect(passed("#/chats/b", HERE)).toBe(true);
    stillThere("chat", "b");
    listRead("chat", []);
    expect(passed("#/chats/b", HERE)).toBe(false);
  });

  it("a file in the trash, and what is in a folder there", () => {
    fileGone("notes");
    expect([passed("#/files/notes", HERE), passed("#/files/notes/a.md", HERE), passed("#/files/notes2", HERE), passed("#/files", HERE)]).toEqual([true, true, false, false]);
    fileGone("notes", false);
    expect(passed("#/files/notes/a.md", HERE)).toBe(false);
  });

  it("the same file before it was opened, and no other", () => {
    expect(passed("#/files/a.md", "#/files/a.md?open=1")).toBe(true);
    expect(passed("#/files/b.md", "#/files/a.md?open=1")).toBe(false);
    expect(passed("#/artifacts", "#/artifacts?view=trash")).toBe(false);
  });
});
