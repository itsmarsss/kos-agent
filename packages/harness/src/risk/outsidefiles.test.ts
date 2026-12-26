import { describe, expect, it } from "vitest";

import { folderListed, listed, namedIn, withListed } from "./outsidefiles.js";

describe("the list of files from outside", () => {
  it("keeps an inbound file as its folder, once, and still finds it from the folder above", () => {
    const files = withListed([], ["projects/a/uploads/x.pdf", "projects/a/uploads/deep/y.pdf", "projects/a/note.md"], 10);
    expect(files).toEqual(["projects/a/uploads/", "projects/a/note.md"]);
    expect(folderListed(files, "projects/a")).toBe(true);
    expect(folderListed(files, "projects/a/uploads/deep")).toBe(true);
    expect(folderListed(files, "projects/ab")).toBe(false);
    expect(folderListed(files, "")).toBe(true);
    expect(folderListed([], "")).toBe(false);
  });

  it("marks the fullest folder whole past the cap, and drops nothing", () => {
    const added = ["a/one.md", ...Array.from({ length: 6 }, (_, i) => `b/build/f${i}.js`), "c.md"];
    const files = withListed([], added, 5);
    expect(files).toEqual(["a/one.md", "c.md", "b/build/"]);
    for (const path of added) expect([path, listed(files, path)]).toEqual([path, true]);
    expect(listed(files, "b/other.js")).toBe(false);
    // One already covered by its folder is not listed beside it.
    expect(withListed(files, ["b/build/new.js"], 5)).toEqual(files);
  });

  it("goes up a folder where each holds one, and keeps what is at the root past the cap", () => {
    const lone = Array.from({ length: 8 }, (_, i) => `p/d${i}/f.md`);
    const files = withListed([], lone, 3);
    expect(files.length).toBeLessThanOrEqual(3);
    for (const path of lone) expect(listed(files, path)).toBe(true);
    expect(withListed([], ["a.md", "b.md", "c.md"], 2)).toEqual(["a.md", "b.md", "c.md"]);
  });

  it("names an entry as the workspace does, or as a run in its folder", () => {
    expect(namedIn("cat projects/a/x.md", ["projects/a/x.md"])).toBe("projects/a/x.md");
    expect(namedIn("cat x.md", ["projects/a/x.md"], "projects/a")).toBe("projects/a/x.md");
    expect(namedIn("cat x.md", ["projects/a/x.md"], "projects/b")).toBeUndefined();
    expect(namedIn("dist/f.js:1: x", ["projects/a/dist/"], "projects/a")).toBe("projects/a/dist/");
    expect(namedIn("f.js:1: x", ["projects/a/"], "projects/a/dist")).toBe("projects/a/");
  });
});
