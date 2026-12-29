import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const HELPER = fileURLToPath(new URL("swiftsuite.mjs", import.meta.url));
const XCTEST = "Test Suite 'Selected tests' passed at 2026-01-02 10:00:00.000.\n\t Executed 0 tests, with 0 failures (0 unexpected) in 0.000 (0.000) seconds\n";
const STARTED = "◇ Test run started.\n↳ Testing Library Version: 124.4\n◇ Test opens() started.\n";
const PASSED = "✔ Test opens() passed after 0.1 seconds.\n✔ Test run with 194 tests passed after 332.527 seconds.\n";

/** The helper over a suite that prints `log` and ends with `end`. */
const run = (log, { end = "process.exitCode = 0", to = "stdout" } = {}) => {
  const suite = `process.${to}.write(${JSON.stringify(log)}, () => { ${end} })`;
  const { status, stdout, stderr } = spawnSync(process.execPath, [HELPER, process.execPath, "-e", suite], { encoding: "utf8" });
  return { status, stdout, stderr };
};

describe("a Swift suite in CI", () => {
  it.each([
    ["passed", XCTEST + STARTED + PASSED],
    ["passed, its suites counted", `${STARTED}✔ Test run with 1 test in 1 suite passed after 0.001 seconds.\n`],
    ["passed, in colour", `${STARTED}\u001b[92m✔\u001b[0m Test run with 12 tests passed after 2 seconds.\n`],
    ["passed, with an issue known before", `${STARTED}✔ Test run with 12 tests passed after 2 seconds with 1 known issue.\n`],
  ])("is green when it %s", (_, log) => {
    const { status, stdout, stderr } = run(log);
    expect(status).toBe(0);
    expect(stdout).toBe(log);
    expect(stderr).toBe("");
    expect(run(log, { to: "stderr" })).toMatchObject({ status: 0, stderr: log });
  });

  it.each([
    ["was cut off", XCTEST + STARTED],
    ["was cut off within its last line", `${STARTED}✔ Test run with 194 tests`],
    ["ran again after a pass, and was cut off", STARTED + PASSED + STARTED],
    ["ran no test", `${STARTED}✔ Test run with 0 tests passed after 0.001 seconds.\n`],
    ["ran no test, its suites counted", `${STARTED}✔ Test run with 0 tests in 0 suites passed after 0.001 seconds.\n`],
    ["failed", `${STARTED}✘ Test run with 194 tests failed after 3 seconds with 1 issue.\n`],
    ["said nothing", ""],
  ])("is red when it %s, though it ended with 0", (_, log) => {
    const { status, stdout } = run(log);
    expect(status).toBe(1);
    expect(stdout.startsWith(log)).toBe(true);
    expect(stdout.slice(log.length)).toMatch(/^\n?::error::/);
  });

  it("keeps the suite's own code, and says nothing more, when it ends with one", () => {
    for (const log of [STARTED + PASSED, STARTED]) expect(run(log, { end: "process.exitCode = 65" })).toEqual({ status: 65, stdout: log, stderr: "" });
    expect(run(STARTED + PASSED, { end: "process.kill(process.pid, 'SIGKILL')" }).status).toBe(137);
  });

  it("is red when the suite cannot be started", () => {
    expect(spawnSync(process.execPath, [HELPER, "/nowhere/swift"]).status).not.toBe(0);
  });
});
