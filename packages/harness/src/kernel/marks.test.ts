import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { changed, fileMarks } from "./marks.js";

describe("a folder's files, before and after a program", () => {
  let root: string;
  beforeEach(() => (root = mkdtempSync(join(tmpdir(), "kos-marks-"))));
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("sees a file written over at the same size with its time put back", async () => {
    const at = join(root, "a.md");
    writeFileSync(at, "before");
    const { atime, mtime } = statSync(at);
    const before = fileMarks(root, "");
    expect(changed(before, fileMarks(root, ""))).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    writeFileSync(at, "after!");
    utimesSync(at, atime, mtime);
    expect(changed(before, fileMarks(root, ""))).toEqual(["a.md"]);
  });
});
