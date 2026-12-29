import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { disagreements, type Disagreement } from "./engines.js";
import { CHROME, chromeDriver, startHost, type Driver } from "./harness.js";
import { PAGES, PHONE } from "./pages.js";
import type { PageFacts } from "./probe.js";
import { writeJson } from "./ratchet.js";
import { measure } from "./scan.js";

/**
 * The phone's pages in Safari's engine, set against Chrome
 * (docs/phone-checks.md): `pnpm --filter @kos/ui phone:webkit`. Each page is
 * measured in Chrome, then in Playwright's WebKit as an iPhone, one browser
 * at a time, and where the two disagree is written to
 * phonewebkit.report.json (looked at, not committed: it says nothing once the
 * page changes). It reports; it does not fail on a disagreement.
 * Not part of CI: it runs only when asked (PHONE_WEBKIT=1), since CI has no
 * WebKit to run it in.
 */

const REPORT = join(import.meta.dirname, "phonewebkit.report.json");

describe.skipIf(process.env.PHONE_WEBKIT !== "1" || !CHROME)("the phone's pages in WebKit, against Chrome", () => {
  it("measures every page in both engines and writes where they disagree", async () => {
    const host = await startHost();
    const inEngine = async (driver: Driver): Promise<Record<string, PageFacts>> => {
      try {
        return await measure(driver, host.base, PAGES, PHONE);
      } finally {
        await driver.close();
      }
    };
    try {
      const chrome = await inEngine(await chromeDriver());
      const { webkitDriver } = await import("./webkit.js");
      const webkit = await inEngine(await webkitDriver());
      const pages: Record<string, Disagreement> = {};
      for (const page of PAGES) pages[page] = disagreements({ engine: "chrome", facts: chrome[page]! }, { engine: "webkit", facts: webkit[page]! });
      const total = (pick: (d: Disagreement) => number): number => Object.values(pages).reduce((sum, d) => sum + pick(d), 0);
      writeJson(REPORT, { totals: { pages: PAGES.length, visibility: total((d) => d.visibility.length), scrollers: total((d) => d.scrollers.length), boxesDiffering: total((d) => d.boxesDiffering), boxesCompared: total((d) => d.boxesCompared) }, pages });
      expect(Object.keys(pages)).toHaveLength(PAGES.length);
    } finally {
      host.close();
    }
  }, 1_200_000);
});
