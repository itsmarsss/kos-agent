import { describe, expect, it } from "vitest";

import type { DirEntry } from "../api.js";
import { dateWords, freeName, kindOf, namedTrail, sortEntries, stepFrom, topmost, trail, typeSelect } from "./model.js";

const e = (name: string, kind: "dir" | "file" = "file", size = 0, modifiedAt = 0): DirEntry => ({ name, path: `p/${name}`, kind, size, modifiedAt });

describe("the finder's rules", () => {
  it("sorts folders first, names as people read them, any column either way", () => {
    const list = [e("b10.txt", "file", 5, 3), e("b2.txt", "file", 50, 1), e("z", "dir"), e("A.md", "file", 1, 2)];
    expect(sortEntries(list, { key: "name", desc: false }).map((x) => x.name)).toEqual(["z", "A.md", "b2.txt", "b10.txt"]);
    expect(sortEntries(list, { key: "size", desc: true }).map((x) => x.name)).toEqual(["z", "b2.txt", "b10.txt", "A.md"]);
    expect(sortEntries(list, { key: "modified", desc: false }).map((x) => x.name)).toEqual(["z", "b2.txt", "A.md", "b10.txt"]);
    expect(sortEntries(list, { key: "kind", desc: false }).map((x) => x.name)).toEqual(["z", "A.md", "b2.txt", "b10.txt"]);
  });

  it("names kinds as Finder does, and dates as every list does", () => {
    expect(kindOf(e("plan.docx"))).toBe("Word document");
    expect(kindOf(e("x", "dir"))).toBe("Folder");
    expect(kindOf(e("thing.qqq"))).toBe("QQQ file");
    const now = new Date(2026, 10, 18, 15, 0).getTime();
    expect(dateWords(new Date(2026, 10, 18, 9, 5).getTime(), now)).toMatch(/^9:05/);
    expect(dateWords(new Date(2026, 10, 17, 9, 5).getTime(), now)).toMatch(/^Yesterday 9:05/);
    expect(dateWords(new Date(2025, 0, 3).getTime(), now)).toMatch(/2025, /);
    expect(dateWords(0, now)).toBe("");
  });

  it("steps through the rows as drawn, held to the ends, and starts from either end", () => {
    const order = ["a", "b", "c", "d"];
    expect(stepFrom(order, "b", 1)).toBe("c");
    expect(stepFrom(order, "d", 1)).toBe("d");
    expect(stepFrom(order, "b", -3)).toBe("a");
    expect(stepFrom(order, null, 1)).toBe("a");
    expect(stepFrom(order, null, -1)).toBe("d");
    // A row no longer drawn is nowhere.
    expect(stepFrom(order, "gone", 1)).toBe("a");
    expect(stepFrom([], "a", 1)).toBeNull();
  });

  it("acts on a folder alone when what it holds is chosen with it", () => {
    expect(topmost(["a", "a/x.md", "a/b", "a/b/y.md", "c.md"])).toEqual(["a", "c.md"]);
    expect(topmost(["a/x.md", "ab"])).toEqual(["a/x.md", "ab"]);
    expect(topmost([])).toEqual([]);
  });

  it("types to select: the first name, in order, that starts so", () => {
    const list = [e("apple"), e("banana"), e("Bandit")];
    expect(typeSelect(list, "ban")).toBe("p/banana");
    expect(typeSelect(list, "BAND")).toBe("p/Bandit");
    expect(typeSelect(list, "x")).toBeUndefined();
  });

  it("names new folders, and the way to a folder: a project by its name, never the projects folder", () => {
    expect(freeName(["untitled folder", "Untitled Folder 2"], "untitled folder")).toBe("untitled folder 3");
    expect(trail("projects/garden/plans", "projects/garden", "Garden").map((s) => s.name)).toEqual(["Garden", "plans"]);
    expect(trail("a/b", ".", "Workspace").map((s) => s.path)).toEqual([".", "a", "a/b"]);
    const projects = [{ slug: "garden", name: "Garden plans" }];
    expect(namedTrail("projects/garden/beds", ".", "Files", projects)).toEqual([
      { path: ".", name: "Files" },
      { path: "projects/garden", name: "Garden plans" },
      { path: "projects/garden/beds", name: "beds" },
    ]);
    // The folder itself, a folder that is no project's, and a panel inside a project's folder keep their names.
    expect(namedTrail("projects", ".", "Files", projects).map((s) => s.name)).toEqual(["Files", "projects"]);
    expect(namedTrail("projects/other/x", ".", "Files", projects).map((s) => s.name)).toEqual(["Files", "projects", "other", "x"]);
    expect(namedTrail("projects/garden/beds", "projects/garden", "Garden", projects).map((s) => s.name)).toEqual(["Garden", "beds"]);
    // A blob's folder goes by the blob's name, never its slug.
    expect(namedTrail("blobs/plant-watcher/notes", ".", "Files", projects).map((s) => s.name)).toEqual(["Files", "blobs", "Plant watcher", "notes"]);
  });
});
