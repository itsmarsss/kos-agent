import { expect, it } from "vitest";
import { lowered, table, violations } from "./phonecounts.mjs";

const FILES = {
  "packages/ui/src/phonechecks/baseline/alignment.json": { "/home": ["left x=54"], "/runs": ["left x=54", "left x=60"] },
  "packages/ui/src/phonechecks/baseline/shown.json": { "/home": { rows: 28, words: 90 } },
  "packages/ui/src/phonechecks/baseline/chrome.json": { version: "Chrome/1" },
  "packages/ui/src/phonechecks/phonestatic.baseline.json": { widthChecks: { "a.css | @media (max-width: 1px)": 2, "b.ts | innerWidth": 1 } },
};
const NAMES = ["alignment.json", "chrome.json", "shown.json"];

it("counts each check's violations against main's, what was added apart from what went", () => {
  const here = violations(NAMES, (path) => FILES[path]);
  expect(Object.keys(here)).toEqual(["alignment", "widthChecks"]);
  const main = { alignment: { "/home | left x=54": 1, "/runs | left x=99": 4 }, widthChecks: here.widthChecks };
  // Five became three, which reads as progress: two of them are new.
  expect(table(here, main)).toContain("| alignment | 5 | 3 | +2 | -4 |\n| widthChecks | 3 | 3 |  |  |");
});

it("names each page recorded with less than main has, or no longer", () => {
  const main = { "/home": { rows: 28, words: 90 }, "/runs": { rows: 10, words: 40 }, "/gone": { rows: 3, words: 9 } };
  expect(lowered({ "/home": { rows: 30, words: 90 }, "/runs": { rows: 1, words: 44 }, "/new": { rows: 1, words: 1 } }, main)).toEqual([
    "- `/runs`: 10 rows, 40 words on main, 1 rows, 44 words here",
    "- `/gone`: 3 rows, 9 words on main, not recorded here",
  ]);
});

it("takes a main with no such files as none", () => {
  expect(violations([], () => undefined)).toEqual({});
  expect(lowered({ "/home": { rows: 1, words: 1 } }, {})).toEqual([]);
});
