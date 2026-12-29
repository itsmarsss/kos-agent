import { expect, it } from "vitest";

import { givenScope, keptScope } from "./toolscope.js";

it("reads an empty list as none, no list as every tool, and rubbish as neither", () => {
  expect(givenScope(undefined)).toBeUndefined();
  expect(givenScope([])).toEqual([]);
  expect(givenScope([" browser ", "memory"])).toEqual(["browser", "memory"]);
  for (const raw of [null, "", "none", {}, 0, [3], ["browser", ""], "all", ["all"]]) expect(() => givenScope(raw), JSON.stringify(raw)).toThrow(/an empty list is no tools/);
  expect(keptScope(null)).toBeNull();
  expect(keptScope("[]")).toEqual([]);
  expect(keptScope('["browser"]')).toEqual(["browser"]);
  for (const raw of ["", "null", "{}", "[3]", '["browser"', '"browser"']) expect(keptScope(raw), raw).toEqual([]);
});
