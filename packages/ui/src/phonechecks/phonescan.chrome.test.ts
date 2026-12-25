import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, chromeDriver, startHost, type Driver, type Host } from "./harness.js";
import { counted, judge, mode, readJson, writeJson } from "./ratchet.js";
import { keeping, scan, violationKeys, type ScanReport } from "./scan.js";

/**
 * The full-page scan in a real Chrome, held by a ratchet (docs/phone-checks.md):
 * every page at a desk and on a phone, and what is wrong there set against
 * its baseline. A violation the baseline does not record fails; one it
 * records and the scan no longer finds fails too, until
 * `pnpm --filter @kos/ui phone:baseline` writes the shorter list.
 *
 * The baseline is one file to a platform: a control's width and where a
 * line of words ends follow the machine's fonts. Skipped without Chrome,
 * and where no baseline for this platform has been written (a reset writes
 * one).
 */

const BASELINE = join(import.meta.dirname, `phonescan.baseline.${process.platform}.json`);

describe.skipIf(!CHROME || (mode() !== "reset" && !existsSync(BASELINE)))("the dashboard's pages, scanned at a desk and on a phone", () => {
  let host: Host | undefined;
  let driver: Driver | undefined;
  let found: ScanReport;

  beforeAll(async () => {
    host = await startHost();
    driver = await chromeDriver();
    found = (await scan(driver, host.base)).report;
  }, 1_500_000);

  afterAll(async () => {
    host?.close();
    await driver?.close();
  });

  it("finds no violation the baseline does not record, and none recorded that has gone", () => {
    const recorded = readJson<ScanReport>(BASELINE, { pages: {} });
    const how = mode();
    const verdict = judge("phone scan", counted(violationKeys(recorded)), counted(violationKeys(found)), how);
    if (verdict.write) writeJson(BASELINE, how === "reset" ? found : keeping(found, new Set(Object.keys(verdict.write))));
    expect(verdict.failure ?? "").toBe("");
  });
});
