import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "../api.js";
import { artifactIndex, forgetArtifactIndex, mayBeArtifact, openedFileHref, openWay } from "./open.js";

/** Where a double press or Return takes a thing: into a folder, onto an artifact's page, or into the file view. */
describe("opening", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    forgetArtifactIndex();
  });

  it("goes into a folder, to an artifact's page for its file, and to the file view for any other file", () => {
    const artifacts = new Map([["projects/a/pages/board.html", "board"]]);
    const at = (p: string): string | undefined => artifacts.get(p);
    expect(openWay({ path: "projects/a/pages", kind: "dir" }, at)).toEqual({ to: "folder", path: "projects/a/pages" });
    expect(openWay({ path: "projects/a/pages/board.html", kind: "file" }, at)).toEqual({ to: "artifact", id: "board" });
    expect(openWay({ path: "projects/a/pages/loose.html", kind: "file" }, at)).toEqual({ to: "file", path: "projects/a/pages/loose.html" });
    expect(openWay({ path: "projects/a/notes.md", kind: "file" }, at)).toEqual({ to: "file", path: "projects/a/notes.md" });
  });

  it("asks the artifacts' paths only of an HTML file, once a while, leaving the trashed out", async () => {
    expect(mayBeArtifact("a/b.html")).toBe(true);
    expect(mayBeArtifact("a/b.md")).toBe(false);
    const list = vi.spyOn(api, "artifacts").mockResolvedValue([
      { id: "kept", path: "p/kept.html", projectSlug: "p", title: "Kept", updatedAt: 1, kind: "html", artifactKind: "page", capturedAt: 5 },
      { id: "gone", path: "p/gone.html", projectSlug: "p", title: "Gone", updatedAt: 1, kind: "html", artifactKind: "page", trashedAt: 2 },
    ]);
    const first = await artifactIndex(1000);
    expect(first.get("p/kept.html")).toEqual({ id: "kept", capturedAt: 5 });
    expect(first.has("p/gone.html")).toBe(false);
    await artifactIndex(2000);
    expect(list).toHaveBeenCalledTimes(1);
    await artifactIndex(1000 + 31_000);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("addresses a file opened on the Files page with ?open=1", () => {
    expect(openedFileHref("projects/a/notes one.md")).toBe(`#/files/${encodeURIComponent("projects/a/notes one.md")}?open=1`);
  });
});
