// Fails unless every tracked test file ran in exactly one shard, and no shard ran nothing.
//   node scripts/ci/coverage.mjs <reports folder>
// The files are git's, not vitest's: one that a config or a shard leaves out is found missing here.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { readReports } from "./reports.mjs";

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 << 20 })
  .split("\0")
  .filter((path) => TEST_FILE.test(path));
const shards = readReports(process.argv[2]);

const ranIn = new Map(tracked.map((path) => [path, []]));
const problems = [];
if (tracked.length === 0) problems.push("git lists no test file");
for (const { name, files } of shards) {
  if (files.length === 0) problems.push(`${name} ran no test file`);
  for (const file of files) {
    if (!file.passed) problems.push(`${file.path} failed in ${name}`);
    if (ranIn.has(file.path)) ranIn.get(file.path).push(name);
    else problems.push(`${file.path} ran in ${name} but is not a tracked test file`);
  }
}
for (const [path, names] of ranIn) {
  if (names.length === 0) problems.push(`${path} ran in no shard`);
  if (names.length > 1) problems.push(`${path} ran in ${names.join(" and ")}`);
}

const sum = (files, of) => files.reduce((total, file) => total + of(file), 0);
const row = (name, files) => `| ${name} | ${files.length} | ${sum(files, (f) => f.tests)} | ${sum(files, (f) => f.skipped)} | ${Math.round(sum(files, (f) => f.seconds))} |`;
const all = shards.flatMap(({ files }) => files);
const summary = [
  "| Shard | Files | Tests | Skipped | Test seconds |",
  "|---|---|---|---|---|",
  ...shards.map(({ name, files }) => row(name, files)),
  row("all", all),
  "",
  "| Slowest files | Seconds |",
  "|---|---|",
  ...[...all].sort((a, b) => b.seconds - a.seconds).slice(0, 10).map((f) => `| ${f.path} | ${f.seconds.toFixed(1)} |`),
  "",
].join("\n");
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);

for (const problem of problems) console.error(problem);
if (problems.length > 0) process.exit(1);
console.log(`${tracked.length} test files, each in exactly one of ${shards.length} shards`);
