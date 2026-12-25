// iso.mjs <file...>: each file in three shuffled orders, then each of its tests alone; says what does not pass.
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
let bad = 0;
const run = (args) => { rmSync("/tmp/i.json", { force: true }); spawnSync("./node_modules/.bin/vitest", ["run", "--no-file-parallelism", "--reporter=json", "--outputFile=/tmp/i.json", ...args], { stdio: "ignore" }); return JSON.parse(readFileSync("/tmp/i.json", "utf8")).testResults.flatMap((f) => f.assertionResults); };
const failed = (tests) => tests.filter((t) => t.status === "failed");
const say = (t) => `${t.title.slice(0, 110)} :: ${(t.failureMessages[0] ?? "").replace(/\x1b\[[0-9;]*m/g, "").split("\n")[0].slice(0, 160)}`;
for (const file of process.argv.slice(2)) {
  let all = [];
  for (const seed of [11, 22, 33]) { const got = run([file, "--sequence.shuffle.tests", `--sequence.seed=${seed}`]); all = got; const f = failed(got); bad += f.length; console.log(`iso ${file.split("/").pop()} shuffled ${seed}: ${got.filter((t) => t.status === "passed").length} passed, ${f.length} failed`); for (const t of f) console.log("    " + say(t)); }
  if (process.env.SHUFFLE_ONLY) continue;
  let ok = 0;
  for (const t of all.filter((t) => t.status !== "skipped" && t.status !== "pending")) {
    const name = t.fullName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const got = run([file, "-t", `^${name}$`]).filter((x) => x.status === "passed" || x.status === "failed");
    const f = failed(got); if (got.length && !f.length) ok++; else { bad++; console.log(`    ALONE ${got.length ? say(f[0]) : `matched none: ${t.fullName.slice(0, 120)}`}`); }
  }
  console.log(`iso ${file.split("/").pop()} each alone: ${ok} of ${all.length} passed`);
}
process.exitCode = bad ? 1 : 0;
