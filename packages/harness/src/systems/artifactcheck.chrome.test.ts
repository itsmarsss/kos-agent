import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { findChrome } from "@kos/browser";
import type { HtmlPage } from "@kos/shared";

import type { ArtifactChecker } from "./artifactcheck.js";
import { PLANTED, checkerOf, expectPlanted, scripted } from "./artifactchecktest.js";

/**
 * artifacts.check in a real Chrome, on pages planted with one problem each:
 * a check that cries wolf teaches the agent to ignore it. The pages here run
 * no script of their own; those that do are in
 * artifactcheckscripts.chrome.test.ts, and the runtimes' in
 * artifactcheckruntimes.chrome.test.ts. Skipped without Chrome.
 */

/** A distinctive piece with its own token plan, for both themes: its own ground is its to choose. */
const POSTER = `<style>
:root{--paper:#fbfaf7;--ink:#1d2330;--quiet:#5a6275;--mark:#2f5bd3}
@media (prefers-color-scheme: dark){:root:not([data-theme=light]){--paper:#11141b;--ink:#e6e9f0;--quiet:#9aa3b5;--mark:#86a4ff}}
:root[data-theme=dark]{--paper:#11141b;--ink:#e6e9f0;--quiet:#9aa3b5;--mark:#86a4ff}
body{background:var(--paper);color:var(--ink)} p{color:var(--quiet)}
</style><h1>Harvest supper</h1><p>Saturday 21 November, at the pavilion.</p><section style="background:var(--ink);color:var(--paper);height:240px;padding:24px"><p style="color:var(--paper)">Bring a dish</p></section>`;
const STILL_PAGES = Object.keys(PLANTED).filter((id) => !scripted(id));

describe.skipIf(!findChrome(undefined))("artifacts.check in Chrome", () => {
  let checker: ArtifactChecker;
  let done: (() => Promise<void>) | undefined;

  beforeAll(() => {
    const pages: Record<string, HtmlPage> = { poster: { id: "poster", title: "Harvest supper", html: POSTER } };
    for (const id of STILL_PAGES) pages[id] = { id, title: id, html: PLANTED[id]!.html };
    ({ checker, done } = checkerOf(pages, { still: true }));
  });

  afterAll(() => done?.());

  it("leaves a distinctive piece's own ground alone when it declares a token plan", async () => {
    const report = await checker.check("poster");
    expect(report.findings).toEqual([]);
  }, 45_000);

  it.each(STILL_PAGES)("reports the planted problem in %s", async (id) => {
    expectPlanted(id, await checker.check(id));
  }, 45_000);
});
