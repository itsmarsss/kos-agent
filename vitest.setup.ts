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

/**
 * A dashboard test starts with nothing read: what one test's page kept for
 * its next visit (packages/ui/src/resource.ts, and the reads api.ts holds)
 * is dropped before the next, which would otherwise open on it.
 */
if (/\/packages\/ui\/src\/.*\.test\.tsx?$/.test(expect.getState().testPath ?? "") && !/\.chrome\.test\.tsx?$/.test(expect.getState().testPath ?? "")) {
  const { afterEach } = await import("vitest");
  const { dropAll } = await import("./packages/ui/src/resource.js");
  const { forgetReads } = await import("./packages/ui/src/api.js");
  afterEach(() => {
    dropAll();
    forgetReads();
  });
}
