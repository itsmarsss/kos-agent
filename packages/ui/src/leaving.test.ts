import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * What is over the page is opened and shut by its `open` (docs/design.md,
 * Motion). Drawn by its caller only while there is something to show, it is
 * taken out with its own way out never run, and vanishes.
 */

const HERE = import.meta.dirname;
const files = readdirSync(HERE, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && !f.includes(".test."));
/** A drawer, a dialog or a menu always open while it is drawn: only its caller can take it out. */
const ALWAYS_OPEN = /<(?:Drawer|Modal|Menu)\s+(?:[^<>]*?\s)?open(?=\s|\/|>)(?!=)/g;
/** One drawn on a condition: `{x && <TaskSheet`, `x ? (<Modal`. */
const ON_CONDITION = /(?:&&|\?)\s*\(?\s*<(?:Drawer|Modal|Menu|[A-Z]\w*(?:Sheet|Dialog|Drawer))\b/g;

const found = (rule: RegExp, but: (rest: string, all: string) => boolean): string[] =>
  files.flatMap((f) => {
    const all = readFileSync(join(HERE, f), "utf8");
    return [...all.matchAll(rule)].filter((m) => !but(all.slice(m.index), all)).map((m) => `${f}: ${m[0].replace(/\s+/g, " ")}`);
  });

describe("a drawer, a dialog and a menu", () => {
  it("are never drawn always open", () => {
    // Inspector draws the same drawer shut when it has nothing to show.
    expect(found(ALWAYS_OPEN, (_, all) => all.includes("<Drawer open={false}"))).toEqual([]);
  });
  it("are never drawn only while there is something to show", () => {
    // One whose place may have no use for it at all (no way to make a project) still opens and shuts by its `open`.
    expect(found(ON_CONDITION, (rest) => /^[^>]*?\sopen=\{/.test(rest))).toEqual([]);
  });
});
