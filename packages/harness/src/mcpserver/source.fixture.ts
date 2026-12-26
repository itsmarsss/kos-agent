import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** KOS's own source, read by the tests that hold every place of a kind to a list. */

const PACKAGES = join(fileURLToPath(import.meta.url), "..", "..", "..", "..");

/** Every source file of a package's, tests aside. */
export function sources(pkg: string, dir = join(PACKAGES, pkg, "src")): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === "dist" ? [] : sources(pkg, path);
    return /\.ts$/.test(entry.name) && !/\.(test|fixture|d)\.ts$/.test(entry.name) ? [path] : [];
  });
}

/** The function a line is in, by the last declaration at its file's outer levels before it. */
function enclosing(lines: readonly string[], at: number): string {
  for (let i = at; i >= 0; i -= 1) {
    const found = /^(?:export )?(?:async )?function\*? ([\w$]+)|^ {2}(?:(?:private|protected|public|static|async) )*([\w$]+)(?:<[^>]*>)?\(/.exec(lines[i]!);
    const name = found?.[1] ?? found?.[2];
    if (name && !["if", "for", "while", "switch", "return", "catch"].includes(name)) return name;
  }
  return "?";
}

/** Every place in the packages that make up a host whose line matches, as `file:function`, with how many there are when a function has more than one; one `but` matches, there or on the line before, is not one. */
export function placesOf(what: RegExp, but?: RegExp): string[] {
  const found = new Map<string, number>();
  for (const pkg of ["harness", "cli", "browser", "computer"]) {
    for (const file of sources(pkg)) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        if (/^\s*(?:\*|\/\/)/.test(line) || !what.test(line) || but?.test(`${lines[i - 1] ?? ""}\n${line}`)) return;
        const place = `${relative(PACKAGES, file)}:${enclosing(lines, i)}`;
        found.set(place, (found.get(place) ?? 0) + 1);
      });
    }
  }
  return [...found].map(([place, n]) => (n === 1 ? place : `${place} x${n}`)).sort();
}
