import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

import { COLOURS, type HtmlPage } from "@kos/shared";

import { ArtifactChecker, reportWords, type CheckReport, type Finding, type Waits } from "./artifactcheck.js";

/**
 * What the artifacts.check suites share: a page library to draw with, and
 * pages planted with one problem each, or none. Test-only: nothing KOS runs
 * imports it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const KIT = resolve(here, "../../../kit/src");

/** A page-lib folder as the dashboard's build makes it, with only what a page needs, in the test's own folder. */
export function pageLib(into: string): string {
  const dir = join(into, "lib");
  mkdirSync(join(dir, "fonts"), { recursive: true });
  writeFileSync(join(dir, "frame.css"), ["kit.css", "page.css", "scrollbars.css"].map((file) => readFileSync(join(KIT, file), "utf8")).join("\n"));
  const dark = Object.fromEntries(Object.entries(COLOURS).map(([k, v]) => [`--${k}`, v]));
  const light = { ...dark, "--bg": "#f4f5f8", "--panel": "#ffffff", "--panel-2": "#eceef3", "--line": "#dde1e8", "--text": "#161a22", "--muted": "#58607a", "--accent": "#3558d6", "--on-accent": "#ffffff" };
  writeFileSync(join(dir, "tokens.json"), JSON.stringify({ dark, light }));
  return dir;
}

/** A section of words wrapped in a bordered box, as a generated page boxes every section for show. */
const boxed = (title: string): string => `<div style="border:1px solid var(--line);border-radius:10px;padding:12px;margin-bottom:12px"><h2>${title}</h2><p>The tap at the gate cannot serve every plot this summer.</p><ul><li>Two tanks by the sheds</li><li>One by the orchard</li></ul></div>`;

/** A dashboard's data cards: a row of figures, a chart's card and a table's card, as the frame's own .card draws them. */
const DATA_CARDS = `<h1>Garden club</h1><div class="grid"><div class="stat"><span class="stat-label">Members</span><span class="stat-value">412</span></div><div class="stat"><span class="stat-label">Lapsed</span><span class="stat-value">74</span></div></div>${["Dues by month", "Plots by size"].map((t) => `<section class="card"><h2>${t}</h2><p class="hint">Since January.</p><svg viewBox="0 0 300 80" style="width:100%"><rect x="0" y="20" width="200" height="18" fill="var(--chart-1)"></rect></svg></section>`).join("")}<section class="card"><h2>All members</h2><input type="search" placeholder="Search"><table><tr><th>Member</th><th>Years</th></tr><tr><td>Ada Fenwick</td><td>6</td></tr></table></section>`;

/** Big figures in a row, each with its label. */
const figures = (...values: string[]): string => `<div class="grid">${values.map((v, i) => `<div><span style="font-size:28px;font-weight:600">${v}</span> <span>figure ${i + 1}</span></div>`).join("")}</div>`;

/** A card for one object: a book, its author, its state. */
const book = (title: string): string => `<div style="border:1px solid var(--line);border-radius:10px;padding:12px;margin-bottom:8px"><h3>${title}</h3><p>Albert Camus, 1942</p><span class="pill">reading</span></div>`;

/** A board's lane: a heading and its cards, side by side with the other lanes. */
const lane = (name: string): string => `<div class="lane" style="border:1px solid var(--line);border-radius:10px;padding:12px;flex:1 1 220px;min-width:0"><h2>${name}</h2><ul style="list-style:none;padding:0">${book("The Stranger")}${book("The Plague")}</ul></div>`;

/** A closed fold of a few lines, as the doc runtime's contents are on a phone. */
const FOLD = `<details><summary>Contents</summary><ol><li>Why</li><li>What</li><li>Cost</li><li>When</li></ol></details>`;

export const PLANTED: Record<string, { html: string; expect: Finding["kind"] }> = {
  wide: { html: `<h1>Wide</h1><div class="strip" style="width:1800px;height:40px;background:var(--panel)">a strip</div>`, expect: "overflow" },
  // Too wide only for a phone: caught only if the phone render is laid out at the phone's width.
  narrow: { html: `<h1>Narrow</h1><div class="strip" style="width:600px;height:40px;background:var(--panel)">a strip</div>`, expect: "overflow" },
  // Tiles too narrow for their words, which a hidden overflow cuts off: the page does not scroll, it just loses text.
  cramped: { html: `<h1>Cramped</h1><div style="display:flex;gap:8px"><div class="tile" style="width:40px;overflow:hidden;white-space:nowrap;border:1px solid var(--line)">Total spent this month</div></div>`, expect: "clipped" },
  // Rows scrolled out of a box are not drawn over what follows it: no overlap there.
  scrolled: { html: `<h1>Scrolled</h1><div style="max-height:60px;overflow:auto"><p>one</p><p>two</p><p>three</p><p>four</p><p>five</p></div><p>After the box</p><p>And more after it</p>`, expect: "none" as never },
  // What a closed fold holds is laid out over what follows it, but it is not drawn: no overlap.
  folded: { html: `${FOLD}<h1>Folded</h1><p>What follows the fold.</p>`, expect: "none" as never },
  // The same, where the frame has no checkVisibility to ask.
  "folded without checkVisibility": { html: `<script>delete Element.prototype.checkVisibility</script>${FOLD}<h1>Folded</h1><p>What follows the fold.</p>`, expect: "none" as never },
  stacked: { html: `<h1>Stacked</h1><div style="position:relative;height:60px"><p class="label" style="position:absolute;top:0;left:0;margin:0">Total spent</p><p class="value" style="position:absolute;top:4px;left:10px;margin:0">$3,340.87</p></div>`, expect: "overlap" },
  literal: { html: `<style>body{background:#ffffff;color:#222222}</style><h1>Literal</h1><p>One</p><p>Two</p><p>Three</p><p>Four</p><p>Five</p><p>Six</p>`, expect: "theme" },
  faint: { html: `<h1>Faint</h1><p class="faint" style="color:#8a8a8a;background:#9a9a9a">hard to read</p>`, expect: "contrast" },
  noisy: { html: `<h1>Noisy</h1><script>console.error("the chart had no data"); null.x;</script>`, expect: "console" },
  refused: { html: `<h1>Refused</h1><div id="out">waiting</div><script>kos.query("SELECT * FROM nowhere").then(function(){}, function(e){out.textContent = "none"})</script>`, expect: "bridge" },
  hollow: { html: `<h1>Hollow</h1><div class="chart" style="width:320px;height:180px;border:1px solid var(--line)"></div>`, expect: "empty" },
  untitled: { html: `<p>Just a line of text, no heading.</p>`, expect: "title" },
  formula: { html: `<h1>Sheet</h1><table><tr><td>#REF!</td></tr></table>`, expect: "formula" },
  leaving: { html: `<h1>Leaving</h1><script>setTimeout(function(){ var a = document.createElement("a"); a.href = "https://example.com/x"; document.body.append(a); a.click(); }, 50)</script>`, expect: "left" },
  // A title band in the ink colour: dark on a light page, light on a dark one.
  inverted: { html: `<h1>Inverted</h1><section style="background:var(--text);color:var(--bg);height:320px;padding:24px"><p>Season review</p></section>`, expect: "inverted" },
  boxes: { html: `<h1>Boxes</h1>${boxed("Open now")}${boxed("Needs a nudge")}${boxed("Recent")}`, expect: "boxes" },
  zeros: { html: `<h1>Zeros</h1>${figures("0", "0", "$0.00")}`, expect: "figures" },
  // The kit's own stat tiles, as a generated dashboard writes them.
  "kit zeros": { html: `<h1>Kit zeros</h1><div class="grid"><div class="stat"><span class="stat-value">0</span><span class="stat-label">Figure 1</span></div><div class="stat"><span class="stat-value">0</span><span class="stat-label">Figure 2</span></div><div class="stat"><span class="stat-value">$0.00</span><span class="stat-label">Figure 3</span></div></div>`, expect: "figures" },
  "kit dashes": { html: `<h1>Kit dashes</h1><div class="grid"><div class="stat"><span class="stat-value">—</span><span class="stat-label">Figure 1</span></div><div class="stat"><span class="stat-value">—</span><span class="stat-label">Figure 2</span></div><div class="stat"><span class="stat-value">—</span><span class="stat-label">Figure 3</span></div></div>`, expect: "figures" },
  placeholder: { html: `<h1>Placeholder</h1>${figures("12", "—")}`, expect: "figures" },
  // One zero among real figures is news ("0 overdue"), not noise; a status dot is an empty leaf, not a figure.
  "one zero": { html: `<h1>One zero</h1>${figures("12", "0", "3")}<p><span class="dot" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--ok);font-size:28px"></span> on track</p>`, expect: "none" as never },
  // Cards for objects, and a board's lanes side by side: not sections in boxes.
  cards: { html: `<h1>Cards</h1>${book("The Stranger")}${book("The Plague")}${book("The Fall")}<div style="display:flex;gap:12px">${lane("Reading")}${lane("Queued")}</div>`, expect: "none" as never },
  // A board of three lanes, each its heading over cards of its own: one set, not three sections in boxes.
  board: { html: `<h1>Board</h1><div style="display:flex;flex-wrap:wrap;gap:12px">${lane("Queued")}${lane("Reading")}${lane("Finished")}</div>`, expect: "none" as never },
  // A deck with a plan of its own whose title slide alone is inverted, the rest hidden as the runtime hides them.
  "odd slide": { html: `<style>:root{--paper:#fbfaf7;--ink:#1d2330}@media (prefers-color-scheme: dark){:root:not([data-theme=light]){--paper:#11141b;--ink:#e6e9f0}}:root[data-theme=dark]{--paper:#11141b;--ink:#e6e9f0}body{background:var(--paper);color:var(--ink)}</style><h1>Deck</h1><div class="deck-slide"><section style="background:var(--ink);color:var(--paper);height:300px;padding:24px"><h2 style="color:var(--paper)">Westside 2027</h2></section></div><div class="deck-slide" style="display:none"><section style="background:var(--paper);color:var(--ink);height:300px;padding:24px"><h2 style="color:var(--ink)">Harvest</h2></section></div><div class="deck-slide" style="display:none"><section style="background:var(--paper);color:var(--ink);height:300px;padding:24px"><h2 style="color:var(--ink)">Water</h2></section></div><div class="deck-slide" style="display:none"><section style="background:var(--paper);color:var(--ink);height:300px;padding:24px"><h2 style="color:var(--ink)">Ask</h2></section></div>`, expect: "inverted" },
  "even slides": { html: `<style>:root{--paper:#fbfaf7;--ink:#1d2330}@media (prefers-color-scheme: dark){:root:not([data-theme=light]){--paper:#11141b;--ink:#e6e9f0}}:root[data-theme=dark]{--paper:#11141b;--ink:#e6e9f0}body{background:var(--paper);color:var(--ink)}</style><h1>Deck</h1><div class="deck-slide"><section style="background:var(--paper);color:var(--ink);height:300px;padding:24px"><h2 style="color:var(--ink)">Westside 2027</h2></section></div><div class="deck-slide" style="display:none"><section style="background:var(--paper);color:var(--ink);height:300px;padding:24px"><h2 style="color:var(--ink)">Harvest</h2></section></div><div class="deck-slide" style="display:none"><section style="background:var(--paper);color:var(--ink);height:300px;padding:24px"><h2 style="color:var(--ink)">Water</h2></section></div>`, expect: "none" as never },
  // Object cards stacked: a bold title and a button, no section in them.
  "object cards": { html: `<h1>Tasks</h1>${["Water the beds", "Order tanks", "Book the hall"].map((t) => `<div style="border:1px solid var(--line);border-radius:10px;padding:12px;margin-bottom:8px"><div style="font-weight:600">${t}</div><p>Due Friday</p><button class="btn">Open</button></div>`).join("")}`, expect: "none" as never },
  // Section cards side by side, each a heading, its words and a list: sections boxed for show still.
  "side boxes": { html: `<h1>Side</h1><div style="display:flex;gap:12px">${["Open", "Due", "Done"].map((t) => `<div class="card" style="flex:1;border:1px solid var(--line);border-radius:10px;padding:12px"><h2>${t}</h2><p>Two plots are waiting on a key.</p><ul><li>Plot 4</li><li>Plot 9</li></ul></div>`).join("")}</div>`, expect: "boxes" },
  // A dashboard's data cards (figures, charts, a table with its search): what a box is for, not a finding.
  "data cards": { html: DATA_CARDS, expect: "none" as never },
  // Cards of tables side by side: data cards too.
  "side tables": { html: `<h1>Side</h1><div style="display:flex;gap:12px">${["Open", "Due", "Done"].map((t) => `<div class="card" style="flex:1;border:1px solid var(--line);border-radius:10px;padding:12px"><h2>${t}</h2><table><tr><td>Mon</td><td>2</td></tr></table></div>`).join("")}</div>`, expect: "none" as never },
  // Fills that are inline spans given a width draw nothing; the kit's meter and block fills draw.
  bars: { html: `<h1>Bars</h1>${["Housing", "Groceries"].map((c) => `<p>${c}</p><div style="height:8px;background:var(--panel-2)"><span style="width:60%;background:var(--accent)"></span></div>`).join("")}`, expect: "bars" },
  "unset meter": { html: `<h1>Unset</h1><p>Housing</p><div class="meter"></div>`, expect: "bars" },
  // A month of real zeros: block fills at 0% are data, not a bug.
  "zero bars": { html: `<h1>Zero bars</h1>${["Housing", "Groceries", "Fun"].map((c) => `<p>${c}</p><div style="height:8px;width:300px;background:var(--panel-2)"><div style="width:0%;height:100%;background:var(--accent)"></div></div>`).join("")}`, expect: "none" as never },
  meters: { html: `<h1>Meters</h1><p>Housing</p><div class="meter" style="--value: 60%"></div><p>Groceries</p><div class="meter"><div style="width:30%"></div></div><p>Fun</p><div class="meter"><div style="width:0%"></div></div>`, expect: "none" as never },
  ground: { html: `<style>body{background:var(--panel-2)}</style><h1>Ground</h1><p>A slab of its own.</p>`, expect: "ground" },
  // Colours a browser computes outside rgb(): read as they draw, not as white or black.
  "oklch ground": { html: `<style>body{background:oklch(0.62 0.12 40)}</style><h1>Oklch</h1><p>A slab of its own.</p>`, expect: "ground" },
  "mixed kos ground": { html: `<style>body{background:color-mix(in srgb, var(--bg) 100%, transparent)}</style><h1>Mixed</h1><p>KOS's ground, mixed.</p>`, expect: "none" as never },
  // A few steps off KOS's ground reads as it, as a cram sheet's near-copy of --bg does.
  "near kos ground": { html: `<style>body{background:color-mix(in srgb, var(--bg) 98%, var(--text))}</style><h1>Near</h1><p>KOS's ground, nearly.</p>`, expect: "none" as never },
};

/** Whether a page runs a script of its own. */
export const scripted = (id: string): boolean => PLANTED[id]!.html.includes("<script>");

/** The waits for a page with no script of its own: drawn once it has loaded, with nothing left that could change it. */
export const STILL: Waits = { quietMs: 25, layoutMs: 25, thumbMs: 25 };
/** The waits for a page that runs its script as it loads: what that asks for is waited for whatever these are, and the one timer among them, the 50 ms `leaving` goes by, is over within the 150 and 50, which run from when its frame has loaded. */
export const PROMPT: Waits = { quietMs: 150, layoutMs: 50, thumbMs: 25 };

/** A test's folder deleted once its Chrome has gone, retried while the last writes settle. */
export const RM = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 } as const;

/** A checker of these pages, watched as long as KOS watches unless told less, in a temp folder of its own, and what stops its Chrome and deletes the folder. */
export function checkerOf(pages: Record<string, HtmlPage>, waits?: Waits): { checker: ArtifactChecker; done: () => Promise<void> } {
  const captures = mkdtempSync(join(tmpdir(), "kos-captures-"));
  const lib = pageLib(captures);
  const checker = new ArtifactChecker({
    load: (id) => (pages[id] ? { page: pages[id]!, title: pages[id]!.title } : undefined),
    call: async (_id, verb, args) => {
      if (verb === "query" && /nowhere/.test(String(args.sql))) throw new Error("the query cannot run here");
      return { rows: [{ n: 1 }], truncated: false };
    },
    captures: (id) => join(captures, id),
    pageLib: () => lib,
    ...(waits ? { waits } : {}),
    tmp: captures,
  });
  return {
    checker,
    done: async () => {
      try {
        await checker.dispose();
      } finally {
        rmSync(captures, RM);
      }
    },
  };
}

/** Holds a planted page's report to its problem, named as it should be, or to nothing found. */
export function expectPlanted(id: string, report: CheckReport): void {
  const planted = PLANTED[id]!;
  const kinds = report.findings.map((f) => f.kind);
  if ((planted.expect as string) === "none") return void expect(report.findings).toEqual([]);
  expect(kinds).toContain(planted.expect);
  if (planted.expect === "overflow") expect(report.findings.find((f) => f.kind === "overflow")?.text).toMatch(id === "narrow" ? /^At 390 px.*div\.strip/ : /div\.strip/);
  if (planted.expect === "clipped") expect(report.findings.find((f) => f.kind === "clipped")?.text).toMatch(/cut off by div\.tile/);
  if (planted.expect === "contrast") expect(report.findings.find((f) => f.kind === "contrast")?.text).toMatch(/p\.faint/);
  if (planted.expect === "bridge") expect(report.findings.find((f) => f.kind === "bridge")?.text).toMatch(/kos\.query: the query cannot run here/);
  if (planted.expect === "console") expect(report.findings.some((f) => /the chart had no data/.test(f.text))).toBe(true);
  if (planted.expect === "empty") expect(report.findings.find((f) => f.kind === "empty")?.text).toMatch(/div\.chart/);
  if (id === "oklch ground") expect(report.findings.find((f) => f.kind === "ground")?.text).not.toMatch(/rgb\((0, 0, 0|255, 255, 255)\)/);
  if (["inverted", "boxes", "figures", "ground", "bars"].includes(planted.expect)) {
    expect(report.findings.find((f) => f.kind === planted.expect)?.small).toBe(true);
    expect(reportWords(report)).toContain(`[${planted.expect}, small]`);
  }
  if (id === "placeholder") expect(report.findings.find((f) => f.kind === "figures")?.text).toMatch(/reads "—"/);
  expect(reportWords(report)).toMatch(/one pass.*Do not check again/s);
}
