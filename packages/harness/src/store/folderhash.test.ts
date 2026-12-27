import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { folderHash } from "./folderhash.js";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "kos-hash-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("sees a file changed to the same length with its time put back", () => {
  const file = join(dir, "server.mjs");
  writeFileSync(file, "// one");
  // A whole second, which can be put back exactly.
  utimesSync(file, 1_700_000_000, 1_700_000_000);
  const was = folderHash(dir);
  expect(folderHash(dir)).toBe(was);
  writeFileSync(file, "// two");
  utimesSync(file, 1_700_000_000, 1_700_000_000);
  expect(statSync(file).mtimeMs).toBe(1_700_000_000_000);
  expect(folderHash(dir)).not.toBe(was);
});
