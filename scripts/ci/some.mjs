// Runs only the tests someone names, for .github/workflows/some.yml (docs/ci.md, Some tests by hand):
//   TESTS='packages/ui/src/copy.test.ts packages/shared/src' SWIFT='device-macos:ComposerTests' node scripts/ci/some.mjs pick
//   PHONE='alignment,lostText' node scripts/ci/some.mjs pick     (the phone checks' baselines to make again, or shrink)
//   PART='{"kind":"unit","files":[...],"named":[...]}' node scripts/ci/some.mjs run
//   NAMES='["ComposerTests"]' node scripts/ci/some.mjs listed <what `swift test list` said>
//   node scripts/ci/some.mjs said <what `swift test` said>
// What is named comes from outside: each word is a tracked path or a plain name, or the run stops. Its green is taken
// for an answer, so it is red when something named ran no test, and says which tests were skipped.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";

const PATH = /^(packages|scripts)(\/[\w@-][\w.@-]*)+\/?$/;
const SWIFT = /^(device-macos|device-ios|device-shared):([A-Za-z]\w*)$/;
const CHECKS = /^[A-Za-z]+(,[A-Za-z]+)*$/;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
/** The seconds of tests a runner is given before another is asked for, and the most runners of a kind. */
const FULL = 90;
const MOST = 4;
/** What ci.yml's jobs run, how many files at a time, and how. The jails' suites skip without bubblewrap (its linux-jail). */
const KINDS = {
  chrome: { of: (path) => path.includes(".chrome.test."), atOnce: 1, how: "--no-file-parallelism" },
  jail: { of: (path) => /^packages\/harness\/src\/(sandbox|tools)\//.test(path), atOnce: 2, how: "--maxWorkers=4" },
  unit: { of: () => true, atOnce: 2, how: "--maxWorkers=4" },
};

const words = (text) => (text ?? "").split(/\s+/).filter(Boolean);

/**
 * @param {{ tests?: string, swift?: string, phone?: string }} typed test files, folders of them, `package:Suite` or `package:test` in Swift, and the phone checks to make a baseline for
 * @param {string[]} tracked
 * @param {Record<string, number>} times recorded seconds, by path
 * @returns {{ parts: { name: string, kind: string, files: string[], named: string[] }[], swift: { package: string, names: string[], filter: string }[], phone: string }}
 *   named: the files typed as such, not found in a folder; phone: PHONE_BASELINE (packages/ui/src/phonechecks/ratchet.ts, which knows the checks)
 */
export function pick({ tests, swift, phone = "" }, tracked, times) {
  const files = new Set();
  const named = new Set();
  for (const word of words(tests)) {
    const path = word.replace(/\/$/, "");
    const found = PATH.test(word) ? tracked.filter((file) => TEST_FILE.test(file) && (file === path || file.startsWith(`${path}/`))) : [];
    if (found.length === 0) throw new Error(`No test file under packages/ or scripts/ is ${JSON.stringify(word)}, or in it`);
    for (const file of found) files.add(file);
    if (found[0] === path) named.add(path);
  }
  const suites = new Map();
  for (const word of words(swift)) {
    const [, name, test] = SWIFT.exec(word) ?? [];
    if (!name) throw new Error(`${JSON.stringify(word)} is not device-macos, device-ios or device-shared, a colon, and a suite's or a test's name`);
    suites.set(name, [...(suites.get(name) ?? []), test]);
  }
  const checks = phone.trim();
  if (checks && !CHECKS.test(checks)) throw new Error(`${JSON.stringify(checks)} is not "shrink", or phone checks by name with commas between`);
  if (files.size === 0 && suites.size === 0 && !checks) throw new Error("No test was named");
  const kindOf = (path) => Object.keys(KINDS).find((kind) => KINDS[kind].of(path));
  return {
    parts: Object.keys(KINDS).flatMap((kind) =>
      split([...files].filter((path) => kindOf(path) === kind), times, KINDS[kind].atOnce).map((part, i, all) => ({ name: `${kind} ${i + 1}/${all.length}`, kind, files: part, named: part.filter((path) => named.has(path)) })),
    ),
    swift: [...suites].map(([name, names]) => ({ package: name, names, filter: swiftName(names) })),
    phone: checks === "" || checks === "shrink" ? checks : `reset:${checks}`,
  };
}

/** The files over as many runners as their seconds ask for, the longest first, each to the one with the least so far. */
function split(files, times, atOnce) {
  const seconds = (path) => times[path] ?? 1;
  const total = files.reduce((sum, path) => sum + seconds(path), 0) / atOnce;
  const parts = Array.from({ length: Math.min(Math.ceil(total / FULL), MOST, files.length) }, () => ({ load: 0, files: [] }));
  for (const path of [...files].sort((a, b) => seconds(b) - seconds(a) || (a < b ? -1 : 1))) {
    const least = parts.reduce((a, b) => (b.load < a.load ? b : a));
    least.load += seconds(path);
    least.files.push(path);
  }
  return parts.map((part) => part.files.sort());
}

const swiftName = (names) => `[./](${names.join("|")})([/(]|$)`;

/**
 * What a run's report says: problems, for which it is no answer, and skips.
 * @param {{ files: string[], named: string[] }} part
 * @param {{ name: string, assertionResults: { status: string }[] }[]} results vitest's, a file's name by its path from the root
 */
export function judge({ files, named }, results) {
  const problems = [];
  const skips = [];
  let ran = 0;
  for (const path of files) {
    const tests = results.find((file) => file.name === path)?.assertionResults ?? [];
    const did = tests.filter(({ status }) => status === "passed" || status === "failed").length;
    ran += did;
    const missed = tests.length - did;
    if (missed >= did && named.includes(path)) problems.push(`${path} ran ${did} of its ${tests.length} tests here: the others need macOS, or a program this runner has not`);
    else if (missed > 0 || did === 0) skips.push(`${path}: ${missed} of ${tests.length} tests skipped`);
  }
  if (ran === 0 && problems.length === 0) problems.push("No test ran");
  return { problems, skips };
}

/** The names no test in `swift test list`'s answer has, as its suite's or its own. */
export function unlisted(names, list) {
  const tests = list.split("\n").map((line) => line.trim());
  return names.filter((name) => !tests.some((test) => new RegExp(swiftName([name])).test(test)));
}

/** As judge, from what `swift test` printed: it calls a run passed when every test in it was skipped. */
export function judgeSwift(said) {
  const lines = said.split("\n");
  const ran = lines.some((line) => /(^|\s)Test (?!run with )\S.* (passed|failed) after /.test(line));
  return { problems: ran ? [] : ["No test ran"], skips: lines.filter((line) => /(^|\s)(Test|Suite) \S.* skipped/.test(line)).map((line) => line.trim()) };
}

function answer({ problems, skips }) {
  for (const skip of skips) console.log(`::warning::${skip}`);
  for (const problem of problems) console.log(`::error::${problem}`);
  if (problems.length > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , what, file] = process.argv;
  if (what === "pick") {
    const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 << 20 }).split("\0").filter(Boolean);
    const times = JSON.parse(readFileSync(new URL("./times.json", import.meta.url), "utf8"));
    const picked = pick({ tests: process.env.TESTS, swift: process.env.SWIFT, phone: process.env.PHONE }, tracked, times);
    appendFileSync(process.env.GITHUB_OUTPUT, `parts=${JSON.stringify(picked.parts)}\nswift=${JSON.stringify(picked.swift)}\nphone=${picked.phone}\n`);
    console.log(JSON.stringify(picked, null, 2));
  } else if (what === "run") {
    const part = JSON.parse(process.env.PART);
    const args = ["exec", "vitest", "run", KINDS[part.kind].how, "--reporter=default", "--reporter=json", "--outputFile.json=report.json", ...part.files];
    process.exitCode = spawnSync("pnpm", args, { stdio: "inherit" }).status ?? 1;
    const { testResults } = JSON.parse(readFileSync("report.json", "utf8"));
    answer(judge(part, testResults.map((result) => ({ ...result, name: relative(process.cwd(), result.name) }))));
  } else if (what === "listed") {
    answer({ problems: unlisted(JSON.parse(process.env.NAMES), readFileSync(file, "utf8")).map((name) => `No test or suite is named ${name}`), skips: [] });
  } else if (what === "said") {
    answer(judgeSwift(readFileSync(file, "utf8")));
  }
}
