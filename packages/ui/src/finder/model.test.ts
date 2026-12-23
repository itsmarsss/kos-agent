import { describe, expect, it } from "vitest";

import type { DirEntry } from "../api.js";
import { EMPTY_SELECTION, clickSelect, dateWords, freeName, kindOf, moveLead, namedTrail, only, pickAll, sortEntries, trail } from "./model.js";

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

  it("points at one by a press, picks by Cmd and Shift, and moves the lead with the keys", () => {
    const order = ["a", "b", "c", "d"];
    let sel = clickSelect(EMPTY_SELECTION, "b", order, {});
    expect(sel).toEqual(only("b"));
    expect(sel.picked).toBe(false);
    sel = clickSelect(sel, "d", order, { shift: true });
    expect(sel.paths).toEqual(["b", "c", "d"]);
    expect(sel.picked).toBe(true);
    sel = clickSelect(sel, "c", order, { meta: true });
    expect(sel.paths).toEqual(["b", "d"]);
    sel = clickSelect(sel, "a", order, { meta: true });
    expect(sel.paths).toEqual(["b", "d", "a"]);
    // A plain press on one of several picked points at it alone.
    expect(clickSelect(sel, "d", order, {})).toEqual(only("d"));
    expect(moveLead(only("b"), order, 1, false)).toEqual(only("c"));
    expect(moveLead(only("d"), order, 1, false)).toEqual(only("d"));
    expect(moveLead(only("b"), order, 2, true).paths).toEqual(["b", "c", "d"]);
    expect(moveLead(only("b"), order, 2, true).picked).toBe(true);
    expect(moveLead(EMPTY_SELECTION, order, -1, false)).toEqual(only("d"));
  });

  it("begins a choice with the row pressed, whatever was pointed at", () => {
    const order = ["a", "b", "c"];
    // x, or a press on the lead, of the row pointed at: picked, not let go.
    expect(clickSelect(only("a"), "a", order, { meta: true })).toEqual({ paths: ["a"], anchor: "a", lead: "a", picked: true });
    // Cmd on another row: that row alone, as on every list page; the pane's row is not chosen by being shown.
    expect(clickSelect(only("a"), "b", order, { meta: true }).paths).toEqual(["b"]);
    // Pressed again, a picked one is let go; the last one gone, nothing is picked.
    const none = clickSelect(clickSelect(only("a"), "a", order, { meta: true }), "a", order, { meta: true });
    expect(none.paths).toEqual([]);
    expect(none.picked).toBe(false);
    expect(pickAll(order)).toEqual({ paths: order, anchor: "a", lead: "c", picked: true });
    expect(pickAll([]).picked).toBe(false);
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
  });
});
