import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { KNOWN } from "./part.js";
import { counted, judge, modeOf, readJson, writeJson, type Counts } from "./ratchet.js";
import { hides, narrow, parseCss, scrollsDown, STATIC_CHECKS } from "./static.js";

/**
 * The static ratchets (docs/phone-checks.md): width checks, phone hides and
 * page scrollers in the source, each set against its list in
 * phonestatic.baseline.json. A new one fails with its file and line; one
 * that has gone fails until the list is written again.
 */

const BASELINE = join(import.meta.dirname, "phonestatic.baseline.json");
type Name = keyof typeof STATIC_CHECKS;

describe("the static phone ratchets", () => {
  const recorded = readJson<Partial<Record<Name, Counts>>>(BASELINE, {});
  const next: Partial<Record<Name, Counts>> = { ...recorded };

  for (const name of Object.keys(STATIC_CHECKS) as Name[]) {
    it(`${name}: none the baseline does not record, and none recorded that has gone`, () => {
      const found = STATIC_CHECKS[name]();
      const base = recorded[name] ?? {};
      const tally = counted(found.map((f) => f.key));
      const verdict = judge(name, base, tally, modeOf(name, KNOWN));
      if (verdict.write) {
        next[name] = verdict.write;
        writeJson(BASELINE, next);
      }
      // Where each new one is: the key has no line, so an edit above it is not a change.
      const places = verdict.failure ? found.filter((f) => (tally[f.key] ?? 0) > (base[f.key] ?? 0)).map((f) => `  ${f.at}  ${f.key}`) : [];
      expect([verdict.failure ?? "", ...places.slice(0, 40)].join("\n").trim()).toBe("");
    });
  }
});

describe("reading a stylesheet", () => {
  it("gives each rule the at-rules round it, past comments, strings and nesting", () => {
    const sheet = parseCss(`/* a { display: none } */
.a::after { content: "}{"; display: none; }
@media (max-width: 640px) {
  .b, .c { visibility: hidden !important; }
  @container card (max-width: 30rem) { .d { height: 0 } }
}
.e { .f { overflow: hidden auto; } }`);
    expect(sheet.atRules.map((a) => [a.prelude, a.line])).toEqual([["@media (max-width: 640px)", 3], ["@container card (max-width: 30rem)", 5]]);
    expect(sheet.rules.map((r) => [r.selector, r.within.length, r.declarations.map((d) => `${d.property}: ${d.value}`)])).toEqual([
      [".a::after", 0, ['content: "}{"', "display: none"]],
      [".b, .c", 1, ["visibility: hidden"]],
      [".d", 2, ["height: 0"]],
      [".e", 0, []],
      [".e .f", 0, ["overflow: hidden auto"]],
    ]);
    expect(sheet.rules[1]!.declarations[0]!.line).toBe(4);
  });

  it("knows a query that holds only when narrow, however it is written", () => {
    const yes = ["@media (max-width: 640px)", "@media (width <= 640px)", "@media (640px >= width)", "@media not all and (min-width: 641px)", "@container card (inline-size < 30rem)", "@media print, (max-width: 640px)"];
    const no = ["@media (min-width: 641px)", "@media (width > 640px)", "@media (640px <= width)", "@media not all and (max-width: 640px)", "@media (pointer: coarse)", "@supports (width: 1px)"];
    expect([yes.map(narrow), no.map(narrow)]).toEqual([yes.map(() => true), no.map(() => false)]);
  });

  it("knows a declaration that hides, and one that scrolls down", () => {
    expect([hides("display", "none"), hides("max-height", "0px"), hides("opacity", "0"), hides("opacity", "0.5"), hides("height", "100%"), hides("display", "flex")]).toEqual([true, true, true, false, false, false]);
    expect([scrollsDown("overflow-y", "auto"), scrollsDown("overflow", "hidden scroll"), scrollsDown("overflow", "auto"), scrollsDown("overflow", "auto hidden"), scrollsDown("overflow-x", "auto")]).toEqual([true, true, true, false, false]);
  });
});
