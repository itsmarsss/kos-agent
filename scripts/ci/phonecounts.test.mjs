import { expect, it } from "vitest";
import { counts, table } from "./phonecounts.mjs";

const FILES = {
  "packages/ui/src/phonechecks/baseline/alignment.json": { "/home": ["left x=54"], "/runs": ["left x=54", "left x=60"] },
  "packages/ui/src/phonechecks/baseline/shown.json": { "/home": { rows: 28, words: 90 } },
  "packages/ui/src/phonechecks/phonestatic.baseline.json": { widthChecks: { "a.css | @media (max-width: 1px)": 2, "b.ts | innerWidth": 1 } },
};

it("counts each check's violations, and sets them against main's", () => {
  const here = counts(["alignment.json", "shown.json"], (path) => FILES[path]);
  expect(here).toEqual({ alignment: 3, widthChecks: 3 });
  expect(table(here, { alignment: 5, widthChecks: 3 })).toContain("| alignment | 5 | 3 | -2 |\n| widthChecks | 3 | 3 |  |");
});

it("takes a main with no such files as none", () => {
  expect(counts([], () => undefined)).toEqual({});
});
