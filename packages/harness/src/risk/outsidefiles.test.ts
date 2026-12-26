import { describe, expect, it, vi } from "vitest";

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

  it("marks the folder a call wrote in where its files are spread thin, and nothing above it", () => {
    const lone = Array.from({ length: 8 }, (_, i) => `p/out/d${i}/f.md`);
    const files = withListed(["p/mail.md", "q/x.md"], lone, 5);
    expect(files).toEqual(["p/mail.md", "q/x.md", "p/out/"]);
    expect(withListed([], ["a.md", "b.md", "c.md"], 2)).toEqual(["a.md", "b.md", "c.md"]);
    // One file at a time past the cap: listed, never folded into the project or what is above it.
    let one = files;
    for (let i = 0; i < 6; i++) one = withListed(one, [`p/s${i}/f.md`], 5);
    expect(one).toEqual([...files, ...Array.from({ length: 6 }, (_, i) => `p/s${i}/f.md`)]);
  });

  it("never marks all projects or all blobs whole", () => {
    const wide = ["projects/a/x.md", "projects/b/y.md", "projects/c.md", "projects/d.md"];
    expect(withListed(["q/1.md"], wide, 2)).toEqual(["q/1.md", ...wide]);
    expect(withListed(["q/1.md"], ["blobs/a/x.md", "blobs/b/y.md"], 1)).toEqual(["q/1.md", "blobs/a/x.md", "blobs/b/y.md"]);
  });

  it("folds twenty thousand files in four thousand folders in one pass", () => {
    const many = Array.from({ length: 20_000 }, (_, i) => `p/out/d${i % 4000}/f${i}.js`);
    const looks = vi.spyOn(String.prototype, "lastIndexOf");
    const files = withListed(["p/mail.md"], many, 5000);
    // A few looks at each entry, not one round of them for each folder.
    expect(looks.mock.calls.length).toBeLessThan(20_000 * 20);
    looks.mockRestore();
    expect(files.length).toBeLessThanOrEqual(5000);
    expect(many.every((path) => listed(files, path))).toBe(true);
    expect(listed(files, "p/own.md")).toBe(false);
  });

  it("names an entry as the workspace does, or as a run in its folder", () => {
    expect(namedIn("cat projects/a/x.md", ["projects/a/x.md"])).toBe("projects/a/x.md");
    expect(namedIn("cat x.md", ["projects/a/x.md"], "projects/a")).toBe("projects/a/x.md");
    expect(namedIn("cat x.md", ["projects/a/x.md"], "projects/b")).toBeUndefined();
    expect(namedIn("dist/f.js:1: x", ["projects/a/dist/"], "projects/a")).toBe("projects/a/dist/");
    expect(namedIn("f.js:1: x", ["projects/a/"], "projects/a/dist")).toBe("projects/a/");
  });
});
