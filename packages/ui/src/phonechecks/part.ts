import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, chromeDriver, needsChrome, startHost, type Driver, type Host } from "./harness.js";
import { PAGES, pagesOf } from "./pages.js";
import { counted, judge, madeBy, modeOf, readJson, writeJson, type Counts } from "./ratchet.js";
import { CHECKS, emptied, scan, SHELL, type ScanReport, type Shown } from "./scan.js";
import { STATIC_CHECKS } from "./static.js";

/** Everything PHONE_BASELINE may name. */
export const KNOWN: readonly string[] = [...CHECKS, "shown", ...Object.keys(STATIC_CHECKS)];

/** Each check's list, a file of its own: page, to its violations. */
const fileOf = (check: string): string => join(import.meta.dirname, "baseline", `${check}.json`);
const LOOKED = (part: number): string => join(import.meta.dirname, `phonescan.seen.${part}.json`);

/** Judged on Linux alone, where the baseline is made: a control's width follows the fonts, and a list for every platform is two lists to keep. */
const LOOKING = process.env.PHONE_LOOK === "1";
const JUDGED = process.platform === "linux" && !LOOKING;

/** The Chrome of the last run that reset a list. */
const MADE_BY = fileOf("chrome");
/** Whether this run writes any of the scan's lists as it finds them. */
const RESETS = [...CHECKS, "shown"].some((check) => modeOf(check, KNOWN) === "reset");

const lines = (pages: Record<string, string[]>, of: (page: string) => boolean): Counts =>
  counted(Object.entries(pages).flatMap(([page, list]) => (of(page) ? list.map((v) => `${page} | ${v}`) : [])));

/** A page's lines again, from the counts a ratchet keeps. */
function unlined(counts: Counts): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [key, n] of Object.entries(counts)) {
    const at = key.indexOf(" | ");
    (out[key.slice(0, at)] ??= []).push(...Array.from({ length: n }, () => key.slice(at + 3)));
  }
  return out;
}

const sorted = <T>(pages: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(pages).sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * One part of the full-page scan in a real Chrome (docs/phone-checks.md):
 * its pages at a desk and on a phone, and each check held by its own
 * baseline. Whatever is broken fails before any list is judged or written,
 * so a page that crashed or went empty never takes its violations out.
 */
export function scanPart(part: number): void {
  needsChrome();
  const mine = new Set([...pagesOf(part), ...(part === 1 ? [SHELL] : [])]);
  // A page that is gone is the first part's to tell.
  const of = (page: string): boolean => mine.has(page) || (part === 1 && page !== SHELL && !PAGES.includes(page));

  it.runIf(RESETS && !JUDGED)("writes no baseline here: the scan's is made on Linux, where it is judged", () => {
    throw new Error("The fonts and the Chrome of this computer are not the runner's. Push the branch, then: gh workflow run some.yml --ref <branch> -f phone=<checks> (docs/phone-checks.md)");
  });

  describe.skipIf(!CHROME || (!JUDGED && !LOOKING))("the dashboard's pages, scanned at a desk and on a phone", () => {
    let host: Host | undefined;
    let driver: Driver | undefined;
    let found: ScanReport;
    let whole = false;
    /** What a failure ends in: the Chrome it was judged against (as recorded before this run writes its own), and the one that ran. */
    const made = readJson<{ version?: string }>(MADE_BY, {}).version;
    const against = (): string => madeBy(made, driver?.version ?? "");

    beforeAll(async () => {
      host = await startHost();
      driver = await chromeDriver();
      found = (await scan(driver, host.base, pagesOf(part))).report;
      if (LOOKING) writeJson(LOOKED(part), found);
    }, 600_000);

    afterAll(async () => {
      host?.close();
      await driver?.close();
    });

    it("draws every page: none crashed, none empty, every read answered", () => {
      expect(found.broken.join("\n")).toBe("");
      whole = true;
      if (RESETS && JUDGED) writeJson(MADE_BY, { version: driver!.version });
    });

    it.skipIf(!JUDGED)("shows at least half of what each page is recorded with", () => {
      expect(whole, "a page is broken").toBe(true);
      const recorded = readJson<Record<string, Shown>>(fileOf("shown"), {});
      const now = Object.fromEntries(pagesOf(part).map((page) => [page, found.pages[page]!.shown]));
      if (modeOf("shown", KNOWN) === "reset") writeJson(fileOf("shown"), sorted({ ...Object.fromEntries(Object.entries(recorded).filter(([page]) => !of(page))), ...now }));
      else {
        whole = false;
        expect(emptied(recorded, now).join("\n"), `a page shows far less than it did. If it is meant to, PHONE_BASELINE=reset:shown. ${against()}`).toBe("");
        whole = true;
      }
    });

    it.skipIf(!JUDGED).each(CHECKS)("%s: none the baseline does not record, and none recorded that has gone", (check) => {
      expect(whole, "a page is broken or has gone empty, so its violations are not judged").toBe(true);
      const recorded = readJson<Record<string, string[]>>(fileOf(check), {});
      const pages = Object.fromEntries(Object.entries(found.pages).map(([page, r]) => [page, r.violations[check]]));
      const verdict = judge(check, lines(recorded, of), lines(pages, of), modeOf(check, KNOWN));
      if (verdict.write) writeJson(fileOf(check), sorted({ ...Object.fromEntries(Object.entries(recorded).filter(([page]) => !of(page))), ...unlined(verdict.write) }));
      expect(verdict.failure ? `${verdict.failure}\n\n${against()}` : "").toBe("");
    });
  });
}
