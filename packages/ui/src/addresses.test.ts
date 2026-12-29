import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/**
 * An address written to `location.hash` is an entry in the browser's history
 * that KOS cannot stand in front of (kit, onehistory.ts), and on an iPhone's
 * Home Screen one more entry is somewhere for a swipe to slide the page to.
 */
it("goes to an address by goTo alone: nothing writes location.hash itself", () => {
  const written: string[] = [];
  for (const root of [import.meta.dirname, join(import.meta.dirname, "../../kit/src")])
    for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file) || /\.(test|fixture)\.|^phonechecks\/|^onehistory\.ts$/.test(file)) continue;
      readFileSync(join(root, file), "utf8").split("\n").forEach((line, i) => /\blocation\.hash\s*=[^=]/.test(line) && written.push(`${file}:${i + 1}`));
    }
  expect(written).toEqual([]);
});
