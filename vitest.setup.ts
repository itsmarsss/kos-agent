import { spawn } from "node:child_process";
import { homedir, tmpdir, userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

// vitest.home-setup.ts gave the run a home of its own; a test that found the owner's would write into their ~/.kos.
if (homedir() === userInfo().homedir) throw new Error("tests must run with vitest.home-setup.ts: HOME is the owner's");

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
