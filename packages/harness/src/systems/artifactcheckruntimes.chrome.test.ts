import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { findChrome } from "@kos/browser";
import type { HtmlPage } from "@kos/shared";

import { ArtifactChecker } from "./artifactcheck.js";
import { RM } from "./artifactchecktest.js";

/**
 * artifacts.check in a real Chrome, on one small artifact of each runtime
 * kind: what KOS's own runtimes draw is never a finding. Skipped without
 * Chrome or the dashboard's build.
 */

const here = dirname(fileURLToPath(import.meta.url));
const chrome = findChrome(undefined);

/** The dashboard's own build, when there is one: the runtimes and fonts as KOS serves them. */
const BUILT = resolve(here, "../../../ui/dist/page-lib");

const CATEGORIES = ["Housing", "Groceries", "Dining", "Transport", "Utilities", "Fun", "Health", "Other"];

/** One small artifact of each runtime kind, written the plain way the guide shows. */
const KINDS: Record<string, HtmlPage> = {
  doc: { id: "doc", kind: "doc", title: "Brief", html: `<article data-doc><header><p class="kicker">Brief</p><h1>Garden water plan</h1><p class="lede">Four rain tanks cover a third of summer watering.</p></header><h2>Why</h2><p>The tap at the gate cannot serve 42 plots<span class="fn">Plot count, October 2026.</span>.</p><table><tr><th>Item</th><th class="num">Cost</th></tr><tr><td>Tanks</td><td class="num">$4,800</td></tr></table></article>` },
  // Four sections: the contents fold above the text on a phone, closed, and what a closed fold holds is not on screen.
  "long doc": { id: "long doc", kind: "doc", title: "Plan", html: `<article data-doc><header><p class="kicker">Plan</p><h1>Garden water plan</h1><p class="lede">Four rain tanks cover a third of summer watering.</p></header>${["Why", "What", "Cost", "When"].map((h) => `<h2>${h}</h2><p>The tap at the gate cannot serve 42 plots, so the tanks go by the sheds.</p>`).join("")}</article>` },
  deck: { id: "deck", kind: "deck", title: "Pitch", html: `<main data-deck><section class="title"><h1>Westside garden, 2027</h1><p>General meeting, 19 November</p><aside class="notes">Open with the harvest.</aside></section><section><h2>Harvest rose a third</h2><p class="big">2,860 kg</p></section><section class="closing"><h2>Approve the water plan</h2></section></main>` },
  sheet: { id: "sheet", kind: "sheet", title: "Spend", html: `<h1>October spending</h1><script type="application/json" data-sheet>{"sheets":[{"name":"Expenses","freeze":1,"columns":[{"label":"Date","type":"date"},{"label":"Category"},{"label":"Amount","type":"currency","currency":"CAD"}],"rows":[["2026-10-01","Housing",1650],["2026-10-02","Food",56.37],["2026-10-04","Food",=SUM(C1:C1)]],"totals":{"Amount":"sum"}},{"name":"By category","columns":[{"label":"Category"},{"label":"Amount","type":"currency","currency":"CAD"}],"pivot":{"from":"Expenses","by":"Category","values":[{"column":"Amount","fn":"sum"}]}}]}</script>`.replace("=SUM(C1:C1)", '"=C2*2"') },
  // Twelve columns, wider than a phone, in a flex row that sizes it by its content: the grid scrolls in its own box, never the page.
  "wide sheet": { id: "wide sheet", kind: "sheet", title: "Year", html: `<h1>The year by month</h1><div style="display:flex"><section><script type="application/json" data-sheet>${JSON.stringify({ sheets: [{ name: "Months", freeze: 1, columns: [{ label: "Line" }, ...Array.from({ length: 11 }, (_, i) => ({ label: `Month ${i + 1}`, type: "currency", currency: "CAD" }))], rows: Array.from({ length: 6 }, (_, r) => [`Line ${r + 1}`, ...Array.from({ length: 11 }, (_, c) => 1000 * (r + 1) + c)]), totals: { B: "sum" } }] })}</script></section></div>` },
  // The month by category under its grid, as the eval's budgets draw it: eight words under eight bars, too many side by side on a phone.
  "chart sheet": { id: "chart sheet", kind: "sheet", title: "Budget", html: `<h1>October by category</h1><script type="application/json" data-sheet>${JSON.stringify({ sheets: [{ name: "By category", columns: [{ label: "Category" }, { label: "Amount", type: "currency", currency: "CAD" }], rows: CATEGORIES.map((c, i) => [c, 1650 - i * 180]) }], charts: [{ type: "bar", title: "Spend by category", labels: "A1:A8", values: "B1:B8" }] })}</script>` },
};

describe.skipIf(!chrome || !existsSync(join(BUILT, "kos-sheet.js")))("each runtime through artifacts.check", () => {
  let captures: string;
  let checker: ArtifactChecker;
  beforeAll(() => {
    captures = mkdtempSync(join(tmpdir(), "kos-captures-"));
    checker = new ArtifactChecker({ load: (id) => (KINDS[id] ? { page: KINDS[id]!, title: KINDS[id]!.title } : undefined), call: async () => ({ rows: [] }), captures: (id) => join(captures, id), pageLib: () => BUILT, tmp: captures });
  });
  afterAll(async () => {
    try {
      await checker?.dispose();
    } finally {
      rmSync(captures, RM);
    }
  });

  it.each(Object.keys(KINDS))("the %s runtime's own chrome passes, in both themes and widths", async (id) => {
    const report = await checker.check(id);
    expect(report.findings).toEqual([]);
  }, 45_000);
});
