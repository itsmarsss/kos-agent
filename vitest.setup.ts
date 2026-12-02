import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

/**
 * A Chrome test (`*.chrome.test.ts`) never leaves a Chrome running or its
 * profile behind, however its run ends: beside its worker runs
 * scripts/lib/chromereaper.mjs, which stops what the worker started once the
 * worker goes. The temp folder is the one the run started with, before a
 * test points TMPDIR elsewhere.
 */
if (/\.chrome\.test\.tsx?$/.test(expect.getState().testPath ?? "")) {
  const reaper = fileURLToPath(new URL("./scripts/lib/chromereaper.mjs", import.meta.url));
  spawn(process.execPath, [reaper, String(process.pid), tmpdir()], { detached: true, stdio: "ignore" }).unref();
}
