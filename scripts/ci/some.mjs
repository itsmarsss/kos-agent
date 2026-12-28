// Runs only the tests someone names, for .github/workflows/some.yml (docs/ci.md, Some tests by hand):
//   TESTS='packages/ui/src/copy.test.ts packages/shared/src' SWIFT='device-macos:ComposerTests' node scripts/ci/some.mjs pick
//   PART='{"kind":"unit","files":[...],"shard":"1/2"}' node scripts/ci/some.mjs run
// What is named comes from outside: each word is a tracked path or a plain name, or the run stops.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PATH = /^(packages|scripts)(\/[\w@-][\w.@-]*)+\/?$/;
const SWIFT = /^(device-macos|device-ios|device-shared):([A-Za-z]\w*)$/;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const isChrome = (path) => path.includes(".chrome.test.");
/** The seconds of tests a runner is given before another is asked for, and the most runners of a kind. */
const FULL = 90;
const MOST = 4;

const words = (text) => (text ?? "").split(/\s+/).filter(Boolean);

/**
 * @param {{ tests?: string, swift?: string }} named test files, folders of them, and `package:Suite` or `package:test` in Swift
 * @param {string[]} tracked
 * @param {Record<string, number>} times recorded seconds, by path
 * @returns {{ parts: { kind: string, files: string[], shard: string }[], swift: { package: string, filter: string }[] }}
 */
export function pick({ tests, swift }, tracked, times) {
  const files = new Set();
  for (const word of words(tests)) {
    const path = word.replace(/\/$/, "");
    const found = PATH.test(word) ? tracked.filter((file) => TEST_FILE.test(file) && (file === path || file.startsWith(`${path}/`))) : [];
    if (found.length === 0) throw new Error(`No test file under packages/ or scripts/ is ${JSON.stringify(word)}, or in it`);
    for (const file of found) files.add(file);
  }
  const suites = new Map();
  for (const word of words(swift)) {
    const [, name, test] = SWIFT.exec(word) ?? [];
    if (!name) throw new Error(`${JSON.stringify(word)} is not device-macos, device-ios or device-shared, a colon, and a suite's or a test's name`);
    suites.set(name, [...(suites.get(name) ?? []), test]);
  }
  if (files.size === 0 && suites.size === 0) throw new Error("No test was named");
  const all = [...files].sort();
  return {
    // The unit files run four at a time, which halves them.
    parts: [...split("unit", all.filter((path) => !isChrome(path)), times, 2), ...split("chrome", all.filter(isChrome), times, 1)],
    swift: [...suites].map(([name, tests]) => ({ package: name, filter: `[./](${tests.join("|")})([/(]|$)` })),
  };
}

function split(kind, files, times, atOnce) {
  const seconds = files.reduce((sum, path) => sum + (times[path] ?? 1), 0) / atOnce;
  const count = Math.min(Math.ceil(seconds / FULL), MOST, files.length);
  return Array.from({ length: count }, (_, i) => ({ kind, files, shard: `${i + 1}/${count}` }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "pick") {
    const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 << 20 }).split("\0").filter(Boolean);
    const times = JSON.parse(readFileSync(new URL("./times.json", import.meta.url), "utf8"));
    const { parts, swift } = pick({ tests: process.env.TESTS, swift: process.env.SWIFT }, tracked, times);
    appendFileSync(process.env.GITHUB_OUTPUT, `parts=${JSON.stringify(parts)}\nswift=${JSON.stringify(swift)}\n`);
    for (const { kind, files, shard } of parts) console.log(`${kind} ${shard} of ${files.length} files`);
    for (const { package: name, filter } of swift) console.log(`${name} ${filter}`);
  } else {
    const { kind, files, shard } = JSON.parse(process.env.PART);
    // As ci.yml runs them: four workers, and Chrome one file at a time.
    const how = kind === "chrome" ? "--no-file-parallelism" : "--maxWorkers=4";
    process.exitCode = spawnSync("pnpm", ["exec", "vitest", "run", how, `--shard=${shard}`, ...files], { stdio: "inherit" }).status ?? 1;
  }
}
