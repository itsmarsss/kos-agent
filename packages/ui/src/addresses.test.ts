import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/** `location.hash =`, and `location =`, `location.href =` or `location.assign()` with an address of KOS's. */
const WRITTEN = /\blocation(?:\.hash\s*=[^=]|(?:\.href)?\s*=[^=].*["'`]\/?#\/|\.assign\(.*["'`]\/?#\/)/;

/**
 * An address written to `location` is an entry in the browser's history
 * that KOS cannot stand in front of (kit, onehistory.ts), and on an iPhone's
 * Home Screen one more entry is somewhere for a swipe to slide the page to.
 */
it("knows each way an address is written, and what only reads or replaces one", () => {
  for (const line of ['location.hash = to;', 'window.location.hash="#/a"', 'location.href = "#/a"', 'window.location.href = `#/a/${id}`', 'location = "/#/a"', 'location.assign("#/a")']) expect(WRITTEN.test(line), line).toBe(true);
  for (const line of ['if (location.hash === "#/a")', 'location.href === "#/a"', 'location.replace("#/a")', 'goTo("#/a")', 'location.assign(url)']) expect(WRITTEN.test(line), line).toBe(false);
});

it("goes to an address by goTo alone: nothing sends the window to one itself", () => {
  const written: string[] = [];
  for (const root of [import.meta.dirname, join(import.meta.dirname, "../../kit/src")])
    for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file) || /\.(test|fixture)\.|^phonechecks\/|^onehistory\.ts$/.test(file)) continue;
      readFileSync(join(root, file), "utf8").split("\n").forEach((line, i) => WRITTEN.test(line) && written.push(`${file}:${i + 1}`));
    }
  expect(written).toEqual([]);
});
